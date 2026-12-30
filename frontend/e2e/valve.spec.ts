import type { Page } from '@playwright/test';
import type { ConnectStatus, ValveMatchStatus, ValveMatchView, ValveStatus } from '../src/app/core/types';
import { signedIn, valveStatus } from './support/data';
import { expect, test, type FakeApi } from './support/fixtures';

const SHARE_CODE = 'CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2xK';
const configured = valveStatus({
  setup: { apiKey: true, matchHistory: true, account: false }, authCodeMasked: 'ABCD-*****-**YZ', latestShareCode: SHARE_CODE,
});

const authField = (page: Page) => page.getByLabel('Match-history code');
const shareField = (page: Page) => page.getByLabel('Share code of the oldest match you want');

async function save(page: Page, authCode = 'ABCD-EFGHI-JKYZ', shareCode = SHARE_CODE) {
  await authField(page).fill(authCode);
  await shareField(page).fill(shareCode);
  await page.getByRole('button', { name: 'Save' }).click();
}

test.beforeEach(({ api }) => {
  api.auth(signedIn());
  api.on('GET /api/valve/status', { json: valveStatus({ setup: { apiKey: true, matchHistory: false, account: false } }) });
  api.on('GET /api/demos', { json: [] });
});

test('TS-71: a missing API key shows the .env line, and Check now is not usable', async ({ page, api }) => {
  api.on('GET /api/valve/status', { json: valveStatus() });
  api.on('GET /api/insights', { json: { steamId: '', demos: [], summary: {} } });
  await page.goto('/overview');
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page).toHaveURL('/settings');
  await expect(page.getByText('STEAM_API_KEY=...')).toBeVisible();
  await expect(page.getByText('Missing')).toHaveCount(3);
  await expect(page.getByRole('button', { name: 'Check now', disabled: false })).toHaveCount(0);
});

test('TS-71: with the API key set, its instructions are gone', async ({ page }) => {
  await page.goto('/settings');
  await expect(page.getByRole('region', { name: 'Steam Web API key' })).toContainText('Set in backend/.env');
  await expect(page.getByText('STEAM_API_KEY=...')).toHaveCount(0);
});

for (const { status, message, target } of [
  { status: 400, message: 'Match-history code must look like XXXX-XXXXX-XXXX', target: '#auth-code-error' },
  { status: 400, message: 'Share code must look like CSGO-xxxxx-xxxxx-xxxxx-xxxxx-xxxxx', target: '#share-code-error' },
  { status: 400, message: "That share code doesn't belong to your account or is invalid", target: '#share-code-error' },
  { status: 400, message: 'Steam rejected the match-history code', target: '#form-error' },
  { status: 502, message: 'Steam is not reachable, try again later', target: '#form-error' },
]) {
  test(`TS-71: ${status} "${message}" shows in ${target}`, async ({ page, api }) => {
    api.on('PUT /api/valve/config', { status, json: { message } });
    api.expectStatus(status);
    await page.goto('/settings');
    await save(page);
    await expect(page.locator(target)).toHaveText(message);
    await expect(page.getByText(message)).toHaveCount(1);
    // What was typed stays, so it can be corrected.
    await expect(shareField(page)).toHaveValue(SHARE_CODE);
  });
}

test('TS-71: codes are cleaned up, saved, and can be changed', async ({ page, api }) => {
  let sent: unknown;
  api.on('PUT /api/valve/config', (route) => {
    sent = route.request().postDataJSON();
    return { json: configured };
  });
  await page.goto('/settings');
  await save(page, ' abcd-efghi-jkyz ', ` ${SHARE_CODE} `);
  await expect(page.getByText('ABCD-*****-**YZ')).toBeVisible();
  expect(sent).toEqual({ authCode: 'ABCD-EFGHI-JKYZ', shareCode: SHARE_CODE });
  await expect(page.getByRole('region', { name: 'Match history' })).toContainText('Done');

  await page.getByRole('button', { name: 'Change' }).click();
  await expect(authField(page)).toHaveValue('');
  await expect(shareField(page)).toHaveValue(SHARE_CODE);
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByText('ABCD-*****-**YZ')).toBeVisible();
});

test('TS-71: a failed status load shows the error, and Retry recovers', async ({ page, api }) => {
  api.on('GET /api/valve/status', { status: 500, json: { message: 'Internal server error' } });
  api.expectStatus(500);
  await page.goto('/settings');
  await expect(page.getByRole('alert')).toContainText('Internal server error');
  api.on('GET /api/valve/status', { json: valveStatus() });
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('STEAM_API_KEY=...')).toBeVisible();
});

