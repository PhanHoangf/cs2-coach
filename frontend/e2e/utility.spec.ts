import type { Page } from '@playwright/test';
import type { MatchOverview } from '../src/app/core/types';
import { deaths, DEMO_ID, insights, insightsWithAim, match, ME, noUtility, OUTSIDER, players, signedIn, utility } from './support/data';
import { expect, test, type FakeApi } from './support/fixtures';
import { DUST2, fakeRadarImages, onRadar } from './support/radar';

const MATCH = `GET /api/demos/${DEMO_ID}`;
const idOf = (name: string) => players.find((p) => p.name === name)!.steamId;

/** The sample match with a different utility for some players. */
function matchWith(byName: Record<string, ReturnType<typeof utility>>): MatchOverview {
  const m = match();
  for (const s of m.stats) s.utility = byName[s.name] ?? s.utility;
  return m;
}

async function openTab(page: Page, api: FakeApi, m: MatchOverview) {
  api.auth(signedIn());
  api.on(MATCH, { json: m });
  api.on(`${MATCH}/deaths`, { json: deaths(ME) });
  await page.goto(`/match/${DEMO_ID}`);
  await page.getByRole('button', { name: 'Utility', exact: true }).click();
  return page.locator('app-utility-tab');
}

/** True when the page itself scrolls sideways. A table may scroll inside its card. */
const pageOverflows = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);

test('Utility tab: my tiles and everyone in two team tables', async ({ page, api }) => {
  const tab = await openTab(
    page,
    api,
    matchWith({ Bob: utility({ enemiesFlashed: 17, enemyBlindSec: 34 }), Al: utility({ enemiesFlashed: 20 }) }),
  );
  await expect(tab.locator('dt')).toHaveText(['Enemies flashed', 'Teammates flashed', 'Flashes to kills', 'HE + molotov damage']);
  await expect(tab.locator('dd')).toHaveText([
    '14', '2.3 s average blind, 33 s in total',
    '4', '2.0 s average blind',
    '2', 'of 16 flashbangs thrown',
    '61', 'HE 41 · molotov 20 · on team 3',
  ]);

  await expect(tab.getByRole('heading', { name: "Everyone's utility" })).toBeVisible();
  await expect(tab.locator('table').first().locator('th')).toHaveText([
    'Your team', 'Flashes', 'Enemies flashed', 'Avg blind', 'Team flashed', 'Flash → kill', 'HE dmg', 'Molly dmg', 'Team dmg',
  ]);
  await expect(tab.locator('thead th:first-child')).toHaveText(['Your team', 'Enemy team']);
  // Most enemies flashed first within a team.
  await expect(tab.locator('tbody td:first-child')).toHaveText(['Bob', 'Me', 'Al', 'Ann']);
  await expect(tab.locator('tr.me')).toHaveCount(1);
  await expect(tab.locator('tr.me td')).toHaveText(['Me', '16', '14', '2.3 s', '4', '2', '41', '20', '3']);
  await expect(tab).toContainText('A flash counts when it blinds someone for more than 0.5 s.');
  await expect(tab).toContainText('whose blinded enemy your team killed before the blind wore off.');
});

test('Utility tab: the footnote takes the minimum blind from the rules', async ({ page, api }) => {
  const m = match();
  m.rules = { ...m.rules, blindMinSec: 0.7 };
  await expect(await openTab(page, api, m)).toContainText('for more than 0.7 s.');
});

test('Utility tab: a player who threw nothing', async ({ page, api }) => {
  const tab = await openTab(page, api, matchWith({ Me: noUtility() }));
  await expect(tab.locator('dd')).toHaveText([
    '0', 'none blinded', '0', 'none blinded', '0', 'no flashbangs thrown', '0', 'HE 0 · molotov 0 · on team 0',
  ]);
  await expect(tab.locator('tr.me td')).toHaveText(['Me', '0', '0', '–', '0', '0', '0', '0', '0']);
  await expect(tab).not.toContainText('NaN');
});

test('Utility tab names the viewed player', async ({ page, api }) => {
  api.auth(signedIn(OUTSIDER));
  api.on(MATCH, { json: matchWith({ Bob: utility({ enemiesFlashed: 5 }) }) });
  api.on(`${MATCH}/deaths`, { json: deaths(idOf('Bob')) });
  await page.goto(`/match/${DEMO_ID}`);
  await page.locator('.pbtn', { hasText: 'Bob' }).click();
  await page.getByRole('button', { name: 'Utility', exact: true }).click();
  const tab = page.locator('app-utility-tab');
  await expect(tab.locator('dl')).toHaveAttribute('aria-label', "Bob's utility");
  await expect(tab.locator('dd').first()).toHaveText('5');
  await expect(tab.locator('thead th:first-child')).toHaveText(["Bob's team", 'Enemy team']);
  await expect(tab.locator('tr.me td').first()).toHaveText('Bob');
  await expect(tab).toContainText("whose blinded enemy Bob's team killed");
  expect(await tab.innerText()).not.toMatch(/\b(you|your)\b/i);
});

