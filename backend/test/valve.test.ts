import './helpers/temp-data-dir';
import './helpers/temp-database';
import { failWrites } from './helpers/fail-writes';
import { resetDb, testDb as rawTestDb, TEST_STEAM_SECRET_KEY } from './helpers/temp-database';
import { ConflictException } from '@nestjs/common';
import { SettingsRow, SteamStateRow } from '../src/db/entities';
import { DbError, UnreadableRowError } from '../src/db/errors';
import { SECRET_KEY_SETUP_MESSAGE, SecretKeyError, decryptSecret } from '../src/steam/secret-crypto';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'events';
import * as fs from 'fs';
import * as http from 'http';
import type { AddressInfo } from 'net';
import * as path from 'path';
import { DATA_DIR, DIRS } from '../src/storage';
import { SettingsService } from '../src/settings/settings.service';
import { AuthService } from '../src/steam/auth.service';
import { downloadDemo, NotFoundError } from '../src/steam/download';
import { CsRunningError, type GcSessionOptions, GcTimeoutError, TokenError, withGcSession } from '../src/steam/gc-session';
import { QrLoginService } from '../src/steam/qr-login.service';
import { emptyState, isInterrupted, signedOut, SteamStore, type StoredValveMatch } from '../src/steam/steam-store';
import type { NextShareCode } from '../src/steam/steam-web-api';
import { classifyMatch, RANK_TYPE_MODES, ValveService } from '../src/steam/valve.service';

const SteamUser = require('steam-user'); // has no type declarations

const ME = '76561198000000001';
const OTHER = '76561198000000002';
const CODE = 'CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2xK';
const CODE_2 = 'CSGO-aaaaa-bbbbb-ccccc-ddddd-eeeee';
const CODE_3 = 'CSGO-fffff-hhhhh-iiiii-jjjjj-kkkkk';
const AUTH_CODE = 'ABCD-EFGHI-JKYZ';

/** Writes to the database that have started and not ended. `flush()` waits for them. */
const busy = { n: 0 };
const tracked = new WeakSet<object>();
async function testDb() {
  const db = await rawTestDb();
  if (!tracked.has(db)) {
    tracked.add(db);
    const original = db.tx.bind(db) as (...args: any[]) => Promise<any>;
    (db as any).tx = async (...args: any[]) => {
      busy.n++;
      try {
        return await original(...args);
      } finally {
        busy.n--;
      }
    };
  }
  return db;
}

const TOKEN = 'tok-a';
const OTHER_KEY = Buffer.alloc(32, 9).toString('base64');

/** Sets STEAM_SECRET_KEY until the test ends. */
function setSecretKey(t: TestContext, key: string) {
  const before = process.env.STEAM_SECRET_KEY;
  process.env.STEAM_SECRET_KEY = key;
  t.after(() => {
    process.env.STEAM_SECRET_KEY = before;
  });
}

const IDENTITY = { steamId: ME, name: 'N', signedInAt: '2026-12-21T00:00:00Z' };

/** A store with both secrets and one match, written through update(). */
async function storeWithSecrets() {
  await resetDb();
  const db = await testDb();
  const store = await SteamStore.open(db);
  await store.update((s) => {
    s.identity = IDENTITY;
    s.gc = { refreshToken: TOKEN, connectedAt: '2026-12-21T00:00:00Z', logonId: 7 };
    s.fetch.authCode = 'ABCD-EFGHJ-KLMN';
    s.matches[CODE] = valveMatch(CODE, {
      matchId: '3230642215713767580',
      demoUrl: 'http://replay.test/a.dem.bz2',
      rankTypes: [11],
    });
  });
  return { db, store };
}

const rawRow = async (db: Awaited<ReturnType<typeof testDb>>) => {
  const row = await db.repo(SteamStateRow).findOneBy({ id: 1 });
  return row && { state: row.state, refreshTokenEnc: row.refreshTokenEnc, authCodeEnc: row.authCodeEnc };
};

test('store: persists, restarts, clears and keeps the owner [TS-21]', async () => {
  const { db, store } = await storeWithSecrets();
  assert.deepEqual((await SteamStore.open(db)).get(), store.get());
  assert.equal(store.get().gc?.refreshToken, TOKEN);
  assert.equal(store.get().matches[CODE].rankTypes?.[0], 11);

  await store.clear();
  assert.deepEqual(store.get(), emptyState());
  assert.deepEqual((await SteamStore.open(db)).get(), emptyState());

  await store.update((s) => {
    s.identity = IDENTITY;
  });
  await store.update(signedOut);
  assert.equal((await SteamStore.open(db)).get().listOwner, ME);

  const { listOwner: _owner, ...older } = emptyState();
  await db.repo(SteamStateRow).update({ id: 1 }, { state: older as any });
  assert.equal((await SteamStore.open(db)).get().listOwner, null);
});

test('store: no plaintext in the raw row and no JSON file [TS-22]', async () => {
  const { db } = await storeWithSecrets();
  const row = (await db.repo(SteamStateRow).findOneBy({ id: 1 }))!;
  assert.equal(row.state.gc?.refreshToken, undefined);
  assert.equal(row.state.fetch.authCode, undefined);
  assert.ok(row.refreshTokenEnc?.startsWith('v1:'));
  assert.ok(row.authCodeEnc?.startsWith('v1:'));
  const text = JSON.stringify(row);
  for (const secret of [TOKEN, 'ABCD-EFGHJ-KLMN', TEST_STEAM_SECRET_KEY]) {
    assert.ok(!text.includes(secret), 'row has no secret');
  }
  const jsonFiles = fs.readdirSync(DATA_DIR, { recursive: true }).filter((f) => String(f).endsWith('.json'));
  assert.deepEqual(jsonFiles, []);
});

test('store: the CHECK constraint blocks plaintext [TS-23]', async () => {
  await resetDb();
  const db = await testDb();
  await assert.rejects(
    db.tx((t) =>
      t.em.getRepository(SteamStateRow).insert({
        id: 1,
        state: { ...emptyState(), gc: { refreshToken: 'plain', connectedAt: 'x', logonId: 1 } },
      }),
    ),
    (e: any) => e instanceof DbError && e.code === '23514',
  );
});

test('store: a failed update changes nothing [TS-24]', async (t) => {
  const { db, store } = await storeWithSecrets();
  const memory = structuredClone(store.get());
  const raw = await rawRow(db);
  failWrites(t, db, 1);
  await assert.rejects(store.update((s) => { s.lastError = 'new'; }), DbError);
  assert.deepEqual(store.get(), memory);
  assert.deepEqual(await rawRow(db), raw);
});

test('store: updates are serialized [TS-25]', async () => {
  await resetDb();
  const db = await testDb();
  const store = await SteamStore.open(db);
  const p1 = store.update((s) => { s.matches.A = valveMatch('A', {}); });
  const p2 = store.update((s) => {
    assert.ok(s.matches.A);
    s.matches.B = valveMatch('B', {});
  });
  await Promise.all([p1, p2]);
  assert.deepEqual(Object.keys(store.get().matches).sort(), ['A', 'B']);
  assert.deepEqual(Object.keys((await rawRow(db))!.state.matches).sort(), ['A', 'B']);

  const p3 = store.update(() => { throw new ConflictException('x'); });
  const p4 = store.update((s) => { s.lastError = 'after'; });
  await assert.rejects(p3, ConflictException);
  await p4;
  assert.equal(store.get().lastError, 'after');
  assert.equal((await rawRow(db))!.state.lastError, 'after');
});

test('store: unchanged ciphertext is not rewritten [TS-26]', async () => {
  const { db, store } = await storeWithSecrets();
  const before = (await rawRow(db))!;
  await store.update((s) => { s.lastError = 'x'; });
  const same = (await rawRow(db))!;
  assert.equal(same.refreshTokenEnc, before.refreshTokenEnc);
  assert.equal(same.authCodeEnc, before.authCodeEnc);
  await store.update((s) => { s.fetch.authCode = 'WXYZ-ABCDE-FGHI'; });
  const after = (await rawRow(db))!;
  assert.notEqual(after.authCodeEnc, before.authCodeEnc);
  assert.equal(after.refreshTokenEnc, before.refreshTokenEnc);
});

test('store: open is refused with a bad key and the row stays as it was [TS-27]', async (t) => {
  const { db } = await storeWithSecrets();
  const raw = await rawRow(db);
  setSecretKey(t, TEST_STEAM_SECRET_KEY);
  for (const key of ['', 'not-base64', OTHER_KEY]) {
    process.env.STEAM_SECRET_KEY = key;
    await assert.rejects(SteamStore.open(db), (e: any) => {
      assert.ok(e instanceof SecretKeyError);
      assert.match(e.message, /STEAM_SECRET_KEY/);
      assert.ok(!e.message.includes(OTHER_KEY) && !e.message.includes(TEST_STEAM_SECRET_KEY));
      return true;
    });
    assert.deepEqual(await rawRow(db), raw);
  }
});

test('store: no secrets and no key [TS-28]', async (t) => {
  await resetDb();
  const db = await testDb();
  setSecretKey(t, '');
  const store = await SteamStore.open(db);
  await store.update((s) => { s.lastError = 'seed'; });
  const memory = structuredClone(store.get());
  const raw = await rawRow(db);
  await assert.rejects(
    store.update((s) => { s.gc = { refreshToken: 'new', connectedAt: 'x', logonId: 1 }; }),
    SecretKeyError,
  );
  assert.deepEqual(store.get(), memory);
  assert.deepEqual(await rawRow(db), raw);
  await store.update((s) => { s.lastError = 'ok'; });
  assert.equal(store.get().lastError, 'ok');

  // Secrets stored with a key, then the key is removed while running.
  process.env.STEAM_SECRET_KEY = TEST_STEAM_SECRET_KEY;
  const { db: db2, store: store2 } = await storeWithSecrets();
  process.env.STEAM_SECRET_KEY = '';
  await store2.update(signedOut);
  const row = (await rawRow(db2))!;
  assert.equal(row.refreshTokenEnc, null);
  assert.equal(row.authCodeEnc, null);
});

test('store: a damaged row is refused and left alone [TS-29]', async () => {
  await resetDb();
  const db = await testDb();
  const repo = db.repo(SteamStateRow);
  const damaged = { ...emptyState(), gc: { connectedAt: 'x', logonId: 1 } } as any;
  await repo.insert({ id: 1, state: damaged, refreshTokenEnc: null, authCodeEnc: null });
  const raw = await rawRow(db);
  await assert.rejects(SteamStore.open(db), (e: any) => e instanceof UnreadableRowError && /Steam state/.test(e.message));
  assert.deepEqual(await rawRow(db), raw);

  await repo.update({ id: 1 }, { state: 'x' as any });
  const raw2 = await rawRow(db);
  assert.equal(raw2!.state as any, 'x');
  await assert.rejects(SteamStore.open(db), (e: any) => e instanceof UnreadableRowError && /Steam state/.test(e.message));
  assert.deepEqual(await rawRow(db), raw2);
});

test('store: also(t) is atomic with the update [TS-30]', async () => {
  const { db, store } = await storeWithSecrets();
  const settings = await SettingsService.open(db);
  const memory = structuredClone(store.get());
  const raw = await rawRow(db);
  await assert.rejects(
    store.update(
      (s) => { s.lastError = 'z'; },
      async (t) => {
        await settings.write(t, { name: 'N' });
        throw new Error('boom');
      },
    ),
    /boom/,
  );
  assert.deepEqual(store.get(), memory);
  assert.deepEqual(await rawRow(db), raw);
  assert.equal(settings.get().name, null);
  assert.equal(await db.repo(SettingsRow).count(), 0);

  await store.update((s) => { s.lastError = 'z'; }, async (t) => { await settings.write(t, { name: 'N' }); });
  assert.equal(store.get().lastError, 'z');
  assert.equal(settings.get().name, 'N');
  assert.equal((await db.repo(SettingsRow).findOneBy({ id: 1 }))!.name, 'N');
});

test('store: redact works after a restart [TS-31]', async () => {
  const { db } = await storeWithSecrets();
  await (await SteamStore.open(db)).update((s) => { s.gc!.refreshToken = 'tok-redact-1'; });
  const text = (await SteamStore.open(db)).redact('x tok-redact-1 ABCD-EFGHJ-KLMN y');
  assert.ok(!text.includes('tok-redact-1'));
  assert.ok(!text.includes('ABCD-EFGHJ-KLMN'));
});

test('store: a key change while running [TS-32]', async (t) => {
  setSecretKey(t, TEST_STEAM_SECRET_KEY);
  const { db, store } = await storeWithSecrets();
  const before = (await rawRow(db))!;
  process.env.STEAM_SECRET_KEY = OTHER_KEY;
  await store.update((s) => { s.fetch.authCode = 'WXYZ-ABCDE-FGHI'; });
  const after = (await rawRow(db))!;
  assert.equal(after.refreshTokenEnc, before.refreshTokenEnc);
  assert.equal(decryptSecret(after.authCodeEnc!, 'fetch.authCode'), 'WXYZ-ABCDE-FGHI');
  await assert.rejects(SteamStore.open(db), SecretKeyError);
});

