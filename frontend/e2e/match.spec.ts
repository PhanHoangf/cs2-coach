import type { Page } from '@playwright/test';
import type { DeathTag } from '../src/app/core/types';
import { tagHelp } from '../src/app/shared/death-tags';
import { deaths, DEMO_ID, match, ME, OUTSIDER, players, rules, signedIn, summary } from './support/data';
import { expect, test, type FakeApi } from './support/fixtures';

const MATCH = `GET /api/demos/${DEMO_ID}`;
const DEATHS = `${MATCH}/deaths`;
const COACH = `${MATCH}/coach`;
const COACH_POST = `POST /api/demos/${DEMO_ID}/coach`;
const BOB = players.find((p) => p.name === 'Bob')!.steamId;

/** Opens the match as an account that isn't in it, viewing as Bob. */
async function viewAsBob(page: Page, api: FakeApi) {
  api.auth(signedIn(OUTSIDER));
  api.on(MATCH, { json: match() });
  await page.goto(`/match/${DEMO_ID}`);
  await page.locator('.pbtn', { hasText: 'Bob' }).click();
}

/** Words that address the user. Case-sensitive, because a player is named "Me". */
async function expectNoYou(page: Page) {
  const texts = await page.locator('app-match').evaluate((el) => [
    el.textContent ?? '',
    ...[...el.querySelectorAll('[title]')].map((e) => e.getAttribute('title')!),
    ...[...el.querySelectorAll('[placeholder]')].map((e) => e.getAttribute('placeholder')!),
  ]);
  const text = texts.join('\n').replace('Then you can ask follow-up questions', '');
  expect(text).not.toMatch(/\b(you|You|YOU|your|Your|me|my|My)\b/);
}

test('TS-42: my own match opens directly on my row', async ({ page, api }) => {
  api.auth(signedIn());
  api.on(MATCH, { json: match() });
  api.on(DEATHS, { json: deaths(ME) });
  await page.goto(`/match/${DEMO_ID}`);
  await expect(page.locator('.bigscore')).toHaveText('8 : 13');
  await expect(page.locator('tr.me')).toHaveCount(1);
  await expect(page.locator('tr.me')).toContainText('Me');
  await expect(page.getByText(/Which player are you|Change player|Viewing as/)).toHaveCount(0);
  await page.getByRole('button', { name: 'My deaths' }).click();
  await expect(page.getByText('Killed by Al')).toBeVisible();
});

test('TS-42: someone else\'s match can be viewed as a player, never saved', async ({ page, api }) => {
  const bob = players.find((p) => p.name === 'Bob')!;
  api.auth(signedIn(OUTSIDER));
  api.on(MATCH, { json: match() });
  api.on(DEATHS, { json: deaths(bob.steamId) });
  await page.goto(`/match/${DEMO_ID}`);
  const picker = page.getByRole('heading', { name: "You're not in this match" });
  await expect(picker).toBeVisible();
  await expect(page.locator('.pbtn')).toHaveCount(players.length);

  await page.locator('.pbtn', { hasText: 'Bob' }).click();
  await expect(page.locator('tr.me')).toContainText('Bob');
  await page.getByRole('button', { name: 'Deaths', exact: true }).click();
  await expect(page.getByText('Killed by Al')).toBeVisible();
  expect(api.calls).toContain(`${DEATHS}?steamId=${bob.steamId}`);

  await page.getByRole('button', { name: 'Viewing as Bob · change' }).click();
  await expect(picker).toBeVisible();

  await page.locator('.pbtn', { hasText: 'Bob' }).click();
  await expect(picker).toBeHidden();
  await page.reload();
  await expect(picker).toBeVisible();
  expect(api.calls.filter((c) => !c.startsWith('GET ')), 'nothing is written').toEqual([]);
});

test('TS-42: a demo that is still parsing shows no picker', async ({ page, api }) => {
  api.auth(signedIn());
  api.on(MATCH, { json: { meta: match({ status: 'parsing' }).meta } });
  await page.goto(`/match/${DEMO_ID}`);
  await expect(page.getByText('This demo is parsing.')).toBeVisible();
  await expect(page.locator('.pbtn')).toHaveCount(0);
});

test('TS-69: Overview names the viewed player', async ({ page, api }) => {
  api.on(DEATHS, { json: deaths(BOB) });
  await viewAsBob(page, api);
  await expect(page.getByText("Green = Bob's team won · ✕ = Bob died that round", { exact: true })).toBeVisible();
  await expect(page.locator('thead th:first-child')).toHaveText(["Bob's team", 'Enemy team']);
  await expectNoYou(page);
});