const flow = (state: ConnectStatus['state'], over: Partial<ConnectStatus> = {}): ConnectStatus => ({
  flowId: 'f1', state, ...(state === 'waiting' || state === 'scanned' ? { qrUrl: 'https://s.team/q/1/123456789' } : {}), ...over,
});
const CANCEL = 'DELETE /api/valve/connect/f1';
const connectButton = (page: Page) => page.getByRole('button', { name: 'Connect', exact: true });

/** Starts a login. The first poll answers with `next`. */
async function connect(page: Page, api: FakeApi, next: ConnectStatus) {
  api.on('POST /api/valve/connect', { json: flow('waiting') });
  api.on('GET /api/valve/connect/f1', { json: next });
  await page.goto('/settings');
  await page.getByLabel('I understand').check();
  await connectButton(page).click();
}

test('TS-72: Connect needs the acknowledgement', async ({ page, api }) => {
  let sent: unknown;
  api.on('POST /api/valve/connect', (route) => {
    sent = route.request().postDataJSON();
    return { json: flow('waiting') };
  });
  await page.goto('/settings');
  await expect(page.locator('app-valve-connect li')).toHaveCount(4);
  await expect(page.locator('input[type=password]')).toHaveCount(0);
  await expect(connectButton(page)).toBeDisabled();
  await page.getByLabel('I understand').check();
  api.on('GET /api/valve/connect/f1', { json: flow('waiting') });
  api.on(CANCEL, { json: flow('cancelled') });
  await connectButton(page).click();
  await expect(page.getByText('Waiting for approval in the Steam app…')).toBeVisible();
  expect(sent).toEqual({ acknowledgedRisks: true });
});

test('TS-72: the QR code is drawn dark on white, and Cancel brings Connect back', async ({ page, api }) => {
  await connect(page, api, flow('waiting'));
  const canvas = page.getByRole('img', { name: 'Steam login QR code' });
  await expect(canvas).toBeVisible();
  const colors = await canvas.evaluate((c: HTMLCanvasElement) => {
    const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
    const found = new Set<string>();
    for (let i = 0; i < data.length; i += 4) found.add(data.slice(i, i + 4).join());
    return { corner: data.slice(0, 4).join(), all: [...found].sort() };
  });
  expect(colors).toEqual({ corner: '255,255,255,255', all: ['0,0,0,255', '255,255,255,255'] });

  api.on(CANCEL, { json: flow('cancelled') });
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(connectButton(page)).toBeEnabled();
  await expect(canvas).toHaveCount(0);
});