test('store: signedOut keeps the list and its owner, and isInterrupted is true for downloading and queued', () => {
  const statuses = ['pending', 'available', 'added', 'expired', 'skipped', 'failed', 'downloading', 'queued'] as const;
  for (const status of statuses) assert.equal(isInterrupted(valveMatch('c', { status })), status === 'downloading' || status === 'queued', status);

  const s = emptyState();
  s.identity = { steamId: ME, name: 'N', signedInAt: '2026-12-21T00:00:00Z' };
  s.gc = { refreshToken: 'tok', connectedAt: 'x', logonId: 7 };
  s.fetch = { authCode: AUTH_CODE, latestShareCode: CODE };
  s.lastError = 'x';
  s.lastCheckAt = '2026-12-20T10:00:00.000Z';
  for (const status of statuses) s.matches[status] = valveMatch(status, { status, demoUrl: `http://replay.test/${status}`, ...(status === 'added' ? { demoId: 'aaaaaaaaaaaaaaaa' } : {}) });
  const before = structuredClone(s);

  signedOut(s);
  assert.equal(s.identity, null);
  assert.equal(s.gc, null);
  assert.equal(s.lastError, null);
  assert.deepEqual(s.fetch, { authCode: null, latestShareCode: null });
  assert.equal(s.lastCheckAt, before.lastCheckAt);
  assert.equal(s.listOwner, ME);
  assert.deepEqual(Object.keys(s.matches), Object.keys(before.matches));
  for (const status of statuses) {
    const expected = { ...before.matches[status], status: status === 'downloading' || status === 'queued' ? 'available' : status };
    assert.deepEqual(s.matches[status], expected, status);
  }

  signedOut(s); // a second sign-out keeps the owner
  assert.equal(s.listOwner, ME);

  assert.equal(emptyState().listOwner, null);
});

/** A signed-in store with nothing else in it. */
async function signedInStore() {
  await resetDb();
  const store = await SteamStore.open(await testDb());
  await store.clear({ steamId: ME, name: 'Me', signedInAt: '2026-12-21T00:00:00.000Z' });
  return store;
}

/** Sets STEAM_API_KEY, or removes it, until the test ends. */
function setApiKey(t: TestContext, key?: string) {
  const before = process.env.STEAM_API_KEY;
  const set = (value?: string) => {
    if (value === undefined) delete process.env.STEAM_API_KEY;
    else process.env.STEAM_API_KEY = value;
  };
  set(key);
  t.after(() => set(before));
}

/** A DemosService that knows only these demos, as id → map. `hold` keeps add() from finishing. */
function fakeDemos(maps: Record<string, string> = {}): any {
  const demos = {
    maps,
    added: [] as any[][],
    hold: Promise.resolve(),
    add: async (...args: any[]) => {
      demos.added.push(args);
      fs.rmSync(args[0]); // the real one moves the file
      await demos.hold;
      maps.aaaaaaaaaaaaaaaa = 'de_mirage';
      return { id: 'aaaaaaaaaaaaaaaa' };
    },
    /** Full DemoMeta fields by id, for demos that are not only a map. */
    metas: {} as Record<string, any>,
    has: (id: string) => id in maps || id in demos.metas,
    meta: (id: string) => {
      if (!(id in maps) && !(id in demos.metas)) throw new Error('Demo not found');
      return { id, map: maps[id], ...demos.metas[id] };
    },
  };
  return demos;
}

function valveMatch(shareCode: string, fields: Partial<StoredValveMatch>): StoredValveMatch {
  return { shareCode, matchId: '1', foundAt: '2026-12-01T00:00:00Z', status: 'pending', ...fields };
}

type SessionCallback = (requestGame: (shareCode: string) => Promise<any>) => Promise<void>;

class TestValve extends ValveService {
  calls: string[][] = [];
  sessions: GcSessionOptions[] = [];
  /** Sessions that ended, however they did. */
  finished = 0;
  /** Runs instead of the Steam session. */
  session: (fn: SessionCallback) => Promise<void> = async () => {};
  downloads: { url: string; onProgress: (pct: number | null) => void; signal: AbortSignal }[] = [];
  /** Runs instead of the nth download, after its file was created. */
  transfer: (n: number, signal: AbortSignal) => Promise<void> = async () => {};
  constructor(store: SteamStore, answer: () => NextShareCode | Promise<NextShareCode> = () => ({ kind: 'none' }), demos = fakeDemos(), qr = new QrLoginService(store)) {
    super(store, demos, qr);
    this.nextCode = async (key, steamId, authCode, knownCode) => {
      this.calls.push([key, steamId, authCode, knownCode]);
      return answer();
    };
    this.gcSession = async (options, fn: any): Promise<any> => {
      this.sessions.push(options);
      try {
        return await this.session(fn);
      } finally {
        this.finished++;
      }
    };
    this.download = async (url, destPath, onProgress, signal) => {
      this.downloads.push({ url, onProgress, signal });
      fs.writeFileSync(destPath, 'x');
      await this.transfer(this.downloads.length - 1, signal);
    };
  }
}

test('valve status: masks the auth code, leaves out secrets and sorts newest first', async (t) => {
  setApiKey(t, 'KEY123456');
  const store = await signedInStore();
  await store.update((s) => {
    s.fetch = { authCode: AUTH_CODE, latestShareCode: CODE };
    s.gc = { refreshToken: 'tok-secret-xyz', connectedAt: '2026-12-21T00:00:00Z', logonId: 7 };
    s.matches[CODE] = valveMatch(CODE, {
      status: 'available',
      playedAt: '2026-12-01T20:00:00Z',
      demoUrl: 'http://replay185.valve.net/730/0032_0.dem.bz2',
    });
    s.matches[CODE_2] = valveMatch(CODE_2, { foundAt: '2026-12-10T10:00:00Z' });
  });
  const valve = new TestValve(store);

  const status = await valve.status();
  assert.deepEqual(status.setup, { apiKey: true, matchHistory: true, account: true });
  assert.equal(status.authCodeMasked, 'ABCD-*****-**YZ');
  assert.deepEqual(status.matches.map((m) => m.status), ['pending', 'available']);
  const json = JSON.stringify(status);
  for (const secret of ['tok-secret-xyz', 'EFGHI', 'replay185', 'KEY123456', 'demoUrl', 'refreshToken']) assert.ok(!json.includes(secret), secret);

  delete process.env.STEAM_API_KEY;
  assert.equal((await valve.status()).setup.apiKey, false);
});

test('valve status: a match whose demo was deleted becomes skipped, with one save', async (t) => {
  const store = await signedInStore();
  await store.update((s) => {
    s.matches[CODE] = valveMatch(CODE, { status: 'added', demoId: 'deadbeefdeadbeef' });
    s.matches[CODE_2] = valveMatch(CODE_2, { status: 'added', demoId: 'aaaaaaaaaaaaaaaa' });
  });
  const valve = new TestValve(store, undefined, fakeDemos({ aaaaaaaaaaaaaaaa: 'de_mirage' }));
  const update = t.mock.method(store, 'update');

  const views = Object.fromEntries((await valve.status()).matches.map((m) => [m.shareCode, m]));
  assert.equal(views[CODE].status, 'skipped');
  assert.equal(views[CODE].map, undefined);
  assert.equal(store.get().matches[CODE].status, 'skipped');
  assert.equal(views[CODE_2].status, 'added');
  assert.equal(views[CODE_2].map, 'de_mirage');

  await valve.status();
  assert.equal(update.mock.callCount(), 1);
  await assert.rejects(valve.requestDownload(CODE), { status: 409, message: 'This match is skipped' });
});

test('valve status: classifyMatch', () => {
  const fiveVsFive = { demoUrl: 'http://x', playerCount: 10, gameType: 999 };
  assert.deepEqual(classifyMatch(fiveVsFive), { status: 'available', mode: null });
  assert.deepEqual(classifyMatch({ playerCount: 10 }), { status: 'expired', mode: null });
  assert.deepEqual(classifyMatch({ demoUrl: 'http://x', playerCount: 4 }), { status: 'skipped', mode: 'wingman' });
  assert.deepEqual(classifyMatch({ demoUrl: 'http://x', playerCount: 0 }), { status: 'available', mode: null });
  assert.deepEqual(RANK_TYPE_MODES, { 11: 'premier', 12: 'competitive', 7: 'wingman' });
});

test('valve status: mode from the linked demo', async () => {
  const cases: [string, any, string | null, boolean | undefined, string?][] = [
    ['a', { status: 'ready', rankType: 11, map: 'de_anubis' }, 'premier', undefined, 'de_anubis'],
    ['b', { status: 'ready', rankType: 12 }, 'competitive', undefined],
    ['c', { status: 'ready', rankType: 7 }, 'wingman', undefined],
    ['d', { status: 'ready', rankType: 99 }, null, undefined],
    ['e', { status: 'ready' }, null, undefined],
    ['f', { status: 'ready', rankType: 11, source: 'upload' }, 'premier', undefined],
    ['g1', { status: 'queued', rankType: 11 }, null, true],
    ['g2', { status: 'parsing', rankType: 11 }, null, true],
    ['h', { status: 'error', rankType: 11 }, null, undefined],
  ];
  const store = await signedInStore();
  const db = await testDb();
  const demos = fakeDemos();
  const valve = new TestValve(store, undefined, demos);
  for (const [name, meta, mode, parsing, map] of cases) {
    await store.clear({ steamId: ME, name: 'Me', signedInAt: '2026-12-21T00:00:00.000Z' });
    demos.metas = { d: meta };
    await store.update((s) => {
      s.matches[CODE] = valveMatch(CODE, { status: 'added', demoId: 'd' });
    });
    const before = await rawRow(db);
    const view = (await valve.status()).matches[0];
    assert.equal(view.mode, mode, name);
    assert.equal(view.parsing, parsing, name);
    assert.equal(view.map, map, name);
    assert.deepEqual(await rawRow(db), before, `${name}: the Steam state row is unchanged`);
  }

  // (i) the demo is gone
  await store.clear({ steamId: ME, name: 'Me', signedInAt: '2026-12-21T00:00:00.000Z' });
  demos.metas = {};
  await store.update((s) => {
    s.matches[CODE] = valveMatch(CODE, { status: 'added', demoId: 'd' });
  });
  const gone = (await valve.status()).matches[0];
  assert.deepEqual([gone.status, gone.mode, gone.map], ['skipped', null, undefined]);

  // (j) a skipped Wingman match keeps its stored mode
  await store.clear({ steamId: ME, name: 'Me', signedInAt: '2026-12-21T00:00:00.000Z' });
  await store.update((s) => {
    s.matches[CODE] = valveMatch(CODE, { status: 'skipped', mode: 'wingman' });
  });
  assert.equal((await valve.status()).matches[0].mode, 'wingman');
});

test('valve config: refuses a missing key and badly formatted codes without asking Steam', async (t) => {
  setApiKey(t);
  const valve = new TestValve(await signedInStore());
  await assert.rejects(valve.saveConfig(AUTH_CODE, CODE), { status: 400, message: /STEAM_API_KEY/ });

  process.env.STEAM_API_KEY = 'KEY123456';
  await assert.rejects(valve.saveConfig('abc', CODE), { status: 400, message: /^Match-history code/ });
  await assert.rejects(valve.saveConfig(AUTH_CODE, 'CSGO-123'), { status: 400, message: /^Share code/ });
  await assert.rejects(valve.saveConfig([AUTH_CODE] as any, CODE), { status: 400, message: /^Match-history code/ });
  await assert.rejects(valve.saveConfig(AUTH_CODE, [CODE] as any), { status: 400, message: /^Share code/ });
  assert.deepEqual(valve.calls, []);
});

for (const [answer, status, message] of [
  [{ kind: 'badAuthCode' }, 400, 'Steam rejected the match-history code'],
  [{ kind: 'badShareCode' }, 400, "That share code doesn't belong to your account or is invalid"],
  [{ kind: 'unavailable' }, 502, 'Steam is not reachable, try again later'],
] as [NextShareCode, number, string][])
  test(`valve config: ${answer.kind} gives ${status} and stores nothing`, async (t) => {
    setApiKey(t, 'KEY123456');
    const store = await signedInStore();
    const before = structuredClone(store.get());
    await assert.rejects(new TestValve(store, () => answer).saveConfig(AUTH_CODE, CODE), { status, message });
    assert.deepEqual(store.get(), before);
  });

test('valve config: stores the codes and the first match, and keeps a match that is already known', async (t) => {
  setApiKey(t, 'KEY123456');
  const store = await signedInStore();
  await store.update((s) => {
    s.lastError = 'Re-enter your match-history code';
  });
  const valve = new TestValve(store);

  const status = await valve.saveConfig(AUTH_CODE, CODE);
  assert.deepEqual(valve.calls, [['KEY123456', ME, AUTH_CODE, CODE]]);
  assert.deepEqual(store.get().fetch, { authCode: AUTH_CODE, latestShareCode: CODE });
  const { foundAt, ...found } = store.get().matches[CODE];
  assert.deepEqual(found, { shareCode: CODE, matchId: '3230642215713767580', status: 'pending' });
  assert.ok(Date.now() - Date.parse(foundAt) < 10_000);
  assert.equal(store.get().lastError, null);
  assert.equal(status.setup.matchHistory, true);

  await store.update((s) => {
    s.matches[CODE].status = 'expired';
  });
  await valve.saveConfig(AUTH_CODE, CODE);
  assert.equal(store.get().matches[CODE].status, 'expired');
});

test('valve config: 409 while a check is running', async (t) => {
  setApiKey(t, 'KEY123456');
  const valve = new TestValve(await signedInStore());
  (valve as any).checking = true;
  await assert.rejects(valve.saveConfig(AUTH_CODE, CODE), { status: 409, message: 'A check is running' });
  assert.deepEqual(valve.calls, []);
});

