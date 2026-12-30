import type { ValveMatchView, ValveStatus } from '../src/app/core/types';
import { aim, deaths, demo, DEMO_ID, insights, match, ME, signedIn, valveStatus } from './support/data';
import { expect, test } from './support/fixtures';

const count = (calls: string[], call: string) => calls.filter((c) => c === call).length;

test('leaving Matches before the first answer leaves no polling behind', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/insights', { json: insights(1) });
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  api.on('GET /api/demos', async () => {
    await held;
    return { json: [demo({ status: 'queued' })] };
  });
  await page.goto('/matches');
  await expect.poll(() => count(api.calls, 'GET /api/demos')).toBe(1);
  await page.getByRole('link', { name: 'Player overview' }).click();
  await expect(page).toHaveURL('/overview');
  answer();
  // Two poll intervals.
  await page.waitForTimeout(3500);
  expect(count(api.calls, 'GET /api/demos')).toBe(1);
});

test('"Backend not reachable" clears once the backend answers again', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/insights', { json: insights(1) });
  api.expectStatus(500);
  // The queued Valve match keeps the page polling.
  api.on('GET /api/valve/status', { json: queuedDownload() });
  api.on('GET /api/demos', { status: 500, json: {} });
  await page.goto('/matches');
  await expect(page.getByText('Backend not reachable')).toBeVisible();
  api.on('GET /api/demos', { json: [] });
  await expect(page.getByText('Backend not reachable')).toHaveCount(0);
});

test('a failed delete says so', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/insights', { json: insights(1) });
  api.on('GET /api/demos', { json: [demo()] });
  api.expectStatus(500);
  api.on(`DELETE /api/demos/${DEMO_ID}`, { status: 500, json: {} });
  page.on('dialog', (d) => d.accept());
  await page.goto('/matches');
  await page.getByRole('button', { name: /Delete/ }).click();
  await expect(page.getByText('Could not delete match.dem')).toBeVisible();
});

test('the Stats tab shows the stats when the re-analysis finishes', async ({ page, api }) => {
  api.auth(signedIn());
  api.on(`GET /api/demos/${DEMO_ID}`, { json: match() });
  api.on(`GET /api/demos/${DEMO_ID}/deaths`, { json: deaths(ME) });
  api.on(`GET /api/demos/${DEMO_ID}/aim`, {
    json: { steamId: ME, status: 'reanalysing', mapData: true, viewed: null, players: [], match: null },
  });
  await page.goto(`/match/${DEMO_ID}`);
  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  await expect(page.getByText('Re-analysing this demo')).toBeVisible();
  api.on(`GET /api/demos/${DEMO_ID}/aim`, { json: aim(ME) });
  await expect(page.locator('app-aim-tab table').first()).toBeVisible();
});

test('Settings shows the score of a match once it is downloaded', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/valve/status', { json: queuedDownload() });
  await page.goto('/settings');
  await expect(page.getByText('Mirage').first()).toBeVisible();
  api.on('GET /api/demos', { json: [demo()] });
  api.on('GET /api/valve/status', {
    json: { ...queuedDownload(), matches: [latest({ status: 'added', demoId: DEMO_ID })] },
  });
  await expect(page.getByText('8:13')).toBeVisible();
});

function latest(over: Partial<ValveMatchView>): ValveMatchView {
  return { shareCode: 'CSGO-a', matchId: '1', status: 'queued', mode: 'premier', map: 'de_mirage', ...over };
}

function queuedDownload(): ValveStatus {
  return valveStatus({
    setup: { apiKey: true, matchHistory: true, account: true },
    matches: [latest({})],
  });
}
