import { Clutch, GameRules, TradeStats } from '../core/types';
import {
  clutchesByEnemies,
  matchTradeTiles,
  perMatchTradeTiles,
  TEAM_PLAY_COLUMNS,
  tradeHelp,
} from './team-play-stats';

const none: TradeStats = {
  chances: 0,
  traded: 0,
  tradedByMates: 0,
  closeChances: 0,
  closeTraded: 0,
  closeUntraded: 0,
};
const some: TradeStats = {
  chances: 12,
  traded: 3,
  tradedByMates: 4,
  closeChances: 7,
  closeTraded: 2,
  closeUntraded: 1,
};
const clutch = (versus: number, won: boolean): Clutch => ({
  round: 1,
  side: 'T',
  versus,
  kills: 1,
  won,
});

const text = (tiles: { label: string; value: string; note: string }[]) =>
  tiles.map((t) => [t.label, t.value, t.note]);

describe('trade tiles', () => {
  it('show the counts of one match with their share of the chances', () => {
    expect(text(matchTradeTiles(some))).toEqual([
      ['Trade kills', '3', '25% of 12 chances'],
      ['Traded by teammates', '4', '33% of 12 chances'],
      ['Close trades', '2', '29% of 7 close chances'],
      ['Close, untraded', '1', '14% of 7 close chances'],
    ]);
  });

  it('show averages per match, with the share over all matches', () => {
    expect(text(perMatchTradeTiles(some, 4)).map(([, value, note]) => [value, note])).toEqual([
      ['0.8', '25% of 12 chances'],
      ['1.0', '33% of 12 chances'],
      ['0.5', '29% of 7 close chances'],
      ['0.3', '14% of 7 close chances'],
    ]);
  });

  it('say so when there was no chance', () => {
    expect(matchTradeTiles(none).map((t) => t.note)).toEqual([
      'no chances',
      'no chances',
      'no close chances',
      'no close chances',
    ]);
    expect(perMatchTradeTiles(none, 0).map((t) => t.value)).toEqual(['0.0', '0.0', '0.0', '0.0']);
    expect(matchTradeTiles({ ...none, chances: 1, traded: 1 })[0].note).toBe('100% of 1 chance');
  });
});

describe('tradeHelp', () => {
  const rules = { isolatedDist: 700, tradeWindowSec: 4 } as GameRules;

  it('takes the numbers from the rules and names the player', () => {
    expect(tradeHelp(rules, { name: 'you', isYou: true })).toBe(
      'A chance is a teammate killed by an enemy while you were alive, and a close one is within 700 units. A trade kills the killer within 4 s.',
    );
    expect(tradeHelp(rules, { name: 'Kim', isYou: false })).toContain('while Kim was alive');
  });
});

describe('clutches', () => {
  it('are counted by the number of enemies', () => {
    const tiles = clutchesByEnemies([
      clutch(1, true),
      clutch(1, false),
      clutch(1, true),
      clutch(3, false),
    ]);
    expect(text(tiles)).toEqual([
      ['1v1', '2 of 3', '67% won'],
      ['1v2', '–', 'none played'],
      ['1v3', '0 of 1', '0% won'],
      ['1v4', '–', 'none played'],
      ['1v5', '–', 'none played'],
    ]);
  });
});

describe('team play columns', () => {
  const row = (trades: TradeStats, clutches: Clutch[]) =>
    TEAM_PLAY_COLUMNS.map((c) => c.cell({ trades, clutches }));

  it('show one player in one match', () => {
    expect(row(some, [clutch(1, true), clutch(2, false)])).toEqual([
      '12',
      '3',
      '4',
      '7',
      '2',
      '1',
      '1/2',
    ]);
  });

  it('show a dash for a player without clutches', () => {
    expect(row(none, [])).toEqual(['0', '0', '0', '0', '0', '0', '–']);
  });
});