test('valve config: 409 and nothing stored when the account changes during the call to Steam', async (t) => {
  setApiKey(t, 'KEY123456');
  const store = await signedInStore();
  let release!: (answer: NextShareCode) => void;
  const valve = new TestValve(store, () => new Promise((resolve) => (release = resolve)));
  const saving = valve.saveConfig(AUTH_CODE, CODE);
  valve.reset();
  release({ kind: 'none' });
  await assert.rejects(saving, { status: 409, message: 'Your account changed, try again' });
  assert.deepEqual(store.get().fetch, { authCode: null, latestShareCode: null });
  assert.deepEqual(store.get().matches, {});
});

/** A LoginSession whose events the test emits. */
class FakeSession extends EventEmitter {
  loginTimeout = 0;
  refreshToken = '';
  steamID = { getSteamID64: () => '' };
  cancels = 0;
  constructor(private started: Promise<void>) {
    super();
  }
  async startWithQR() {
    await this.started;
    return { actionRequired: true, qrChallengeUrl: 'https://s.team/q/1/TEST' };
  }
  cancelLoginAttempt() {
    this.cancels++;
    return true;
  }
  approveAs(steamId: string, refreshToken: string) {
    this.steamID = { getSteamID64: () => steamId };
    this.refreshToken = refreshToken;
    this.emit('authenticated');
  }
}

class TestQr extends QrLoginService {
  sessions: FakeSession[] = [];
  /** Holds startWithQR() of the next session open. */
  started = Promise.resolve();
  protected createSession(): any {
    const session = new FakeSession(this.started);
    this.sessions.push(session);
    return session;
  }
}

/** Services for ME with one QR login. "OTHER signs in" is `switchAccount()`. */
async function withQr(answer?: () => NextShareCode | Promise<NextShareCode>) {
  const store = await signedInStore();
  const db = await testDb();
  const qr = new TestQr(store);
  const demos = fakeDemos();
  const valve = new TestValve(store, answer, demos, qr);
  const auth = new AuthService(store, await SettingsService.open(db), demos, valve, qr);
  const switchAccount = async () => {
    const identity = { steamId: OTHER, name: 'Other', signedInAt: '2026-12-21T00:00:00.000Z' };
    await store.update(() => ({ ...emptyState(), identity }));
    valve.reset();
    qr.cancel();
  };
  return { db, store, qr, valve, demos, auth, switchAccount };
}

/** Services for ME with a complete setup and CODE as a pending match. */
async function readyToCheck(t: TestContext, answer?: () => NextShareCode | Promise<NextShareCode>) {
  setApiKey(t, 'KEY123456');
  const setup = await withQr(answer);
  await completeSetup(setup.store, 'tok-secret-xyz');
  await setup.store.update((s) => {
    s.matches[CODE] = valveMatch(CODE, {});
  });
  return setup;
}

async function completeSetup(store: SteamStore, refreshToken: string) {
  return await store.update((s) => {
    s.fetch = { authCode: AUTH_CODE, latestShareCode: CODE };
    s.gc = { refreshToken, connectedAt: '2026-12-01T00:00:00Z', logonId: 7 };
  });
}

/** Gives these answers one after the other, then `none`. */
function answers(...list: (NextShareCode | Promise<NextShareCode>)[]) {
  return () => list.shift() ?? ({ kind: 'none' } as const);
}

/** A promise that the test settles. */
function held<T>() {
  let release!: (value: T) => void;
  let fail!: (error: Error) => void;
  const promise = new Promise<T>((resolve, reject) => {
    release = resolve;
    fail = reject;
  });
  return { promise, release, fail };
}

const checkSignal = (valve: ValveService): AbortSignal => (valve as any).checkAbort.signal;

test('valve config: a check that starts during the call to Steam wins', async (t) => {
  const save = held<NextShareCode>();
  const { store, valve } = await readyToCheck(t, answers(save.promise, { kind: 'next', code: CODE_3 }));
  const session = held<void>();
  valve.session = () => session.promise;

  const saving = valve.saveConfig(AUTH_CODE, CODE_2);
  assert.equal((await valve.startCheck()).started, true);
  await flush();
  assert.equal(valve.sessions.length, 1);
  save.release({ kind: 'none' });
  await assert.rejects(saving, { status: 409, message: 'A check is running' });
  assert.equal(store.get().fetch.latestShareCode, CODE_3);
  assert.deepEqual(Object.keys(store.get().matches), [CODE, CODE_3]);

  session.release();
  await flush();
  await valve.saveConfig(AUTH_CODE, CODE_2);
  assert.equal(store.get().fetch.latestShareCode, CODE_2);
  assert.deepEqual(Object.keys(store.get().matches), [CODE, CODE_3, CODE_2]);
});

test('valve check: needs a complete setup', async (t) => {
  const { store, valve } = await readyToCheck(t);
  const complete = structuredClone(store.get());
  const refused = () => assert.rejects(valve.startCheck(), { status: 400, message: 'Finish setup first' });
  for (const remove of [
    async () => void (await store.update((s) => { s.fetch.authCode = null; })),
    async () => void (await store.update((s) => { s.fetch.latestShareCode = null; })),
    async () => void (await store.update((s) => { s.gc = null; })),
    async () => void delete process.env.STEAM_API_KEY,
  ]) {
    await store.update((s) => Object.assign(s, structuredClone(complete)));
    await remove();
    await refused();
  }
  assert.equal((await valve.status()).checking, false);
  assert.deepEqual(valve.calls, []);
});

test('valve check: walks the share codes, then opens one session', async (t) => {
  const { store, valve } = await readyToCheck(t, answers({ kind: 'next', code: CODE_2 }, { kind: 'next', code: CODE_3 }));
  await store.update((s) => {
    s.lastError = 'Steam is not reachable, try again later';
  });
  const { started, status } = await valve.startCheck();
  assert.equal(started, true);
  assert.equal(status.checking, true);
  const signal = checkSignal(valve);
  await flush();

  assert.deepEqual(valve.calls, [CODE, CODE_2, CODE_3].map((known) => ['KEY123456', ME, AUTH_CODE, known]));
  const { fetch, matches, lastCheckAt, lastError } = store.get();
  assert.deepEqual(Object.keys(matches), [CODE, CODE_2, CODE_3]);
  assert.equal(matches[CODE_2].status, 'pending');
  assert.match(matches[CODE_2].matchId, /^\d+$/);
  assert.equal(fetch.latestShareCode, CODE_3);
  assert.ok(Date.now() - Date.parse(lastCheckAt!) < 10_000);
  assert.equal(lastError, null);
  assert.deepEqual(valve.sessions, [{ refreshToken: 'tok-secret-xyz', logonId: 7, signal }]);
  assert.equal((await valve.status()).checking, false);
});

test('valve check: keeps a match that is already known and opens no session without a pending one', async (t) => {
  const { store, valve } = await readyToCheck(t, answers({ kind: 'next', code: CODE_2 }));
  const known = valveMatch(CODE_2, { status: 'expired' });
  await store.update((s) => {
    s.matches = { [CODE_2]: known };
  });
  await valve.startCheck();
  await flush();
  assert.deepEqual(store.get().matches, { [CODE_2]: known });
  assert.ok(store.get().lastCheckAt);
  assert.equal(valve.sessions.length, 0);
});

test('valve check: stops after 3 minutes', async (t) => {
  const call = held<NextShareCode>();
  const { store, valve } = await readyToCheck(t, answers(call.promise));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await valve.startCheck();
  t.mock.timers.tick(3 * 60_000 - 1);
  assert.equal(checkSignal(valve).aborted, false);
  t.mock.timers.tick(1);
  assert.equal(checkSignal(valve).aborted, true);
  call.release({ kind: 'next', code: CODE_2 });
  await flush();
  assert.equal(valve.calls.length, 1);
  assert.equal((await valve.status()).checking, false);
  assert.equal(store.get().lastError, 'Cancelled');
  assert.equal(store.get().lastCheckAt, null);
});

test('valve check: only one runs at a time', async (t) => {
  const { valve } = await readyToCheck(t);
  const session = held<void>();
  valve.session = () => session.promise;
  assert.equal((await valve.startCheck()).started, true);
  await flush();
  const second = await valve.startCheck();
  assert.equal(second.started, false);
  assert.equal(second.status.checking, true);
  await flush();
  assert.equal(valve.sessions.length, 1);
  session.release();
  await flush();
  assert.equal((await valve.status()).checking, false);
});

for (const [answer, lastError, fetch] of [
  [{ kind: 'badAuthCode' }, 'Re-enter your match-history code', { authCode: null, latestShareCode: CODE }],
  [{ kind: 'badShareCode' }, 'Steam rejected the saved share code. Re-enter it.', { authCode: AUTH_CODE, latestShareCode: null }],
  [{ kind: 'unavailable' }, 'Steam is not reachable, try again later', { authCode: AUTH_CODE, latestShareCode: CODE }],
] as [NextShareCode, string, object][])
  test(`valve check: ${answer.kind} ends the check without a session`, async (t) => {
    const { store, valve } = await readyToCheck(t, answers(answer));
    await valve.startCheck();
    await flush();
    assert.deepEqual(store.get().fetch, fetch);
    assert.equal(store.get().lastError, lastError);
    assert.equal(store.get().lastCheckAt, null);
    assert.equal((await valve.status()).setup.matchHistory, answer.kind === 'unavailable');
    assert.equal((await valve.status()).checking, false);
    assert.equal(valve.sessions.length, 0);
  });

const GAME = {
  matchtime: 1765000000,
  roundstatsall: [
    {},
    { map: 'http://replay185.valve.net/730/M1.dem.bz2', reservation: { account_ids: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], game_type: 999 } },
  ],
};

/** Lets the pause between two match requests pass. Needs mocked timers. */
async function passGap(t: TestContext) {
  t.mock.timers.tick(1000);
  await flush();
}

test('valve check: resolves pending matches one by one, and one without an answer stays pending', async (t) => {
  const { store, valve } = await readyToCheck(t, answers({ kind: 'next', code: CODE_2 }, { kind: 'next', code: CODE_3 }));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const requested: string[] = [];
  valve.session = (fn) =>
    fn(async (shareCode) => {
      requested.push(shareCode);
      if (shareCode === CODE_2) throw new GcTimeoutError('CS2 servers did not answer, try again later');
      return shareCode === CODE ? GAME : { matchtime: 1765100000, roundstatsall: [] };
    });
  await valve.startCheck();
  await flush();
  assert.equal(store.get().matches[CODE].status, 'available'); // saved before the next request
  t.mock.timers.tick(999);
  await flush();
  assert.deepEqual(requested, [CODE]);
  t.mock.timers.tick(1);
  await flush();
  assert.deepEqual(requested, [CODE, CODE_2]);
  await passGap(t);
  assert.deepEqual(requested, [CODE, CODE_2, CODE_3]);

  const { matches, lastError, lastCheckAt } = store.get();
  const { status, playedAt, playerCount, gameType, demoUrl } = matches[CODE];
  assert.deepEqual(
    { status, playedAt, playerCount, gameType, demoUrl },
    { status: 'available', playedAt: new Date(1765000000000).toISOString(), playerCount: 10, gameType: 999, demoUrl: GAME.roundstatsall[1].map },
  );
  assert.equal(matches[CODE_2].status, 'pending');
  assert.equal(matches[CODE_3].status, 'expired');
  assert.equal(matches[CODE_3].playedAt, new Date(1765100000000).toISOString());
  assert.equal(lastError, null);
  assert.ok(lastCheckAt);
  assert.equal(valve.finished, 1);
  assert.equal((await valve.status()).checking, false);

  // The GC alone never gives a mode before the download.
  assert.equal(matches[CODE].mode, undefined);
  assert.deepEqual(matches[CODE].rankTypes, []);
  assert.equal((await valve.status()).matches.find((m) => m.shareCode === CODE)!.mode, null);
});

for (const [name, rankings, stored, tail] of [
  ['missing', undefined, [], 'none'],
  ['empty', [], [], 'none'],
  ['no usable ids', [{ rank_type_id: null }, { rank_type_id: 0 }, {}], [], 'none'],
  ['ten of 11', Array.from({ length: 10 }, () => ({ rank_type_id: 11 })), [11], '11'],
  ['12, 11, 11', [{ rank_type_id: 12 }, { rank_type_id: 11 }, { rank_type_id: 11 }], [11, 12], '11,12'],
] as [string, any[] | undefined, number[], string][])
  test(`valve check: GC rankTypes ${name} are stored and logged (TS-85)`, async (t) => {
    const log = t.mock.method(console, 'log', () => {});
    const { store, valve } = await readyToCheck(t);
    const [first, last] = GAME.roundstatsall;
    valve.session = (fn) => fn(async () => ({ ...GAME, roundstatsall: [first, { ...last, reservation: { ...last.reservation, rankings } }] }));
    await valve.startCheck();
    await flush();
    const m = store.get().matches[CODE];
    assert.equal(m.status, 'available');
    assert.equal(m.mode, undefined);
    assert.deepEqual(m.rankTypes, stored);
    assert.equal((await valve.status()).matches[0].mode, null);
    const line = log.mock.calls.map((c) => c.arguments.join(' ')).find((l) => l.startsWith('[valve] match'))!;
    assert.equal(line, `[valve] match ${m.matchId} gameType 999 players 10 rankTypes ${tail}`);
  });