test('Utility tab: where the viewed player\'s grenades landed in this match', async ({ page, api }) => {
  const m = match();
  m.radar = DUST2;
  const landing = { side: 'T' as const, z: 0, ...onRadar(DUST2, 100, 100) };
  for (const s of m.stats) {
    s.landings = s.name === 'Me' ? [{ type: 'smoke', ...landing }] : [{ type: 'flash', ...landing }];
  }
  await fakeRadarImages(page);
  const tab = await openTab(page, api, m);
  const card = tab.getByRole('region', { name: 'Where your grenades land' });
  await expect(card.getByRole('img')).toHaveAccessibleName(/with 1 landing marked/);
  await expect(card.locator('tbody tr')).toHaveText([/Smoke\s*1/]);
  await expect(card.getByRole('group', { name: 'Map' })).toHaveCount(0);
});

test('Overview: utility per match and by map', async ({ page, api }) => {
  const data = insightsWithAim(); // Mirage, then Inferno
  data.demos.push({ ...data.demos[0], id: 'demo2' });
  data.demos[0].utility = utility({ flashesThrown: 4, killFlashes: 1, enemiesFlashed: 5, enemyBlindSec: 10, heDamage: 100 });
  data.demos[1].utility = noUtility();
  data.demos[2].utility = utility({ flashesThrown: 4, killFlashes: 0, enemiesFlashed: 2, enemyBlindSec: 4, heDamage: 21 });
  api.auth(signedIn());
  api.on('GET /api/insights', { json: data });
  await page.goto('/overview');

  const section = page.locator('section', { has: page.getByRole('heading', { name: 'Utility', exact: true }) });
  await expect(section).toContainText('per match, 3 matches');
  const tiles = section.locator('.util');
  await expect(tiles).toHaveCount(4);
  await expect(tiles.nth(0)).toHaveText(/Enemies flashed\s*2\.3\s*2\.0 s average blind/);
  await expect(tiles.nth(1)).toHaveText(/Teammates flashed\s*2\.7\s*2\.0 s average blind/);
  await expect(tiles.nth(2)).toHaveText(/Flashes to kills\s*13%\s*1 of 8 flashbangs/);
  await expect(tiles.nth(3)).toHaveText(/HE \+ molotov damage\s*53\.7\s*HE 40\.3 · molotov 13\.3 · on team 2\.0/);

  await expect(section.locator('th')).toHaveText([
    'Map', 'Matches', 'Enemies flashed', 'Team flashed', 'Flash → kill', 'HE dmg', 'Molly dmg',
  ]);
  await expect(section.locator('tbody tr')).toHaveCount(2);
  await expect(section.locator('tbody tr').nth(0).locator('td')).toHaveText(['Mirage', '2', '3.5', '4.0', '13%', '61', '20']);
  // No flashes thrown on Inferno: a dash, not NaN.
  await expect(section.locator('tbody tr').nth(1).locator('td')).toHaveText(['Inferno', '1', '0.0', '0.0', '–', '0', '0']);
});

test('Overview: utility sits there for one match, also without flashes', async ({ page, api }) => {
  const data = insights(1);
  data.demos[0].utility = noUtility();
  api.auth(signedIn());
  api.on('GET /api/insights', { json: data });
  await page.goto('/overview');
  await expect(page.getByText('per match, 1 match', { exact: true })).toBeVisible();
  await expect(page.locator('.util').nth(2)).toHaveText(/Flashes to kills\s*–\s*no flashbangs thrown/);
  await expect(page.locator('main')).not.toContainText('NaN');
});

test('the utility tables scroll inside their card on a phone', async ({ page, api }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const tab = await openTab(page, api, match());
  await expect(tab.locator('table')).toHaveCount(2);
  expect(await pageOverflows(page)).toBe(false);

  api.on('GET /api/insights', { json: insightsWithAim() });
  await page.goto('/overview');
  await expect(page.getByRole('heading', { name: 'Utility by map' })).toBeVisible();
  expect(await pageOverflows(page)).toBe(false);
});