test('TS-69: AI coach names the viewed player', async ({ page, api }) => {
  let finishReport!: () => void;
  const reportHeld = new Promise<void>((r) => (finishReport = r));
  const sse = (text: string) => ({ contentType: 'text/event-stream', body: `data: ${JSON.stringify({ type: 'text', text })}\n\ndata: {"type":"done"}\n\n` });
  const messages: unknown[] = [];
  api.on(DEATHS, { json: deaths(BOB) });
  api.on('GET /api/coach/status', { json: { configured: true } });
  api.on(COACH, { json: { report: null, chat: [] } });
  api.on(`${COACH_POST}/report`, async (route) => {
    await reportHeld;
    await route.fulfill(sse('Bob peeked too early.'));
  });
  api.on(`${COACH_POST}/chat`, (route) => {
    messages.push(route.request().postDataJSON());
    return route.fulfill(sse('Round 1.'));
  });
  await viewAsBob(page, api);
  await page.getByRole('button', { name: 'Coach', exact: true }).click();
  await expect(page.locator('.intro p')).toContainText("from Bob's point of view (every round, Bob's deaths and their tags,");
  await expectNoYou(page);

  await page.getByRole('button', { name: 'Generate review' }).click();
  await expect(page.getByText('Watching the match… this takes a minute.', { exact: true })).toBeVisible();
  await expectNoYou(page);
  finishReport();
  await expect(page.getByText('Bob peeked too early.')).toBeVisible();

  // Open the page again with that review stored.
  api.on(COACH, { json: { steamId: BOB, report: 'Bob peeked too early.', chat: [] } });
  await viewAsBob(page, api);
  await page.getByRole('button', { name: 'Coach', exact: true }).click();
  await expect(page.locator('.sugg button')).toHaveText([
    "Which of Bob's deaths were avoidable?",
    'How should Bob play the T side differently?',
    "Was Bob's utility usage good?",
    "Where was Bob's positioning worst?",
  ]);
  await expect(page.getByPlaceholder('Ask the coach, e.g. what should Bob have done in round 14?', { exact: true })).toBeVisible();
  await expectNoYou(page);
  await page.locator('.sugg button').first().click();
  await expect(page.getByText('Round 1.')).toBeVisible();
  expect(messages).toEqual([{ message: "Which of Bob's deaths were avoidable?" }]);
  await expectNoYou(page);
});

test('TS-69: my own match keeps "your" on Overview and AI coach', async ({ page, api }) => {
  let finishReport!: () => void;
  const reportHeld = new Promise<void>((r) => (finishReport = r));
  api.auth(signedIn());
  api.on(MATCH, { json: match() });
  api.on(DEATHS, { json: deaths(ME) });
  api.on('GET /api/coach/status', { json: { configured: true } });
  api.on(COACH, { json: { report: null, chat: [] } });
  api.on(`${COACH_POST}/report`, async (route) => {
    await reportHeld;
    await route.fulfill({ contentType: 'text/event-stream', body: 'data: {"type":"text","text":"Nice game."}\n\n' });
  });
  await page.goto(`/match/${DEMO_ID}`);
  await expect(page.getByText('Green = your team won · ✕ = you died that round', { exact: true })).toBeVisible();
  await expect(page.locator('thead th:first-child')).toHaveText(['Your team', 'Enemy team']);

  await page.getByRole('button', { name: 'Coach', exact: true }).click();
  await expect(page.locator('.intro p')).toHaveText(
    'Claude reads the whole match from your point of view (every round, your deaths and their tags, economy, utility, trades) and writes a review focused on game sense, citing round numbers. Then you can ask follow-up questions.',
  );
  await page.getByRole('button', { name: 'Generate review' }).click();
  await expect(page.getByText('Watching your match… this takes a minute.', { exact: true })).toBeVisible();
  finishReport();
  await expect(page.locator('.sugg button')).toHaveText([
    'Which of my deaths were avoidable?',
    'How should I play my T side differently?',
    'Was my utility usage good?',
    'Where was my positioning worst?',
  ]);
  await expect(page.getByPlaceholder('Ask the coach, e.g. what should I have done in round 14?', { exact: true })).toBeVisible();
});

