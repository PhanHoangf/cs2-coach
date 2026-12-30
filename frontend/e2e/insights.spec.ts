import {
  insights,
  insightsAllNoMapData,
  insightsSomeNoMapData,
  insightsWithAim,
  richInsights,
  signedIn,
} from './support/data';
import { expect, test } from './support/fixtures';

const LEFT_OUT_ONE = 'Sight-based aim stats leave out 1 demo on maps without map data: Nuke';
const LEFT_OUT_ALL =
  'Sight-based aim stats leave out 2 demos on maps without map data: Nuke, Overpass';

test('TS-43: Insights with no demo of mine', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/insights', { json: insights(0) });
  await page.goto('/overview');
  await expect(page.getByText('No parsed demos with you in them yet')).toBeVisible();
});

test('TS-43: Insights for two matches on one map', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/insights', { json: insights(2) });
  await page.goto('/overview');
  await expect(page.getByText('2 matches, 26 deaths')).toBeVisible();
  // One map: nothing to filter by.
  await expect(page.getByRole('group', { name: 'Map', exact: true })).toHaveCount(0);
  const first = page.locator('.prio').first();
  await expect(first).toContainText('Untraded');
  await expect(first).toContainText('100%');
  await expect(first).toContainText('26 deaths');
  await expect(page.getByRole('heading', { name: 'By map', exact: true })).toBeVisible();
  // Two matches on one map: one row.
  await expect(
    page
      .locator('section', { has: page.getByRole('heading', { name: 'By map', exact: true }) })
      .locator('tbody tr'),
  ).toHaveCount(1);
  // Old blocks are gone.
  for (const name of [
    'Why you die',
    'Where you die',
    'When you die',
    'Per match',
    'Death patterns',
  ]) {
    await expect(page.getByRole('heading', { name, exact: true })).toHaveCount(0);
  }
  // No aim data: no Aim section, accuracy tile says so.
  await expect(page.getByRole('heading', { name: 'Aim', exact: true })).toHaveCount(0);
  await expect(page.getByText('not enough data')).toBeVisible();
  expect(api.calls).toContain(`GET /api/insights?steamId=${signedIn().steamId}`);
});

test('Insights: sections in order, priorities, trend and map table', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/insights', { json: richInsights() });
  await page.goto('/overview');
  await expect(
    page.getByText('Last 12 matches, compared with the 2 before · 14 matches, 140 deaths'),
  ).toBeVisible();

  const headings = page.locator('main h2');
  await expect(headings).toHaveText([
    'What to work on',
    'How you are playing',
    'You vs your lobbies',
    'Aim',
    'Utility',
    'Team play',
    'Are you improving?',
    'By map',
  ]);

  const prio = (n: number) => page.locator('.prio').nth(n - 1);
  await expect(prio(1)).toContainText('Untraded');
  await expect(prio(1)).toContainText('40%');
  await expect(prio(1)).toContainText('56 deaths');
  await expect(prio(1)).toContainText('No teammate killed your killer within 5 seconds');
  await expect(prio(2)).toContainText('Isolated');
  await expect(prio(2)).toContainText('20%');
  await expect(prio(3)).toContainText('Unused utility');
  await expect(prio(3)).toContainText('10%');
  await expect(page.locator('.ring-accent')).toHaveCount(1);
  await expect(page.locator('.ring-accent')).toContainText('Priority 1');

  const tile = (name: string) =>
    page.locator('.stat', { has: page.getByText(name, { exact: true }) });
  await expect(tile('K / D')).toContainText(/\d\.\d\d/);
  await expect(tile('K / D')).toContainText(/(up|down) from \d\.\d\d/);
  await expect(tile('ADR')).toContainText(/(up|down) from \d+/);
  await expect(tile('Accuracy')).toContainText('31%');
  await expect(tile('Accuracy')).toContainText('70 of 226 shots');

  // 3 opening kills and 2 opening deaths in each of the last 12 matches of 20 rounds.
  await expect(tile('Opening duels')).toContainText('60%');
  await expect(tile('Opening duels')).toContainText('36 of 60 won');
  await expect(tile('Opening duels')).toContainText('taken in 25% of rounds');

  await expect(page.locator('app-aim-summary')).toContainText('8.1°, 24 duels');

  await expect(page.getByText('K / D, last 12 matches')).toBeVisible();
  await expect(page.getByText('Untraded deaths, % per match')).toBeVisible();
  await expect(page.locator('[role=img][aria-label^="K / D per match"] > div')).toHaveCount(12);
  await expect(
    page.locator('[role=img][aria-label^="Untraded deaths per match"] > div'),
  ).toHaveCount(12);

  const rows = page
    .locator('section', { has: page.getByRole('heading', { name: 'By map', exact: true }) })
    .locator('tbody tr');
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText('Mirage');
  await expect(rows.first().locator('td').nth(1)).toHaveText('8');
  await expect(rows.nth(1)).toContainText('Inferno');
  await expect(rows.nth(2)).toContainText('Nuke');
  await expect(rows.locator('td:nth-child(3)')).toHaveText(['75%', '25%', '50%']);
  await expect(rows.first().locator('td').nth(5)).toHaveText(/\d+%/);
  for (const name of ['Why you die', 'Where you die', 'When you die', 'Per match']) {
    await expect(page.getByRole('heading', { name, exact: true })).toHaveCount(0);
  }
});

