import type { Page } from '@playwright/test';
import {
  aim,
  aimMetrics,
  aimNoMapData,
  deaths,
  DEMO_ID,
  match,
  ME,
  OUTSIDER,
  players,
  signedIn,
} from './support/data';
import { expect, test, type FakeApi } from './support/fixtures';

const MATCH = `GET /api/demos/${DEMO_ID}`;
const AIM = `${MATCH}/aim`;
const BOB = players.find((p) => p.name === 'Bob')!.steamId;

async function openMine(page: Page, api: FakeApi, aimJson: unknown) {
  api.auth(signedIn());
  api.on(MATCH, { json: match() });
  api.on(`${MATCH}/deaths`, { json: deaths(ME) });
  api.on(AIM, { json: aimJson });
  await page.goto(`/match/${DEMO_ID}`);
}

const NO_MAP = 'Not available on this map (no map data)';
const FORBIDDEN = /time to first hit|time to kill|\bTTK\b|leetify/i;

test('TS-207: Aim tab shows six aim stats', async ({ page, api }) => {
  await openMine(page, api, aim(ME));
  await expect(page.locator('.tabs button')).toHaveText([
    'Overview',
    'My deaths',
    'Heat map',
    '2D breakdown',
    'Stats',
    'Utility',
    'Team play',
    'Coach',
  ]);
  expect(api.calls.some((c) => c.includes('/aim'))).toBe(false);

  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  const tab = page.locator('app-aim-tab');
  // The Stats tab shows stat tiles (a label plus a value and a note), not the summary strip.
  await expect(tab.locator('dt')).toHaveText([
    'Crosshair placement',
    'Time to damage',
    'Accuracy (enemy spotted)',
    'Spray accuracy',
    'Headshot accuracy',
    'Counter-strafing',
  ]);
  expect(api.calls).toContain(`${AIM}?steamId=${ME}`);
  await expect(tab.locator('dd')).toHaveText([
    '8.1°',
    'match avg 7.9°',
    '560 ms',
    'match avg 560 ms',
    '31%',
    '70 of 226 shots',
    '24%',
    '30 of 125 spray shots',
    '18%',
    '13 of 71 hits',
    '78%',
    'median 21 u/s',
  ]);
  const tips = [
    /close to but not exactly what the player saw/,
    /Values of 1 s or more are left out/,
    /crosshair on or very near an enemy in sight/,
    /sprays of 3 or more shots/,
    /AWP hits are left out/,
    /Crouched shots are left out/,
  ];
  for (const [i, tip] of tips.entries())
    await expect(tab.locator('dt').nth(i)).toHaveAttribute('title', tip);

  await expect(tab.getByRole('heading', { name: 'Aim by weapon' })).toBeVisible();
  const weapons = tab.locator('table').first();
  await expect(weapons.locator('thead th')).toHaveText([
    'Weapon',
    'Placement °',
    'TTD ms',
    'Accuracy %',
    'Spray %',
    'HS acc %',
    'Strafed %',
  ]);
  await expect(weapons.locator('th', { hasText: 'TTD ms' })).toHaveAttribute(
    'title',
    'Time to damage',
  );
  await expect(weapons.locator('tbody tr')).toHaveCount(2);
  await expect(weapons.locator('tbody tr td:first-child')).toHaveText(['Rifle', 'Pistol']);
  await expect(tab.getByRole('heading', { name: 'Duels and trades' })).toBeVisible();
  await expect(tab.locator('tr.me')).toContainText('Me');
  expect(await tab.innerText()).not.toMatch(
    new RegExp(`${FORBIDDEN.source}|Not available on this map`, 'i'),
  );
});

test('TS-208: rifle-only stats show a dash in non-rifle rows', async ({ page, api }) => {
  await openMine(page, api, aim(ME));
  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  const weapons = page.locator('app-aim-tab table').first();
  const rifle = weapons.locator('tbody tr', { hasText: 'Rifle' });
  const pistol = weapons.locator('tbody tr', { hasText: 'Pistol' });
  // Cells: label, placement, TTD, accuracy, spray, headshot, strafed.
  await expect(rifle.locator('td').nth(4)).toHaveText('24');
  await expect(rifle.locator('td').nth(6)).toHaveText('78');
  await expect(pistol.locator('td').nth(4)).toHaveText('–');
  await expect(pistol.locator('td').nth(6)).toHaveText('–');
});

