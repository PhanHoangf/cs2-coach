import type { Page } from '@playwright/test';
import type { InsightsResponse, Side, UtilityLanding, UtilityType } from '../src/app/core/types';
import { insights, signedIn } from './support/data';
import { expect, FakeApi, test } from './support/fixtures';
import { DUST2, fakeRadarImages, NUKE, onRadar } from './support/radar';

/** Nuke with 4 landings (one on the lower level), Dust2 with 2 and Mirage, which has no radar image, with 1. */
function landingInsights(): InsightsResponse {
  const data = insights(3);
  const at = (
    type: UtilityType,
    side: Side,
    radar: typeof NUKE,
    px: number,
    py: number,
    z = 0,
  ): UtilityLanding => ({ type, side, ...onRadar(radar, px, py), z });
  const onMap = (i: number, map: string, landings: UtilityLanding[]) =>
    Object.assign(data.demos[i], { map, landings });
  onMap(0, 'de_dust2', [at('smoke', 'T', DUST2, 100, 100), at('he', 'CT', DUST2, 200, 200)]);
  onMap(1, 'de_nuke', [
    at('smoke', 'T', NUKE, 256, 256),
    at('smoke', 'CT', NUKE, 512, 512),
    at('flash', 'T', NUKE, 768, 256),
    at('molotov', 'CT', NUKE, 700, 700, -600),
  ]);
  onMap(2, 'de_mirage', [at('decoy', 'T', DUST2, 0, 0)]);
  data.radars = { de_nuke: NUKE, de_dust2: DUST2, de_mirage: null };
  return data;
}

async function openUtilityMap(page: Page, api: FakeApi, data = landingInsights()) {
  api.auth(signedIn());
  api.on('GET /api/insights', { json: data });
  await fakeRadarImages(page);
  await page.goto('/leaks');
  await expect(page.getByRole('heading', { name: 'When you die' })).toBeVisible();
  const card = page.getByRole('region', { name: 'Where your grenades land' });
  const radar = card.getByRole('img');
  return {
    card,
    radar,
    chip: (group: string, name: string) =>
      card
        .getByRole('group', { name: group, exact: true })
        .getByRole('button', { name, exact: true }),
    /** The colour on pixel (px, py) of the 1024 px radar image, or 'radar' for the plain image. */
    painted: (px: number, py: number) =>
      radar.evaluate(
        (cv: HTMLCanvasElement, [x, y]) => {
          const k = cv.width / 1024;
          const [r, g, b] = cv
            .getContext('2d')!
            .getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data;
          return Math.min(r, b) < 20 && g < 20 ? 'radar' : `${r},${g},${b}`;
        },
        [px, py],
      ),
  };
}

const SMOKE = '203,213,225';
const FLASH = '252,211,77';
const MOLOTOV = '251,113,133';

test('Utility map: a coloured dot per landing on the busiest map', async ({ page, api }) => {
  const { card, chip, radar, painted } = await openUtilityMap(page, api);
  await expect(card.getByRole('group', { name: 'Map' }).getByRole('button')).toHaveText([
    'Nuke',
    'Dust2',
    'Mirage',
  ]);
  await expect(card.getByRole('group', { name: 'Grenade' }).getByRole('button')).toHaveText([
    'All grenades',
    'Smoke 2',
    'Flash 1',
    'Molotov 0',
  ]);
  await expect(chip('Map', 'Nuke')).toHaveAttribute('aria-pressed', 'true');
  await expect(radar).toHaveAccessibleName(
    'Nuke radar, upper level, with 3 landings marked (both sides, all grenades)',
  );
  await expect.poll(() => painted(256, 256)).toBe(SMOKE);
  expect(await painted(768, 256)).toBe(FLASH);
  expect(await painted(700, 700)).toBe('radar');
  await expect(card.getByText('3 landings shown')).toBeVisible();
  await expect(card.locator('tbody tr')).toHaveText([/Smoke\s*2/, /Flash\s*1/]);
});

test('Utility map: side, grenade and level filters', async ({ page, api }) => {
  const { card, chip, painted } = await openUtilityMap(page, api);
  await chip('Side', 'CT 1').click();
  await chip('Grenade', 'Smoke 1').click();
  await expect(card.getByText('1 landing shown')).toBeVisible();
  await expect.poll(() => painted(256, 256)).toBe('radar');
  expect(await painted(512, 512)).toBe(SMOKE);

  await chip('Level', 'Lower 0').click();
  await expect(card.getByText('No grenades match these filters.')).toBeVisible();
  await chip('Grenade', 'Molotov 1').click();
  await expect(card.locator('tbody tr')).toHaveText([/Molotov\s*1/]);
  await expect.poll(() => painted(700, 700)).toBe(MOLOTOV);

  // Dust2 has one level and no molotov, so both filters are dropped.
  await chip('Map', 'Dust2').click();
  await expect(card.getByRole('group', { name: 'Level' })).toHaveCount(0);
  await expect(card.getByRole('button', { pressed: true })).toHaveText([
    'Dust2',
    'CT 1',
    'All grenades',
  ]);
});

test('Utility map: a map without a radar image keeps its filters and counts', async ({
  page,
  api,
}) => {
  const { card, chip, radar } = await openUtilityMap(page, api);
  await chip('Map', 'Mirage').click();
  await expect(card.getByText('No radar image for this map.')).toContainText('npm run maps:setup');
  await expect(radar).toHaveCount(0);
  await expect(card.locator('tbody tr')).toHaveText([/Decoy\s*1/]);
});

test('Utility map: left out without landings', async ({ page, api }) => {
  const { card } = await openUtilityMap(page, api, insights(1));
  await expect(card).toHaveCount(0);
});

test('Utility map: no sideways scrolling on a phone', async ({ page, api }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { card, painted } = await openUtilityMap(page, api);
  await expect.poll(() => painted(256, 256)).toBe(SMOKE);
  expect(await card.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);
});