test('Insights: a picked map narrows the whole page to its matches', async ({ page, api }) => {
  const data = richInsights();
  data.reanalysing = [
    { id: 'q1', map: 'de_inferno' },
    { id: 'q2', map: 'de_mirage' },
  ];
  data.noMapData = [{ id: 'demo3', map: 'de_nuke' }];
  api.auth(signedIn());
  api.on('GET /api/insights', { json: data });
  await page.goto('/overview');
  const maps = page.getByRole('group', { name: 'Map', exact: true });
  await expect(maps.getByRole('button')).toHaveText([
    'All maps',
    'Mirage · 8',
    'Inferno · 4',
    'Nuke · 2',
  ]);
  await expect(maps.locator('[aria-pressed=true]')).toHaveText('All maps');
  const accuracy = page.locator('.stat', { has: page.getByText('Accuracy', { exact: true }) });
  await expect(page.getByText('Re-analysing: Inferno, Mirage')).toBeVisible();
  await expect(page.getByText(LEFT_OUT_ONE)).toBeVisible();

  await maps.getByRole('button', { name: 'Inferno · 4' }).click();
  await expect(maps.locator('[aria-pressed=true]')).toHaveText('Inferno · 4');
  await expect(page.getByText('4 matches, 40 deaths')).toBeVisible();
  // Untraded: 5 of 10 deaths in the two early Inferno matches, 3 of 10 in the two late ones.
  await expect(page.locator('.prio').first()).toContainText('Untraded');
  await expect(page.locator('.prio').first()).toContainText('16 deaths');
  await expect(accuracy).toContainText('20 of 50 shots');
  await expect(page.getByText('K / D, last 4 matches')).toBeVisible();
  await expect(page.getByText('Re-analysing: Inferno', { exact: true })).toBeVisible();
  await expect(page.getByText(/Sight-based aim stats leave out/)).toHaveCount(0);
  await expect(page.getByText('Clutches won, all matches on Inferno')).toBeVisible();
  // One map leaves nothing to compare.
  await expect(page.getByRole('heading', { name: /by map$/i })).toHaveCount(0);

  await maps.getByRole('button', { name: 'Nuke · 2' }).click();
  await expect(accuracy).toContainText('not enough data');
  await expect(page.getByText(LEFT_OUT_ONE)).toBeVisible();

  await maps.getByRole('button', { name: 'All maps' }).click();
  await expect(page.getByText(/14 matches, 140 deaths/)).toBeVisible();
  await expect(page.getByRole('heading', { name: /by map$/i })).toHaveCount(2);
  expect(api.calls.filter((c) => c.startsWith('GET /api/insights'))).toHaveLength(1);
});

