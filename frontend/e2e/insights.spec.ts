import { insights, insightsWithAim, signedIn } from './support/data';
import { expect, test } from './support/fixtures';

test('TS-43: Insights with no demo of mine', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/insights', { json: insights(0) });
  await page.goto('/overview');
  await expect(page.getByText('No parsed demos with you in them yet')).toBeVisible();
});

test('TS-43: Insights charts for my account', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/insights', { json: insights(2) });
  await page.goto('/overview');
  await expect(page.getByText('26 deaths over 2 matches.')).toBeVisible();
  await expect(page.locator('.bar-row', { hasText: 'Untraded' })).toContainText('100%');
  await expect(page.locator('.bar-row', { hasText: 'Palace' })).toContainText('26');
  await expect(page.locator('.card', { has: page.getByRole('heading', { name: 'Per match', exact: true }) }).first().locator('tbody tr')).toHaveCount(2);
  expect(api.calls).toContain(`GET /api/insights?steamId=${signedIn().steamId}`);
});

test('TS-137: Insights Aim section', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/insights', { json: insightsWithAim() });
  await page.goto('/overview');
  const card = page.locator('.card', { has: page.getByRole('heading', { name: 'Aim', exact: true }) });
  await expect(page.getByRole('heading', { name: 'Aim', exact: true })).toBeVisible();
  await expect(card).toContainText('6.4°, 11 duels');
  await expect(card).toContainText('94 ms, 14 duels');
  await expect(card.locator('table').first().locator('th', { hasText: 'First hit' })).toBeVisible();
  await expect(card.locator('table').first().locator('tbody tr')).toHaveCount(2);
  const perMatch = card.locator('table').nth(1).locator('tbody tr');
  await expect(perMatch).toHaveCount(2);
  await expect(perMatch.first()).toContainText('Mirage');
  await expect(perMatch.first()).toContainText('2026-12-01');
  await expect(perMatch.first().getByRole('link', { name: 'Open' })).toHaveAttribute('href', '/match/demo0');
  await expect(page.getByText('Re-analysing: Nuke')).toBeVisible();
  await expect(page.getByText('26 deaths over 2 matches.')).toBeVisible();
  expect(await page.locator('body').innerText()).not.toMatch(/time to damage|\bTTD\b/i);
});

test('TS-138: Insights with no ready demos but some re-analysing', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/insights', { json: { ...insights(0), aim: null, reanalysing: [{ id: 'q', map: 'de_nuke' }] } });
  await page.goto('/overview');
  await expect(page.getByText('No parsed demos with you in them yet')).toBeVisible();
  await expect(page.getByText('Re-analysing: Nuke')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Aim', exact: true })).toHaveCount(0);
});
