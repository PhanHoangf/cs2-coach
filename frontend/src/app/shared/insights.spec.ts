import {
  DeathSummary,
  DemoInsight,
  InsightsResponse,
  PlayerTally,
  PooledAim,
  TradeStats,
  UtilityStats,
} from '../core/types';
import { byMap, form, matchRecord, onMap, openingDuels, sumDeaths, totals } from './insights';

const utility = (over: Partial<UtilityStats> = {}): UtilityStats => ({
  flashesThrown: 0,
  enemiesFlashed: 0,
  enemyBlindSec: 0,
  teammatesFlashed: 0,
  teammateBlindSec: 0,
  killFlashes: 0,
  heDamage: 0,
  fireDamage: 0,
  teamDamage: 0,
  ...over,
});

const trades = (over: Partial<TradeStats> = {}): TradeStats => ({
  chances: 0,
  traded: 0,
  tradedByMates: 0,
  closeChances: 0,
  closeTraded: 0,
  closeUntraded: 0,
  ...over,
});

const tally = (over: Partial<PlayerTally> = {}): PlayerTally => ({
  matches: 1,
  roundsPlayed: 20,
  kills: 10,
  deaths: 5,
  headshotKills: 4,
  damage: 1600,
  openingKills: 2,
  openingDeaths: 1,
  utility: utility(),
  trades: trades(),
  ...over,
});

const demo = (map: string, day: number, over: Partial<DemoInsight> = {}) =>
  ({
    id: `${map}-${day}`,
    map,
    playedAt: `2026-12-${String(day).padStart(2, '0')}`,
    score: { mine: 13, theirs: 7 },
    ...tally(),
    summary: { tagCounts: { untraded: 2 }, byPlace: [] },
    clutches: [],
    ...over,
  }) as DemoInsight;

describe('sumDeaths', () => {
  const summary = (over: Partial<DeathSummary>): DeathSummary => ({
    totalDeaths: 2,
    tagCounts: { untraded: 1 } as DeathSummary['tagCounts'],
    byPlace: [],
    bySide: { T: 1, CT: 1 },
    byTime: [
      { bucket: '0-20s', deaths: 2 },
      { bucket: '75s+', deaths: 0 },
    ],
    ...over,
  });

  it('adds up every count, most deaths first for the places', () => {
    const total = sumDeaths([
      summary({ byPlace: [{ place: 'Palace', deaths: 2 }] }),
      summary({
        totalDeaths: 4,
        tagCounts: { untraded: 2, moving: 3 } as DeathSummary['tagCounts'],
        byPlace: [
          { place: 'Jungle', deaths: 3 },
          { place: 'Palace', deaths: 1 },
        ],
        bySide: { T: 0, CT: 4 },
        byTime: [
          { bucket: '0-20s', deaths: 1 },
          { bucket: '75s+', deaths: 3 },
        ],
      }),
    ]);
    expect(total).toMatchObject({
      totalDeaths: 6,
      tagCounts: { untraded: 3, moving: 3, isolated: 0 },
      bySide: { T: 1, CT: 5 },
    });
    expect(total.byPlace).toEqual([
      { place: 'Palace', deaths: 3 },
      { place: 'Jungle', deaths: 3 },
    ]);
    expect(total.byTime).toEqual([
      { bucket: '0-20s', deaths: 3 },
      { bucket: '75s+', deaths: 3 },
    ]);
  });
});

describe('onMap', () => {
  it('keeps the matches, summary, aim and notes of one map', () => {
    const died = (map: string, day: number, totalDeaths: number) =>
      demo(map, day, {
        summary: {
          totalDeaths,
          tagCounts: { untraded: 1 } as DeathSummary['tagCounts'],
          byPlace: [],
          bySide: { T: totalDeaths, CT: 0 },
          byTime: [],
        },
      });
    const nukeAim = {} as PooledAim;
    const all = {
      steamId: 'me',
      demos: [died('de_nuke', 1, 4), died('de_mirage', 2, 8), died('de_nuke', 3, 5)],
      aimByMap: { de_nuke: nukeAim, de_mirage: null },
      reanalysing: [
        { id: 'a', map: 'de_mirage' },
        { id: 'b', map: null },
      ],
      noMapData: [{ id: 'de_nuke-1', map: 'de_nuke' }],
    } as Partial<InsightsResponse> as InsightsResponse;

    const nuke = onMap(all, 'de_nuke');
    expect(nuke.demos.map((d) => d.id)).toEqual(['de_nuke-1', 'de_nuke-3']);
    expect(nuke.summary).toMatchObject({ totalDeaths: 9, tagCounts: { untraded: 2 } });
    expect(nuke.aim).toBe(nukeAim);
    expect(nuke.reanalysing).toEqual([]);
    expect(nuke.noMapData).toEqual([{ id: 'de_nuke-1', map: 'de_nuke' }]);
    expect(onMap(all, 'de_mirage').aim).toBeNull();
  });
});