test('valve check: a Wingman match is skipped', async (t) => {
  const { store, valve } = await readyToCheck(t);
  valve.session = (fn) => fn(async () => ({ roundstatsall: [{ map: 'http://x', reservation: { account_ids: [1, 2, 3, 4] } }] }));
  await valve.startCheck();
  await flush();
  assert.equal(store.get().matches[CODE].status, 'skipped');
  assert.equal(store.get().matches[CODE].mode, 'wingman');
  assert.equal(store.get().matches[CODE].playedAt, undefined);
});

test('valve check: CS2 starting between two requests keeps the first result and ends the check', async (t) => {
  const { store, valve } = await readyToCheck(t, answers({ kind: 'next', code: CODE_2 }, { kind: 'next', code: CODE_3 }));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const requested: string[] = [];
  valve.session = (fn) =>
    fn(async (shareCode) => {
      requested.push(shareCode);
      if (shareCode === CODE_2) throw new CsRunningError();
      return GAME;
    });
  await valve.startCheck();
  await flush();
  await passGap(t);
  await passGap(t);
  assert.deepEqual(requested, [CODE, CODE_2]);
  assert.deepEqual(Object.values(store.get().matches).map((m) => m.status), ['available', 'pending', 'pending']);
  assert.match(store.get().lastError!, /^CS2 is running/);
});

test('valve check: the 3-minute limit also stops the match requests', async (t) => {
  const { store, valve } = await readyToCheck(t, answers({ kind: 'next', code: CODE_2 }));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(console, 'warn', () => {});
  const requested: string[] = [];
  valve.session = (fn) =>
    fn(async (shareCode) => {
      requested.push(shareCode);
      return GAME;
    });
  await valve.startCheck();
  await flush();
  t.mock.timers.tick(3 * 60_000);
  await flush();
  assert.deepEqual(requested, [CODE]);
  assert.equal(store.get().matches[CODE_2].status, 'pending');
  assert.equal(store.get().lastError, 'Cancelled');
  assert.equal((await valve.status()).checking, false);
});

for (const [title, error, lastError, connected, warnings] of [
  ['CS2 running', new CsRunningError(), 'CS2 is running on your account. Close it and try again.', true, []],
  ['a refused token', new TokenError(), 'Reconnect your Steam account', false, []],
  ['any other error', new Error('boom tok-secret-xyz'), 'boom ***', true, [['[valve] check failed:', 'boom ***']]],
] as [string, Error, string, boolean, string[][]][])
  test(`valve check: ${title} ends the check with a message`, async (t) => {
    const { store, valve } = await readyToCheck(t);
    const { gc } = structuredClone(store.get());
    const warn = t.mock.method(console, 'warn', () => {});
    valve.session = async () => {
      throw error;
    };
    await valve.startCheck();
    await flush();
    assert.equal(store.get().lastError, lastError);
    assert.deepEqual(store.get().gc, connected ? gc : null);
    assert.equal((await valve.status()).setup.account, connected);
    assert.equal(store.get().matches[CODE].status, 'pending');
    assert.equal((await valve.status()).checking, false);
    assert.deepEqual(warn.mock.calls.map((c) => c.arguments), warnings);
  });

test('valve check: never writes the token', async (t) => {
  const { db, store, valve } = await readyToCheck(t);
  const gc = { refreshToken: 'tok-secret-xyz', connectedAt: '2026-12-01T00:00:00Z', logonId: 7 };
  valve.session = (fn) => fn(async () => GAME);
  await valve.startCheck();
  await flush();
  assert.equal(store.get().matches[CODE].status, 'available');
  assert.deepEqual(store.get().gc, gc);
  const row = (await rawRow(db))!;
  assert.equal(row.state.gc?.logonId, gc.logonId);
  assert.ok(row.refreshTokenEnc?.startsWith('v1:'));
  assert.deepEqual(Object.keys(valve.sessions[0]).sort(), ['logonId', 'refreshToken', 'signal']);
});

/** Waits until a flow that was open has ended. The database write takes real time. */
async function ended(qr: QrLoginService, flowId: string) {
  for (let i = 0; i < 2000 && (qr.get(flowId).state === 'waiting' || qr.get(flowId).state === 'scanned'); i++)
    await new Promise((resolve) => setImmediate(resolve));
}

test('qr: needs the acknowledgement', async () => {
  const { qr } = await withQr();
  await assert.rejects(qr.start(false), { status: 400, message: 'Acknowledge the warning first' });
  assert.equal(qr.sessions.length, 0);
});

test('qr: connect without a key is refused [TS-40]', async (t) => {
  const { qr } = await withQr();
  setSecretKey(t, '');
  await assert.rejects(qr.start(true), {
    status: 400,
    message: 'Add a valid STEAM_SECRET_KEY to backend/.env and restart the backend (see README.md)',
  });
  assert.equal(qr.sessions.length, 0);
});

test('qr: waiting, scanned, then approved by the signed-in account [TS-41]', async () => {
  const { db, store, qr, valve } = await withQr();
  const { flowId, state, qrUrl, expiresAt } = await qr.start(true);
  assert.equal(state, 'waiting');
  assert.equal(qrUrl, 'https://s.team/q/1/TEST');
  assert.ok(Math.abs(Date.parse(expiresAt!) - Date.now() - 120_000) < 5_000);
  assert.equal(qr.sessions[0].loginTimeout, 120_000);
  assert.equal((await valve.status()).connectPending, true);

  qr.sessions[0].emit('remoteInteraction');
  assert.equal(qr.get(flowId).state, 'scanned');
  assert.equal(qr.get(flowId).qrUrl, qrUrl);

  qr.sessions[0].approveAs(ME, 'tok-qr');
  await ended(qr, flowId);
  assert.deepEqual(qr.get(flowId), { flowId, state: 'approved', qrUrl: undefined, expiresAt: undefined, error: undefined });
  const gc = store.get().gc!;
  assert.equal(gc.refreshToken, 'tok-qr');
  assert.ok(Number.isInteger(gc.logonId) && gc.logonId >= 1 && gc.logonId < 2 ** 32);
  assert.equal((await valve.status()).connectPending, false);
  assert.equal(qr.cancel(flowId)!.state, 'approved');
  const row = (await rawRow(db))!;
  assert.ok(row.refreshTokenEnc?.startsWith('v1:'));
  assert.ok(!JSON.stringify(row).includes('tok-qr'));
});

test('qr: a key that became invalid fails the approval [TS-42]', async (t) => {
  const { db, store, qr } = await withQr();
  const { flowId } = await qr.start(true);
  setSecretKey(t, '');
  qr.sessions[0].approveAs(ME, 'tok-nokey');
  await ended(qr, flowId);
  await flush();
  const status = qr.get(flowId);
  assert.equal(status.state, 'failed');
  assert.match(status.error!, /STEAM_SECRET_KEY/);
  assert.equal(store.get().gc, null);
  const row = (await rawRow(db))!;
  assert.equal(row.state.gc, null);
  assert.equal(row.refreshTokenEnc, null);
});

test('qr: a database failure at approval fails the login [TS-43]', async (t) => {
  const { db, store, qr } = await withQr();
  const { flowId } = await qr.start(true);
  failWrites(t, db, 1);
  qr.sessions[0].approveAs(ME, 'tok-dbfail');
  await ended(qr, flowId);
  const status = qr.get(flowId);
  assert.equal(status.state, 'failed');
  assert.equal(status.error, 'Could not save the login, try again');
  assert.equal(store.get().gc, null);
  assert.equal((await rawRow(db))!.refreshTokenEnc, null);
});

test('qr: rejects another account', async () => {
  const { store, qr } = await withQr();
  const { flowId } = await qr.start(true);
  qr.sessions[0].approveAs(OTHER, 'tok-other');
  await flush();
  const status = qr.get(flowId);
  assert.equal(status.state, 'rejected');
  assert.equal(status.error, 'This is not the account you signed in with');
  assert.equal(status.qrUrl, undefined);
  assert.equal(store.get().gc, null);
});

test('qr: a timeout expires the code', async () => {
  const { qr } = await withQr();
  const { flowId } = await qr.start(true);
  qr.sessions[0].emit('timeout');
  assert.equal(qr.get(flowId).state, 'expired');
  assert.equal(qr.get(flowId).qrUrl, undefined);
});

test('qr: an error while waiting or starting fails the login, without secrets in the message', async (t) => {
  setApiKey(t, 'KEY123456');
  const { qr } = await withQr();
  const { flowId } = await qr.start(true);
  qr.sessions[0].emit('error', new Error('AccessDenied KEY123456'));
  assert.equal(qr.get(flowId).state, 'failed');
  assert.equal(qr.get(flowId).error, 'AccessDenied ***');

  qr.started = Promise.reject(new Error('Steam is down KEY123456'));
  const status = await qr.start(true);
  assert.equal(status.state, 'failed');
  assert.equal(status.error, 'Steam is down ***');
  assert.equal(qr.pending(), false);
});

test('qr: cancel ends the login, and an unknown id gives 404', async () => {
  const { qr } = await withQr();
  assert.throws(() => qr.get('nope'), { status: 404 });
  const { flowId } = await qr.start(true);
  assert.throws(() => qr.get('nope'), { status: 404 });
  assert.throws(() => qr.cancel('nope'), { status: 404 });
  assert.equal(qr.get(flowId).state, 'waiting');
  const status = qr.cancel(flowId)!;
  assert.equal(status.state, 'cancelled');
  assert.equal(status.qrUrl, undefined);
  assert.equal(qr.sessions[0].cancels, 1);
});

test('qr: a second login cancels the first', async () => {
  const { store, qr } = await withQr();
  const first = await qr.start(true);
  const second = await qr.start(true);
  assert.equal(qr.sessions[0].cancels, 1);
  assert.throws(() => qr.get(first.flowId), { status: 404 });
  qr.sessions[0].approveAs(ME, 'tok-late');
  await flush();
  assert.equal(store.get().gc, null);
  assert.equal(qr.get(second.flowId).state, 'waiting');
});

test('qr: a login that hangs is cancelled after 5 minutes', async (t) => {
  const { qr } = await withQr();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { flowId } = await qr.start(true);
  t.mock.timers.tick(5 * 60_000 - 1);
  assert.equal(qr.get(flowId).state, 'waiting');
  t.mock.timers.tick(1);
  assert.equal(qr.get(flowId).state, 'cancelled');
  assert.equal(qr.sessions[0].cancels, 1);
});

for (const [name, late] of [['the old', ME], ['the new', OTHER]])
  test(`valve switch: a pending QR login is cancelled, and a late approval by ${name} account is ignored`, async () => {
    const { store, qr, switchAccount } = await withQr();
    const { flowId } = await qr.start(true);
    await switchAccount();
    assert.equal(qr.sessions[0].cancels, 1);
    qr.sessions[0].approveAs(late, 'tok-late');
    assert.equal(store.get().gc, null);
    assert.equal(qr.get(flowId).state, 'cancelled');
  });

test('valve switch: a QR login that is cancelled while it starts stays cancelled', async () => {
  const { store, qr, switchAccount } = await withQr();
  let release!: () => void;
  qr.started = new Promise((resolve) => (release = resolve));
  const starting = qr.start(true);
  await switchAccount();
  release();
  const status = await starting;
  assert.equal(status.state, 'cancelled');
  assert.equal(status.qrUrl, undefined);
  assert.equal(qr.sessions[0].cancels, 2); // again after the start, because the real session drops the first one
  qr.sessions[0].approveAs(OTHER, 'tok-late');
  assert.equal(store.get().gc, null);
});

test('valve switch: a cancel that throws does not stop a sign-out', async () => {
  const { store, qr, auth } = await withQr();
  const { flowId } = await qr.start(true);
  qr.sessions[0].cancelLoginAttempt = () => {
    throw new Error('closed');
  };
  const expected = structuredClone(store.get());
  signedOut(expected);
  await auth.logout();
  assert.equal(expected.listOwner, ME);
  assert.deepEqual(store.get(), expected);
  assert.equal(qr.get(flowId).state, 'cancelled');
});

for (const late of [{ kind: 'next', code: CODE_2 }, { kind: 'badAuthCode' }, { kind: 'none' }] as NextShareCode[])
  test(`valve switch: a check that gets ${late.kind} after the switch writes nothing`, async (t) => {
    const old = held<NextShareCode>();
    const current = held<NextShareCode>();
    const { store, valve, switchAccount } = await readyToCheck(t, answers(old.promise, current.promise));
    await valve.startCheck();
    const signal = checkSignal(valve);
    await switchAccount();
    assert.equal(signal.aborted, true);
    assert.equal((await valve.status()).checking, false);

    await completeSetup(store, 'tok-other');
    assert.equal((await valve.startCheck()).started, true);
    const before = structuredClone(store.get());
    old.release(late);
    await flush();
    assert.deepEqual(store.get(), before);
    assert.deepEqual(before.matches, {});
    assert.equal(before.lastCheckAt, null);
    assert.equal(before.lastError, null);
    assert.equal((await valve.status()).checking, true);
    assert.equal(checkSignal(valve).aborted, false);

    current.release({ kind: 'none' });
    await flush();
    assert.equal((await valve.status()).checking, false);
    assert.ok(store.get().lastCheckAt);
  });

