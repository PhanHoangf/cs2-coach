import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { DemoMeta } from '../src/app/core/types';
import { demo, OUTSIDER, signedIn, valveStatus } from './support/data';
import { expect, test } from './support/fixtures';

test.beforeEach(({ api }) => {
  api.on('GET /api/insights', { json: { steamId: '', demos: [], summary: {}, aim: null, reanalysing: [] } });
});

test('TS-44: an uploaded demo goes Queued, Parsing…, score', async ({ page, api }) => {
  let demos: DemoMeta[] = [];
  api.auth(signedIn());
  api.on('GET /api/demos', () => ({ json: demos }));
  api.on('POST /api/demos', () => {
    demos = [demo({ status: 'queued' })];
    return { status: 201, json: demos };
  });
  await page.goto('/matches');
  await expect(page.getByText('No demos yet.')).toBeVisible();
  await page.locator('input[type=file]').setInputFiles({ name: 'match.dem', mimeType: '', buffer: Buffer.from('x') });
  const status = page.locator('.queue-row .status');
  await expect(status).toHaveText('Queued');
  demos = [demo({ status: 'parsing' })];
  await expect(status).toHaveText('Parsing');
  demos = [demo()];
  await expect(page.locator('.item .score')).toHaveText('8:13');
  await expect(page.locator('.item .score')).toHaveClass(/loss/);
});

test('TS-44: the score has no win or loss color when I am not in the match', async ({ page, api }) => {
  api.auth(signedIn(OUTSIDER));
  api.on('GET /api/demos', { json: [demo()] });
  await page.goto('/matches');
  await expect(page.locator('.score')).toHaveText('13:8');
  await expect(page.locator('.score')).not.toHaveClass(/win|loss/);
});

test('TS-44: a file that is not a demo is refused', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/demos', { json: [] });
  await page.goto('/matches');
  await page.locator('input[type=file]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('x') });
  await expect(page.getByText('Only .dem files are supported.')).toBeVisible();
  expect(api.calls).not.toContain('POST /api/demos');
});

test('BUG-2: TS-44 the upload percentage advances', async ({ page, api }) => {
  // Needs the XHR backend: the fetch backend can't report upload progress. A real server that reads slowly: a faked answer would skip sending the body, so no progress would exist.
  const server = createServer((req, res) => {
    req.on('data', () => { req.pause(); setTimeout(() => req.resume(), 5); });
    req.on('end', () => res.writeHead(201, { 'Content-Type': 'application/json' }).end('[]'));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  try {
    api.auth(signedIn());
    api.on('GET /api/demos', { json: [] });
    api.on('POST /api/demos', (route) => route.continue({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` }));
    await page.goto('/matches');
    await page.locator('input[type=file]').setInputFiles({ name: 'big.dem', mimeType: '', buffer: Buffer.alloc(20 * 1048576) });
    await expect(page.getByText(/Uploading… [1-9]\d?%/)).toBeVisible();
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('TS-74: a Valve demo shows the badge and its played-at date, an upload does not', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/demos', {
    json: [
      demo({ id: 'valve0000000001', source: 'valve', playedAt: '2026-11-05T12:00:00.000Z', fileName: 'valve.dem' }),
      demo({ id: 'upload000000001', source: 'upload', fileName: 'upload.dem' }),
    ],
  });
  await page.goto('/matches');
  const valve = page.locator('.item', { hasText: 'valve.dem' });
  const upload = page.locator('.item', { hasText: 'upload.dem' });
  await expect(valve.locator('.badge')).toHaveText('Valve');
  await expect(valve).toContainText('Nov 5');
  await expect(upload.locator('.badge')).toHaveCount(0);
  await expect(upload).toContainText('Dec 1');
});

test('TS-74: the download line shows the percentage, then the fetched demo appears', async ({ page, api }) => {
  let status = valveStatus({ download: { shareCode: 'CSGO-x', pct: 42 } });
  let demos: DemoMeta[] = [];
  api.auth(signedIn());
  api.on('GET /api/demos', () => ({ json: demos }));
  api.on('GET /api/valve/status', () => ({ json: status }));
  await page.goto('/matches');
  await expect(page.getByText('42% from Valve')).toBeVisible();
  status = valveStatus({ download: { shareCode: 'CSGO-x', pct: null } });
  await expect(page.getByText('Downloading from Valve', { exact: true })).toBeVisible();
  status = valveStatus();
  demos = [demo({ source: 'valve', status: 'parsing' })];
  await expect(page.locator('.queue-row .status')).toHaveText('Parsing');
  await expect(page.getByText('Downloading from Valve')).toHaveCount(0);
  demos = [demo({ source: 'valve' })];
  await expect(page.locator('.item .score')).toHaveText('8:13');
});

test('TS-74: a demo that failed to parse shows why', async ({ page, api }) => {
  const error = 'This demo crashed the parser. The file is probably damaged or not supported.';
  api.auth(signedIn());
  api.on('GET /api/demos', { json: [demo({ status: 'error', error })] });
  await page.goto('/matches');
  await expect(page.getByText('Parse failed')).toBeVisible();
  await expect(page.getByText(error)).toBeVisible();
});

test('TS-74: the Valve matches link opens /settings and does not open the file chooser', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/demos', { json: [] });
  api.on('GET /api/valve/matches', { json: [] });
  let chooser = false;
  page.on('filechooser', () => (chooser = true));
  await page.goto('/matches');
  await page.getByRole('link', { name: 'Check Valve for new matches' }).click();
  await expect(page).toHaveURL(/\/settings$/);
  expect(chooser).toBe(false);
});

test('TS-74: a failing Valve status leaves the Library usable', async ({ page, api }) => {
  api.expectStatus(500);
  api.auth(signedIn());
  api.on('GET /api/demos', { json: [demo()] });
  api.on('GET /api/valve/status', { status: 500, json: { statusCode: 500, message: 'Internal server error' } });
  await page.goto('/matches');
  await expect(page.locator('.item .score')).toHaveText('8:13');
  await expect(page.getByText('Downloading from Valve')).toHaveCount(0);
});
