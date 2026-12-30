import type { Locator, Page } from '@playwright/test';
import type { Clutch, MatchOverview, PlaceStats, PlayerStats } from '../src/app/core/types';
import {
  deaths,
  DEMO_ID,
  insights,
  insightsWithAim,
  match,
  ME,
  noTrades,
  OUTSIDER,
  players,
  signedIn,
  trades,
} from './support/data';
import { expect, test, type FakeApi } from './support/fixtures';

const MATCH = `GET /api/demos/${DEMO_ID}`;
const idOf = (name: string) => players.find((p) => p.name === name)!.steamId;

const clutch = (over: Partial<Clutch> = {}): Clutch => ({
  round: 1,
  side: 'T',
  versus: 2,
  kills: 1,
  won: false,
  ...over,
});

/** 10 deaths, 6 of them on T side. The kill at the unnamed place is not listed. */
const PLACES: PlaceStats[] = [
  { place: 'Palace', side: 'T', kills: 2, deaths: 6 },
  { place: 'Palace', side: 'CT', kills: 1, deaths: 0 },
  { place: 'Connector', side: 'CT', kills: 1, deaths: 3 },
  { place: 'A Ramp', side: 'CT', kills: 0, deaths: 1 },
  { place: '', side: 'T', kills: 1, deaths: 0 },
];

/** The sample match with other team play for some players. The one who `died` did so in round 1. */
function matchWith(
  byName: Record<string, Partial<Pick<PlayerStats, 'trades' | 'clutches' | 'places'>>>,
  died?: string,
): MatchOverview {
  const m = match();
  for (const s of m.stats) Object.assign(s, byName[s.name]);
  if (died) m.kills = [{ round: 1, victim: idOf(died) } as MatchOverview['kills'][number]];
  return m;
}

async function openTab(page: Page, api: FakeApi, m: MatchOverview) {
  api.auth(signedIn());
  api.on(MATCH, { json: m });
  api.on(`${MATCH}/deaths`, { json: deaths(ME) });
  await page.goto(`/match/${DEMO_ID}`);
  await page.getByRole('button', { name: 'Team play', exact: true }).click();
  return page.locator('app-team-play-tab');
}

const pageOverflows = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);

test('Team play tab: my trade tiles, my clutches and everyone in two team tables', async ({
  page,
  api,
}) => {
  const tab = await openTab(
    page,
    api,
    matchWith({
      Me: { clutches: [clutch(), clutch({ round: 5, side: 'CT', versus: 1, won: true })] },
      Bob: { trades: trades({ traded: 5 }) },
    }),
  );
  await expect(tab.locator('dl')).toHaveAttribute('aria-label', 'Your trades');
  await expect(tab.locator('dt')).toHaveText([
    'Trade kills',
    'Traded by teammates',
    'Close trades',
    'Close, untraded',
  ]);
  await expect(tab.locator('dd')).toHaveText([
    '3',
    '25% of 12 chances',
    '4',
    '33% of 12 chances',
    '2',
    '29% of 7 close chances',
    '1',
    '14% of 7 close chances',
  ]);

  const mine = tab.getByRole('region', { name: 'Your clutches' });
  await expect(mine.locator('tbody tr').nth(0).locator('td')).toHaveText([
    'Round 1',
    '1v2',
    'T',
    '1',
    'Lost',
  ]);
  await expect(mine.locator('tbody tr').nth(1).locator('td')).toHaveText([
    'Round 5',
    '1v1',
    'CT',
    '1',
    'Won',
  ]);
  await expect(mine).toContainText('when you are the last one alive');

  const everyone = tab.getByRole('region', { name: "Everyone's team play" });
  await expect(everyone.locator('table').first().locator('th')).toHaveText([
    'Your team',
    'Chances',
    'Trade kills',
    'Traded by teammates',
    'Close chances',
    'Close trades',
    'Close, untraded',
    'Clutches won',
  ]);
  // Most trade kills first within a team.
  await expect(everyone.locator('tbody td:first-child')).toHaveText(['Bob', 'Me', 'Ann', 'Al']);
  await expect(everyone.locator('tr.me td')).toHaveText([
    'Me',
    '12',
    '3',
    '4',
    '7',
    '2',
    '1',
    '1/2',
  ]);
  await expect(everyone.locator('tbody tr').first().locator('td').last()).toHaveText('–');
});