test('Insights: win rate and the results of the last 12 matches', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/insights', { json: richInsights() });
  await page.goto('/overview');
  const form = page.locator('.form');
  await expect(form).toContainText('58%');
  await expect(form).toContainText('7 won, 4 lost, 1 drawn');
  await expect(form).toContainText('up from 50%');
  const results = form.getByRole('listitem');
  await expect(results).toHaveText([...'WDWLLWLWWWWL']);
  await expect(form.getByRole('link').last()).toHaveAttribute('href', '/match/demo13');
  await expect(form.getByRole('link', { name: 'Loss 9:13, Mirage, 2026-12-14' })).toBeVisible();

  await page.getByRole('button', { name: 'Nuke · 2' }).click();
  await expect(results).toHaveCount(2);
  await expect(form).toContainText('1 won, 0 lost, 1 drawn');
});

test('Insights: a match without a score has no result', async ({ page, api }) => {
  const data = insights(1);
  data.demos[0].score = null;
  api.auth(signedIn());
  api.on('GET /api/insights', { json: data });
  await page.goto('/overview');
  await expect(page.getByRole('heading', { name: 'How you are playing' })).toBeVisible();
  await expect(page.locator('.form')).toHaveCount(0);
});

test('Insights: too few opening duels have no win rate', async ({ page, api }) => {
  const data = insights(1);
  Object.assign(data.demos[0], { openingKills: 2, openingDeaths: 0 });
  api.auth(signedIn());
  api.on('GET /api/insights', { json: data });
  await page.goto('/overview');
  const tile = page.locator('.stat', { has: page.getByText('Opening duels', { exact: true }) });
  await expect(tile).toContainText('–');
  await expect(tile).toContainText('2 of 2 won');

  Object.assign(data.demos[0], { openingKills: 0 });
  await page.reload();
  await expect(tile).toContainText('–');
  await expect(tile).toContainText('no opening duels');
  await expect(tile).not.toContainText('taken in');
});

test('Insights: every stat next to the average of the lobby', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/insights', { json: insightsWithAim() });
  await page.goto('/overview');
  const lobbies = page.locator('app-lobby-comparison');
  const row = (name: string) =>
    lobbies.locator('.versus', { has: page.getByText(name, { exact: true }) });
  const reads = async (name: string, you: string, lobby: string, verdict?: 'better' | 'worse') => {
    const said = verdict ? `${you} ${verdict} than the lobby` : you;
    await expect(row(name).locator('.num')).toHaveText([said, lobby]);
    await expect(row(name).locator('.text-win')).toHaveCount(verdict === 'better' ? 1 : 0);
    await expect(row(name).locator('.text-loss')).toHaveCount(verdict === 'worse' ? 1 : 0);
  };
  await expect(page.getByText('the other players in the same 2 matches, on average')).toBeVisible();
  await reads('K / D', '0.77', '1.00', 'worse');
  await reads('ADR', '80', '75', 'better');
  await reads('Headshots', '50%', '40%', 'better');
  await reads('Opening duels taken', '25%', '19%');
  await reads('Opening duels won', '60%', '49%', 'better');
  await reads('Trade kills', '3.0', '3.0');
  await reads('Enemies flashed', '14.0', '10.0', 'better');
  await reads('HE + molotov damage', '61.0', '70.0', 'worse');
  // Lower is better for these two.
  await reads('Crosshair placement', '8.1°', '7.4°', 'worse');
  await reads('Time to damage', '560 ms', '610 ms', 'better');
  await reads('Accuracy (enemy spotted)', '31%', '27%', 'better');
  await reads('Counter-strafing', '78%', '78%');
});

test('Insights: the lobby follows the picked map, and has no value from nothing', async ({
  page,
  api,
}) => {
  const data = richInsights();
  // The two Nuke matches: no opening duel, and a weaker lobby.
  for (const d of data.demos.filter((x) => x.map === 'de_nuke')) {
    Object.assign(d, { openingKills: 0, openingDeaths: 0 });
    d.lobby.damage = 9000;
  }
  api.auth(signedIn());
  api.on('GET /api/insights', { json: data });
  await page.goto('/overview');
  const lobbies = page.locator('app-lobby-comparison');
  const cells = (name: string) =>
    lobbies.locator('.versus', { has: page.getByText(name, { exact: true }) }).locator('.num');
  await expect(cells('ADR').last()).toHaveText('71');
  await expect(cells('Accuracy (enemy spotted)')).toHaveCount(2);

  await page.getByRole('button', { name: 'Nuke · 2' }).click();
  await expect(cells('ADR').last()).toHaveText('50');
  await expect(cells('Opening duels won')).toHaveText(['–', '49%']);
  await expect(cells('Accuracy (enemy spotted)')).toHaveCount(0);
});