test('TS-72: scanned, then approved shows Connected', async ({ page, api }) => {
  await connect(page, api, flow('scanned'));
  await expect(page.getByText('Approve the login in the Steam app')).toBeVisible();
  api.on('GET /api/valve/status', { json: valveStatus({ setup: { apiKey: true, matchHistory: false, account: true } }) });
  api.on('GET /api/valve/connect/f1', { json: flow('approved') });
  const account = page.getByRole('region', { name: 'Account for downloads' });
  await expect(account).toContainText('Connected');
  await expect(account.getByText('Connected', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Reconnect' }).click();
  await expect(connectButton(page)).toBeDisabled();
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(connectButton(page)).toHaveCount(0);
});

for (const { state, error, text, button } of [
  { state: 'expired', error: undefined, text: 'The code has expired.', button: 'Show new code' },
  { state: 'rejected', error: undefined, text: 'This is not the account you signed in with', button: 'Try again' },
  { state: 'failed', error: 'Steam said no', text: 'Steam said no', button: 'Try again' },
] as const) {
  test(`TS-72: ${state} shows "${button}", which starts a new login`, async ({ page, api }) => {
    await connect(page, api, flow(state, { error }));
    await expect(page.getByText(text)).toBeVisible();
    api.on('GET /api/valve/connect/f1', { json: flow('waiting') });
    api.on(CANCEL, { json: flow('cancelled') });
    await page.getByRole('button', { name: button }).click();
    await expect(page.getByText('Waiting for approval in the Steam app…')).toBeVisible();
    expect(api.calls.filter((c) => c === 'POST /api/valve/connect')).toHaveLength(2);
  });
}

test('TS-72: a Cancel that comes after the approval shows Connected', async ({ page, api }) => {
  await connect(page, api, flow('waiting'));
  api.on(CANCEL, { json: flow('approved') });
  api.on('GET /api/valve/status', { json: valveStatus({ setup: { apiKey: true, matchHistory: false, account: true } }) });
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
});

test('TS-72: a login the backend no longer knows can be started again', async ({ page, api }) => {
  api.expectStatus(404);
  await connect(page, api, flow('waiting'));
  api.on('GET /api/valve/connect/f1', { status: 404, json: { message: 'Unknown login' } });
  await expect(page.getByText('The login was interrupted, try again')).toBeVisible();
  await expect(connectButton(page)).toBeEnabled();
});

test('TS-72: leaving the page cancels the login, also one that is still starting', async ({ page, api }) => {
  api.on('GET /api/insights', { json: { steamId: '', demos: [], summary: {} } });
  api.on(CANCEL, { json: flow('cancelled') });
  const cancels = () => api.calls.filter((c) => c === CANCEL).length;
  await connect(page, api, flow('waiting'));
  await expect(page.getByText('Waiting for approval in the Steam app…')).toBeVisible();
  await page.getByRole('link', { name: 'Player overview' }).click();
  await expect.poll(cancels).toBe(1);

  let answer!: () => void;
  const answered = new Promise<void>((resolve) => (answer = resolve));
  api.on('POST /api/valve/connect', async () => {
    await answered;
    return { json: flow('waiting') };
  });
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByLabel('I understand').check();
  await connectButton(page).click();
  await page.getByRole('link', { name: 'Player overview' }).click();
  await expect(page).toHaveURL('/overview');
  answer();
  await expect.poll(cancels).toBe(2);
});

const CS_RUNNING = 'CS2 is running on your account. Close it and try again.';
const EMPTY = 'No matches yet. Play a Premier or Competitive match, then Check now.';
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const ready = (over: Partial<ValveStatus> = {}) =>
  valveStatus({ ...configured, setup: { apiKey: true, matchHistory: true, account: true }, ...over });
/** The share code is the status, so each row has its own. */
const valveMatch = (status: ValveMatchStatus, over: Partial<ValveMatchView> = {}): ValveMatchView => ({
  shareCode: status, matchId: '1', status, playedAt: '2026-12-20T18:30:00.000Z', mode: null, ...over,
});
const row = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text });
const checkButton = (page: Page) => page.getByRole('button', { name: 'Check now' });

test('TS-73: every match status has its own row', async ({ page, api }) => {
  api.on('GET /api/valve/status', {
    json: ready({
      lastCheckAt: daysAgo(1),
      download: { shareCode: 'downloading', pct: 42 },
      matches: [
        valveMatch('pending', { playedAt: undefined }),
        valveMatch('available', { mode: 'premier' }),
        valveMatch('queued', { mode: 'competitive' }),
        valveMatch('downloading'),
        valveMatch('added', { demoId: 'abc', map: 'de_mirage' }),
        valveMatch('expired'),
        valveMatch('skipped', { mode: 'wingman' }),
        valveMatch('failed', { error: 'fetch failed' }),
      ],
    }),
  });
  await page.goto('/settings');
  await expect(row(page, 'Not resolved yet, check again')).toContainText('Date unknown');
  await expect(row(page, 'Premier').getByRole('button', { name: 'Download' })).toBeEnabled();
  await expect(row(page, 'Waiting…')).toContainText('Competitive');
  await expect(row(page, 'Downloading 42%')).toContainText('mode unknown');
  await expect(row(page, 'de_mirage').getByRole('link')).toHaveAttribute('href', '/match/abc');
  await expect(row(page, 'Valve no longer has this demo')).toBeVisible();
  await expect(row(page, 'Skipped')).toContainText('Wingman');
  await expect(row(page, 'fetch failed').getByRole('button', { name: 'Retry' })).toBeEnabled();
});

test('TS-73: a download without a known size shows no percentage', async ({ page, api }) => {
  api.on('GET /api/valve/status', {
    json: ready({ download: { shareCode: 'downloading', pct: null }, matches: [valveMatch('downloading')] }),
  });
  await page.goto('/settings');
  await expect(row(page, 'Downloading')).toBeVisible();
  await expect(page.getByText('%')).toHaveCount(0);
});

