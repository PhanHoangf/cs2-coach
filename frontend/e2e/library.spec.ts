import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { DemoMeta } from '../src/app/types';
import { demo, OUTSIDER, signedIn } from './support/data';
import { expect, test } from './support/fixtures';

test('TS-44: an uploaded demo goes Queued, Parsing…, score', async ({ page, api }) => {
  let demos: DemoMeta[] = [];
  api.auth(signedIn());
  api.on('GET /api/demos', () => ({ json: demos }));
  api.on('POST /api/demos', () => {
    demos = [demo({ status: 'queued' })];
    return { status: 201, json: demos };
  });
  await page.goto('/');
  await expect(page.getByText('No demos yet.')).toBeVisible();
  await page.locator('input[type=file]').setInputFiles({ name: 'match.dem', mimeType: '', buffer: Buffer.from('x') });
  const status = page.locator('.item .status');
  await expect(status).toHaveText('Queued');
  demos = [demo({ status: 'parsing' })];
  await expect(status).toHaveText('Parsing…');
  demos = [demo()];
  await expect(status).toHaveText('8 : 13');
  await expect(status.locator('.score')).toHaveClass(/loss/);
});

test('TS-44: the score has no win or loss color when I am not in the match', async ({ page, api }) => {
  api.auth(signedIn(OUTSIDER));
  api.on('GET /api/demos', { json: [demo()] });
  await page.goto('/');
  await expect(page.locator('.score')).toHaveText('13 : 8');
  await expect(page.locator('.score')).not.toHaveClass(/win|loss/);
});

test('TS-44: a file that is not a demo is refused', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/demos', { json: [] });
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('x') });
  await expect(page.getByText('Only .dem files are supported.')).toBeVisible();
  expect(api.calls).not.toContain('POST /api/demos');
});

test('TS-44: the upload percentage advances (BUG-2)', async ({ page, api }) => {
  test.fail(true, 'BUG-2 is open. Remove this line when it is fixed.');
  // A real server that reads slowly: a faked answer would skip sending the body, so no progress would exist.
  const server = createServer((req, res) => {
    req.on('data', () => { req.pause(); setTimeout(() => req.resume(), 5); });
    req.on('end', () => res.writeHead(201, { 'Content-Type': 'application/json' }).end('[]'));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  try {
    api.auth(signedIn());
    api.on('GET /api/demos', { json: [] });
    api.on('POST /api/demos', (route) => route.continue({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` }));
    await page.goto('/');
    await page.locator('input[type=file]').setInputFiles({ name: 'big.dem', mimeType: '', buffer: Buffer.alloc(20 * 1048576) });
    await expect(page.getByText(/Uploading… [1-9]\d?%/)).toBeVisible();
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
