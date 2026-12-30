import type { Page } from '@playwright/test';
import type { InsightsResponse } from '../src/app/core/types';
import { insights, richInsights, rules, signedIn } from './support/data';
import { expect, FakeApi, test } from './support/fixtures';

/** Opens the Leak map and returns its round win report. */
async function openReport(page: Page, api: FakeApi, data: InsightsResponse) {
  api.auth(signedIn());
  api.on('GET /api/insights', { json: data });
  await page.goto('/leaks');
  await expect(page.getByRole('heading', { name: 'When you die' })).toBeVisible();
  const report = page.getByRole('region', { name: 'Rounds won' });
  return {
    report,
    map: (name: string) => report.getByRole('button', { name, exact: true }),
    /** The rows of a group: label, share and count. */
    rows: (title: string) =>
      report
        .locator('.round-group', { has: page.getByRole('heading', { name: title, exact: true }) })
        .locator('.bar-row'),
  };
}

test('Round win report: all maps by side, buy and plant', async ({ page, api }) => {
  const { report, map, rows } = await openReport(page, api, richInsights());
  await expect(report).toContainText('30 of 60 rounds, 50%');
  await expect(report.getByRole('group', { name: 'Map' }).getByRole('button')).toHaveText([
    'All maps',
    'Mirage',
    'Inferno',
    'Nuke',
  ]);
  await expect(map('All maps')).toHaveAttribute('aria-pressed', 'true');
  await expect(rows('By side')).toHaveText([/T side\s*40%\s*12 of 30/, /CT side\s*60%\s*18 of 30/]);
  await expect(rows('By buy')).toHaveText([
    /Pistol\s*50%\s*8 of 16/,
    /Eco\s*0%\s*0 of 10/,
    /Force buy\s*0%\s*0 of 4/,
    /Full buy\s*73%\s*22 of 30/,
  ]);
});

test('Round win report: one map, and a kind of round that was never played', async ({
  page,
  api,
}) => {
  const { report, map, rows } = await openReport(page, api, richInsights());
  await map('Mirage').click();
  await expect(map('Mirage')).toHaveAttribute('aria-pressed', 'true');
  await expect(map('All maps')).toHaveAttribute('aria-pressed', 'false');
  await expect(report).toContainText('24 of 48 rounds, 50%');
  await expect(rows('By buy').nth(2)).toHaveText(/Force buy\s*–\s*0 of 0/);
  await expect(rows('Post-plant, on T side')).toHaveText([
    /A site\s*100%\s*8 of 8/,
    /B site\s*0%\s*0 of 8/,
  ]);
  await expect(rows('Retake, on CT side')).toHaveText([
    /A site\s*0%\s*0 of 8/,
    /B site\s*100%\s*8 of 8/,
  ]);
});

test('Round win report: the buy sizes come from the backend', async ({ page, api }) => {
  const data = { ...richInsights(), rules: { ...rules, forceBuyMin: 1700, fullBuyMin: 4200 } };
  const { report } = await openReport(page, api, data);
  await expect(report).toContainText('eco below $1,700, force buy below $4,200');
});

test('Round win report: left out without rounds, and no sideways scrolling on a phone', async ({
  page,
  api,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { report } = await openReport(page, api, insights(1));
  await expect(report).toHaveCount(0);
  api.on('GET /api/insights', { json: richInsights() });
  await page.reload();
  await expect(report).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);
  expect(await report.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false);
});
