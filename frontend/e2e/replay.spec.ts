import type { Page } from '@playwright/test';
import type { Detonation, MatchOverview, ReplayResponse } from '../src/app/core/types';
import { deaths, DEMO_ID, match, ME, OUTSIDER, players, signedIn } from './support/data';
import { expect, FakeApi, test } from './support/fixtures';
import { DUST2, fakeRadarImages, NUKE, onRadar } from './support/radar';

const MATCH = `GET /api/demos/${DEMO_ID}`;
const REPLAY = `${MATCH}/replay`;
const [ANN, AL, , BOB] = players.map((p) => p.steamId);
const ROUND_SEC = 10;
const SAMPLES = ROUND_SEC * 4 + 1;

type Track = ReplayResponse['tracks'][number];

/** A player on pixel (px, py) of the 1024 px radar image, who walks `step` pixels right per sample. */
function walk(player: string, px: number, py: number, step = 0, z = 0, radar = DUST2): Track {
  const at = Array.from({ length: SAMPLES }, (_, i) => onRadar(radar, px + i * step, py));
  return {
    player,
    start: 0,
    x: at.map((p) => p.x),
    y: at.map((p) => p.y),
    z: at.map(() => z),
    yaw: at.map(() => 90),
  };
}

/** The first `samples` samples of a track, for a player who dies then. */
const until = (samples: number, t: Track): Track => ({
  ...t,
  x: t.x.slice(0, samples),
  y: t.y.slice(0, samples),
  z: t.z.slice(0, samples),
  yaw: t.yaw.slice(0, samples),
});

type Kill = MatchOverview['kills'][number];
const kill = (round: number, sec: number, attacker: string, victim: string) =>
  ({
    round,
    tick: startOf(round) + sec * 64,
    attacker,
    victim,
    weapon: 'ak47',
    victimPlace: 'Palace',
  }) as Kill;
const startOf = (round: number) => round * 10_000;

/** Two rounds of ten seconds on Dust II. My team loses round 1, where Al kills me, and wins round 2. */
function twoRounds(): MatchOverview {
  const m = match();
  const round = (number: number, winnerTeam: 'A' | 'B') => ({
    ...m.rounds[0],
    number,
    winnerTeam,
    startTick: startOf(number),
    endTick: startOf(number) + ROUND_SEC * 64,
  });
  return {
    ...m,
    map: 'de_dust2',
    radar: DUST2,
    rounds: [round(1, 'A'), round(2, 'B')],
    kills: [kill(1, 5, AL, ME), kill(2, 4, BOB, ANN)],
  };
}

const moves = (over: Partial<ReplayResponse> = {}): ReplayResponse => ({
  round: 1,
  stepSec: 0.25,
  tracks: [
    walk(ANN, 100, 100),
    walk(AL, 200, 200),
    until(20, walk(ME, 512, 512, 4)),
    walk(BOB, 600, 600),
  ],
  detonations: [],
  ...over,
});

async function openReplay(page: Page, api: FakeApi, overview = twoRounds(), replay = moves()) {
  api.auth(signedIn());
  api.on(MATCH, { json: overview });
  api.on(`${MATCH}/deaths`, { json: deaths(ME) });
  api.on(REPLAY, { json: replay });
  await fakeRadarImages(page);
  await page.goto(`/match/${DEMO_ID}`);
  await page.getByRole('button', { name: '2D breakdown', exact: true }).click();
  const tab = page.locator('app-replay-tab');
  return {
    tab,
    map: tab.getByRole('img'),
    marker: (name: string) => tab.locator('.marker', { hasText: name }),
    slider: tab.getByRole('slider', { name: 'Time in round' }),
    round: (n: number) => tab.getByRole('button', { name: new RegExp(`^Round ${n},`) }),
    event: (text: string) => tab.getByRole('listitem').getByRole('button', { name: text }),
  };
}

/** Where a marker is, in pixels of the 1024 px radar image. */
const placeOf = async (marker: ReturnType<Page['locator']>) => {
  const transform = (await marker.getAttribute('transform'))!;
  return transform.match(/[-\d.]+/g)!.map((v) => Math.round(+v));
};