test('valve switch: a session that fails after the switch stores no error', async (t) => {
  const { store, valve, switchAccount } = await readyToCheck(t);
  const session = held<void>();
  valve.session = () => session.promise;
  await valve.startCheck();
  await flush();
  assert.equal(valve.sessions.length, 1);
  await switchAccount();
  const before = structuredClone(store.get());
  session.fail(new Error('Cancelled'));
  await flush();
  assert.deepEqual(store.get(), before);
});

for (const late of ['a match', 'a token error'])
  test(`valve switch: a match request that gets ${late} after the switch writes nothing`, async (t) => {
    const { store, valve, switchAccount } = await readyToCheck(t);
    const request = held<any>();
    valve.session = (fn) => fn(() => request.promise);
    await valve.startCheck();
    await flush();
    await switchAccount();
    await completeSetup(store, 'tok-other');
    await store.update((s) => { s.matches[CODE] = valveMatch(CODE, {}); }); // the other account can have the same match
    const before = structuredClone(store.get());
    if (late === 'a match') request.release(GAME);
    else request.fail(new TokenError());
    await flush();
    assert.equal(valve.finished, 1);
    assert.deepEqual(store.get(), before);
    assert.equal(before.gc!.refreshToken, 'tok-other');
  });

test('valve switch: a switch between two match requests stops the rest', async (t) => {
  const { store, valve, switchAccount } = await readyToCheck(t, answers({ kind: 'next', code: CODE_2 }));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const requested: string[] = [];
  valve.session = (fn) =>
    fn(async (shareCode) => {
      requested.push(shareCode);
      return GAME;
    });
  await valve.startCheck();
  await flush();
  await switchAccount();
  const before = structuredClone(store.get());
  await passGap(t);
  assert.deepEqual(requested, [CODE]);
  assert.equal(valve.finished, 1);
  assert.deepEqual(store.get(), before);
});

for (const change of ['switch', 'sign-out'])
  test(`valve switch: codes that are being saved are dropped after a ${change}`, async (t) => {
    setApiKey(t, 'KEY123456');
    const call = held<NextShareCode>();
    const { store, valve, auth, switchAccount } = await withQr(answers(call.promise));
    const saving = valve.saveConfig(AUTH_CODE, CODE);
    if (change === 'switch') await switchAccount();
    else await auth.logout();
    call.release({ kind: 'none' });
    await assert.rejects(saving, { status: 409, message: 'Your account changed, try again' });
    assert.deepEqual(store.get().fetch, { authCode: null, latestShareCode: null });
    assert.deepEqual(store.get().matches, {});
    assert.equal(store.get().matches[CODE], undefined);
  });

test('valve switch: a check goes on when the same account signs in again', async (t) => {
  const call = held<NextShareCode>();
  const { store, valve, auth } = await readyToCheck(t, answers(call.promise));
  t.mock.method(require('../src/steam/openid'), 'verifyAssertion', async () => ME);
  t.mock.method(require('../src/steam/steam-web-api'), 'playerName', async () => 'New name');
  await valve.startCheck();
  const state = new URL(new URL(auth.loginUrl()).searchParams.get('openid.return_to')!).searchParams.get('state');
  assert.equal(await auth.handleReturn(`/api/auth/steam/return?state=${state}`), true);
  assert.equal(store.get().identity!.name, 'New name');
  assert.equal(checkSignal(valve).aborted, false);
  call.release({ kind: 'next', code: CODE_2 });
  await flush();
  assert.ok(store.get().matches[CODE_2]);
  assert.ok(store.get().lastCheckAt);
  assert.equal((await valve.status()).checking, false);
});

test('valve lock: a sign-out or switch that fails leaves a waiting QR login alone', async (t) => {
  const { db, store, qr, auth, switchAccount } = await withQr();
  const { flowId } = await qr.start(true);
  const before = structuredClone(store.get());
  const lock = failWrites(t, db);
  for (const change of [() => auth.logout(), switchAccount]) {
    await assert.rejects(change(), DbError);
    assert.deepEqual(store.get(), before);
    assert.equal(qr.get(flowId).state, 'waiting');
    assert.equal(qr.sessions[0].cancels, 0);
  }

  lock.release();
  await auth.logout();
  assert.equal(qr.get(flowId).state, 'cancelled');
  assert.equal(qr.sessions[0].cancels, 1);
});

test('valve lock: a QR approval that cannot be saved fails the login, and the next one works', async (t) => {
  const { db, store, qr } = await withQr();
  const { flowId } = await qr.start(true);
  const lock = failWrites(t, db);
  qr.sessions[0].approveAs(ME, 'tok-1');
  await ended(qr, flowId);
  assert.equal(qr.get(flowId).state, 'failed');
  assert.equal(qr.get(flowId).error, 'Could not save the login, try again');
  assert.equal(store.get().gc, null);

  lock.release();
  const next = await qr.start(true);
  qr.sessions[1].approveAs(ME, 'tok-2');
  await ended(qr, next.flowId);
  assert.equal(qr.get(next.flowId).state, 'approved');
  assert.equal(store.get().gc?.refreshToken, 'tok-2');
});

test('valve lock: a sign-out or switch that fails leaves a running check alone', async (t) => {
  const first = held<NextShareCode>();
  const second = held<NextShareCode>();
  const { db, store, valve, auth, switchAccount } = await readyToCheck(t, answers(first.promise, second.promise));
  await valve.startCheck();
  const before = structuredClone(store.get());
  const lock = failWrites(t, db);
  for (const change of [() => auth.logout(), switchAccount]) {
    await assert.rejects(change(), DbError);
    assert.deepEqual(store.get(), before);
    assert.equal(checkSignal(valve).aborted, false);
    assert.equal((await valve.status()).checking, true);
  }

  lock.release();
  first.release({ kind: 'none' });
  await flush();
  assert.ok(store.get().lastCheckAt);
  assert.equal((await valve.status()).checking, false);

  await valve.startCheck();
  const lastCheckAt = store.get().lastCheckAt;
  await auth.logout();
  assert.equal(checkSignal(valve).aborted, true);
  assert.equal((await valve.status()).checking, false);
  second.release({ kind: 'next', code: CODE_2 });
  await flush();
  const after = store.get();
  assert.deepEqual(Object.keys(after.matches), [CODE]);
  assert.equal(after.lastCheckAt, lastCheckAt);
  assert.deepEqual([after.fetch, after.gc, after.identity], [{ authCode: null, latestShareCode: null }, null, null]);
  assert.equal(after.listOwner, ME);
});

test('valve lock: a check that cannot save ends, and the next one finds the match', async (t) => {
  const call = held<NextShareCode>();
  const { db, store, valve } = await readyToCheck(t, answers(call.promise, { kind: 'next', code: CODE_2 }));
  const warn = t.mock.method(console, 'warn', () => {});
  await valve.startCheck();
  const lock = failWrites(t, db);
  call.release({ kind: 'next', code: CODE_2 });
  await flush();
  assert.equal((await valve.status()).checking, false);
  assert.equal(store.get().fetch.latestShareCode, CODE);
  assert.equal(store.get().matches[CODE_2], undefined);
  assert.equal(warn.mock.callCount(), 1);

  lock.release();
  await valve.startCheck();
  await flush();
  assert.equal(store.get().fetch.latestShareCode, CODE_2);
  assert.equal(store.get().matches[CODE_2].status, 'pending');
});

test('valve lock: a refused token that cannot be saved ends the check, and the backend keeps running', async (t) => {
  const { db, store, valve } = await readyToCheck(t);
  const session = held<void>();
  valve.session = () => session.promise;
  const warn = t.mock.method(console, 'warn', () => {});
  await valve.startCheck();
  await flush();
  const before = structuredClone(store.get());
  failWrites(t, db);
  session.fail(new TokenError());
  await flush();
  assert.equal((await valve.status()).checking, false);
  assert.deepEqual(store.get(), before);
  assert.deepEqual(warn.mock.calls.map((c) => c.arguments), [['[valve] check failed:', 'Reconnect your Steam account']]);
});

const MATCH_ID = '3230642215713767580';
/** A token shaped like the ones Steam gives out. */
const jwt = (over: object = {}) =>
  'h.' + Buffer.from(JSON.stringify({ iss: 'steam', aud: ['client'], sub: ME, exp: Math.floor(Date.now() / 1000) + 3600, ...over })).toString('base64url') + '.s';

/** Waits until no database write is running and everything that is already due has run. setImmediate is never mocked. */
async function flush() {
  for (let quiet = 0, start = Date.now(); quiet < 5 && Date.now() - start < 5000; ) {
    await new Promise((resolve) => setImmediate(resolve));
    quiet = busy.n === 0 ? quiet + 1 : 0;
  }
}

class FakeUser extends EventEmitter {
  options: any;
  calls: any[][] = [];
  onLogOn = () => {};
  onPlay = () => {};
  logOn(...args: any[]) {
    this.calls.push(['logOn', ...args]);
    this.onLogOn();
  }
  gamesPlayed(...args: any[]) {
    this.calls.push(['gamesPlayed', ...args]);
    if (args[0].length) this.onPlay();
  }
  logOff(...args: any[]) {
    this.calls.push(['logOff', ...args]);
  }
  count(name: string) {
    return this.calls.filter(([n]) => n === name).length;
  }
}

class FakeGc extends EventEmitter {
  requested: string[] = [];
  onRequest = () => {};
  requestGame(shareCode: string) {
    this.requested.push(shareCode);
    this.onRequest();
  }
}

/** A session on fakes that log on and connect at once, unless a test replaces onLogOn or onPlay. */
function gcSetup() {
  const user = new FakeUser();
  const gc = new FakeGc();
  const created = { user: 0, gc: 0 };
  const abort = new AbortController();
  const refreshToken = jwt();
  user.onLogOn = () => user.emit('loggedOn');
  user.onPlay = () => gc.emit('connectedToGC');
  const run = <T>(fn: (requestGame: (shareCode: string) => Promise<any>) => Promise<T>, over: Partial<GcSessionOptions> = {}) =>
    withGcSession(
      {
        refreshToken,
        logonId: 42,
        signal: abort.signal,
        deps: {
          createUser: (options) => {
            created.user++;
            user.options = options;
            return user;
          },
          createGc: () => {
            created.gc++;
            return gc;
          },
        },
        ...over,
        timeouts: { logon: 1000, playing: 20, gc: 1000, game: 1000, ...over.timeouts },
      },
      fn,
    );
  return { user, gc, created, abort, refreshToken, run };
}

const never = () => new Promise<never>(() => {});

test('gc: CS2 running after the logon ends the session without starting a game', async () => {
  const { user, created, refreshToken, run } = gcSetup();
  const listened: string[] = [];
  user.on('newListener', (event) => listened.push(event));
  user.onLogOn = () => {
    user.emit('loggedOn');
    user.emit('playingState', true, 730);
  };
  let ran = false;
  await assert.rejects(run(async () => (ran = true)), CsRunningError);
  assert.equal(ran, false);
  assert.equal(created.gc, 0);
  assert.deepEqual(user.options, { dataDirectory: null, autoRelogin: false, renewRefreshTokens: false });
  assert.deepEqual(user.calls, [['logOn', { refreshToken, logonID: 42 }], ['logOff']]);
  assert.ok(listened.includes('playingState'));
  assert.ok(!listened.includes('debug') && !listened.includes('refreshToken'));
});

test('gc: CS2 starting while waiting for the CS2 servers ends the session', async () => {
  const { user, run } = gcSetup();
  user.onPlay = () => setImmediate(() => user.emit('playingState', true, 730));
  let ran = false;
  await assert.rejects(run(async () => (ran = true)), CsRunningError);
  assert.equal(ran, false);
  assert.deepEqual(user.calls.slice(1), [['gamesPlayed', [730]], ['gamesPlayed', []], ['logOff']]);
});

test('gc: CS2 starting during a request ends the session, that request and later ones', async () => {
  const { user, gc, run } = gcSetup();
  gc.onRequest = () => setImmediate(() => user.emit('playingState', true, 730));
  let request!: (shareCode: string) => Promise<any>;
  let pending!: Promise<any>;
  await assert.rejects(
    run((requestGame) => {
      request = requestGame;
      return (pending = requestGame(CODE));
    }),
    CsRunningError,
  );
  await assert.rejects(pending, CsRunningError);
  await assert.rejects(request(CODE), CsRunningError);
  assert.deepEqual(gc.requested, [CODE]);
  assert.equal(gc.listenerCount('matchList'), 0);
  assert.deepEqual(user.calls.slice(1), [['gamesPlayed', [730]], ['gamesPlayed', []], ['logOff']]);
});

for (const [title, reportsState] of [['playingState(false)', true], ['no playingState', false]] as const) {
  test(`gc: runs the callback and cleans up after ${title}`, async () => {
    const { user, refreshToken, run } = gcSetup();
    user.onLogOn = () => {
      user.emit('loggedOn');
      if (reportsState) user.emit('playingState', false, 0);
    };
    assert.equal(await run(async () => 'result'), 'result');
    assert.deepEqual(user.calls, [
      ['logOn', { refreshToken, logonID: 42 }],
      ['gamesPlayed', [730]],
      ['gamesPlayed', []],
      ['logOff'],
    ]);
  });
}

