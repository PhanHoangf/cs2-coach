import { DeathSummary, PlaceStats, RoundResult, Side } from '../../../core/types';
import { DemoInsight } from '../../../shared/insights';
import { mapBriefing } from './briefing';

const rounds = (side: Side, won: number, lost: number): RoundResult[] =>
  Array.from({ length: won + lost }, (_, i) => ({ side, won: i < won, buy: 'full', plant: null }));

const at = (place: string, kills: number, deaths: number): PlaceStats => ({
  place,
  side: 'T',
  kills,
  deaths,
});

const summary = (tagCounts: Partial<DeathSummary['tagCounts']>, totalDeaths = 4) =>
  ({
    totalDeaths,
    tagCounts,
    byPlace: [],
    bySide: { T: 0, CT: 0 },
    byTime: [],
  }) as unknown as DeathSummary;

const demo = (map: string, day: number, over: Partial<DemoInsight> = {}) =>
  ({
    map,
    playedAt: `2026-12-0${day}`,
    rounds: [],
    places: [],
    summary: summary({}),
    ...over,
  }) as unknown as DemoInsight;

describe('mapBriefing', () => {
  it('starts on the most played map, the latest one when even', () => {
    const demos = [demo('de_nuke', 1), demo('de_inferno', 2), demo('de_dust2', 3)];
    expect(mapBriefing(demos, null)).toMatchObject({
      map: 'de_dust2',
      maps: ['de_dust2', 'de_inferno', 'de_nuke'],
    });
    expect(mapBriefing([...demos, demo('de_nuke', 1)], null)!.map).toBe('de_nuke');
  });

  it('reads only the asked map, and falls back for one that was not played', () => {
    const demos = [
      demo('de_nuke', 1, { rounds: rounds('T', 1, 0) }),
      demo('de_dust2', 2, { rounds: rounds('T', 0, 3) }),
      demo('de_dust2', 3),
    ];
    expect(mapBriefing(demos, 'de_nuke')).toMatchObject({
      map: 'de_nuke',
      matches: 1,
      rounds: { won: 1, played: 1 },
    });
    expect(mapBriefing(demos, 'de_train')!.map).toBe('de_dust2');
  });

  it('names the side with the lower round win rate, not the one with fewer wins', () => {
    const weaker = (...r: RoundResult[][]) =>
      mapBriefing([demo('de_nuke', 1, { rounds: r.flat() })], null)!.weaker;
    expect(weaker(rounds('T', 4, 8), rounds('CT', 3, 1))).toBe('T');
    expect(weaker(rounds('T', 2, 2), rounds('CT', 3, 3))).toBeNull();
    expect(weaker(rounds('T', 2, 2))).toBeNull();
  });

  it('lists the three places with the most deaths and with the most kills', () => {
    const places = [
      at('A', 0, 5),
      at('B', 1, 4),
      at('C', 0, 3),
      at('D', 7, 1),
      at('E', 9, 0),
      at('', 20, 20),
    ];
    const b = mapBriefing([demo('de_nuke', 1, { places })], null)!;
    expect(b.deadliest.map((p) => [p.place, p.deaths])).toEqual([
      ['A', 5],
      ['B', 4],
      ['C', 3],
    ]);
    expect(b.best.map((p) => [p.place, p.kills])).toEqual([
      ['E', 9],
      ['D', 7],
      ['B', 1],
    ]);
  });

  it('finds the most common mistake over all matches on the map', () => {
    const demos = [
      demo('de_nuke', 1, { summary: summary({ untraded: 3, moving: 2 }) }),
      demo('de_nuke', 2, { summary: summary({ moving: 2 }) }),
      demo('de_dust2', 3, { summary: summary({ late: 4 }) }),
    ];
    expect(mapBriefing(demos, 'de_nuke')!.mistake).toMatchObject({
      tag: 'moving',
      headline: '4 of 8 deaths came while moving',
    });
    expect(mapBriefing([demo('de_nuke', 1)], null)!.mistake).toBeNull();
  });

  it('calls fewer than 5 matches a small sample', () => {
    const played = (n: number) => Array.from({ length: n }, (_, i) => demo('de_nuke', i + 1));
    expect(mapBriefing(played(4), null)!.smallSample).toBe(true);
    expect(mapBriefing(played(5), null)!.smallSample).toBe(false);
  });

  it('is null without matches', () => {
    expect(mapBriefing([], null)).toBeNull();
  });
});
