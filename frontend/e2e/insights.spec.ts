import { insights, signedIn } from './support/data';
import { expect, test } from './support/fixtures';

test('TS-43: Insights with no demo of mine', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/insights', { json: insights(0) });
  await page.goto('/insights');
  await expect(page.getByText('No parsed demos with you in them yet')).toBeVisible();
});

test('TS-43: Insights charts for my account', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/insights', { json: insights(2) });
  await page.goto('/insights');
  await expect(page.getByText('26 deaths over 2 matches.')).toBeVisible();
  await expect(page.locator('.bar-row', { hasText: 'Untraded' })).toContainText('100%');
  await expect(page.locator('.bar-row', { hasText: 'Palace' })).toContainText('26');
  await expect(page.locator('tbody tr')).toHaveCount(2);
  expect(api.calls).toContain(`GET /api/insights?steamId=${signedIn().steamId}`);
});