for (const result of ['InvalidPassword', 'AccessDenied', 'Expired', 'Revoked']) {
  test(`gc: ${result} from Steam is a token error`, async () => {
    const { user, run } = gcSetup();
    const eresult = SteamUser.EResult[result];
    assert.equal(typeof eresult, 'number');
    user.onLogOn = () => user.emit('error', Object.assign(new Error(result), { eresult }));
    await assert.rejects(run(never), TokenError);
    assert.equal(user.count('logOff'), 1);
  });
}

test('gc: another error from Steam is passed on', async () => {
  const { user, run } = gcSetup();
  const error = Object.assign(new Error('RateLimitExceeded'), { eresult: SteamUser.EResult.RateLimitExceeded });
  user.onLogOn = () => user.emit('error', error);
  await assert.rejects(run(never), (e) => e === error);
});

test('gc: a match request without an answer times out', async () => {
  const { gc, run } = gcSetup();
  await assert.rejects(run((requestGame) => requestGame(CODE), { timeouts: { game: 50 } }), GcTimeoutError);
  assert.equal(gc.listenerCount('matchList'), 0);
});

test('gc: a match request resolves with the match that was asked for', async () => {
  const { gc, run } = gcSetup();
  const wanted = { matchid: MATCH_ID, matchtime: 1 };
  gc.onRequest = () => {
    gc.emit('matchList', [{ matchid: '1' }]);
    gc.emit('matchList', [{ matchid: '2' }, wanted]);
  };
  assert.equal(await run((requestGame) => requestGame(CODE)), wanted);
  assert.equal(gc.listenerCount('matchList'), 0);
});

test('gc: a cancel before the logon answer logs off, and late events do no harm', async () => {
  const { user, abort, run } = gcSetup();
  user.onLogOn = () => setImmediate(() => abort.abort());
  await assert.rejects(run(never), { message: 'Cancelled' });
  assert.equal(user.count('logOff'), 1);

  user.emit('error', new Error('late'));
  const logOns = user.count('logOn');
  user.logOn(true);
  assert.equal(user.count('logOn'), logOns);
  user.emit('loggedOn');
  assert.equal(user.count('logOff'), 1); // not inside the event
  await flush();
  assert.equal(user.count('logOff'), 2);
});

test('gc: a token the library cannot use never reaches it', async () => {
  const { created, run } = gcSetup();
  const bad = ['tok', 'a.b.c', jwt({ iss: 'x' }), jwt({ aud: ['web'] }), jwt({ sub: 'abc' }), jwt({ exp: 1 })];
  for (const refreshToken of bad) {
    await assert.rejects(run(never, { refreshToken }), (e: Error) => {
      assert.ok(e instanceof TokenError, refreshToken);
      assert.ok(!e.message.includes(refreshToken));
      return true;
    });
  }
  await assert.rejects(run(never, { signal: AbortSignal.abort() }), { message: 'Cancelled' });
  assert.equal(created.user, 0);
});

test('gc: an error from the CS2 library ends the session, and a later one does no harm', async () => {
  const { user, gc, run } = gcSetup();
  const error = new Error('fatal');
  user.onPlay = () => gc.emit('error', error);
  await assert.rejects(run(never), (e) => e === error);
  assert.equal(user.count('logOff'), 1);
  gc.emit('error', new Error('late'));
});

test('gc: Steam or the CS2 servers not answering times out', async () => {
  const steam = gcSetup();
  steam.user.onLogOn = () => {};
  await assert.rejects(steam.run(never, { timeouts: { logon: 20 } }), (e: Error) => {
    assert.ok(e instanceof GcTimeoutError);
    assert.equal(e.message, 'Steam is not reachable, try again later');
    return true;
  });
  assert.equal(steam.user.count('logOff'), 1);

  const servers = gcSetup();
  servers.user.onPlay = () => {};
  await assert.rejects(servers.run(never, { timeouts: { gc: 20 } }), (e: Error) => {
    assert.ok(e instanceof GcTimeoutError);
    assert.equal(e.message, 'CS2 servers did not answer, try again later');
    return true;
  });
  assert.equal(servers.user.count('logOff'), 1);
});

test('gc: cleanup keeps the listeners of the CS2 library', async () => {
  const { user, gc, run } = gcSetup();
  const onAppQuit = () => {};
  const onError = () => {};
  await run(async () => 'result', {
    deps: {
      createUser: () => user,
      createGc: () => {
        user.on('appQuit', onAppQuit);
        user.on('error', onError);
        return gc;
      },
    },
  });
  assert.deepEqual(user.listeners('appQuit'), [onAppQuit]);
  assert.ok(user.listeners('error').includes(onError));
  assert.equal(user.listenerCount('playingState'), 0);
  assert.equal(user.listenerCount('loggedOn'), 0);
  assert.equal(gc.listenerCount('connectedToGC'), 0);
});

/** The real client with a connection that never answers. Its logon, timers and retry stay the library's own. */
function offlineSteamUser(options: object) {
  const user = new SteamUser(options);
  const seen = { connects: 0 };
  user._send = () => {};
  user._doConnection = async () => {
    seen.connects++;
    user._connection = { end() {} };
    user._sendLogOn();
  };
  return { user, seen };
}

test('gc: the real steam-user class does not log on again after cleanup', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const passRetryTimers = async () => {
    t.mock.timers.tick(5000);
    await flush();
    t.mock.timers.tick(1000);
    await flush();
  };

  // Control: without our cleanup, the library logs on again after logOff().
  const control = offlineSteamUser({ dataDirectory: null, autoRelogin: false, renewRefreshTokens: false });
  control.user.logOn({ refreshToken: jwt(), logonID: 42 });
  await flush();
  control.user.logOff();
  await passRetryTimers();
  assert.equal(control.seen.connects, 2);
  control.user.logOn = () => {};
  control.user.logOff();

  let client!: ReturnType<typeof offlineSteamUser>;
  let retries!: { mock: { callCount(): number } };
  const abort = new AbortController();
  const session = withGcSession(
    {
      refreshToken: jwt(),
      logonId: 42,
      signal: abort.signal,
      deps: {
        createUser: (options) => {
          client = offlineSteamUser(options);
          retries = t.mock.method(client.user, '_enqueueLogonAttempt');
          return client.user;
        },
      },
    },
    never,
  );
  await flush();
  assert.equal(client.seen.connects, 1);
  abort.abort();
  await assert.rejects(session, { message: 'Cancelled' });
  await passRetryTimers();
  assert.equal(retries.mock.callCount(), 1); // the library did try again
  assert.equal(client.seen.connects, 1);
});

/** bzip2 of "hello demo\n", made with: printf 'hello demo\n' | bzip2 | base64 -w0 */
const DEMO_BZ2 = Buffer.from('QlpoOTFBWSZTWa1G16MAAALRAAAQQAAGRqAAIZNMmhDAihRudlXi7kinChIVqNr0YA==', 'base64');

/** A local replay server for one test. Resolves to its base URL. */
async function replayServer(t: TestContext, answer: http.RequestListener): Promise<string> {
  const server = http.createServer(answer);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

test('download: unpacks the demo and reports the progress', async (t) => {
  const url = await replayServer(t, (_req, res) => {
    res.writeHead(200, { 'content-length': DEMO_BZ2.length });
    res.write(DEMO_BZ2.subarray(0, 25));
    setTimeout(() => res.end(DEMO_BZ2.subarray(25)), 50);
  });
  const dest = path.join(DIRS.tmp, 'a.dem');
  t.after(() => fs.rmSync(dest, { force: true }));
  const progress: (number | null)[] = [];
  await downloadDemo(`${url}/ok`, dest, (pct) => progress.push(pct), new AbortController().signal);
  assert.equal(fs.readFileSync(dest, 'utf8'), 'hello demo\n');
  assert.deepEqual(progress, [51, 100]); // 25 of 49 bytes, then the rest
});

test('download: the progress is null when the server does not send the size', async (t) => {
  const url = await replayServer(t, (_req, res) => {
    res.write(DEMO_BZ2);
    res.end();
  });
  const dest = path.join(DIRS.tmp, 'a.dem');
  t.after(() => fs.rmSync(dest, { force: true }));
  const progress: (number | null)[] = [];
  await downloadDemo(`${url}/ok`, dest, (pct) => progress.push(pct), new AbortController().signal);
  assert.equal(fs.readFileSync(dest, 'utf8'), 'hello demo\n');
  assert.deepEqual(progress, [null]);
});

for (const { title, status, body, expected } of [
  { title: 'a deleted replay', status: 404, body: 'gone', expected: NotFoundError },
  { title: 'another HTTP error', status: 503, body: 'busy', expected: { message: 'Replay server answered HTTP 503' } },
  { title: 'a file that is not bzip2', status: 200, body: 'not bzip2 at all', expected: { message: 'Decompression failed' } },
  { title: 'a file that is cut off', status: 200, body: DEMO_BZ2.subarray(0, 30), expected: { message: 'Decompression failed' } },
  { title: 'an empty answer (BUG-10)', status: 200, body: '', expected: { message: 'Decompression failed' } },
]) {
  test(`download: ${title} fails and leaves no file`, async (t) => {
    const url = await replayServer(t, (_req, res) => res.writeHead(status).end(body));
    const dest = path.join(DIRS.tmp, 'b.dem');
    await assert.rejects(downloadDemo(`${url}/match`, dest, () => {}, new AbortController().signal), expected);
    assert.equal(fs.existsSync(dest), false);
  });
}

test('download: an abort stops it and leaves no file', async (t) => {
  const url = await replayServer(t, (_req, res) => {
    res.writeHead(200);
    res.write(DEMO_BZ2.subarray(0, 4));
    const timer = setInterval(() => res.write(Buffer.alloc(16)), 5);
    res.on('close', () => clearInterval(timer));
  });
  const dest = path.join(DIRS.tmp, 'c.dem');
  const abort = new AbortController();
  setTimeout(() => abort.abort(), 50);
  await assert.rejects(downloadDemo(`${url}/slow`, dest, () => {}, abort.signal));
  assert.ok(abort.signal.aborted);
  assert.equal(fs.existsSync(dest), false);
});

const DEMO_ID = 'aaaaaaaaaaaaaaaa';
const PART_1 = path.join(DIRS.tmp, 'valve-101-0.dem.part');
const partFiles = () => fs.readdirSync(DIRS.tmp).filter((f) => f.startsWith('valve-'));

/** Services for ME with CODE and CODE_2 as matches that can be downloaded. `ended(n)` holds the end of the nth download. */
async function readyToDownload() {
  const setup = await withQr();
  await setup.store.update((s) => {
    for (const [shareCode, matchId] of [[CODE, '101'], [CODE_2, '102']])
      s.matches[shareCode] = valveMatch(shareCode, { matchId, status: 'available', playedAt: '2026-12-01T20:00:00.000Z', demoUrl: `http://replay.test/${matchId}.dem.bz2` });
  });
  const transfers = [held<void>(), held<void>(), held<void>()];
  for (const transfer of transfers) transfer.promise.catch(() => {}); // a failure can come before the download that waits for it starts
  setup.valve.transfer = (n) => transfers[n].promise;
  const statusOf = (shareCode: string) => setup.store.get().matches[shareCode].status;
  return { ...setup, transfers, statusOf };
}

test('valve download: one at a time, and each demo is added to the library', async () => {
  const { store, valve, demos, transfers, statusOf } = await readyToDownload();
  const first = await valve.requestDownload(CODE);
  assert.deepEqual(first.download, { shareCode: CODE, pct: 0 });
  assert.equal(first.matches.find((m) => m.shareCode === CODE)!.status, 'queued'); // 'downloading' follows once the write is done
  await valve.requestDownload(CODE_2);
  await flush();
  assert.equal(statusOf(CODE), 'downloading');
  assert.equal(statusOf(CODE_2), 'queued');
  assert.equal(valve.downloads.length, 1);
  assert.equal(valve.downloads[0].url, 'http://replay.test/101.dem.bz2');
  valve.downloads[0].onProgress(42);
  assert.deepEqual((await valve.status()).download, { shareCode: CODE, pct: 42 });
  for (const busy of [CODE, CODE_2]) await assert.rejects(valve.requestDownload(busy), { status: 409 });

  transfers[0].release();
  await flush();
  assert.equal(statusOf(CODE), 'added');
  assert.equal(statusOf(CODE_2), 'downloading');
  assert.deepEqual((await valve.status()).download, { shareCode: CODE_2, pct: 0 });
  transfers[1].release();
  await flush();
  for (const code of [CODE, CODE_2]) {
    assert.equal(statusOf(code), 'added');
    assert.equal(store.get().matches[code].demoId, DEMO_ID);
  }
  assert.equal((await valve.status()).download, null);
  assert.deepEqual(demos.added[0], [PART_1, 'match730_101.dem', { source: 'valve', shareCode: CODE, playedAt: '2026-12-01T20:00:00.000Z' }]);
  assert.equal(demos.added.length, 2);
  assert.deepEqual(partFiles(), []);
});

test('valve download: a replay that is gone expires, another error can be retried', async () => {
  const { store, valve, transfers, statusOf } = await readyToDownload();
  await store.update((s) => {
    s.gc = { refreshToken: 'tok-secret-xyz', connectedAt: 'x', logonId: 7 };
  });
  await valve.requestDownload(CODE);
  await valve.requestDownload(CODE_2);
  transfers[0].fail(new NotFoundError('Replay not found'));
  transfers[1].fail(new Error('socket hang up tok-secret-xyz'));
  await flush();
  assert.equal(statusOf(CODE), 'expired');
  assert.equal(statusOf(CODE_2), 'failed');
  assert.equal(store.get().matches[CODE_2].error, 'socket hang up ***');
  assert.equal((await valve.status()).download, null);
  assert.deepEqual(partFiles(), []);

  valve.transfer = async () => {};
  await valve.requestDownload(CODE_2);
  await flush();
  assert.equal(statusOf(CODE_2), 'added');
  assert.equal(store.get().matches[CODE_2].error, undefined);
});

test('valve download: a demo that cannot be added fails the download and leaves no file', async () => {
  const { store, valve, demos, transfers } = await readyToDownload();
  demos.add = async () => {
    throw new Error('disk full');
  };
  await valve.requestDownload(CODE);
  transfers[0].release();
  await flush();
  assert.equal(store.get().matches[CODE].status, 'failed');
  assert.equal(store.get().matches[CODE].error, 'disk full');
  assert.deepEqual(partFiles(), []);
});

test('valve download: a match without a demo URL fails without a download', async () => {
  const { store, valve } = await readyToDownload();
  await store.update((s) => { delete s.matches[CODE].demoUrl; });
  await valve.requestDownload(CODE);
  await flush();
  assert.equal(store.get().matches[CODE].status, 'failed');
  assert.equal(store.get().matches[CODE].error, 'No demo URL, run Check now again');
  assert.equal(valve.downloads.length, 0);
});

test('valve download: refuses unknown matches and those that cannot be downloaded', async () => {
  const { store, valve, demos } = await readyToDownload();
  await assert.rejects(valve.requestDownload('CSGO-zzzzz-zzzzz-zzzzz-zzzzz-zzzzz'), { status: 404, message: 'Unknown match' });
  await assert.rejects(valve.requestDownload('__proto__'), { status: 404 });
  demos.maps[DEMO_ID] = 'de_mirage';
  for (const status of ['pending', 'added', 'expired', 'skipped'] as const) {
    await store.update((s) => { Object.assign(s.matches[CODE], { status, demoId: DEMO_ID }); });
    await assert.rejects(valve.requestDownload(CODE), { status: 409, message: `This match is ${status}` });
  }
  assert.equal(valve.downloads.length, 0);
});

test('valve download: a demo that is already in the library is linked', async () => {
  const { store, valve, demos, transfers } = await readyToDownload();
  demos.add = async () => {
    demos.maps['1bdc6da8df585b41'] = 'de_inferno';
    return { id: '1bdc6da8df585b41', source: undefined };
  };
  await valve.requestDownload(CODE);
  transfers[0].release();
  await flush();
  assert.equal(store.get().matches[CODE].status, 'added');
  assert.equal(store.get().matches[CODE].demoId, '1bdc6da8df585b41');
});

test('valve startup: interrupted downloads can be started again, and only their files are deleted', async (t) => {
  const { store } = await readyToDownload();
  await store.update((s) => {
    s.matches[CODE].status = 'downloading';
    s.matches[CODE_2].status = 'queued';
    s.matches[CODE_3] = valveMatch(CODE_3, { matchId: '103', status: 'expired' });
  });
  const keep = ['abc123multer', 'valve-notes.txt', 'my-valve-1.part'].map((f) => path.join(DIRS.tmp, f));
  t.after(() => keep.forEach((f) => fs.rmSync(f, { force: true })));
  for (const file of [...keep, path.join(DIRS.tmp, 'valve-111.dem.part')]) fs.writeFileSync(file, 'x');

  const valve = new TestValve(store);
  await flush();
  assert.deepEqual([CODE, CODE_2, CODE_3].map((c) => store.get().matches[c].status), ['available', 'available', 'expired']);
  assert.equal(fs.existsSync(path.join(DIRS.tmp, 'valve-111.dem.part')), false);
  for (const file of keep) assert.ok(fs.existsSync(file), file);
  assert.equal(valve.downloads.length, 0);
});

test('valve startup: nothing is saved when no download was interrupted', async (t) => {
  const { store } = await readyToDownload();
  const update = t.mock.method(store, 'update');
  new TestValve(store);
  await flush();
  assert.equal(update.mock.callCount(), 0);
});

test('valve reset: stops the check and the download, and empties the queue', async (t) => {
  const { store, valve } = await readyToDownload();
  setApiKey(t, 'KEY123456');
  await completeSetup(store, 'tok-secret-xyz');
  await store.update((s) => {
    s.matches[CODE_3] = valveMatch(CODE_3, { matchId: '103' });
  });
  const session = held<void>();
  valve.session = () => session.promise;
  valve.transfer = (_n, signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('Premature close'))));
  await valve.startCheck();
  await valve.requestDownload(CODE);
  await valve.requestDownload(CODE_2);
  await flush();
  assert.equal(valve.sessions.length, 1);
  assert.equal(valve.downloads.length, 1);
  assert.equal(partFiles().length, 1);

  valve.reset();
  assert.equal(valve.downloads[0].signal.aborted, true);
  assert.equal(valve.sessions[0].signal.aborted, true);
  assert.deepEqual((valve as any).queue, []);
  assert.deepEqual(partFiles(), []);
  await flush();
  assert.equal((await valve.status()).download, null);
  assert.equal(valve.downloads.length, 1);
  session.release();
});

