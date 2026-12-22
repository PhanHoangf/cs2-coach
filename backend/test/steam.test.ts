import './helpers/temp-data-dir';
import { lockFile } from './helpers/lock-file';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { isRequestAllowed, SteamAuthGuard } from '../src/steam/auth.guard';
import { AuthService, NonceStore } from '../src/steam/auth.service';
import { buildLoginUrl, verifyAssertion } from '../src/steam/openid';
import { redactSecrets } from '../src/steam/redact';
import { AUTH_CODE_RE, decodeShareCode, SHARE_CODE_RE } from '../src/steam/share-code';
import { emptyState, signedOut, SteamStore } from '../src/steam/steam-store';
import { nextShareCode, playerName } from '../src/steam/steam-web-api';
import { SettingsService } from '../src/settings/settings.service';
import { DATA_DIR } from '../src/storage';

const ME = '76561198000000001';
const OTHER = '76561198000000002';
const SHARE_CODE = 'CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2xK';

/** Fake fetch that records its calls. */
function fakeFetch(answer: (url: string) => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return answer(url);
  }) as unknown as typeof fetch;
  return { fn, calls };
}

// ---- redact ----

test('redact: replaces secrets of 6+ characters', () => {
  const secrets = ['eyJ.secret.token', 'ABCD-EFGHI-JKYZ', 'KEY123456', null, 'ab'];
  assert.equal(redactSecrets('fail eyJ.secret.token / ABCD-EFGHI-JKYZ / KEY123456 / ab', secrets), 'fail *** / *** / *** / ab');
  assert.equal(redactSecrets('KEY123456 KEY123456', secrets), '*** ***');
  assert.equal(redactSecrets(undefined as any, secrets), '');
});

// ---- openid ----

const ORIGIN = 'http://localhost:4310';
const RETURN_TO = `${ORIGIN}/api/auth/steam/return?state=abc123`;
const OP = 'https://steamcommunity.com/openid/login';
const idUrl = (id: string) => `https://steamcommunity.com/openid/id/${id}`;

function assertion(change: Record<string, string> = {}): URLSearchParams {
  return new URLSearchParams({
    'openid.mode': 'id_res',
    'openid.op_endpoint': OP,
    'openid.claimed_id': idUrl(ME),
    'openid.identity': idUrl(ME),
    'openid.return_to': RETURN_TO,
    'openid.response_nonce': '2026-12-21T10:00:00Zxyz',
    'openid.assoc_handle': '1234567890',
    'openid.signed': 'signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle',
    'openid.sig': 'abc=',
    ...change,
  });
}
const steamSays = (valid: boolean) => fakeFetch(() => new Response(`ns:http://specs.openid.net/auth/2.0\nis_valid:${valid}\n`));

test('openid: login URL params', () => {
  const url = buildLoginUrl(ORIGIN, 'abc123');
  assert.ok(url.startsWith(`${OP}?`));
  assert.deepEqual(Object.fromEntries(new URL(url).searchParams), {
    'openid.ns': 'http://specs.openid.net/auth/2.0',
    'openid.mode': 'checkid_setup',
    'openid.return_to': RETURN_TO,
    'openid.realm': ORIGIN,
    'openid.identity': 'http://specs.openid.net/auth/2.0/identifier_select',
    'openid.claimed_id': 'http://specs.openid.net/auth/2.0/identifier_select',
  });
});

test('openid: valid assertion accepted after check_authentication', async () => {
  const { fn, calls } = steamSays(true);
  assert.equal(await verifyAssertion(assertion(), RETURN_TO, fn), ME);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, OP);
  assert.equal(calls[0].init.method, 'POST');
  const body = new URLSearchParams(String(calls[0].init.body));
  assert.deepEqual(body.getAll('openid.mode'), ['check_authentication']);
  assert.equal(body.get('openid.sig'), 'abc=');
});

