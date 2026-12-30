import { GameRules, RoundResult } from '../../../core/types';
import { buyHelp, roundReport } from './rounds';

const round = (
  side: RoundResult['side'],
  won: boolean,
  buy: RoundResult['buy'] = 'full',
  plant: RoundResult['plant'] = null,
): RoundResult => ({ side, won, buy, plant });

const rounds = [
  round('T', true, 'pistol', 'A'),
  round('T', false, 'full', 'A'),
  round('T', true, 'full', 'B'),
  round('CT', false, 'eco', 'A'),
  round('CT', true, 'full'),
];

/** The rows of a group as [label, won, played, pct]. */
const rows = (title: string, data = rounds) =>
  roundReport(data)!
    .groups.find((g) => g.title === title)!
    .rows.map((r) => [r.label, r.won, r.played, r.pct]);

describe('roundReport', () => {
  it('splits the rounds by side and by buy, and gives no share of zero rounds', () => {
    expect(roundReport(rounds)!.total).toEqual({ won: 3, played: 5, pct: 60 });
    expect(rows('By side')).toEqual([
      ['T side', 2, 3, 67],
      ['CT side', 1, 2, 50],
    ]);
    expect(rows('By buy')).toEqual([
      ['Pistol', 1, 1, 100],
      ['Eco', 0, 1, 0],
      ['Force buy', 0, 0, null],
      ['Full buy', 2, 3, 67],
    ]);
  });

  it('counts a plant as a post-plant on T and as a retake on CT', () => {
    expect(rows('Post-plant, on T side')).toEqual([
      ['A site', 1, 2, 50],
      ['B site', 1, 1, 100],
    ]);
    expect(rows('Retake, on CT side')).toEqual([
      ['A site', 0, 1, 0],
      ['B site', 0, 0, null],
    ]);
  });

  it('lists an unknown site only when there is one', () => {
    const data = [round('T', true, 'full', 'unknown')];
    expect(rows('Post-plant, on T side', data)).toContainEqual(['Unknown site', 1, 1, 100]);
    expect(rows('Retake, on CT side', data)).toHaveLength(2);
  });

  it('is null without rounds', () => {
    expect(roundReport([])).toBeNull();
  });
});

describe('buyHelp', () => {
  it('words the thresholds of the backend for whoever the match is read for', () => {
    const help = buyHelp({ forceBuyMin: 1200, fullBuyMin: 3900 } as GameRules, "Kim's");
    expect(help).toContain("Buys go by Kim's team's average");
    expect(help).toContain('eco below $1,200, force buy below $3,900');
  });
});