for (const late of ['finishes', 'fails', 'is gone'])
  test(`valve switch: a download that ${late} after the switch writes nothing`, async () => {
    const { store, valve, demos, transfers, statusOf, switchAccount } = await readyToDownload();
    await valve.requestDownload(CODE);
    await valve.requestDownload(CODE_2);
    await flush();
    await switchAccount();
    assert.equal(valve.downloads[0].signal.aborted, true);
    assert.equal((await valve.status()).download, null);
    assert.deepEqual(store.get().matches, {});

    // The other account downloads the same match before the old download ends.
    await store.update((s) => {
      s.matches[CODE] = valveMatch(CODE, { matchId: '101', status: 'available', demoUrl: 'http://replay.test/other.bz2' });
    });
    await valve.requestDownload(CODE);
    await flush();
    const before = structuredClone(store.get());
    valve.downloads[0].onProgress(99);
    if (late === 'finishes') transfers[0].release();
    else transfers[0].fail(late === 'fails' ? new Error('Premature close') : new NotFoundError());
    await flush();
    assert.deepEqual(store.get(), before);
    assert.deepEqual((await valve.status()).download, { shareCode: CODE, pct: 0 });
    assert.equal(valve.downloads.length, 2); // CODE_2 was never downloaded
    assert.deepEqual(demos.added, []);
    assert.deepEqual(partFiles(), ['valve-101-1.dem.part']);

    // The old worker has ended, and the new one still counts as busy.
    await store.update((s) => {
      s.matches[CODE_2] = valveMatch(CODE_2, { matchId: '102', status: 'available', demoUrl: 'http://replay.test/other-2.bz2' });
    });
    await valve.requestDownload(CODE_2);
    await flush();
    assert.equal(statusOf(CODE_2), 'queued');

    transfers[1].release();
    transfers[2].release();
    await flush();
    assert.deepEqual([statusOf(CODE), statusOf(CODE_2)], ['added', 'added']);
    assert.equal((await valve.status()).download, null);
    assert.deepEqual(partFiles(), []);
  });

test('valve switch: a demo that is being added stays in the library, without a match', async () => {
  const { store, valve, demos, transfers, switchAccount } = await readyToDownload();
  const adding = held<void>();
  demos.hold = adding.promise;
  await valve.requestDownload(CODE);
  await valve.requestDownload(CODE_2);
  transfers[0].release();
  await flush();
  assert.equal(demos.added.length, 1);
  await switchAccount();
  adding.release();
  await flush();
  assert.deepEqual(store.get().matches, {});
  assert.equal((await valve.status()).download, null);
  assert.equal(valve.downloads.length, 1);
  assert.equal(demos.has(DEMO_ID), true);
  assert.deepEqual(partFiles(), []);
});

test('valve lock: a sign-out or switch that fails leaves a running download alone', async (t) => {
  const { db, store, valve, auth, transfers, statusOf, switchAccount } = await readyToDownload();
  await valve.requestDownload(CODE);
  await valve.requestDownload(CODE_2);
  await flush();
  const before = structuredClone(store.get());
  const lock = failWrites(t, db);
  for (const change of [() => auth.logout(), switchAccount]) {
    await assert.rejects(change(), DbError);
    assert.deepEqual(store.get(), before);
    assert.equal(valve.downloads[0].signal.aborted, false);
    assert.equal(statusOf(CODE_2), 'queued');
  }

  lock.release();
  transfers.forEach((transfer) => transfer.release());
  await flush();
  assert.equal(statusOf(CODE), 'added');
  assert.equal(statusOf(CODE_2), 'added');

  await store.update((s) => {
    s.matches[CODE].status = 'available';
  });
  valve.transfer = () => new Promise(() => {});
  await valve.requestDownload(CODE);
  await flush();
  await auth.logout();
  assert.equal(valve.downloads[2].signal.aborted, true);
  const after = store.get();
  assert.equal(after.matches[CODE].status, 'available');
  assert.equal(after.matches[CODE].demoUrl, 'http://replay.test/101.dem.bz2');
  assert.equal(after.matches[CODE_2].status, 'added');
  assert.equal(after.matches[CODE_2].demoUrl, 'http://replay.test/102.dem.bz2');
  assert.equal(after.listOwner, ME);
  assert.equal(after.identity, null);
  assert.deepEqual(partFiles(), []);
});

test('valve lock: a finished download is saved once the lock ends [TS-48]', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const { db, store, valve, demos, transfers, statusOf } = await readyToDownload();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await valve.requestDownload(CODE);
  await flush();
  const lock = failWrites(t, db);
  await assert.rejects(valve.requestDownload(CODE_2), DbError);
  assert.equal(statusOf(CODE_2), 'available');
  transfers[0].release();
  await flush();
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(statusOf(CODE), 'downloading');
  assert.equal(warn.mock.callCount(), 1);

  lock.release();
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(statusOf(CODE), 'added');
  assert.equal(store.get().matches[CODE].demoId, DEMO_ID);
  const row = (await rawRow(db))!.state.matches[CODE];
  assert.deepEqual([row.status, row.demoId], ['added', DEMO_ID]);
  assert.equal(demos.added.length, 1);
  assert.equal((await valve.status()).download, null);
  assert.equal(valve.downloads.length, 1); // the refused request queued nothing
});

test('valve lock: a save that waits for the lock is dropped after a sign-out', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { db, store, valve, auth, transfers } = await readyToDownload();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await valve.requestDownload(CODE);
  await flush();
  const lock = failWrites(t, db);
  transfers[0].release();
  await flush();
  lock.release();
  await auth.logout();
  t.mock.timers.tick(1000);
  await flush();
  const after = store.get();
  assert.equal(after.matches[CODE].status, 'available');
  assert.equal(after.matches[CODE].demoId, undefined);
  assert.equal(after.matches[CODE_2].status, 'available');
  assert.equal(after.listOwner, ME);
  assert.equal(after.identity, null);
  assert.equal((await valve.status()).download, null);
});

test('valve lock: the start goes on, and interrupted downloads recover once the lock ends', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { db, store, statusOf } = await readyToDownload();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await store.update((s) => {
    s.matches[CODE].status = 'downloading';
  });
  const lock = failWrites(t, db);
  new TestValve(store);
  await flush();
  assert.equal(statusOf(CODE), 'downloading');
  lock.release();
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(statusOf(CODE), 'available');
});

test('valve config: needs the secret key, and stores the auth code encrypted [TS-44]', async (t) => {
  setApiKey(t, 'k');
  const store = await signedInStore();
  const db = await testDb();
  const valve = new TestValve(store);
  const key = process.env.STEAM_SECRET_KEY;
  t.after(() => {
    process.env.STEAM_SECRET_KEY = key;
  });
  process.env.STEAM_SECRET_KEY = '';
  await assert.rejects(valve.saveConfig('ABCD-EFGHJ-KLMN', CODE), { status: 400, message: SECRET_KEY_SETUP_MESSAGE });
  assert.deepEqual(valve.calls, []);

  process.env.STEAM_SECRET_KEY = key;
  const status = await valve.saveConfig('ABCD-EFGHJ-KLMN', CODE);
  assert.equal(status.authCodeMasked, 'ABCD-*****-**MN');
  const row = (await rawRow(db))!;
  assert.ok(row.authCodeEnc?.startsWith('v1:'));
  assert.ok(!JSON.stringify(row).includes('EFGHJ'));
});

test('valve download: two requests for one match queue it once [TS-45]', async () => {
  const { valve } = await readyToDownload();
  const results = await Promise.allSettled([valve.requestDownload(CODE), valve.requestDownload(CODE)]);
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
  assert.ok(rejected.reason instanceof ConflictException);
  assert.equal(rejected.reason.message, 'This match is queued');
  await flush();
  assert.equal(valve.downloads.length, 1);
});

test('valve status: a deleted demo is skipped in the same answer [TS-46]', async () => {
  const store = await signedInStore();
  const db = await testDb();
  await store.update((s) => {
    s.matches[CODE] = valveMatch(CODE, { status: 'added', demoId: 'gone' });
  });
  const valve = new TestValve(store);
  assert.equal((await valve.status()).matches[0].status, 'skipped');
  assert.equal((await rawRow(db))!.state.matches[CODE].status, 'skipped');
});