test('2D breakdown: the first round, its events and who is where', async ({ page, api }) => {
  const { tab, map, marker, round, event } = await openReplay(page, api);
  await expect(marker('You')).toBeVisible();
  expect(api.calls).toContain(`${REPLAY}?round=1`);

  await expect(round(1)).toHaveAccessibleName('Round 1, lost, you died');
  await expect(round(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(round(2)).toHaveAccessibleName('Round 2, won');

  await expect(map).toHaveAccessibleName(
    'Dust2, round 1 at 0:00: 2 of your team and 2 enemies alive',
  );
  await expect(tab.locator('.marker')).toHaveCount(4);
  await expect(marker('You')).toHaveClass(/viewed/);
  await expect(marker('Bob')).toHaveClass(/team/);
  await expect(marker('Ann')).toHaveClass(/enemy/);
  expect(await placeOf(marker('You'))).toEqual([512, 512]);

  await expect(tab.getByRole('listitem')).toHaveText([
    '0:00 Round starts',
    '0:05 Al kills you at Palace (ak47)',
    '0:10 Round ends, the enemy wins',
  ]);
  await expect(event('Al kills you')).not.toHaveAttribute('aria-current');

  // An event jumps to its moment: I am dead where I fell.
  await event('Al kills you').click();
  await expect(tab).toContainText('0:05 / 0:10');
  await expect(event('Al kills you')).toHaveAttribute('aria-current', 'true');
  await expect(marker('You')).toHaveClass(/dead/);
  expect(await placeOf(marker('You'))).toEqual([588, 512]);
  await expect(map).toHaveAccessibleName(/0:05: 1 of your team and 2 enemies alive/);
});

test('2D breakdown: the slider moves everyone, between samples too', async ({ page, api }) => {
  const { tab, marker, slider } = await openReplay(page, api);
  await expect(marker('You')).toBeVisible();
  await slider.fill('1.1');
  await expect(tab).toContainText('0:01 / 0:10');
  // 4 pixels per quarter of a second.
  expect(await placeOf(marker('You'))).toEqual([530, 512]);
});

test('2D breakdown: play runs in real time, pauses, and starts over after the end', async ({
  page,
  api,
}) => {
  await page.clock.install();
  const { tab, slider } = await openReplay(page, api);
  await tab.getByRole('button', { name: 'Play' }).click();
  await page.clock.runFor(2000);
  const pause = tab.getByRole('button', { name: 'Pause' });
  await pause.click();
  const paused = Number(await slider.inputValue());
  expect(paused).toBeGreaterThan(1.8);
  expect(paused).toBeLessThan(2.3);
  await page.clock.runFor(1000);
  expect(Number(await slider.inputValue())).toBe(paused);

  await tab.getByRole('button', { name: 'Play' }).click();
  await page.clock.runFor(9000);
  await expect(tab).toContainText('0:10 / 0:10');
  await tab.getByRole('button', { name: 'Play' }).click();
  await expect(tab).toContainText('0:00 / 0:10');

  // Leaving the tab stops the playback.
  await page.evaluate(() => {
    const request = window.requestAnimationFrame;
    const w = window as unknown as { frames: number };
    w.frames = 0;
    window.requestAnimationFrame = (step) => (w.frames++, request(step));
  });
  await page.clock.runFor(200);
  const frames = () => page.evaluate(() => (window as unknown as { frames: number }).frames);
  expect(await frames()).toBeGreaterThan(5);
  await page.getByRole('button', { name: 'Overview', exact: true }).click();
  const left = await frames();
  await page.clock.runFor(1000);
  expect((await frames()) - left).toBeLessThan(5);
});

test('2D breakdown: another round starts at its beginning, paused', async ({ page, api }) => {
  const { tab, marker, slider, round, event } = await openReplay(page, api);
  await expect(marker('You')).toBeVisible();
  await slider.fill('6');
  await round(2).click();
  await expect(round(2)).toHaveAttribute('aria-pressed', 'true');
  await expect(tab).toContainText('Round 2 events');
  await expect(tab).toContainText('0:00 / 0:10');
  await expect(event('Bob kills Ann at Palace')).toBeVisible();
  await expect(event('Round ends, your team wins')).toBeVisible();
  expect(api.calls).toContain(`${REPLAY}?round=2`);
});

test('2D breakdown: a smoke stays, a flash is over at once', async ({ page, api }) => {
  const landed = (type: Detonation['type'], sec: number): Detonation => ({
    type,
    tick: startOf(1) + sec * 64,
    round: 1,
    thrower: BOB,
    ...onRadar(DUST2, 300, 300),
    z: 0,
  });
  const { tab, slider, marker } = await openReplay(
    page,
    api,
    undefined,
    moves({ detonations: [landed('smoke', 2), landed('flash', 2)] }),
  );
  await expect(marker('You')).toBeVisible();
  const shown = tab.locator('.grenade title');
  await expect(shown).toHaveCount(0);
  await slider.fill('2.1');
  await expect(shown).toHaveText(['Smoke', 'Flash']);
  await slider.fill('8');
  await expect(shown).toHaveText(['Smoke']);
});

test('2D breakdown: a map with two levels shows the one I am on', async ({ page, api }) => {
  const upperThenLower = walk(ME, 512, 512, 0, 0, NUKE);
  upperThenLower.z.fill(-600, 20);
  const { tab, map, marker, slider } = await openReplay(
    page,
    api,
    { ...twoRounds(), map: 'de_nuke', radar: NUKE, kills: [] },
    moves({ tracks: [upperThenLower, walk(BOB, 300, 300, 0, 0, NUKE)] }),
  );
  await expect(map).toHaveAccessibleName(/^Nuke, upper level, /);
  await expect(marker('Bob')).toHaveAttribute('opacity', '1');
  await expect(tab).toContainText('Upper level, players on the other one are faded');
  await slider.fill('8');
  await expect(map).toHaveAccessibleName(/^Nuke, lower level, /);
  await expect(marker('Bob')).toHaveAttribute('opacity', '0.3');
  await expect(marker('You')).toHaveAttribute('opacity', '1');
});

test('2D breakdown: a map without a radar image shows its outline', async ({ page, api }) => {
  const { tab, marker } = await openReplay(page, api, {
    ...twoRounds(),
    radar: null,
    walls: [0, 0, 100, 100],
    bounds: { minX: -2476, maxX: 2000, minY: -1200, maxY: 3239 },
  });
  await expect(marker('You')).toBeVisible();
  await expect(tab.locator('app-radar-canvas')).toHaveCount(0);
  await expect(tab.locator('path.stroke-slate-500')).toHaveAttribute('d', /^M[\d.]+ [\d.]+L/);
});

test('2D breakdown: names the player I view the match as', async ({ page, api }) => {
  api.auth(signedIn(OUTSIDER));
  api.on(MATCH, { json: twoRounds() });
  api.on(`${MATCH}/deaths`, { json: deaths(ME) });
  api.on(REPLAY, { json: moves() });
  await fakeRadarImages(page);
  await page.goto(`/match/${DEMO_ID}`);
  await page.locator('.pbtn', { hasText: 'Me' }).click();
  await page.getByRole('button', { name: '2D breakdown', exact: true }).click();
  const tab = page.locator('app-replay-tab');
  await expect(tab.locator('.marker.viewed')).toContainText('Me');
  await expect(tab).toContainText("Me's team");
  await expect(tab.getByRole('listitem').nth(1)).toHaveText('0:05 Al kills Me at Palace (ak47)');
});

test('2D breakdown: a failed load says so and keeps the rounds', async ({ page, api }) => {
  api.expectStatus(500);
  const { tab, round, event } = await openReplay(page, api);
  await expect(tab.locator('.marker')).toHaveCount(4);
  api.on(REPLAY, { status: 500, json: {} });
  await round(2).click();
  await expect(tab.getByText('Could not load this round.')).toBeVisible();
  await expect(tab.getByRole('button', { name: 'Play' })).toBeDisabled();
  await expect(event('Round starts')).toBeVisible();
  api.on(REPLAY, { json: moves() });
  await round(1).click();
  await expect(tab.locator('.marker')).toHaveCount(4);
});
