import type { Page } from '@playwright/test';
import type { DeathSpot, InsightsResponse, RadarView } from '../src/app/core/types';
import { insights, richInsights, signedIn } from './support/data';
import { expect, FakeApi, test } from './support/fixtures';

test('Leak map: headline, tiles and one card per map', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/insights', { json: richInsights() });
  await page.goto('/leaks');
  await expect(page.getByText('14 matches, 140 deaths')).toBeVisible();
  await expect(page.getByText('Palace on Mirage is your biggest leak')).toBeVisible();
  await expect(page.getByText('48 of your 80 deaths on Mirage happened there.')).toBeVisible();

  const tile = (name: string) =>
    page.locator('.leak-tile', { has: page.getByText(name, { exact: true }) });
  await expect(tile('Worst spot')).toContainText('Palace');
  await expect(tile('Worst spot')).toContainText('48 deaths, Mirage');
  await expect(tile('Weaker side')).toContainText('T 60%');
  await expect(tile('Weaker side')).toContainText('84 deaths on T, 56 on CT');
  await expect(tile('Riskiest time')).toContainText('20-45s');
  await expect(tile('Riskiest time')).toContainText('50% of deaths');

  const cards = page.locator('section', {
    has: page.getByRole('heading', { name: 'Where you die, by map' }),
  });
  await expect(cards.getByRole('heading', { level: 3 })).toHaveText(['Mirage', 'Inferno', 'Nuke']);
  await expect(cards).toContainText('8 matches · 80 deaths');
  // At most 4 places per map, Mirage has 3.
  const mirage = cards.locator('div.rounded-2xl', {
    has: page.getByRole('heading', { name: 'Mirage' }),
  });
  await expect(mirage.locator('.bar-row')).toHaveCount(3);
  await expect(mirage.locator('.bar-row').first()).toContainText('Palace');
  await expect(mirage.locator('.bar-row').first()).toContainText('48 · 60%');

  await expect(page.getByRole('heading', { name: 'When you die' })).toBeVisible();
  await expect(page.locator('.bar-row', { hasText: '20-45s' })).toContainText('50%');
});

test('Leak map: one map, one match', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/insights', { json: insights(1) });
  await page.goto('/leaks');
  await expect(page.getByText('1 match, 13 deaths')).toBeVisible();
  await expect(page.getByText('Palace on Mirage is your biggest leak')).toBeVisible();
  await expect(page.getByText('13 of your 13 deaths on Mirage happened there.')).toBeVisible();
});

test('Leak map: no matches', async ({ page, api }) => {
  api.auth(signedIn());
  api.on('GET /api/insights', { json: insights(0) });
  await page.goto('/leaks');
  await expect(page.getByText('No deaths to map yet.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Add a match' })).toBeVisible();
});

// ---- death heatmap ----

const DUST2: RadarView = { x: -2476, y: 3239, scale: 4.4, hasLower: false };
const NUKE: RadarView = { x: -3453, y: 2887, scale: 7, lowerBelow: -495, hasLower: true };

/** A death that lies on pixel (px, py) of the 1024 px radar image. */
const spot = (radar: RadarView, px: number, py: number, over: Partial<DeathSpot>): DeathSpot => ({
  x: radar.x + px * radar.scale,
  y: radar.y - py * radar.scale,
  z: 0,
  side: 'T',
  place: '',
  tags: [],
  ...over,
});

/** Nuke with 3 deaths (one on the lower level), Dust2 with 4 and Mirage, which has no radar image, with 1. */
function heatmapInsights(): InsightsResponse {
  const data = insights(3);
  const onMap = (i: number, map: string, spots: DeathSpot[]) =>
    Object.assign(data.demos[i], { map, spots });
  onMap(0, 'de_nuke', [
    spot(NUKE, 200, 200, { place: 'Outside', tags: ['untraded'] }),
    spot(NUKE, 600, 600, { side: 'CT', place: 'Ramp', z: -300, tags: ['untraded'] }),
    spot(NUKE, 700, 300, { side: 'CT', place: 'Vents', z: -600, tags: ['untraded'] }),
  ]);
  onMap(1, 'de_dust2', [
    spot(DUST2, 256, 256, { place: 'BombsiteB', tags: ['untraded'] }),
    spot(DUST2, 262, 256, { place: 'BombsiteB', tags: ['untraded', 'opening'] }),
    spot(DUST2, 512, 512, { tags: ['untraded'] }),
    spot(DUST2, 768, 768, { side: 'CT', place: 'LongA', tags: ['isolated'] }),
  ]);
  onMap(2, 'de_mirage', [spot(DUST2, 0, 0, { place: 'Palace', tags: ['isolated'] })]);
  data.radars = { de_nuke: NUKE, de_dust2: DUST2, de_mirage: null };
  return data;
}

