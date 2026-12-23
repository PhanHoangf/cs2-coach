import { demo, DEMO_ID, signedIn, signedOut } from './support/data';
import { expect, test } from './support/fixtures';

test.beforeEach(({ api }) => {
  api.on('GET /api/insights', { json: { steamId: '', demos: [], summary: {}, aim: null, reanalysing: [] } });
});

for (const path of ['/', '/matches', `/match/${DEMO_ID}`, '/overview', '/settings']) {
  test(`TS-39: signed out, ${path} shows only the wall`, async ({ page, api }) => {
    api.auth(signedOut);
    await page.goto(path);
    await expect(page.getByRole('link', { name: 'Sign in through Steam' })).toHaveAttribute('href', '/api/auth/steam/login');
    await expect(page.getByRole('navigation')).toHaveCount(0);
    await page.waitForLoadState('networkidle');
    expect(new Set(api.calls)).toEqual(new Set(['GET /api/auth/status']));
  });
}

test('Sign-in page: title, example finding, features and privacy notes', async ({ page, api }) => {
  api.auth(signedOut);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Review every death' })).toBeVisible();
  await expect(page.getByText('Example finding', { exact: true })).toBeVisible();
  await expect(page.getByRole('listitem')).toHaveText([/See why you died/, /Find your leaks/, /Ask the AI coach/]);
  await expect(page.getByRole('heading', { name: 'Sign in to start' })).toBeVisible();
  await expect(page.getByText('only reads your SteamID')).toBeVisible();
  await expect(page.getByText('never the demo file')).toBeVisible();
  await expect(page.getByText('Steam sign-in failed')).toHaveCount(0);
});

test('Sign-in page: columns side by side on wide screens, stacked on narrow ones', async ({ page, api }) => {
  api.auth(signedOut);
  const box = async () => ({
    title: (await page.getByRole('heading', { name: 'Review every death' }).boundingBox())!,
    card: (await page.getByRole('heading', { name: 'Sign in to start' }).boundingBox())!,
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  let b = await box();
  expect(b.card.x).toBeGreaterThan(b.title.x + b.title.width);
  await page.setViewportSize({ width: 600, height: 900 });
  b = await box();
  expect(b.card.y).toBeGreaterThan(b.title.y);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('TS-39: a failed sign-in shows the message and cleans the address', async ({ page, api }) => {
  api.auth(signedOut);
  await page.goto('/?signin=failed');
  await expect(page.getByText('Steam sign-in failed, try again')).toBeVisible();
  await expect(page).toHaveURL('/');
});

test('TS-41: a 401 brings the wall back without a reload', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/demos', { json: [demo()] });
  api.expectStatus(401);
  await page.goto('/matches');
  await expect(page.getByText('Runs on this PC')).toBeVisible();
  api.on('GET /api/insights', { status: 401, json: { message: 'Sign in through Steam first' } });
  await page.getByRole('link', { name: 'Player overview' }).click();
  await expect(page.getByRole('link', { name: 'Sign in through Steam' })).toBeVisible();
  // Only one status call means the page was not reloaded.
  expect(api.calls.filter((c) => c === 'GET /api/auth/status')).toHaveLength(1);
});

test('TS-41: backend down shows Retry, which recovers', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/demos', { json: [] });
  api.down = true;
  await page.goto('/matches');
  await expect(page.getByText('Backend not reachable')).toBeVisible();
  api.down = false;
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('No demos yet.')).toBeVisible();
});

const LOGOUT = 'POST /api/auth/steam/logout';
const logoutError = { status: 500, json: { statusCode: 500, message: 'Internal server error' } };

test('TS-76: a failed sign-out shows a message until a retry succeeds', async ({ page, api }) => {
  const signOut = page.getByRole('button', { name: 'Sign out' });
  const message = page.getByText('Sign-out failed, try again');
  const wallLink = page.getByRole('link', { name: 'Sign in through Steam' });
  api.auth(signedIn());
  api.on('GET /api/demos', { json: [] });
  api.on(LOGOUT, logoutError);
  api.expectStatus(500);
  await page.goto('/matches');
  await signOut.click();
  await expect(message).toBeVisible();
  await expect(page.getByText('Runs on this PC')).toBeVisible();
  await expect(wallLink).toHaveCount(0);

  api.on(LOGOUT, { json: { ok: true } });
  await signOut.click();
  await expect(wallLink).toBeVisible();
  await expect(message).toHaveCount(0);

  // The return from Steam is a new page load.
  api.auth(signedIn());
  await page.goto('/matches');
  await expect(page.getByText('Runs on this PC')).toBeVisible();
  await expect(message).toHaveCount(0);
});

test('TS-76: a failed sign-out that ends signed out shows the wall without the message', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/demos', { json: [] });
  api.on(LOGOUT, logoutError);
  api.expectStatus(500);
  await page.goto('/matches');
  await expect(page.getByText('Runs on this PC')).toBeVisible();
  api.auth(signedOut);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('link', { name: 'Sign in through Steam' })).toBeVisible();
  await expect(page.getByText('Sign-out failed, try again')).toHaveCount(0);
});