test('openid: rejected by Steam or Steam unreachable', async () => {
  const invalid = steamSays(false);
  assert.equal(await verifyAssertion(assertion(), RETURN_TO, invalid.fn), null);
  assert.equal(invalid.calls.length, 1);
  const down = fakeFetch(() => { throw new Error('network'); });
  assert.equal(await verifyAssertion(assertion(), RETURN_TO, down.fn), null);
  assert.equal(down.calls.length, 1);
});

const both = (id: string) => ({ 'openid.claimed_id': id, 'openid.identity': id });
const badAssertions: [string, Record<string, string>][] = [
  ['foreign claimed_id', both(`https://evil.example/openid/id/${ME}`)],
  ['16-digit ID', both(idUrl('7656119800000000'))],
  ['identity differs from claimed_id', { 'openid.identity': idUrl(OTHER) }],
  ['return_to with another state', { 'openid.return_to': `${ORIGIN}/api/auth/steam/return?state=other` }],
  ['foreign op_endpoint', { 'openid.op_endpoint': 'https://evil.example/openid/login' }],
  ['mode cancel', { 'openid.mode': 'cancel' }],
  ['claimed_id not signed', { 'openid.signed': 'signed,op_endpoint,identity,return_to,response_nonce,assoc_handle' }],
];
for (const [name, change] of badAssertions) {
  test(`openid: rejected without asking Steam: ${name}`, async () => {
    const { fn, calls } = steamSays(true);
    assert.equal(await verifyAssertion(assertion(change), RETURN_TO, fn), null);
    assert.equal(calls.length, 0);
  });
}

test('openid: duplicated params are sent once, with the value that was checked', async () => {
  const { fn, calls } = steamSays(true);
  const params = assertion();
  params.append('openid.claimed_id', idUrl(OTHER));
  await verifyAssertion(params, RETURN_TO, fn);
  assert.deepEqual(new URLSearchParams(String(calls[0].init.body)).getAll('openid.claimed_id'), [idUrl(ME)]);
});

// ---- nonce ----

test('nonce: single use, unknown rejected, expires after 10 minutes', () => {
  const nonces = new NonceStore();
  const n = nonces.issue(0);
  assert.match(n, /^[0-9a-f]{32}$/);
  assert.equal(nonces.consume(n, 1000), true);
  assert.equal(nonces.consume(n, 2000), false);
  assert.equal(nonces.consume('unknown', 0), false);
  assert.equal(nonces.consume(nonces.issue(0), 600_001), false);
});

// ---- web api ----

const isApi = (url: string) => new URL(url).host === 'api.steampowered.com';
const PROFILE_XML = '<profile><steamID><![CDATA[XmlName]]></steamID></profile>';

test('webapi: playerName uses GetPlayerSummaries when a key is set', async () => {
  const { fn, calls } = fakeFetch(() => Response.json({ response: { players: [{ personaname: 'SummaryName' }] } }));
  assert.equal(await playerName(ME, 'KEY123456', fn), 'SummaryName');
  assert.equal(calls.length, 1);
  assert.ok(isApi(calls[0].url));
});

test('webapi: playerName uses the public profile without a key', async () => {
  const { fn, calls } = fakeFetch(() => new Response(PROFILE_XML));
  assert.equal(await playerName(ME, undefined, fn), 'XmlName');
  assert.ok(!calls.some((c) => isApi(c.url)));
});

test('webapi: playerName falls back to the profile, then to null', async () => {
  const apiDown = fakeFetch((url) => {
    if (isApi(url)) throw new Error('network');
    return new Response(PROFILE_XML);
  });
  assert.equal(await playerName(ME, 'KEY123456', apiDown.fn), 'XmlName');
  const allDown = fakeFetch(() => { throw new Error('network'); });
  assert.equal(await playerName(ME, 'KEY123456', allDown.fn), null);
});

