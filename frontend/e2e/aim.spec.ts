import type { Page } from '@playwright/test';
import { aim, aimMetrics, deaths, DEMO_ID, match, ME, OUTSIDER, players, signedIn } from './support/data';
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

test('TS-132: Aim tab shows the viewed player\'s stats', async ({ page, api }) => {
  await openMine(page, api, aim(ME));
  await expect(page.locator('.tabs button')).toHaveText(['Overview', 'My deaths', 'Stats', 'Coach']);
  expect(api.calls.some((c) => c.includes('/aim'))).toBe(false);

  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  const tab = page.locator('app-aim-tab');
  await expect(tab.locator('dt')).toHaveText(['Placement', 'First hit', 'Time to kill', 'Accuracy', 'Counter-strafe']);
  expect(api.calls).toContain(`${AIM}?steamId=${ME}`);
  await expect(tab.locator('dd')).toHaveText([
    '6.4°', 'match avg 7.9°',
    '94 ms', 'match avg 94 ms',
    '180 ms', 'match avg 180 ms',
    '21%', '87 of 412 shots',
    '64%', 'median 52 u/s',
  ]);
  await expect(tab.locator('dt').nth(0)).toHaveAttribute('title', /Approximate: based on the demo's spotted flag/);
  await expect(tab.locator('dt').nth(1)).toHaveAttribute('title', /Not reaction time\./);
  await expect(tab.getByRole('heading', { name: 'Aim by weapon' })).toBeVisible();
  await expect(tab.locator('th', { hasText: 'Placement' }).first()).toHaveAttribute('title', /Approximate/);

  const weapons = tab.locator('table').first();
  await expect(weapons.locator('tbody tr')).toHaveCount(2);
  await expect(weapons.locator('tbody tr td:first-child')).toHaveText(['Rifle', 'Pistol']);
  await expect(tab.getByRole('heading', { name: 'Duels and trades' })).toBeVisible();
  await expect(tab.locator('tr.me')).toContainText('Me');
  expect(await tab.innerText()).not.toMatch(/time to damage|\bTTD\b/i);
});

test('TS-133: not enough data', async ({ page, api }) => {
  const a = aim(ME);
  a.viewed!.overall = aimMetrics({ firstHit: { ms: null, n: 2 }, placement: { deg: null, n: 1 } });
  await openMine(page, api, a);
  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  const tab = page.locator('app-aim-tab');
  await expect(tab.locator('dd').nth(0)).toHaveText('–');
  await expect(tab.locator('dd').nth(2)).toHaveText('–');
  const pistol = tab.locator('table').first().locator('tbody tr', { hasText: 'Pistol' });
  await expect(pistol.locator('td').nth(2)).toHaveText('–');
});

test('TS-134: re-analysing state', async ({ page, api }) => {
  await openMine(page, api, { steamId: ME, status: 'reanalysing', viewed: null, players: [], match: null });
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
