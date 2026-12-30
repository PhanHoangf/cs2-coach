import type { Page } from '@playwright/test';
import type { MatchOverview, RoundResult, Side } from '../src/app/core/types';
import { deaths, DEMO_ID, match, ME, OUTSIDER, players, signedIn } from './support/data';
import { expect, FakeApi, test } from './support/fixtures';

const MATCH = `GET /api/demos/${DEMO_ID}`;
const BOB = players.find((p) => p.name === 'Bob')!.steamId;

const round = (
  side: Side,
  won: boolean,
  buy: RoundResult['buy'],
  plant: RoundResult['plant'] = null,
): RoundResult => ({ side, won, buy, plant });

const ROUNDS = [
  round('T', true, 'pistol', 'A'),
  round('T', false, 'eco'),
  round('T', false, 'full', 'B'),
  round('CT', false, 'pistol', 'A'),
  round('CT', true, 'full'),
  round('CT', true, 'full', 'B'),
];

/** The sample match with rounds for one player only. */
function matchWith(steamId: string, rounds = ROUNDS): MatchOverview {
  const m = match();
  m.stats.find((s) => s.steamId === steamId)!.rounds = rounds;
  return m;
}

/** Opens my match and returns the round win report on its Overview tab. */
async function openReport(page: Page, api: FakeApi, m: MatchOverview) {
  api.auth(signedIn());
  api.on(MATCH, { json: m });
  api.on(`${MATCH}/deaths`, { json: deaths(ME) });
  await page.goto(`/match/${DEMO_ID}`);
  await expect(page.getByRole('heading', { name: 'Scoreboard' })).toBeVisible();
  return page.getByRole('region', { name: 'Rounds won' });
}

test('Round win report: this match by side, buy and plant', async ({ page, api }) => {
  const report = await openReport(page, api, matchWith(ME));
  const rows = (title: string) =>
    report
      .locator('.round-group', { has: page.getByRole('heading', { name: title, exact: true }) })
      .locator('.bar-row');
  await expect(report).toContainText('3 of 6 rounds, 50%');
  await expect(rows('By side')).toHaveText([/T side\s*33%\s*1 of 3/, /CT side\s*67%\s*2 of 3/]);
  await expect(rows('By buy')).toHaveText([
    /Pistol\s*50%\s*1 of 2/,
    /Eco\s*0%\s*0 of 1/,
    /Force buy\s*–\s*0 of 0/,
    /Full buy\s*67%\s*2 of 3/,
  ]);
  await expect(rows('Post-plant, on T side')).toHaveText([
    /A site\s*100%\s*1 of 1/,
    /B site\s*0%\s*0 of 1/,
  ]);
  await expect(rows('Retake, on CT side')).toHaveText([
    /A site\s*0%\s*0 of 1/,
    /B site\s*100%\s*1 of 1/,
  ]);
  await expect(report).toContainText("Buys go by your team's average equipment");
});

test('Round win report: the buy sizes come from the backend', async ({ page, api }) => {
  const m = matchWith(ME);
  m.rules = { ...m.rules, forceBuyMin: 1700, fullBuyMin: 4200 };
  const report = await openReport(page, api, m);
  await expect(report).toContainText('eco below $1,700, force buy below $4,200');
});

test('Round win report: is about the viewed player', async ({ page, api }) => {
  api.auth(signedIn(OUTSIDER));
  api.on(MATCH, { json: matchWith(BOB, ROUNDS.slice(0, 1)) });
  api.on(`${MATCH}/deaths`, { json: deaths(BOB) });
  await page.goto(`/match/${DEMO_ID}`);
  await page.locator('.pbtn', { hasText: 'Bob' }).click();
  const report = page.getByRole('region', { name: 'Rounds won' });
  await expect(report).toContainText('1 of 1 rounds, 100%');
  await expect(report).toContainText("Buys go by Bob's team's average equipment");
});

test('Round win report: left out without rounds, and no sideways scrolling on a phone', async ({
  page,
  api,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const report = await openReport(page, api, match());
  await expect(report).toHaveCount(0);
  api.on(MATCH, { json: matchWith(ME) });
  await page.reload();
  await expect(report).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);
  expect(await report.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false);
});
