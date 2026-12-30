import type { Page } from '@playwright/test';
import type { MatchOverview, Side, UtilityLanding, UtilityType } from '../src/app/core/types';
import { deaths, DEMO_ID, match, ME, OUTSIDER, players, signedIn } from './support/data';
import { expect, FakeApi, test } from './support/fixtures';
import { DUST2, fakeRadarImages, NUKE, onRadar } from './support/radar';

const MATCH = `GET /api/demos/${DEMO_ID}`;
const BOB = players.find((p) => p.name === 'Bob')!.steamId;

const at = (
  type: UtilityType,
  side: Side,
  px: number,
  py: number,
  z = 0,
  radar = NUKE,
): UtilityLanding => ({ type, side, ...onRadar(radar, px, py), z });

/** 4 landings on Nuke, one of them on the lower level. */
const LANDINGS = [
  at('smoke', 'T', 256, 256),
  at('smoke', 'CT', 512, 512),
  at('flash', 'T', 768, 256),
  at('molotov', 'CT', 700, 700, -600),
];

/** A match on Nuke in which only one player threw grenades. */
function nuke(landings = LANDINGS, steamId = ME): MatchOverview {
  const m = { ...match(), map: 'de_nuke', radar: NUKE };
  m.stats.find((s) => s.steamId === steamId)!.landings = landings;
  return m;
}

function utilityMap(page: Page, name = 'Where your grenades land') {
  const card = page.getByRole('region', { name });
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

/** Opens my match on the Utility tab. */
async function openUtilityMap(page: Page, api: FakeApi, m = nuke()) {
  api.auth(signedIn());
  api.on(MATCH, { json: m });
  api.on(`${MATCH}/deaths`, { json: deaths(ME) });
  await fakeRadarImages(page);
  await page.goto(`/match/${DEMO_ID}`);
  await page.getByRole('button', { name: 'Utility', exact: true }).click();
  await expect(page.getByRole('heading', { name: "Everyone's utility" })).toBeVisible();
  return utilityMap(page);
}

const SMOKE = '203,213,225';
const FLASH = '252,211,77';
const MOLOTOV = '251,113,133';

test('Utility map: a coloured dot per landing of this match', async ({ page, api }) => {
  const { card, radar, painted } = await openUtilityMap(page, api);
  await expect(card.getByRole('group', { name: 'Map' })).toHaveCount(0);
  await expect(card.getByRole('group', { name: 'Grenade' }).getByRole('button')).toHaveText([
    'All grenades',
    'Smoke 2',
    'Flash 1',
    'Molotov 0',
  ]);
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
});

test('Utility map: a map with one level has no level filter', async ({ page, api }) => {
  const m = nuke([at('he', 'T', 100, 100, -600, DUST2)]);
  const { card, radar } = await openUtilityMap(page, api, { ...m, map: 'de_dust2', radar: DUST2 });
  await expect(card.getByRole('group', { name: 'Level' })).toHaveCount(0);
  await expect(radar).toHaveAccessibleName(
    'Dust2 radar with 1 landing marked (both sides, all grenades)',
  );
});

test('Utility map: a map without a radar image keeps its filters and counts', async ({
  page,
  api,
}) => {
  const m = nuke([at('decoy', 'T', 0, 0)]);
  const { card, radar } = await openUtilityMap(page, api, { ...m, radar: null });
  await expect(card.getByText('No radar image for this map.')).toContainText('npm run maps:setup');
  await expect(radar).toHaveCount(0);
  await expect(card.locator('tbody tr')).toHaveText([/Decoy\s*1/]);
});

test('Utility map: left out when the viewed player landed nothing', async ({ page, api }) => {
  const { card } = await openUtilityMap(page, api, nuke(LANDINGS, BOB));
  await expect(card).toHaveCount(0);
});

test('Utility map: shows the viewed player', async ({ page, api }) => {
  api.auth(signedIn(OUTSIDER));
  api.on(MATCH, { json: nuke(LANDINGS, BOB) });
  api.on(`${MATCH}/deaths`, { json: deaths(BOB) });
  await fakeRadarImages(page);
  await page.goto(`/match/${DEMO_ID}`);
  await page.locator('.pbtn', { hasText: 'Bob' }).click();
  await page.getByRole('button', { name: 'Utility', exact: true }).click();
  const { card } = utilityMap(page, "Where Bob's grenades land");
  await expect(card.getByText('3 landings shown')).toBeVisible();
  await expect(card).toContainText("where one of Bob's grenades went off");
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
