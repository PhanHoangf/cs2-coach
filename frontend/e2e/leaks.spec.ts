import { insights, richInsights, signedIn } from './support/data';
import { expect, test } from './support/fixtures';

test('Leak map: headline, tiles and one card per map', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/insights', { json: richInsights() });
  await page.goto('/leaks');
  await expect(page.getByText('14 matches, 140 deaths')).toBeVisible();
  await expect(page.getByText('Palace on Mirage is your biggest leak')).toBeVisible();
  await expect(page.getByText('48 of your 80 deaths on Mirage happened there.')).toBeVisible();

  const tile = (name: string) => page.locator('.leak-tile', { has: page.getByText(name, { exact: true }) });
  await expect(tile('Worst spot')).toContainText('Palace');
  await expect(tile('Worst spot')).toContainText('48 deaths, Mirage');
  await expect(tile('Weaker side')).toContainText('T 60%');
  await expect(tile('Weaker side')).toContainText('84 deaths on T, 56 on CT');
  await expect(tile('Riskiest time')).toContainText('20-45s');
  await expect(tile('Riskiest time')).toContainText('50% of deaths');

  const cards = page.locator('section', { has: page.getByRole('heading', { name: 'Where you die, by map' }) });
  await expect(cards.getByRole('heading', { level: 3 })).toHaveText(['Mirage', 'Inferno', 'Nuke']);
  await expect(cards).toContainText('8 matches · 80 deaths');
  // At most 4 places per map, Mirage has 3.
  const mirage = cards.locator('div.rounded-2xl', { has: page.getByRole('heading', { name: 'Mirage' }) });
  await expect(mirage.locator('.bar-row')).toHaveCount(3);
  await expect(mirage.locator('.bar-row').first()).toContainText('Palace');
  await expect(mirage.locator('.bar-row').first()).toContainText('48 · 60%');

  await expect(page.getByRole('heading', { name: 'When you die' })).toBeVisible();
  await expect(page.locator('.bar-row', { hasText: '20-45s' })).toContainText('50%');
});

test('Leak map: one map, one match', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/insights', { json: insights(1) });
  await page.goto('/leaks');
  await expect(page.getByText('1 match, 13 deaths')).toBeVisible();
  await expect(page.getByText('Palace on Mirage is your biggest leak')).toBeVisible();
  await expect(page.getByText('13 of your 13 deaths on Mirage happened there.')).toBeVisible();
});

test('Leak map: no matches', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/insights', { json: insights(0) });
  await page.goto('/leaks');
  await expect(page.getByText('No deaths to map yet.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Add a match' })).toBeVisible();
});
