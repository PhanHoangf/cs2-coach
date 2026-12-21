import { demo, DEMO_ID, signedIn, signedOut } from './support/data';
import { expect, test } from './support/fixtures';

for (const path of ['/', `/match/${DEMO_ID}`, '/insights', '/valve']) {
  test(`TS-39: signed out, ${path} shows only the wall`, async ({ page, api }) => {
    api.auth(signedOut);
    await page.goto(path);
    await expect(page.getByRole('link', { name: 'Sign in through Steam' })).toHaveAttribute('href', '/api/auth/steam/login');
    await expect(page.getByRole('navigation')).toHaveCount(0);
    await page.waitForLoadState('networkidle');
    expect(new Set(api.calls)).toEqual(new Set(['GET /api/auth/status']));
  });
}

test('TS-39: a failed sign-in shows the message and cleans the address', async ({ page, api }) => {
  api.auth(signedOut);
  await page.goto('/?signin=failed');
  await expect(page.getByText('Steam sign-in failed, try again')).toBeVisible();
  await expect(page).toHaveURL('/');
});

test('TS-41: a 401 brings the wall back without a reload', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/demos', { json: [demo()] });
  api.on('GET /api/insights', { status: 401, json: { message: 'Sign in through Steam first' } });
  api.expectStatus(401);
  await page.goto('/');
  await expect(page.getByText('Playing as Me')).toBeVisible();
  await page.getByRole('link', { name: 'Insights' }).click();
  await expect(page.getByRole('link', { name: 'Sign in through Steam' })).toBeVisible();
  // Only one status call means the page was not reloaded.
  expect(api.calls.filter((c) => c === 'GET /api/auth/status')).toHaveLength(1);
});

test('TS-41: backend down shows Retry, which recovers', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/demos', { json: [] });
  api.down = true;
  await page.goto('/');
  await expect(page.getByText('Backend not reachable')).toBeVisible();
  api.down = false;
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('No demos yet.')).toBeVisible();
});
