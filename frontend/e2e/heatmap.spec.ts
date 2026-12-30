import type { Page } from '@playwright/test';
import type { PlayerPosition, RadarView, Side } from '../src/app/core/types';
import { deaths, DEMO_ID, match, ME, OUTSIDER, players, signedIn } from './support/data';
import { expect, FakeApi, test } from './support/fixtures';
import { DUST2, fakeRadarImages, NUKE, onRadar } from './support/radar';

const MATCH = `GET /api/demos/${DEMO_ID}`;
const POSITIONS = `${MATCH}/positions`;
const BOB = players.find((p) => p.name === 'Bob')!.steamId;

/** `seconds` spent on pixel (px, py) of the 1024 px radar image. */
const stay = (
  seconds: number,
  side: Side,
  px: number,
  py: number,
  z = 0,
  radar = NUKE,
): PlayerPosition[] =>
  Array.from({ length: seconds }, () => ({ side, ...onRadar(radar, px, py), z }));

/** 1:35 alive on Nuke: 1:15 on the upper level (5 s of it alone in a corner), 0:20 on the lower. */
const POSITIONS_ON_NUKE = [
  ...stay(60, 'T', 256, 256),
  ...stay(5, 'T', 768, 256),
  ...stay(10, 'CT', 512, 512),
  ...stay(20, 'CT', 700, 700, -600),
];

function heatmap(page: Page, name = 'Where you play') {
  const card = page.getByRole('region', { name });
  const radar = card.getByRole('img');
  /** The red, green and blue on pixel (px, py) of the 1024 px radar image. */
  const colour = (px: number, py: number) =>
    radar.evaluate(
      (cv: HTMLCanvasElement, [x, y]) => {
        const k = cv.width / 1024;
        return [
          ...cv.getContext('2d')!.getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data,
        ].slice(0, 3);
      },
      [px, py],
    );
  return {
    card,
    radar,
    colour,
    /** 'upper' or 'lower' for the plain image of that level (which has no green), else 'heat'. */
    painted: async (px: number, py: number) => {
      const [r, g, b] = await colour(px, py);
      if (g < 20 && b < 20 && r > 40) return 'upper';
      if (g < 20 && r < 20 && b > 40) return 'lower';
      return 'heat';
    },
    chips: (group: string) =>
      card.getByRole('group', { name: group, exact: true }).getByRole('button'),
    chip: (name: string) => card.getByRole('button', { name, exact: true }),
  };
}

/** Opens my match on the Heat map tab. */
async function openHeatmap(
  page: Page,
  api: FakeApi,
  positions = POSITIONS_ON_NUKE,
  on: { map: string; radar: RadarView | null } = { map: 'de_nuke', radar: NUKE },
) {
  api.auth(signedIn());
  api.on(MATCH, { json: { ...match(), ...on } });
  api.on(`${MATCH}/deaths`, { json: deaths(ME) });
  api.on(POSITIONS, { json: { steamId: ME, positions } });
  await fakeRadarImages(page);
  await page.goto(`/match/${DEMO_ID}`);
  await page.getByRole('button', { name: 'Heat map', exact: true }).click();
  return heatmap(page);
}

test('Heat map: colours where I was, brighter where I stayed longer', async ({ page, api }) => {
  const request = page.waitForRequest(/\/positions\?/);
  const { card, radar, chips, painted, colour } = await openHeatmap(page, api);
  expect(new URL((await request).url()).searchParams.get('steamId')).toBe(ME);

  await expect(radar).toHaveAccessibleName(
    'Nuke radar, upper level, with a heat map of 1:15 alive (both sides)',
  );
  await expect(chips('Side')).toHaveText(['Both sides', 'T 1:05', 'CT 0:10']);
  await expect(chips('Level')).toHaveText(['Upper 1:15', 'Lower 0:20']);
  await expect(card).toContainText('Time alive, upper level');

  await expect.poll(() => painted(256, 256)).toBe('heat');
  expect(await painted(768, 256)).toBe('heat');
  expect(await painted(700, 700)).toBe('upper');
  const [, longStay] = await colour(256, 256);
  const [, shortStay] = await colour(768, 256);
  expect(longStay).toBeGreaterThan(shortStay);
});