test('BUG-7: a saved review that cannot be loaded is reported, not shown as missing', async ({ page, api }) => {
  api.auth(signedIn());
  api.on(MATCH, { json: match() });
  api.on(DEATHS, { json: deaths(ME) });
  api.on('GET /api/coach/status', { json: { configured: true } });
  api.on(COACH, { status: 500, json: { statusCode: 500, message: 'Internal server error' } });
  api.expectStatus(500);
  await page.goto(`/match/${DEMO_ID}`);
  await page.getByRole('button', { name: 'Coach', exact: true }).click();
  await expect(page.getByText('Could not load the saved review. Reload the page to try again: a new review would replace it.')).toBeVisible();
});

const WORDED_TAGS: DeathTag[] = ['untraded', 'flashed', 'team_flashed', 'moving', 'eco_loss', 'never_seen'];

/** Records every text drawn on a canvas. Call before the page opens. */
async function recordLabels(page: Page) {
  await page.addInitScript(() => {
    const labels: string[] = ((window as any).canvasLabels = []);
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (...args) {
      labels.push(args[0]);
      return fillText.apply(this, args);
    };
  });
  return () => page.evaluate(() => [...new Set((window as any).canvasLabels as string[])].sort());
}

const chipTitles = (page: Page) => page.locator('.death .chip:not(.flag)').evaluateAll((els) => els.map((e) => e.getAttribute('title')));

test('TS-70: Deaths tab names the viewed player', async ({ page, api }) => {
  const labels = await recordLabels(page);
  api.on(DEATHS, { json: deaths(BOB, { tags: WORDED_TAGS }) });
  await viewAsBob(page, api);
  await page.getByRole('button', { name: 'Deaths', exact: true }).click();
  await expect(page.getByText('Killed by Al')).toBeVisible();
  expect(await chipTitles(page)).toEqual([
    'No teammate killed the killer within 5 seconds',
    'An enemy flash blinded the player in the 2 seconds before the death',
    "A teammate (or the player's own flash) blinded the player in the 2 seconds before the death",
    'The player was running (>110 u/s) while the killer stood still',
    "The player's loadout was worth at least $2500 and more than twice the killer's",
    "The killer was never in the player's view that round before the death",
  ]);
  expect(await chipTitles(page)).toEqual(WORDED_TAGS.map((t) => tagHelp(rules, true)[t]));
  await expect.poll(labels).toEqual(['Al', 'Bob']);
  await expectNoYou(page);
});

test('TS-70: a viewed player without deaths', async ({ page, api }) => {
  api.on(DEATHS, { json: { steamId: BOB, summary: summary(0), deaths: [] } });
  await viewAsBob(page, api);
  await page.getByRole('button', { name: 'Deaths', exact: true }).click();
  await expect(page.getByText("Bob didn't die once this match. Nothing to review here.", { exact: true })).toBeVisible();
  await expectNoYou(page);
});

test('TS-70: my own deaths keep "you"', async ({ page, api }) => {
  const labels = await recordLabels(page);
  api.auth(signedIn());
  api.on(MATCH, { json: match() });
  api.on(DEATHS, { json: deaths(ME, { tags: WORDED_TAGS }) });
  await page.goto(`/match/${DEMO_ID}`);
  await page.getByRole('button', { name: 'My deaths' }).click();
  await expect(page.getByText('Killed by Al')).toBeVisible();
  expect(await chipTitles(page)).toEqual(WORDED_TAGS.map((t) => tagHelp(rules)[t]));
  await expect.poll(labels).toEqual(['Al', 'YOU']);

  api.on(DEATHS, { json: { steamId: ME, summary: summary(0), deaths: [] } });
  await page.reload();
  await page.getByRole('button', { name: 'My deaths' }).click();
  await expect(page.getByText("You didn't die once this match. Nothing to review here.", { exact: true })).toBeVisible();
});

test('Overview leads with the main pattern and the review button opens those deaths', async ({ page, api }) => {
  api.auth(signedIn());
  api.on(MATCH, { json: match() });
  api.on(DEATHS, { json: deaths(ME) });
  await page.goto(`/match/${DEMO_ID}`);
  await expect(page.locator('.verdict .lead')).toHaveText('The only death went untraded');
  await expect(page.locator('.verdict')).toContainText('Most often at Palace (1), mostly on T side (1 of 1).');
  await page.getByRole('button', { name: 'Review this death' }).click();
  await expect(page.getByText('Killed by Al')).toBeVisible();
  await expect(page.locator('.tagbar.sel')).toContainText('Untraded');
});