test('Team play tab: the explanation takes its numbers from the rules', async ({ page, api }) => {
  const m = match();
  m.rules = { ...m.rules, isolatedDist: 700, tradeWindowSec: 4 };
  const tab = await openTab(page, api, m);
  await expect(tab).toContainText('while you were alive, and a close one is within 700 units.');
  await expect(tab).toContainText('A trade kills the killer within 4 s.');
});

test('Team play tab: a clutch round opens the death of that round, others are plain text', async ({
  page,
  api,
}) => {
  const tab = await openTab(
    page,
    api,
    matchWith({ Me: { clutches: [clutch(), clutch({ round: 5, won: true })] } }, 'Me'),
  );
  const mine = tab.getByRole('region', { name: 'Your clutches' });
  await expect(mine.getByRole('button')).toHaveText(['Round 1']);
  await mine.getByRole('button', { name: 'Round 1' }).click();
  await expect(page.getByRole('button', { name: 'My deaths' })).toHaveClass(/\bon\b/);
  await expect(page.locator('app-deaths-tab')).toBeVisible();
});

test('Team play tab: a player without chances or clutches', async ({ page, api }) => {
  const tab = await openTab(page, api, matchWith({ Me: { trades: noTrades() } }));
  await expect(tab.locator('dd')).toHaveText([
    '0',
    'no chances',
    '0',
    'no chances',
    '0',
    'no close chances',
    '0',
    'no close chances',
  ]);
  await expect(tab).toContainText('No clutches in this match.');
  await expect(tab).not.toContainText('NaN');
});

test('Team play tab names the viewed player', async ({ page, api }) => {
  api.auth(signedIn(OUTSIDER));
  api.on(MATCH, { json: matchWith({ Bob: { clutches: [clutch()], places: PLACES } }) });
  api.on(`${MATCH}/deaths`, { json: deaths(idOf('Bob')) });
  await page.goto(`/match/${DEMO_ID}`);
  await page.locator('.pbtn', { hasText: 'Bob' }).click();
  await page.getByRole('button', { name: 'Team play', exact: true }).click();
  const tab = page.locator('app-team-play-tab');
  await expect(tab.locator('dl')).toHaveAttribute('aria-label', "Bob's trades");
  await expect(tab.getByRole('heading', { name: "Bob's clutches" })).toBeVisible();
  await expect(tab).toContainText('when Bob is the last one alive');
  await expect(tab).toContainText('while Bob was alive');
  await expect(tab).toContainText("where Bob stood. Share is the share of Bob's deaths in this match.");
  await expect(tab.locator('tr.me td').first()).toHaveText('Bob');
  expect(await tab.innerText()).not.toMatch(/\b(you|your)\b/i);
});

/** The callout report of the open tab, with the cells of every row. */
function callouts(tab: Locator) {
  const report = tab.getByRole('region', { name: 'Kills and deaths by callout' });
  return {
    report,
    side: (name: string) => report.getByRole('button', { name, exact: true }),
    rows: () =>
      report
        .locator('tbody tr')
        .evaluateAll((trs) =>
          trs.map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent!.trim())),
        ),
  };
}