test('Heat map: side and level filters', async ({ page, api }) => {
  const { radar, chip, chips, painted } = await openHeatmap(page, api);
  await chip('CT 0:10').click();
  await expect.poll(() => painted(256, 256)).toBe('upper');
  expect(await painted(512, 512)).toBe('heat');

  await chip('Lower 0:20').click();
  await expect(radar).toHaveAccessibleName(
    'Nuke radar, lower level, with a heat map of 0:20 alive (CT side)',
  );
  await expect.poll(() => painted(700, 700)).toBe('heat');
  expect(await painted(512, 512)).toBe('lower');

  await chip('T 0:00').click();
  await expect(chips('Level')).toHaveText(['Upper 1:05', 'Lower 0:00']);
  await expect.poll(() => painted(700, 700)).toBe('lower');
});

test('Heat map: a map with one level has no level filter', async ({ page, api }) => {
  const { card, radar, chips, painted } = await openHeatmap(
    page,
    api,
    stay(3, 'T', 100, 100, -600, DUST2),
    { map: 'de_dust2', radar: DUST2 },
  );
  await expect(radar).toHaveAccessibleName(
    'Dust2 radar with a heat map of 0:03 alive (both sides)',
  );
  await expect(chips('Level')).toHaveCount(0);
  await expect(card).not.toContainText('level');
  await expect.poll(() => painted(100, 100)).toBe('heat');
});

test('Heat map: a map without a radar image keeps its times', async ({ page, api }) => {
  const { card, radar, chips } = await openHeatmap(page, api, POSITIONS_ON_NUKE, {
    map: 'de_nuke',
    radar: null,
  });
  await expect(card.getByText('No radar image for this map.')).toContainText('npm run maps:setup');
  await expect(radar).toHaveCount(0);
  await expect(chips('Side')).toHaveText(['Both sides', 'T 1:05', 'CT 0:30']);
});

test('Heat map: says when there are no positions', async ({ page, api }) => {
  await openHeatmap(page, api, []);
  await expect(page.getByText('No positions of you in this match.')).toBeVisible();
});

test('Heat map: a failed load says so', async ({ page, api }) => {
  api.expectStatus(500);
  api.auth(signedIn());
  api.on(MATCH, { json: match() });
  api.on(`${MATCH}/deaths`, { json: deaths(ME) });
  api.on(POSITIONS, { status: 500, json: { statusCode: 500, message: 'Internal server error' } });
  await page.goto(`/match/${DEMO_ID}`);
  await page.getByRole('button', { name: 'Heat map', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Could not load the heat map.');
});

test('Heat map: shows the viewed player', async ({ page, api }) => {
  api.auth(signedIn(OUTSIDER));
  api.on(MATCH, { json: { ...match(), map: 'de_nuke', radar: NUKE } });
  api.on(`${MATCH}/deaths`, { json: deaths(BOB) });
  api.on(POSITIONS, { json: { steamId: BOB, positions: POSITIONS_ON_NUKE } });
  await fakeRadarImages(page);
  await page.goto(`/match/${DEMO_ID}`);
  await page.locator('.pbtn', { hasText: 'Bob' }).click();
  const request = page.waitForRequest(/\/positions\?/);
  await page.getByRole('button', { name: 'Heat map', exact: true }).click();
  expect(new URL((await request).url()).searchParams.get('steamId')).toBe(BOB);
  const { card } = heatmap(page, 'Where Bob plays');
  await expect(card).toContainText('the longer Bob was there');
  await expect(card).not.toContainText(/\byou/i);
});

test('Heat map: no sideways scrolling on a phone', async ({ page, api }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { painted } = await openHeatmap(page, api);
  await expect.poll(() => painted(256, 256)).toBe('heat');
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);
});

test.describe('on a high-DPI screen', () => {
  test.use({ deviceScaleFactor: 2 });

  test('Heat map: the radar is drawn in device pixels, also after a resize', async ({
    page,
    api,
  }) => {
    const { radar, painted } = await openHeatmap(page, api);
    const width = () => radar.evaluate((cv: HTMLCanvasElement) => cv.width);
    const sharp = () =>
      radar.evaluate(
        (cv: HTMLCanvasElement) => cv.clientWidth > 0 && cv.width === cv.clientWidth * 2,
      );
    await expect.poll(sharp).toBe(true);
    const before = await width();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(sharp).toBe(true);
    expect(await width()).toBeLessThan(before);
    await expect.poll(() => painted(256, 256)).toBe('heat');
  });
});