/** Opens the Leak map with plain radar images: red, and blue for a lower level. */
async function openHeatmap(page: Page, api: FakeApi) {
  api.auth(signedIn());
  api.on('GET /api/insights', { json: heatmapInsights() });
  await page.route(/\/api\/maps\/\w+\/radar/, (route) => {
    const colour = route.request().url().endsWith('?level=lower') ? 'blue' : 'red';
    const body = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="1024" height="1024" fill="${colour}"/></svg>`;
    return route.fulfill({ contentType: 'image/svg+xml', body });
  });
  await page.goto('/leaks');
  const card = page.getByRole('region', { name: 'Death heatmap' });
  await expect(card).toBeVisible();
  const chip = (group: string, name: string) =>
    card
      .getByRole('group', { name: group, exact: true })
      .getByRole('button', { name, exact: true });
  const radar = card.getByRole('img');
  /** What is painted on pixel (px, py) of the 1024 px radar image. */
  const painted = (px: number, py: number) =>
    radar.evaluate(
      (cv: HTMLCanvasElement, [x, y]) => {
        const k = cv.width / 1024;
        const [r, g, b] = cv
          .getContext('2d')!
          .getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data;
        if (Math.min(r, g, b) > 240) return 'dot';
        if (r > 100 && g < 20 && b < 20) return 'red';
        if (b > 100 && r < 20 && g < 20) return 'blue';
        return r > g && g > b ? 'heat' : `${r},${g},${b}`;
      },
      [px, py],
    );
  return { card, chip, radar, painted };
}

test('Death heatmap: starts on the busiest map with every death', async ({ page, api }) => {
  const { card, chip, radar, painted } = await openHeatmap(page, api);
  await expect(card.getByRole('group', { name: 'Map' }).getByRole('button')).toHaveText([
    'Dust2',
    'Nuke',
    'Mirage',
  ]);
  await expect(card.getByRole('group', { name: 'Side' }).getByRole('button')).toHaveText([
    'Both sides',
    'T 3',
    'CT 1',
  ]);
  await expect(card.getByRole('group', { name: 'Death tag' }).getByRole('button')).toHaveText([
    'All deaths',
    'Untraded',
    'Isolated',
    'Opening death',
  ]);
  await expect(card.getByRole('group', { name: 'Level' })).toHaveCount(0);
  await expect(card.getByRole('button', { pressed: true })).toHaveText([
    'Dust2',
    'Both sides',
    'All deaths',
  ]);
  await expect(chip('Map', 'Nuke')).toHaveAttribute('aria-pressed', 'false');

  await expect(radar).toHaveAccessibleName(
    'Dust2 radar with 4 deaths marked (both sides, all deaths)',
  );
  await expect.poll(() => painted(5, 5)).toBe('red');
  expect(await painted(512, 512)).toBe('dot');
  expect(await painted(768, 768)).toBe('dot');
  expect(await painted(530, 512)).toBe('heat');
  expect(await painted(600, 512)).toBe('red');

  await expect(card.getByText('4 deaths shown')).toBeVisible();
  // The death without a named place is on the radar only.
  await expect(card.locator('tbody tr')).toHaveText([/BombsiteB\s*2/, /LongA\s*1/]);
});

test('Death heatmap: side filter', async ({ page, api }) => {
  const { card, chip, radar, painted } = await openHeatmap(page, api);
  await chip('Side', 'CT 1').click();
  await expect(chip('Side', 'CT 1')).toHaveAttribute('aria-pressed', 'true');
  await expect(chip('Side', 'Both sides')).toHaveAttribute('aria-pressed', 'false');
  await expect(card.getByText('1 death shown')).toBeVisible();
  await expect(card.locator('tbody tr')).toHaveText([/LongA\s*1/]);
  await expect(radar).toHaveAccessibleName('Dust2 radar with 1 death marked (CT side, all deaths)');
  await expect.poll(() => painted(512, 512)).toBe('red');
  expect(await painted(768, 768)).toBe('dot');
});

test('Death heatmap: tag filter, dropped on a map without that tag', async ({ page, api }) => {
  const { card, chip, radar } = await openHeatmap(page, api);
  await chip('Death tag', 'Isolated').click();
  await expect(card.getByText('1 death shown')).toBeVisible();
  await expect(radar).toHaveAccessibleName(
    'Dust2 radar with 1 death marked (both sides, Isolated)',
  );

  await chip('Map', 'Mirage').click();
  await expect(card.getByRole('button', { pressed: true })).toHaveText([
    'Mirage',
    'Both sides',
    'Isolated',
  ]);
  await chip('Map', 'Nuke').click();
  await expect(card.getByRole('button', { pressed: true })).toHaveText([
    'Nuke',
    'Both sides',
    'All deaths',
    'Upper 2',
  ]);
  await chip('Map', 'Dust2').click();
  await expect(card.getByRole('button', { pressed: true })).toHaveText([
    'Dust2',
    'Both sides',
    'All deaths',
  ]);
});

test('Death heatmap: a combination without deaths says so', async ({ page, api }) => {
  const { card, chip, radar, painted } = await openHeatmap(page, api);
  await chip('Side', 'CT 1').click();
  await chip('Death tag', 'Opening death').click();
  await expect(card.getByText('No deaths match these filters.')).toBeVisible();
  await expect(card.getByText('0 deaths shown')).toBeVisible();
  await expect(card.locator('table')).toHaveCount(0);
  await expect(radar).toHaveAccessibleName(
    'Dust2 radar with 0 deaths marked (CT side, Opening death)',
  );
  await expect.poll(() => painted(768, 768)).toBe('red');

  await chip('Side', 'T 1').click();
  await expect(card.getByText('1 death shown')).toBeVisible();
});

test('Death heatmap: upper and lower level', async ({ page, api }) => {
  const { card, chip, radar, painted } = await openHeatmap(page, api);
  await chip('Map', 'Nuke').click();
  await expect(chip('Level', 'Upper 2')).toHaveAttribute('aria-pressed', 'true');
  await expect(card.locator('tbody tr')).toHaveText([/Outside\s*1/, /Ramp\s*1/]);
  await expect.poll(() => painted(5, 5)).toBe('red');
  expect(await painted(200, 200)).toBe('dot');
  expect(await painted(700, 300)).toBe('red');

  await chip('Level', 'Lower 1').click();
  await expect(chip('Level', 'Lower 1')).toHaveAttribute('aria-pressed', 'true');
  await expect(card.locator('tbody tr')).toHaveText([/Vents\s*1/]);
  await expect(radar).toHaveAccessibleName(
    'Nuke radar, lower level, with 1 death marked (both sides, all deaths)',
  );
  await expect.poll(() => painted(5, 5)).toBe('blue');
  expect(await painted(200, 200)).toBe('blue');
  expect(await painted(700, 300)).toBe('dot');
});

test('Death heatmap: a map without a radar image keeps its filters and table', async ({
  page,
  api,
}) => {
  const { card, chip, radar } = await openHeatmap(page, api);
  await chip('Map', 'Mirage').click();
  await expect(card.getByText('No radar image for this map.')).toContainText('npm run maps:setup');
  await expect(radar).toHaveCount(0);
  await expect(card.locator('tbody tr')).toHaveText([/Palace\s*1/]);
  await chip('Side', 'CT 0').click();
  await expect(card.getByText('No deaths match these filters.')).toBeVisible();
  // The radar comes back with a map that has one.
  await chip('Map', 'Dust2').click();
  await expect(radar).toBeVisible();
});

test('Death heatmap: the table moves below the radar on a phone, without sideways scrolling', async ({
  page,
  api,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { card, radar, painted } = await openHeatmap(page, api);
  const box = async (l: typeof radar) => (await l.boundingBox())!;
  const table = card.locator('table');
  expect((await box(table)).x).toBeGreaterThan((await box(radar)).x + (await box(radar)).width);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(async () => (await box(table)).y > (await box(radar)).y + (await box(radar)).height)
    .toBe(true);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);
  await expect.poll(() => painted(512, 512)).toBe('dot');
});

test.describe('on a high-DPI screen', () => {
  test.use({ deviceScaleFactor: 2 });

  test('Death heatmap: the radar is drawn in device pixels, also after a resize', async ({
    page,
    api,
  }) => {
    const { radar } = await openHeatmap(page, api);
    const sharp = () =>
      radar.evaluate(
        (cv: HTMLCanvasElement) => cv.clientWidth > 0 && cv.width === cv.clientWidth * 2,
      );
    await expect.poll(sharp).toBe(true);
    const before = await radar.evaluate((cv: HTMLCanvasElement) => cv.width);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(sharp).toBe(true);
    expect(await radar.evaluate((cv: HTMLCanvasElement) => cv.width)).toBeLessThan(before);
  });
});