test('Callout report: kills, deaths and share of deaths, for both sides or one', async ({
  page,
  api,
}) => {
  const tab = await openTab(page, api, matchWith({ Me: { places: PLACES } }));
  const { report, side, rows } = callouts(tab);
  await expect(report.locator('th')).toHaveText(['Place', 'Kills', 'Deaths', 'Share']);
  await expect(side('All')).toHaveAttribute('aria-pressed', 'true');
  await expect(report).toContainText('where you stood. Share is the share of your deaths in this match.');
  expect(await rows()).toEqual([
    ['Palace', '3', '6', '60%'],
    ['Connector', '1', '3', '30%'],
    ['A Ramp', '0', '1', '10%'],
  ]);

  await side('T').click();
  await expect(side('T')).toHaveAttribute('aria-pressed', 'true');
  await expect(side('All')).toHaveAttribute('aria-pressed', 'false');
  await expect(report).toContainText('your deaths in this match on T side.');
  expect(await rows()).toEqual([['Palace', '2', '6', '100%']]);

  await side('CT').click();
  expect(await rows()).toEqual([
    ['Connector', '1', '3', '75%'],
    ['A Ramp', '0', '1', '25%'],
    ['Palace', '1', '0', '0%'],
  ]);
});

test('Callout report: no named places, and a side without kills or deaths', async ({
  page,
  api,
}) => {
  const places: PlaceStats[] = [{ place: '', side: 'T', kills: 1, deaths: 2 }];
  const { report, side } = callouts(await openTab(page, api, matchWith({ Me: { places } })));
  await expect(report).toContainText('No named places.');
  await side('CT').click();
  await expect(report).toContainText('No kills or deaths on CT side.');
  await expect(report).not.toContainText('NaN');
});

test('Overview: trades per match and clutches over all matches', async ({ page, api }) => {
  const data = insightsWithAim();
  data.demos[0].clutches = [clutch({ versus: 1, won: true }), clutch({ versus: 1 })];
  data.demos[1].clutches = [clutch({ versus: 1, won: true }), clutch({ versus: 3 })];
  data.demos[1].trades = trades({ chances: 8, traded: 4 });
  api.auth(signedIn());
  api.on('GET /api/insights', { json: data });
  await page.goto('/overview');

  const section = page.locator('section', {
    has: page.getByRole('heading', { name: 'Team play', exact: true }),
  });
  const tiles = section.locator('.trade');
  await expect(tiles).toHaveCount(4);
  await expect(tiles.nth(0)).toHaveText(/Trade kills\s*3\.5\s*35% of 20 chances/);
  await expect(tiles.nth(1)).toHaveText(/Traded by teammates\s*4\.0\s*40% of 20 chances/);
  await expect(tiles.nth(2)).toHaveText(/Close trades\s*2\.0\s*29% of 14 close chances/);
  await expect(tiles.nth(3)).toHaveText(/Close, untraded\s*1\.0\s*14% of 14 close chances/);
  await expect(section.locator('.clutch')).toHaveText([
    /1v1\s*2 of 3\s*67% won/,
    /1v2\s*–\s*none played/,
    /1v3\s*0 of 1\s*0% won/,
    /1v4\s*–\s*none played/,
    /1v5\s*–\s*none played/,
  ]);
  await expect(section).toContainText('while you were alive, and a close one is within 900 units.');
});

test('Overview: no trade chances and no clutches', async ({ page, api }) => {
  const data = insights(1);
  data.demos[0].trades = noTrades();
  api.auth(signedIn());
  api.on('GET /api/insights', { json: data });
  await page.goto('/overview');
  await expect(page.locator('.trade').first()).toHaveText(/Trade kills\s*0\.0\s*no chances/);
  await expect(page.locator('main')).not.toContainText('NaN');
});

test('team play fits a phone without sideways scrolling', async ({ page, api }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const places = PLACES.map((p) => ({ ...p, place: p.place && `${p.place} LongPlaceName` }));
  const tab = await openTab(page, api, matchWith({ Me: { clutches: [clutch()], places } }, 'Me'));
  await expect(tab.locator('table')).toHaveCount(4);
  // My clutches and callouts are short enough to fit without scrolling their cards either.
  for (const name of ['Your clutches', 'Kills and deaths by callout']) {
    const card = tab.getByRole('region', { name });
    expect(await card.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false);
  }
  expect(await pageOverflows(page)).toBe(false);

  api.on('GET /api/insights', { json: insightsWithAim() });
  await page.goto('/overview');
  await expect(page.getByRole('heading', { name: 'Team play', exact: true })).toBeVisible();
  expect(await pageOverflows(page)).toBe(false);
});