const NEXT_CODE = 'CSGO-aaaaa-bbbbb-ccccc-ddddd-eeeee';
const nextCode = (nextcode: string, status: number) => () => Response.json({ result: { nextcode } }, { status });
const nextShareCodeAnswers: [string, () => Response, object][] = [
  ['200 with a code', nextCode(NEXT_CODE, 200), { kind: 'next', code: NEXT_CODE }],
  ['202', nextCode('n/a', 202), { kind: 'none' }],
  ['200 with n/a', nextCode('n/a', 200), { kind: 'none' }],
  ['403', () => new Response('', { status: 403 }), { kind: 'badAuthCode' }],
  ['412', () => new Response('', { status: 412 }), { kind: 'badShareCode' }],
  ['503', () => new Response('', { status: 503 }), { kind: 'unavailable', status: 503 }],
  ['200 without a code', () => Response.json({}), { kind: 'unavailable', status: 200 }],
  ['200 that is not JSON', () => new Response('<html>'), { kind: 'unavailable' }],
  ['a timeout', () => { throw new DOMException('timed out: key=KEY123456', 'TimeoutError'); }, { kind: 'unavailable' }],
];
for (const [name, answer, expected] of nextShareCodeAnswers) {
  test(`webapi: nextShareCode maps ${name}`, async () => {
    const { fn, calls } = fakeFetch(answer);
    const result = await nextShareCode('KEY123456', ME, 'ABCD-EFGHI-JKYZ', SHARE_CODE, fn);
    assert.deepEqual(result, expected);
    assert.ok(!JSON.stringify(result).includes('KEY123456'));
    assert.equal(calls.length, 1);
    const url = new URL(calls[0].url);
    assert.equal(url.origin + url.pathname, 'https://api.steampowered.com/ICSGOPlayers_730/GetNextMatchSharingCode/v1');
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      key: 'KEY123456',
      steamid: ME,
      steamidkey: 'ABCD-EFGHI-JKYZ',
      knowncode: SHARE_CODE,
    });
    assert.ok(calls[0].init.signal instanceof AbortSignal);
  });
}

// ---- share codes ----

test('sharecode: share code and auth code formats', () => {
  assert.equal(SHARE_CODE_RE.test(SHARE_CODE), true);
  for (const bad of ['CSGO-123', 'csgo-GADqf-jjyJ8-cSP2r-smZRo-TO2xK', 'CSGO-GADq0-jjyJ8-cSP2r-smZRo-TO2xK'])
    assert.equal(SHARE_CODE_RE.test(bad), false, bad);
  assert.equal(AUTH_CODE_RE.test('ABCD-EFGHI-JKYZ'), true);
  for (const bad of ['ABCD-EFGH-JKYZ', 'abc']) assert.equal(AUTH_CODE_RE.test(bad), false, bad);
});

test('sharecode: decodes the example published in the csgo-sharecode README', () => {
  assert.deepEqual(decodeShareCode(SHARE_CODE), {
    matchId: '3230642215713767580',
    outcomeId: '3230647599455273103',
    token: '55788',
  });
  assert.throws(() => decodeShareCode('CSGO-123'), /Invalid share code/);
});

// ---- guard ----

function canActivate(identity: object | null, method: string, path: string, host = 'localhost:4310') {
  const guard = new SteamAuthGuard({ get: () => ({ identity }) } as any);
  const req = { method, path, headers: { host } };
  return guard.canActivate({ switchToHttp: () => ({ getRequest: () => req }) } as any);
}

test('guard: signed out, only /api/auth/* passes', () => {
  for (const [method, path] of [['GET', '/api/demos'], ['GET', '/api/insights'], ['GET', '/api/valve/status'], ['PUT', '/api/settings']])
    assert.throws(() => canActivate(null, method, path), (e) => e instanceof UnauthorizedException && e.message === 'Sign in with Steam first', path);
  for (const [method, path] of [['GET', '/api/auth/status'], ['GET', '/api/auth/steam/login'], ['GET', '/api/auth/steam/return'], ['POST', '/api/auth/steam/logout']])
    assert.equal(canActivate(null, method, path), true, path);
});

