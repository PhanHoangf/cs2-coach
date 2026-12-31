import type { Page } from '@playwright/test';
import type { InsightsResponse } from '../src/app/core/types';
import { insights, richInsights, signedIn } from './support/data';
import { expect, FakeApi, test } from './support/fixtures';

/** Opens the Today page and returns its map briefing. */
async function openBriefing(page: Page, api: FakeApi, data: InsightsResponse) {
  api.auth(signedIn());
  api.on('GET /api/insights', { json: data });
  await page.goto('/');
  const briefing = page.getByRole('region', { name: 'Map briefing' });
  await expect(briefing).toBeVisible();
  return {
    briefing,
    map: (name: string) => briefing.getByRole('button', { name, exact: true }),
    tile: (name: string) =>
      briefing.locator('.briefing-tile', { has: page.getByText(name, { exact: true }) }),
  };
}

test('Map briefing: starts on the most played map, below the focus', async ({ page, api }) => {
  const { briefing, map, tile } = await openBriefing(page, api, richInsights());
  await expect(page.locator('main h2')).toHaveText([
    'Your focus',
    'Practice goal',
    'Map briefing',
    'Recent matches',
  ]);
  await expect(briefing.getByRole('group', { name: 'Map' }).getByRole('button')).toHaveText([
    'Mirage',
    'Inferno',
    'Nuke',
  ]);
  await expect(map('Mirage')).toHaveAttribute('aria-pressed', 'true');
  await expect(briefing).toContainText('From 8 matches on this map');
  await expect(briefing.locator('.small-sample')).toHaveCount(0);
  await expect(tile('Rounds won')).toContainText('50%');
  await expect(tile('Rounds won')).toContainText('24 of 48 rounds');
  await expect(tile('Weaker side')).toContainText('T 33% of 24 rounds, CT 67% of 24');
  await expect(tile('You die most at').locator('.place')).toHaveText([
    /Palace\s*48/,
    /Connector\s*24/,
    /A Ramp\s*8/,
  ]);
  await expect(tile('You kill most at').locator('.place')).toHaveText([
    /Palace\s*24/,
    /Connector\s*8/,
  ]);
  await expect(tile('Your most common mistake here')).toContainText('Untraded');
  await expect(tile('Your most common mistake here')).toContainText(
    '32 of 80 deaths went untraded.',
  );
});

test('Today: the focus card opens the latest match', async ({ page, api }) => {
  await openBriefing(page, api, richInsights());
  await expect(page.getByRole('link', { name: 'See where it happens' })).toHaveAttribute(
    'href',
    '/match/demo13',
  );
});

test('Today: the old Leak map address leads here, and the sidebar has no entry for it', async ({
  page,
  api,
}) => {
  api.auth(signedIn());
  api.on('GET /api/insights', { json: richInsights() });
  await page.goto('/leaks');
  await expect(page.getByRole('heading', { name: 'What to fix before you queue' })).toBeVisible();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link')).toHaveText([
    'Today',
    'Player overview',
    'Matches',
    'Settings',
  ]);
});

test('Map briefing: another map, with a small sample', async ({ page, api }) => {
  const { briefing, map, tile } = await openBriefing(page, api, richInsights());
  await map('Nuke').click();
  await expect(map('Nuke')).toHaveAttribute('aria-pressed', 'true');
  await expect(briefing.locator('.small-sample')).toContainText('Small sample: only 2 matches.');
  await expect(tile('Rounds won')).toContainText('2 of 4 rounds');
  await expect(tile('You die most at').locator('.place').first()).toHaveText(/Outside\s*10/);
});

test('Map briefing: a map without rounds, places or mistakes', async ({ page, api }) => {
  const data = insights(1);
  data.demos[0].places = [];
  data.demos[0].summary.tagCounts.untraded = 0;
  const { briefing, tile } = await openBriefing(page, api, data);
  await expect(briefing.locator('.small-sample')).toContainText('only 1 match.');
  await expect(tile('Rounds won')).toContainText('–');
  await expect(tile('Weaker side')).toContainText('Not played on both sides');
  await expect(briefing.getByText('No named places yet.')).toHaveCount(2);
  await expect(briefing).toContainText('Nothing stands out on this map.');
  await expect(briefing).not.toContainText(/NaN|null/);
});

test('Map briefing: no matches, and it fits a phone', async ({ page, api }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { briefing } = await openBriefing(page, api, richInsights());
  expect((await briefing.boundingBox())!.width).toBeLessThanOrEqual(390);
  expect(await briefing.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false);
  api.on('GET /api/insights', { json: insights(0) });
  await page.reload();
  await expect(page.getByText('No parsed matches with you in them yet.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Map briefing' })).toHaveCount(0);
});