test('Insights: the trend title follows the priority-1 tag', async ({ page, api }) => {
  const data = richInsights();
  for (const d of data.demos) {
    d.summary.tagCounts.untraded = 0;
    d.summary.tagCounts.isolated = 6;
  }
  data.summary.tagCounts.untraded = 0;
  data.summary.tagCounts.isolated = 84;
  api.auth(signedIn());
  api.on('GET /api/insights', { json: data });
  await page.goto('/overview');
  await expect(page.getByText('Isolated deaths, % per match')).toBeVisible();
  await expect(page.getByText('Untraded deaths, % per match')).toHaveCount(0);
});

test('Insights: fewer than 12 matches, no earlier ones to compare', async ({ page, api }) => {
  const data = richInsights();
  data.demos = data.demos.slice(0, 3);
  api.auth(signedIn());
  api.on('GET /api/insights', { json: data });
  await page.goto('/overview');
  await expect(page.getByText('K / D, last 3 matches')).toBeVisible();
  await expect(page.locator('[role=img][aria-label^="K / D per match"] > div')).toHaveCount(3);
  await expect(page.getByText(/(up|down) from/)).toHaveCount(0);
  await expect(page.getByText(/kills, \d+ deaths/)).toBeVisible();
});

test('Insights: one match shows no trend', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/insights', { json: insights(1) });
  await page.goto('/overview');
  await expect(page.getByText('Play at least two matches to see a trend.')).toBeVisible();
});

test('TS-211: Insights aim section', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/insights', { json: insightsWithAim() });
  await page.goto('/overview');
  const aim = page.locator('app-aim-summary');
  await expect(page.getByRole('heading', { name: 'Aim', exact: true })).toBeVisible();
  await expect(aim).toContainText('8.1°, 24 duels');
  await expect(aim).toContainText('560 ms, 21 duels');
  // Only the pooled card: no weapon-class or per-match tables.
  await expect(page.getByText('By weapon class')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Open' })).toHaveCount(0);
  await expect(page.getByText('Re-analysing: Nuke')).toBeVisible();
  await expect(page.getByText(/Sight-based aim stats leave out/)).toHaveCount(0);
  expect(await page.locator('body').innerText()).not.toMatch(
    /time to first hit|time to kill|\bTTK\b/i,
  );

  // Some demos on a map without map data: the left-out line names the map.
  api.on('GET /api/insights', { json: insightsSomeNoMapData() });
  await page.goto('/overview');
  await expect(page.getByText(LEFT_OUT_ONE)).toBeVisible();
});

test('TS-212: Insights where every demo has no map data', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/insights', { json: insightsAllNoMapData() });
  await page.goto('/overview');
  const aim = page.locator('app-aim-summary');
  await expect(aim.locator('dt')).toHaveText([
    'Crosshair placement',
    'Time to damage',
    'Accuracy (enemy spotted)',
    'Spray accuracy',
    'Headshot accuracy',
    'Counter-strafing',
  ]);
  for (const i of [0, 1, 2, 3, 5]) await expect(aim.locator('dd').nth(i)).toHaveText(/^–/);
  await expect(aim.locator('dd').nth(4)).toContainText('18%, 13 / 71 hits');
  await expect(page.getByText(LEFT_OUT_ALL)).toBeVisible();
});

test('TS-138: Insights with no ready demos but some re-analysing', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/insights', {
    json: { ...insights(0), aim: null, reanalysing: [{ id: 'q', map: 'de_nuke' }] },
  });
  await page.goto('/overview');
  await expect(page.getByText('No parsed demos with you in them yet')).toBeVisible();
  await expect(page.getByText('Re-analysing: Nuke')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Aim', exact: true })).toHaveCount(0);
});

test('Insights: a failed load says so', async ({ page, api }) => {
  api.auth(signedIn());
  api.expectStatus(500);
  api.on('GET /api/insights', { status: 500, json: {} });
  await page.goto('/overview');
  await expect(page.getByRole('alert')).toHaveText(/Could not load your matches/);
});