test('TS-73: Check now polls until it is done, and survives a failed poll', async ({ page, api }) => {
  const old = valveMatch('expired');
  api.expectStatus(500);
  api.on('GET /api/valve/status', { json: ready({ matches: [old] }) });
  await page.goto('/settings');
  await expect(checkButton(page)).toBeEnabled();
  api.on('POST /api/valve/check', { status: 202, json: ready({ checking: true, matches: [old] }) });
  api.on('GET /api/valve/status', { status: 500, json: { message: 'Internal server error' } });
  await checkButton(page).click();
  await expect(page.getByRole('button', { name: 'Checking…' })).toBeDisabled();
  const polls = () => api.calls.filter((c) => c === 'GET /api/valve/status').length;
  await expect.poll(polls).toBeGreaterThan(1);
  await expect(row(page, 'Valve no longer has this demo')).toBeVisible();
  await expect(page.getByText('Internal server error')).toHaveCount(0);

  api.on('GET /api/valve/status', { json: ready({ lastCheckAt: daysAgo(0), matches: [valveMatch('available'), old] }) });
  await expect(page.getByRole('button', { name: 'Download' })).toBeVisible();
  await expect(checkButton(page)).toBeEnabled();
  await expect(page.getByText('Last checked', { exact: true })).toBeVisible();
});

test('TS-73: the CS2 error, the stale hint and the empty state show', async ({ page, api }) => {
  api.on('GET /api/valve/status', { json: ready({ lastError: CS_RUNNING, lastCheckAt: daysAgo(8) }) });
  await page.goto('/settings');
  await expect(page.getByText(CS_RUNNING)).toBeVisible();
  await expect(page.getByText('Valve deletes replays after a few weeks, so check regularly.')).toBeVisible();
  await expect(page.getByText(EMPTY)).toBeVisible();
});

test('TS-73: a check that failed to start shows why', async ({ page, api }) => {
  api.expectStatus(400);
  api.on('GET /api/valve/status', { json: ready() });
  api.on('POST /api/valve/check', { status: 400, json: { message: 'Finish setup first' } });
  await page.goto('/settings');
  await checkButton(page).click();
  await expect(page.getByText('Finish setup first')).toBeVisible();
  await expect(checkButton(page)).toBeEnabled();
});

test('TS-73: codes that Steam rejected during a check bring back the checklist with the reason', async ({ page, api }) => {
  api.on('GET /api/valve/status', {
    json: valveStatus({ setup: { apiKey: true, matchHistory: false, account: true }, lastError: 'Re-enter your match-history code' }),
  });
  await page.goto('/settings');
  await expect(page.getByText('Re-enter your match-history code')).toBeVisible();
  await expect(authField(page)).toBeVisible();
  await expect(checkButton(page)).toHaveCount(0);
});

test('TS-73: Download shows the progress until the match is added', async ({ page, api }) => {
  api.on('GET /api/valve/status', { json: ready({ matches: [valveMatch('available')] }) });
  await page.goto('/settings');
  await expect(page.getByRole('button', { name: 'Download' })).toBeEnabled();
  api.on('POST /api/valve/matches/available/download', { status: 201, json: ready({ matches: [valveMatch('queued')] }) });
  api.on('GET /api/valve/status', { json: ready({ download: { shareCode: 'downloading', pct: 7 }, matches: [valveMatch('downloading')] }) });
  await page.getByRole('button', { name: 'Download' }).click();
  await expect(row(page, 'Waiting…')).toBeVisible();
  await expect(row(page, 'Downloading 7%')).toBeVisible();
  api.on('GET /api/valve/status', { json: ready({ matches: [valveMatch('added', { demoId: 'abc' })] }) });
  await expect(page.getByRole('table').getByRole('link', { name: 'Open match' })).toBeVisible();
});

test('TS-73: a refused download shows the error on its row', async ({ page, api }) => {
  api.expectStatus(409);
  api.on('GET /api/valve/status', { json: ready({ matches: [valveMatch('failed', { error: 'terminated' }), valveMatch('expired')] }) });
  api.on('POST /api/valve/matches/failed/download', { status: 409, json: { message: 'This match is queued' } });
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(row(page, 'terminated')).toContainText('This match is queued');
});

test('TS-73: no hint after a recent check, and no polling when idle', async ({ page, api }) => {
  api.on('GET /api/valve/status', { json: ready({ lastCheckAt: daysAgo(1), matches: [valveMatch('available')] }) });
  await page.goto('/settings');
  await expect(page.getByRole('button', { name: 'Download' })).toBeVisible();
  await page.waitForTimeout(4000);
  expect(api.calls.filter((c) => c === 'GET /api/valve/status')).toHaveLength(1);
});

test('TS-86: the page polls while a linked demo parses, then shows the mode and stops', async ({ page, api }) => {
  const added = (over: Partial<ValveMatchView>) =>
    valveMatch('added', { demoId: 'abc', map: 'de_anubis', ...over });
  api.on('GET /api/valve/status', { json: ready({ matches: [added({ mode: null, parsing: true })] }) });
  await page.goto('/settings');
  await expect(row(page, 'de_anubis')).toContainText('mode unknown');
  api.on('GET /api/valve/status', { json: ready({ matches: [added({ mode: 'premier' })] }) });
  await expect(row(page, 'de_anubis')).toContainText('Premier', { timeout: 3000 });
  const polls = () => api.calls.filter((c) => c === 'GET /api/valve/status').length;
  const before = polls();
  await page.waitForTimeout(4000);
  expect(polls()).toBe(before);
});