test('TS-209: a map without map data', async ({ page, api }) => {
  await openMine(page, api, aimNoMapData(ME));
  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  const tab = page.locator('app-aim-tab');
  await expect(tab.locator('dd')).toHaveText([
    '–',
    NO_MAP,
    '–',
    NO_MAP,
    '–',
    NO_MAP,
    '–',
    NO_MAP,
    '18%',
    '13 of 71 hits',
    '–',
    NO_MAP,
  ]);
  const rows = tab.locator('table').first().locator('tbody tr');
  await expect(rows).toHaveCount(2);
  for (const row of await rows.all()) {
    for (const i of [1, 2, 3, 4, 6]) await expect(row.locator('td').nth(i)).toHaveText('–');
    await expect(row.locator('td').nth(5)).toHaveText('18');
  }
});

test('TS-133: not enough data', async ({ page, api }) => {
  const a = aim(ME);
  a.viewed!.overall = aimMetrics({ ttd: { ms: null, n: 2 }, placement: { deg: null, n: 1 } });
  a.viewed!.byClass.pistol = aimMetrics({ ttd: { ms: null, n: 2 } });
  await openMine(page, api, a);
  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  const tab = page.locator('app-aim-tab');
  await expect(tab.locator('dd').nth(0)).toHaveText('–');
  await expect(tab.locator('dd').nth(2)).toHaveText('–');
  const pistol = tab.locator('table').first().locator('tbody tr', { hasText: 'Pistol' });
  await expect(pistol.locator('td').nth(2)).toHaveText('–');
});

test('TS-134: re-analysing state', async ({ page, api }) => {
  await openMine(page, api, {
    steamId: ME,
    status: 'reanalysing',
    mapData: true,
    viewed: null,
    players: [],
    match: null,
  });
  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  await expect(page.getByText('Re-analysing this demo for aim stats')).toBeVisible();
  await expect(page.locator('app-aim-tab table')).toHaveCount(0);
});

test('TS-135: viewed as another player', async ({ page, api }) => {
  api.auth(signedIn(OUTSIDER));
  api.on(MATCH, { json: match() });
  api.on(`${MATCH}/deaths`, { json: deaths(BOB) });
  api.on(AIM, { json: aim(BOB) });
  await page.goto(`/match/${DEMO_ID}`);
  await page.locator('.pbtn', { hasText: 'Bob' }).click();
  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  const tab = page.locator('app-aim-tab');
  await expect(tab.locator('tr.me')).toHaveCount(1);
  await expect(tab.locator('tr.me')).toContainText('Bob');
  expect(api.calls).toContain(`${AIM}?steamId=${BOB}`);
  expect(await tab.innerText()).not.toMatch(/\b(you|You|YOU|your|Your)\b/);
});

test('TS-136: aim load error', async ({ page, api }) => {
  api.expectStatus(500);
  await openMine(page, api, null);
  api.on(AIM, { status: 500, json: { statusCode: 500, message: 'Internal server error' } });
  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  await expect(page.getByText('Could not load aim stats.')).toBeVisible();
});

test('TS-139: a queued demo has no Aim tab', async ({ page, api }) => {
  api.auth(signedIn());
  api.on(MATCH, { json: { meta: match({ status: 'queued' }).meta } });
  await page.goto(`/match/${DEMO_ID}`);
  await expect(page.getByText('This demo is queued.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stats', exact: true })).toHaveCount(0);
  expect(api.calls.some((c) => c.includes('/aim'))).toBe(false);
});

test('BUG-1 and BUG-2: Stats tab shows the approximate note and "Crosshair placement"', async ({
  page,
  api,
}) => {
  await openMine(page, api, aim(ME));
  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  const tab = page.locator('app-aim-tab');
  await expect(tab.getByText('Approximate values from the demo.')).toBeVisible();
  await expect(tab.locator('dt').first()).toHaveText('Crosshair placement');
});