test('Deaths tab steps through deaths with the arrow keys', async ({ page, api }) => {
  const two = deaths(ME);
  two.deaths.push({ ...two.deaths[0], tick: 900, round: 4, killerName: 'Al', place: 'Ramp' });
  two.summary = summary(2);
  api.auth(signedIn());
  api.on(MATCH, { json: match() });
  api.on(DEATHS, { json: two });
  await page.goto(`/match/${DEMO_ID}`);
  await page.getByRole('button', { name: 'My deaths' }).click();
  await expect(page.locator('.stagebar .title')).toContainText('R1');
  await expect(page.getByText('1 of 2', { exact: true })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.stagebar .title')).toContainText('R4');
  await expect(page.locator('.ritem.on')).toContainText('Ramp');
  await page.getByRole('button', { name: 'Previous death' }).click();
  await expect(page.locator('.stagebar .title')).toContainText('R1');
});

/** A match where the signed-in player died in round 1 (the fake match has no kill list by default). */
const matchWithMyDeath = () => ({ ...match(), kills: [{ round: 1, victim: ME }] }) as unknown as ReturnType<typeof match>;

test('Clicking a round with a death opens that death', async ({ page, api }) => {
  const two = deaths(ME);
  two.deaths.push({ ...two.deaths[0], tick: 900, round: 4, place: 'Ramp' });
  api.auth(signedIn());
  api.on(MATCH, { json: matchWithMyDeath() });
  api.on(DEATHS, { json: two });
  await page.goto(`/match/${DEMO_ID}`);
  await expect(page.locator('.rd .buy')).toHaveCount(1);
  await page.locator('button.rd').click();
  await expect(page.locator('.stagebar .title')).toContainText('R1');
  await expect(page.locator('.ritem.on')).toContainText('Palace');
});

test('Round references in the coach text link to deaths in those rounds only', async ({ page, api }) => {
  api.auth(signedIn());
  api.on(MATCH, { json: matchWithMyDeath() });
  api.on(DEATHS, { json: deaths(ME) });
  api.on('GET /api/coach/status', { json: { configured: true } });
  api.on(COACH, { json: { steamId: ME, report: 'Died in round 1 and again in R7.', chat: [] } });
  await page.goto(`/match/${DEMO_ID}`);
  await page.getByRole('button', { name: 'Coach', exact: true }).click();
  await expect(page.locator('a.rref')).toHaveCount(1);
  await expect(page.locator('a.rref')).toHaveText('round 1');
  await page.locator('a.rref').click();
  await expect(page.locator('.stagebar .title')).toContainText('R1');
});

// A 1x1 red PNG: stretched over the canvas it makes the radar easy to detect.
const RED_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64');
const RADAR = { x: -3230, y: 1713, scale: 5, hasLower: false };

/** The red channel of a canvas pixel, 5 px in from the top left. */
const cornerRed = (page: Page) =>
  page.locator('app-snapshot canvas').evaluate((cv: HTMLCanvasElement) => {
    const d = cv.getContext('2d')!.getImageData(5, 5, 1, 1).data;
    return { r: d[0], g: d[1], a: d[3] };
  });

test('Deaths tab draws the radar image as the map when it is installed', async ({ page, api }) => {
  api.auth(signedIn());
  api.on(MATCH, { json: { ...match(), radar: RADAR } });
  api.on(DEATHS, { json: deaths(ME, { tags: WORDED_TAGS }) });
  await page.route('**/api/maps/de_mirage/radar', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: RED_PNG }));
  await page.goto(`/match/${DEMO_ID}`);
  await page.getByRole('button', { name: 'My deaths' }).click();
  await expect(page.getByText('Killed by Al')).toBeVisible();
  await expect.poll(() => cornerRed(page)).toMatchObject({ a: 255 });
  expect((await cornerRed(page)).r).toBeGreaterThan(200);
});

test('Deaths tab keeps the outline map when the radar image is not installed', async ({ page, api }) => {
  api.auth(signedIn());
  api.on(MATCH, { json: match() });
  api.on(DEATHS, { json: deaths(ME, { tags: WORDED_TAGS }) });
  await page.goto(`/match/${DEMO_ID}`);
  await page.getByRole('button', { name: 'My deaths' }).click();
  await expect(page.getByText('Killed by Al')).toBeVisible();
  expect(api.calls.filter((c) => c.includes('/radar'))).toEqual([]);
  expect((await cornerRed(page)).a).toBe(0); // nothing painted in the corner
});
