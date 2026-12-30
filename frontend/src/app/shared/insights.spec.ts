import { DeathSummary } from '../core/types';
import { byMap, DemoInsight, deathsByTime, form, worstSpot } from './insights';

const demo = (map: string, day: number, over: Partial<DemoInsight> = {}) =>
  ({
    id: `${map}-${day}`,
    map,
    playedAt: `2026-12-${String(day).padStart(2, '0')}`,
    kills: 10,
    deaths: 5,
    adr: 80,
    summary: { tagCounts: { untraded: 2 }, byPlace: [] },
    ...over,
  }) as DemoInsight;

const places = (...list: [string, number][]) =>
  ({
    tagCounts: {},
    byPlace: list.map(([place, deaths]) => ({ place, deaths })),
  }) as unknown as DeathSummary;

describe('byMap and worstSpot', () => {
  it('adds up places per map and never names an unknown one', () => {
    const maps = byMap([
      demo('de_mirage', 1, { summary: places(['Unknown', 4], ['Jungle', 1]) }),
      demo('de_mirage', 2, { summary: places(['Jungle', 2]) }),
      demo('de_nuke', 3, { summary: places(['Ramp', 2]) }),
    ]);
    expect(maps.map((m) => [m.map, m.matches, m.deaths])).toEqual([
      ['de_mirage', 2, 10],
      ['de_nuke', 1, 5],
    ]);
    expect(worstSpot(maps)).toEqual({ place: 'Jungle', map: 'de_mirage', deaths: 3, mapDeaths: 10 });
  });
});

describe('form', () => {
  it('compares the latest 12 matches with the ones before', () => {
    const demos = Array.from({ length: 13 }, (_, i) =>
      demo('de_mirage', i + 1, { kills: i ? 10 : 0 }),
    );
    expect(form(demos).recent).toMatchObject({ matches: 12, kd: 2 });
    expect(form(demos).before).toMatchObject({ matches: 1, kd: 0 });
    expect(form(demos.slice(0, 3)).before).toBeNull();
  });
});

describe('deathsByTime', () => {
  it('marks the first busiest bucket only', () => {
    const rows = deathsByTime({
      totalDeaths: 4,
      byTime: [
        { bucket: 'a', deaths: 2 },
        { bucket: 'b', deaths: 2 },
      ],
    } as DeathSummary);
    expect(rows.map((r) => [r.share, r.top])).toEqual([
      [0.5, true],
      [0.5, false],
    ]);
  });
});