test('TS-86: a parsed match shows its mode and the page does not poll', async ({ page, api }) => {
  api.on('GET /api/valve/status', {
    json: ready({ matches: [valveMatch('added', { demoId: 'abc', map: 'de_anubis', mode: 'competitive' })] }),
  });
  await page.goto('/settings');
  await expect(row(page, 'de_anubis')).toContainText('Competitive');
  await page.waitForTimeout(4000);
  expect(api.calls.filter((c) => c === 'GET /api/valve/status')).toHaveLength(1);
});

const KEPT = { apiKey: true, matchHistory: false, account: false };
const heading = (page: Page) => page.getByRole('heading', { name: 'Your matches' });

test('TS-92: sign-out: a kept list shows without setup, and Download works', async ({ page, api }) => {
  const matches = [valveMatch('available'), valveMatch('skipped'), valveMatch('added', { demoId: 'aaaaaaaaaaaaaaaa' })];
  api.on('GET /api/valve/status', { json: valveStatus({ setup: KEPT, lastCheckAt: daysAgo(1), matches }) });
  await page.goto('/settings');
  await expect(page.getByText('Missing')).toHaveCount(2);
  await expect(heading(page)).toBeVisible();
  await expect(row(page, 'Skipped')).toBeVisible();
  await expect(page.getByRole('table').getByRole('link', { name: 'Open match' })).toBeVisible();
  await expect(page.getByText('Last checked', { exact: true })).toBeVisible();
  await expect(checkButton(page)).toBeDisabled();

  const asked = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/api/valve/matches/available/download'));
  api.on('POST /api/valve/matches/available/download', {
    status: 201,
    json: valveStatus({ setup: KEPT, lastCheckAt: daysAgo(1), matches: [valveMatch('queued'), ...matches.slice(1)] }),
  });
  await row(page, 'Download').getByRole('button', { name: 'Download' }).click();
  await asked;
  await expect(row(page, 'Waiting…')).toBeVisible();
});

test('TS-92: sign-out: the error of a kept list shows once', async ({ page, api }) => {
  api.on('GET /api/valve/status', {
    json: valveStatus({ setup: KEPT, lastError: 'Re-enter your match-history code', matches: [valveMatch('available')] }),
  });
  await page.goto('/settings');
  await expect(heading(page)).toBeVisible();
  await expect(page.getByText('Re-enter your match-history code')).toHaveCount(1);
});

test('TS-92: sign-out: an incomplete setup without matches shows only the checklist', async ({ page, api }) => {
  api.on('GET /api/valve/status', { json: valveStatus({ setup: KEPT }) });
  await page.goto('/settings');
  await expect(page.getByText('Missing')).toHaveCount(2);
  await expect(heading(page)).toHaveCount(0);
  await expect(checkButton(page)).toHaveCount(0);
  await expect(page.getByText(EMPTY)).toHaveCount(0);
});

test('TS-93: sign-out: the same account gets the list back, another account starts empty', async ({ page, api }) => {
  const matches = [valveMatch('available'), valveMatch('skipped')];
  api.on('GET /api/valve/status', { json: ready({ matches }) });
  api.on('POST /api/auth/steam/logout', { json: { ok: true } });
  await page.goto('/settings');
  await expect(row(page, 'Skipped')).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('link', { name: 'Sign in through Steam' })).toBeVisible();

  // Same account signs in again.
  api.auth(signedIn());
  api.on('GET /api/valve/status', { json: valveStatus({ setup: KEPT, matches }) });
  await page.goto('/settings');
  await expect(row(page, 'Skipped')).toBeVisible();
  await expect(row(page, 'Download').getByRole('button', { name: 'Download' })).toBeVisible();
  await expect(checkButton(page)).toBeDisabled();

  // Another account signs in.
  api.auth({ signedIn: true, steamId: '76561198000000002', name: 'Other' });
  api.on('GET /api/valve/status', { json: valveStatus({ setup: KEPT, matches: [] }) });
  await page.goto('/settings');
  await expect(page.getByText('Other', { exact: true })).toBeVisible();
  await expect(page.getByRole('row')).toHaveCount(0);
  await expect(heading(page)).toHaveCount(0);
});