test('guard: signed in, other routes pass', () => {
  assert.equal(canActivate({ steamId: ME, name: 'N', signedInAt: 'x' }, 'GET', '/api/demos'), true);
});

test('guard: Host and Origin allowlist', () => {
  const cfg = { port: 3100, appOrigin: ORIGIN };
  const allowed = (method: string, host?: string, origin?: string) => isRequestAllowed({ method, host, origin }, cfg);
  for (const host of ['localhost:4310', '127.0.0.1:3100', 'localhost:3100']) assert.equal(allowed('GET', host), true, host);
  assert.equal(allowed('POST', 'localhost:4310', ORIGIN), true);
  assert.equal(allowed('POST', 'localhost:4310'), true);
  assert.equal(allowed('GET', 'localhost:4310', 'http://evil.example'), true);
  assert.equal(allowed('GET', 'evil.example:3100'), false);
  assert.equal(allowed('GET', undefined), false);
  assert.equal(allowed('POST', 'localhost:4310', 'http://evil.example'), false);
});

test('guard: a foreign Host is blocked even on auth routes', () => {
  assert.throws(() => canActivate(null, 'GET', '/api/auth/status', 'evil.example:3100'), (e) => e instanceof ForbiddenException && e.message === 'Request blocked');
});

const STEAM_FILE = path.join(DATA_DIR, 'steam.json');

/** A service signed in as ME, with every fetch field set. `onProfile` can hold the name lookup open. */
function signedInAsMe(t: TestContext, opts: { valid?: boolean; onProfile?: () => Promise<void> } = {}) {
  const store = new SteamStore();
  store.clear();
  store.update((s) => {
    s.identity = { steamId: ME, name: 'Old name', signedInAt: '2026-12-01T00:00:00.000Z' };
    s.gc = { refreshToken: 'tok-a', connectedAt: '2026-12-01T00:00:00.000Z', logonId: 7 };
    s.fetch = { authCode: 'ABCD-EFGHJ-KLMN', latestShareCode: SHARE_CODE };
    s.matches[SHARE_CODE] = { shareCode: SHARE_CODE, matchId: '1', foundAt: '2026-12-01T00:00:00.000Z', status: 'pending' };
    s.lastCheckAt = '2026-12-01T00:00:00.000Z';
    s.lastError = 'x';
  });
  const settings = new SettingsService();
  settings.set({ steamId: ME, name: 'Old name' });
  const auth = new AuthService(store, settings, { list: () => [] } as any, { reset() {} } as any, { cancel() {} } as any);
  t.mock.method(globalThis, 'fetch', async (url: any) => {
    if (String(url).startsWith(OP)) return new Response(`ns:http://specs.openid.net/auth/2.0\nis_valid:${opts.valid ?? true}\n`);
    await opts.onProfile?.();
    return new Response(PROFILE_XML);
  });
  const signIn = (steamId: string, change: Record<string, string> = {}) => {
    const returnTo = new URL(auth.loginUrl()).searchParams.get('openid.return_to')!;
    const params = assertion({ ...both(idUrl(steamId)), 'openid.return_to': returnTo, ...change });
    params.set('state', new URL(returnTo).searchParams.get('state')!);
    return auth.handleReturn(`/api/auth/steam/return?${params}`);
  };
  return { auth, store, settings, signIn };
}

test('auth: signing in with another account clears the old account', async (t) => {
  const { store, settings, signIn } = signedInAsMe(t);
  assert.equal(await signIn(OTHER), true);
  const { identity, ...rest } = store.get();
  assert.equal(identity?.steamId, OTHER);
  assert.deepEqual({ identity: null, ...rest }, emptyState());
  assert.deepEqual(JSON.parse(fs.readFileSync(STEAM_FILE, 'utf8')), store.get());
  assert.equal(settings.get().steamId, OTHER);
});

