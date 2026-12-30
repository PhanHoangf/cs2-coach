import {
  AimMetrics,
  DemoInsight,
  InsightsResponse,
  PlayerTally,
  TradeStats,
  UtilityStats,
} from '../../../core/types';
import { lobbyRows } from './lobby-stats';

const tally = (over: Partial<PlayerTally>): PlayerTally => ({
  matches: 1,
  roundsPlayed: 20,
  kills: 10,
  deaths: 10,
  headshotKills: 5,
  damage: 1600,
  openingKills: 2,
  openingDeaths: 2,
  utility: { enemiesFlashed: 5, heDamage: 10, fireDamage: 20 } as UtilityStats,
  trades: { traded: 2 } as TradeStats,
  ...over,
});

const insights = (you: Partial<PlayerTally>, lobby: Partial<PlayerTally>, matches = 1) =>
  ({
    rules: { minSamples: 3 },
    demos: Array.from(
      { length: matches },
      () => ({ ...tally(you), lobby: tally(lobby) }) as DemoInsight,
    ),
    aim: null,
  }) as unknown as InsightsResponse;

const play = (data: InsightsResponse, name: string) => {
  const { you, lobby, verdict } = lobbyRows(data).play.find((r) => r.name === name)!;
  return [you, lobby, verdict];
};

describe('lobbyRows', () => {
  it('averages the lobby per player, over every match', () => {
    const nine = {
      matches: 9,
      roundsPlayed: 180,
      damage: 9000,
      trades: { traded: 9 } as TradeStats,
    };
    const data = insights({}, nine, 2);
    expect(play(data, 'ADR')).toEqual(['80', '50', 'better']);
    expect(play(data, 'Trade kills')).toEqual(['2.0', '1.0', 'better']);
  });

  it('gives no verdict on numbers that read the same', () => {
    expect(play(insights({ damage: 1601 }, {}), 'ADR')).toEqual(['80', '80', null]);
  });

  it('gives no verdict on how many opening duels were taken', () => {
    expect(play(insights({ openingKills: 6 }, {}), 'Opening duels taken')).toEqual([
      '40%',
      '20%',
      null,
    ]);
  });

  it('shows a dash for a share of too few things', () => {
    const few = insights({ openingKills: 2, openingDeaths: 0, kills: 0, headshotKills: 0 }, {});
    expect(play(few, 'Opening duels won')).toEqual(['–', '50%', null]);
    expect(play(few, 'Headshots')).toEqual(['–', '50%', null]);
  });

  it('knows that a lower placement and time to damage are better', () => {
    const metrics = (deg: number, ms: number | null, pct: number): AimMetrics => ({
      placement: { deg, n: 9 },
      ttd: { ms, n: 9 },
      accuracy: { pct, hits: 1, shots: 9 },
      sprayAccuracy: { pct, hits: 1, shots: 9 },
      headAccuracy: { pct, head: 1, hits: 9 },
      counterStrafe: { pct, medianSpeed: 0, n: 9 },
    });
    const data = insights({}, {});
    expect(lobbyRows(data).aim).toEqual([]);
    data.aim = { overall: metrics(5, null, 30), byClass: {}, lobby: metrics(6, 500, 40) };
    expect(lobbyRows(data).aim.map((r) => r.verdict)).toEqual([
      'better',
      null,
      'worse',
      'worse',
      'worse',
      'worse',
    ]);
  });
});