test('valve config: the running check is looked at inside the update [TS-47]', async (t) => {
  const { db, store, valve } = await readyToCheck(t, answers({ kind: 'next', code: CODE_2 }, { kind: 'none' }));
  const session = held<void>();
  valve.session = () => session.promise;
  const before = { fetch: structuredClone(store.get().fetch), row: (await rawRow(db))!.state.fetch };

  const gate = held<void>();
  const blocker = store.update(() => {}, () => gate.promise);
  const saving = valve.saveConfig(AUTH_CODE, CODE_2);
  const settled = assert.rejects(saving, { status: 409, message: 'A check is running' });
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve)); // saveConfig is now queued behind the blocker
  assert.equal((await valve.startCheck()).started, true);
  gate.release();
  await settled;
  await blocker;
  assert.deepEqual(store.get().fetch, before.fetch);
  assert.deepEqual((await rawRow(db))!.state.fetch, before.row);
  session.release();
  await flush();
});

test('valve check: a failed write in the failure handler is contained [TS-50]', async (t) => {
  const { db, valve } = await readyToCheck(t);
  valve.session = async () => {
    throw new TokenError(); // only a refusal during the session counts, `checkToken` is set there
  };
  const warn = t.mock.method(console, 'warn', () => {});
  failWrites(t, db);
  await valve.startCheck();
  await flush();
  assert.ok(warn.mock.calls.some((c) => c.arguments[0] === '[valve] check failed:'));
  assert.equal((await valve.status()).checking, false);
});

test('valve startup: a loaded store resets interrupted downloads in memory and in the row [TS-49]', async () => {
  const { db, store } = await readyToDownload();
  await store.update((s) => {
    s.matches[CODE].status = 'downloading';
    s.matches[CODE_2].status = 'queued';
  });
  const reopened = await SteamStore.open(db);
  new TestValve(reopened);
  await flush();
  for (const code of [CODE, CODE_2]) {
    assert.equal(reopened.get().matches[code].status, 'available', code);
    assert.equal((await rawRow(db))!.state.matches[code].status, 'available', code);
  }
});

test('BUG-9: a body that is not JSON gets a 400 that does not repeat the body', async () => {
  const { Controller, Module, Put } = require('@nestjs/common');
  const { NestFactory } = require('@nestjs/core');
  const { useBodyParsers } = require('../src/body-parsers');
  class EchoController {
    config() {
      return { ok: true };
    }
  }
  Put('config')(EchoController.prototype, 'config', Object.getOwnPropertyDescriptor(EchoController.prototype, 'config')!);
  Controller('valve')(EchoController);
  class TestModule {}
  Module({ controllers: [EchoController] })(TestModule);

  const app = await NestFactory.create(TestModule, { bodyParser: false, logger: false });
  useBodyParsers(app);
  await app.listen(0, '127.0.0.1');
  try {
    const url = `http://127.0.0.1:${new URL(await app.getUrl()).port}/valve/config`;
    const put = (body: string) => fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body });
    for (const body of [AUTH_CODE, `{"shareCode":"x","authCode":${AUTH_CODE}}`]) {
      const res = await put(body);
      const text = await res.text();
      assert.equal(res.status, 400);
      assert.ok(!text.includes('ABCD') && !text.includes('EFGHI'), text);
    }
    assert.equal((await put('{"a":1}')).status, 200);
  } finally {
    await app.close();
  }
});

test('BUG-13: a malformed replay URL fails without quoting the URL', async () => {
  const dest = path.join(DIRS.tmp, 'd.dem');
  await assert.rejects(downloadDemo('not a url SECRETURLPART', dest, () => {}, new AbortController().signal), (e: any) => {
    assert.equal(e.message, 'The replay URL is invalid');
    return true;
  });
  assert.equal(fs.existsSync(dest), false);
});

test('BUG-11: a refused old token keeps a login that was approved during the check', async (t) => {
  const { store, valve } = await readyToCheck(t);
  t.mock.method(console, 'warn', () => {});
  const newGc = { refreshToken: 'tok-new', connectedAt: '2026-12-22T00:00:00Z', logonId: 8 };
  valve.session = async () => {
    await store.update((s) => { s.gc = newGc; }); // the QR login is approved while the check logs on
    throw new TokenError(); // Steam refuses the token the check started with
  };
  await valve.startCheck();
  await flush();
  assert.deepEqual(store.get().gc, newGc);
  assert.equal((await valve.status()).setup.account, true);
  assert.notEqual(store.get().lastError, 'Reconnect your Steam account');
  assert.equal((await valve.status()).checking, false);
});

test('BUG-12: the recovery after a locked start leaves a download that was requested later alone', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { db, store, statusOf } = await readyToDownload();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await store.update((s) => { s.matches[CODE].status = 'downloading'; }); // interrupted by the restart
  const lock = failWrites(t, db);
  const valve = new TestValve(store);
  valve.transfer = () => new Promise<void>(() => {}); // the download goes on for the whole test
  await flush();
  lock.release();
  await valve.requestDownload(CODE_2); // a click before the recovery's next try
  await flush();
  assert.equal(statusOf(CODE_2), 'downloading');
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(statusOf(CODE), 'available');
  assert.equal(statusOf(CODE_2), 'downloading');
  await assert.rejects(valve.requestDownload(CODE_2), { status: 409 });
});

/** A real sign-in: the OpenID check says `id`, Steam says the name. */
async function signIn(t: TestContext, auth: AuthService, id: string) {
  t.mock.method(require('../src/steam/openid'), 'verifyAssertion', async () => id);
  t.mock.method(require('../src/steam/steam-web-api'), 'playerName', async () => `Name ${id.slice(-1)}`);
  const state = new URL(new URL(auth.loginUrl()).searchParams.get('openid.return_to')!).searchParams.get('state');
  return auth.handleReturn(`/api/auth/steam/return?state=${state}`);
}

/** ME signed in with a complete setup, CODE downloading, CODE_2 queued and CODE_3 skipped, then signed out. */
async function signedOutWithList(t: TestContext) {
  setApiKey(t, 'KEY123456');
  const setup = await readyToDownload();
  const { store, valve } = setup;
  await completeSetup(store, 'tok-a');
  await store.update((s) => {
    s.lastCheckAt = '2026-12-20T10:00:00.000Z';
    s.matches[CODE_3] = valveMatch(CODE_3, { matchId: '103', status: 'skipped', demoUrl: 'http://replay.test/103.dem.bz2' });
  });
  await valve.requestDownload(CODE);
  await valve.requestDownload(CODE_2);
  await flush();
  assert.equal(setup.statusOf(CODE), 'downloading');
  assert.equal(setup.statusOf(CODE_2), 'queued');
  await setup.auth.logout();
  return setup;
}

test('sign-out: the same account gets the list back', async (t) => {
  const { db, store, valve, auth, demos, transfers } = await signedOutWithList(t);
  assert.equal(valve.downloads[0].signal.aborted, true);
  assert.deepEqual(partFiles(), []);
  assert.equal((await valve.status()).download, null);
  assert.equal((await SettingsService.open(db)).get().steamId, null);
  const after = structuredClone(store.get());
  assert.equal(after.matches[CODE].status, 'available');
  assert.equal(after.matches[CODE].demoUrl, 'http://replay.test/101.dem.bz2');
  assert.equal(after.matches[CODE_2].status, 'available');
  assert.equal(after.matches[CODE_2].demoUrl, 'http://replay.test/102.dem.bz2');
  assert.equal(after.matches[CODE_3].status, 'skipped');
  assert.equal(after.lastCheckAt, '2026-12-20T10:00:00.000Z');
  assert.equal(after.listOwner, ME);
  assert.deepEqual([after.identity, after.gc, after.lastError, after.fetch], [null, null, null, { authCode: null, latestShareCode: null }]);
  assert.deepEqual((await SteamStore.open(db)).get(), after);

  transfers[0].release();
  await flush();
  assert.deepEqual(store.get(), after);
  assert.equal(demos.added.length, 0);

  assert.equal(await signIn(t, auth, ME), true);
  const back = store.get();
  assert.equal(back.identity!.steamId, ME);
  assert.equal(back.listOwner, null);
  assert.deepEqual(back.matches, after.matches);
  assert.equal(back.lastCheckAt, after.lastCheckAt);
  const status = await valve.status();
  assert.deepEqual(status.matches.map((m) => [m.shareCode, m.status]).sort(), [[CODE, 'available'], [CODE_2, 'available'], [CODE_3, 'skipped']].sort());
  assert.deepEqual(status.setup, { apiKey: true, matchHistory: false, account: false });
  assert.equal(JSON.stringify(status).includes('listOwner'), false);
  assert.deepEqual((await SteamStore.open(db)).get(), back);
});

test('sign-out: a different account after the sign-out starts empty', async (t) => {
  const { db, store, qr, auth } = await signedOutWithList(t);
  const { flowId } = await qr.start(true);
  assert.equal(await signIn(t, auth, OTHER), true);
  const s = store.get();
  assert.deepEqual({ ...s, identity: null }, emptyState());
  assert.equal(s.identity!.steamId, OTHER);
  assert.equal(qr.get(flowId).state, 'cancelled');
  assert.equal((await SettingsService.open(db)).get().steamId, OTHER);
});

test('sign-out: an older steam.json without an owner counts as a different account', async (t) => {
  await resetDb();
  const db = await testDb();
  const first = await SteamStore.open(db);
  await first.update((s) => {
    s.matches[CODE] = valveMatch(CODE, { status: 'available', demoUrl: 'http://replay.test/1' });
  });
  const { listOwner: _owner, ...older } = (await rawRow(db))!.state;
  await db.repo(SteamStateRow).update({ id: 1 }, { state: older as any });
  const store = await SteamStore.open(db);
  const demos = fakeDemos();
  const qr = new TestQr(store);
  const auth = new AuthService(store, await SettingsService.open(db), demos, new TestValve(store, undefined, demos, qr), qr);
  assert.equal(await signIn(t, auth, ME), true);
  assert.deepEqual(store.get().matches, {});
  assert.equal(store.get().identity!.steamId, ME);
});

test('sign-out: a second sign-out and a sign-in as the same account keep the list', async (t) => {
  const { store, auth } = await signedOutWithList(t);
  await auth.logout();
  assert.equal(store.get().listOwner, ME);
  assert.equal(await signIn(t, auth, ME), true);
  assert.equal(Object.keys(store.get().matches).length, 3);
  assert.equal(store.get().listOwner, null);
});

test('sign-out: a locked steam.json stops a sign-in as another account and changes nothing', async (t) => {
  const { db, store, auth } = await signedOutWithList(t);
  const before = structuredClone(store.get());
  failWrites(t, db);
  await assert.rejects(signIn(t, auth, OTHER), DbError);
  assert.deepEqual(store.get(), before);
  assert.equal(before.listOwner, ME);
  assert.equal((await SettingsService.open(db)).get().steamId, null);
});

test('sign-out: a kept available match downloads after the round trip', async (t) => {
  const { store, valve, auth, demos, transfers } = await signedOutWithList(t);
  assert.equal(await signIn(t, auth, ME), true);
  const status = await valve.requestDownload(CODE);
  assert.equal(status.matches.find((m) => m.shareCode === CODE)!.status, 'queued'); // 'downloading' follows once the write is done
  transfers[1].release();
  await flush();
  assert.equal(valve.downloads.at(-1)!.url, 'http://replay.test/101.dem.bz2');
  assert.equal(demos.added.length, 1);
  assert.deepEqual(demos.added[0].slice(1), ['match730_101.dem', { source: 'valve', shareCode: CODE, playedAt: '2026-12-01T20:00:00.000Z' }]);
  assert.match(demos.added[0][0], /valve-101-\d+\.dem\.part$/);
  assert.equal(store.get().matches[CODE].status, 'added');
  assert.equal(store.get().matches[CODE].demoId, DEMO_ID);
  assert.deepEqual(valve.sessions, []);
  assert.deepEqual(partFiles(), []);
  await assert.rejects(valve.requestDownload(CODE_3), { status: 409 });
});

test('review fix: valve work queued before a switch writes nothing into the new account', async () => {
  const { store, valve } = await withQr();
  const identity = { steamId: OTHER, name: 'Other', signedInAt: '2026-12-21T00:00:00.000Z' };
  const staleEpoch = (valve as any).epoch;
  const switched = store.update(() => ({ ...emptyState(), identity }));
  const stale = (valve as any).saveWithRetry(staleEpoch, (s: any) => {
    s.fetch.latestShareCode = CODE;
    s.matches[CODE] = valveMatch(CODE, {});
  }) as Promise<boolean>;
  valve.reset(); // the epoch moves before the queued update runs
  await switched;
  assert.equal(await stale, false);
  assert.equal(store.get().identity?.steamId, OTHER);
  assert.equal(store.get().fetch.latestShareCode, null);
  assert.deepEqual(store.get().matches, {});
  assert.equal((await SteamStore.open(await testDb())).get().fetch.latestShareCode, null);
});

test('review fix: a sign-out between the QR approval and its write stores no token', async () => {
  const { store, qr } = await withQr();
  const { flowId } = await qr.start(true);
  const signedOutDone = store.update(signedOut); // queued before the approval's write
  qr.sessions[0].approveAs(ME, 'tok-late');
  await signedOutDone;
  await flush();
  assert.equal(store.get().identity, null);
  assert.equal(store.get().gc, null);
  assert.equal(qr.get(flowId).state, 'rejected');
  assert.equal((await rawRow(await testDb()))!.refreshTokenEnc, null);
});