describe('byMap', () => {
  it('adds up the matches of each map, most deaths first', () => {
    const maps = byMap([demo('de_nuke', 3), demo('de_mirage', 1), demo('de_mirage', 2)]);
    expect(maps.map((m) => [m.map, m.matches, m.deaths, m.untradedShare])).toEqual([
      ['de_mirage', 2, 10, 0.4],
      ['de_nuke', 1, 5, 0.4],
    ]);
  });
});

describe('totals', () => {
  it('divides the damage by all rounds, so a long match weighs more', () => {
    const demos = [
      demo('de_nuke', 1, { roundsPlayed: 30, damage: 3000 }),
      demo('de_nuke', 2, { roundsPlayed: 10, damage: 200 }),
    ];
    expect(totals(demos)).toMatchObject({ matches: 2, roundsPlayed: 40, adr: 80, kd: 2 });
    expect(totals([])).toMatchObject({ matches: 0, adr: 0, kd: 0 });
  });
});

describe('matchRecord', () => {
  const played = (mine: number, theirs: number) => demo('de_nuke', 1, { score: { mine, theirs } });

  it('counts a draw as played but not won', () => {
    const demos = [played(13, 7), played(4, 13), played(12, 12), played(13, 11)];
    expect(matchRecord(demos)).toEqual({ winPct: 50, text: '2 won, 1 lost, 1 drawn' });
    expect(matchRecord(demos.slice(0, 2)).text).toBe('1 won, 1 lost');
  });

  it('leaves out a match without a score', () => {
    const unscored = demo('de_nuke', 2, { score: null });
    expect(matchRecord([played(13, 7), unscored]).winPct).toBe(100);
    expect(matchRecord([unscored]).winPct).toBeNull();
  });
});

describe('openingDuels', () => {
  it('says how often the first fight was taken and won', () => {
    const t = tally({ roundsPlayed: 40, openingKills: 6, openingDeaths: 4 });
    expect(openingDuels(t, 3)).toEqual({ fought: 10, takenPct: 25, wonPct: 60 });
  });

  it('gives no win rate for fewer duels than the minimum', () => {
    const two = tally({ roundsPlayed: 20, openingKills: 2, openingDeaths: 0 });
    expect(openingDuels(two, 3)).toEqual({ fought: 2, takenPct: 10, wonPct: null });
    const none = tally({ roundsPlayed: 0, openingKills: 0, openingDeaths: 0 });
    expect(openingDuels(none, 0)).toEqual({ fought: 0, takenPct: null, wonPct: null });
  });
});

describe('utility', () => {
  const played = {
    flashesThrown: 4,
    enemiesFlashed: 6,
    enemyBlindSec: 12.5,
    teammatesFlashed: 2,
    teammateBlindSec: 3,
    killFlashes: 1,
    heDamage: 50,
    fireDamage: 20,
    teamDamage: 7,
  };

  it('is added up over all matches and per map', () => {
    const demos = [
      demo('de_mirage', 1, { utility: utility(played) }),
      demo('de_mirage', 2, { utility: utility({ enemiesFlashed: 1, enemyBlindSec: 0.5 }) }),
      demo('de_nuke', 3, { utility: utility({ flashesThrown: 3, heDamage: 10 }) }),
    ];
    expect(totals(demos).utility).toEqual({
      ...played,
      flashesThrown: 7,
      enemiesFlashed: 7,
      enemyBlindSec: 13,
      heDamage: 60,
    });
    expect(byMap(demos).map((m) => [m.map, m.utility])).toEqual([
      ['de_mirage', { ...played, enemiesFlashed: 7, enemyBlindSec: 13 }],
      ['de_nuke', utility({ flashesThrown: 3, heDamage: 10 })],
    ]);
  });

  it('is zero without matches', () => {
    expect(totals([]).utility).toEqual(utility());
  });
});

describe('trades and clutches', () => {
  const played = {
    chances: 12,
    traded: 3,
    tradedByMates: 4,
    closeChances: 7,
    closeTraded: 2,
    closeUntraded: 1,
  };
  const clutch = { round: 3, side: 'T' as const, versus: 2, kills: 1, won: false };

  it('are added up over all matches and per map', () => {
    const demos = [
      demo('de_mirage', 1, { trades: trades(played), clutches: [clutch] }),
      demo('de_mirage', 2, { trades: trades(played), clutches: [{ ...clutch, won: true }] }),
      demo('de_nuke', 3, { trades: trades({ chances: 1 }) }),
    ];
    const all = totals(demos);
    expect(all.trades).toEqual({
      chances: 25,
      traded: 6,
      tradedByMates: 8,
      closeChances: 14,
      closeTraded: 4,
      closeUntraded: 2,
    });
    expect(all.clutches.map((c) => c.won)).toEqual([false, true]);
    expect(byMap(demos).map((m) => [m.map, m.trades.chances, m.clutches.length])).toEqual([
      ['de_mirage', 24, 2],
      ['de_nuke', 1, 0],
    ]);
  });

  it('are zero without matches', () => {
    expect(totals([]).trades).toEqual(trades());
    expect(totals([]).clutches).toEqual([]);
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