test('auth: signing in with the same account keeps everything', async (t) => {
  const { store, signIn } = signedInAsMe(t);
  const before = structuredClone(store.get());
  assert.equal(await signIn(ME), true);
  const { identity, ...rest } = store.get();
  assert.equal(identity?.steamId, ME);
  assert.equal(identity?.name, 'XmlName');
  assert.notEqual(identity?.signedInAt, before.identity?.signedInAt);
  assert.deepEqual({ identity: before.identity, ...rest }, before);
});

test('auth: a rejected or cancelled sign-in changes nothing', async (t) => {
  const { settings, signIn } = signedInAsMe(t, { valid: false });
  const before = fs.readFileSync(STEAM_FILE);
  assert.equal(await signIn(OTHER), false);
  assert.deepEqual(fs.readFileSync(STEAM_FILE), before);
  assert.equal(await signIn(OTHER, { 'openid.mode': 'cancel' }), false);
  assert.deepEqual(fs.readFileSync(STEAM_FILE), before);
  assert.equal(settings.get().steamId, ME);
});

test('auth: the account is compared after the name lookup', async (t) => {
  let release!: () => void;
  let lookupStarted!: () => void;
  const started = new Promise<void>((r) => (lookupStarted = r));
  const held = new Promise<void>((r) => (release = r));
  const { store, signIn } = signedInAsMe(t, { onProfile: () => (lookupStarted(), held) });
  const pending = signIn(ME);
  await started;
  store.update((s) => (s.identity = { steamId: OTHER, name: 'Other', signedInAt: '2026-12-02T00:00:00.000Z' }));
  release();
  assert.equal(await pending, true);
  const { identity, ...rest } = store.get();
  assert.equal(identity?.steamId, ME);
  assert.deepEqual({ identity: null, ...rest }, emptyState());
});

for (const file of ['steam.json', 'settings.json']) {
  test(`BUG-4: a sign-out or sign-in that fails because ${file} is locked changes nothing`, async (t) => {
    const { auth, store, settings, signIn } = signedInAsMe(t);
    const before = structuredClone(store.get());
    const unchanged = (action: string) => {
      assert.deepEqual(store.get(), before, `${action}: memory`);
      assert.deepEqual(new SteamStore().get(), before, `${action}: after a restart`);
      assert.deepEqual(settings.get(), { steamId: ME, name: 'Old name' }, `${action}: settings.json`);
    };
    const lock = lockFile(t, file);
    assert.throws(() => auth.logout(), { code: 'EPERM' });
    unchanged('sign-out');
    await assert.rejects(signIn(OTHER), { code: 'EPERM' });
    unchanged('switch');
    await assert.rejects(signIn(ME), { code: 'EPERM' });
    unchanged('same account');

    lock.release();
    auth.logout();
    const expected = structuredClone(before);
    signedOut(expected);
    assert.equal(expected.listOwner, ME);
    assert.deepEqual(new SteamStore().get(), expected);
    assert.deepEqual(settings.get(), { steamId: null, name: null });
  });

  test(`BUG-4: a short lock on ${file} does not stop a sign-out or account switch`, async (t) => {
    const { auth, store, settings, signIn } = signedInAsMe(t);
    const first = lockFile(t, file, 2);
    assert.equal(await signIn(OTHER), true);
    assert.equal(new SteamStore().get().identity?.steamId, OTHER);
    assert.equal(settings.get().steamId, OTHER);
    first.release();
    lockFile(t, file, 2);
    auth.logout();
    assert.deepEqual(store.get(), { ...emptyState(), listOwner: OTHER });
    assert.deepEqual(new SteamStore().get(), { ...emptyState(), listOwner: OTHER });
    assert.equal(settings.get().steamId, null);
  });
}

test('BUG-4: an account switch saves steam.json once, so a lock cannot leave it half done', async (t) => {
  const { signIn } = signedInAsMe(t);
  const rename = t.mock.method(require('fs'), 'renameSync');
  assert.equal(await signIn(OTHER), true);
  assert.equal(rename.mock.calls.filter((c) => c.arguments[1] === STEAM_FILE).length, 1);
});
