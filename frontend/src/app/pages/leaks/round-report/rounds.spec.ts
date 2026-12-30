import { GameRules, RoundResult } from '../../../core/types';
import { buyHelp, roundReport } from './rounds';

const round = (
  side: RoundResult['side'],
  won: boolean,
  buy: RoundResult['buy'] = 'full',
  plant: RoundResult['plant'] = null,
): RoundResult => ({ side, won, buy, plant });

const demos = [
  { map: 'de_nuke', rounds: [round('CT', true, 'pistol')] },
  {
    map: 'de_mirage',
    rounds: [
      round('T', true, 'pistol', 'A'),
      round('T', false, 'full', 'A'),
      round('T', true, 'force', 'B'),
    ],
  },
  { map: 'de_mirage', rounds: [round('CT', false, 'eco', 'A'), round('CT', true, 'full')] },
];

/** The rows of a group as [label, won, played, pct]. */
const rows = (title: string, map: string | null = null, data = demos) =>
  roundReport(data, map)!
    .groups.find((g) => g.title === title)!
    .rows.map((r) => [r.label, r.won, r.played, r.pct]);

describe('roundReport', () => {
  it('adds up all maps, most rounds first', () => {
    const r = roundReport(demos, null)!;
    expect(r.maps).toEqual(['de_mirage', 'de_nuke']);
    expect(r.map).toBeNull();
    expect(r.total).toEqual({ won: 4, played: 6, pct: 67 });
  });

  it('splits the rounds by side and by buy, and gives no share of zero rounds', () => {
    expect(rows('By side')).toEqual([
      ['T side', 2, 3, 67],
      ['CT side', 2, 3, 67],
    ]);
    expect(rows('By buy', 'de_nuke')).toEqual([
      ['Pistol', 1, 1, 100],
      ['Eco', 0, 0, null],
      ['Force buy', 0, 0, null],
      ['Full buy', 0, 0, null],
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
    const data = [{ map: 'de_nuke', rounds: [round('T', true, 'full', 'unknown')] }];
    expect(rows('Post-plant, on T side', null, data)).toContainEqual(['Unknown site', 1, 1, 100]);
    expect(rows('Retake, on CT side', null, data)).toHaveLength(2);
  });

  it('keeps one map, and falls back to all of them for a map without rounds', () => {
    expect(roundReport(demos, 'de_nuke')!.total.played).toBe(1);
    expect(roundReport(demos, 'de_train')).toEqual(roundReport(demos, null));
  });

  it('is null without rounds', () => {
    expect(roundReport([{ map: 'de_nuke', rounds: [] }], null)).toBeNull();
  });
});

describe('buyHelp', () => {
  it('words the thresholds of the backend', () => {
    const help = buyHelp({ forceBuyMin: 1200, fullBuyMin: 3900 } as GameRules);
    expect(help).toContain('eco below $1,200, force buy below $3,900');
  });
});
