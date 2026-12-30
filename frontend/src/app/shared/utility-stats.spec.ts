import { UtilityStats } from '../core/types';
import { matchTiles, perMatchTiles, UTILITY_COLUMNS } from './utility-stats';

const none: UtilityStats = {
  flashesThrown: 0,
  enemiesFlashed: 0,
  enemyBlindSec: 0,
  teammatesFlashed: 0,
  teammateBlindSec: 0,
  killFlashes: 0,
  heDamage: 0,
  fireDamage: 0,
  teamDamage: 0,
};

const some: UtilityStats = {
  flashesThrown: 16,
  enemiesFlashed: 14,
  enemyBlindSec: 32.9,
  teammatesFlashed: 4,
  teammateBlindSec: 8,
  killFlashes: 1,
  heDamage: 41,
  fireDamage: 20,
  teamDamage: 3,
};

const text = (tiles: { value: string; note: string }[]) => tiles.map((t) => [t.value, t.note]);

describe('utility tiles', () => {
  it('show the sums of one match', () => {
    expect(text(matchTiles(some))).toEqual([
      ['14', '2.4 s average blind, 33 s in total'],
      ['4', '2.0 s average blind'],
      ['1', 'of 16 flashbangs thrown'],
      ['61', 'HE 41 · molotov 20 · on team 3'],
    ]);
  });

  it('show averages per match', () => {
    expect(text(perMatchTiles(some, 4))).toEqual([
      ['3.5', '2.4 s average blind'],
      ['1.0', '2.0 s average blind'],
      ['6%', '1 of 16 flashbangs'],
      ['15.3', 'HE 10.3 · molotov 5.0 · on team 0.8'],
    ]);
  });

  it('say so when nothing was thrown', () => {
    expect(text(matchTiles(none))).toEqual([
      ['0', 'none blinded'],
      ['0', 'none blinded'],
      ['0', 'no flashbangs thrown'],
      ['0', 'HE 0 · molotov 0 · on team 0'],
    ]);
    expect(text(perMatchTiles(none, 2))[2]).toEqual(['–', 'no flashbangs thrown']);
  });
});

describe('utility columns', () => {
  it('show a match, and averages per match where the column has one', () => {
    expect(UTILITY_COLUMNS.map((c) => [c.label, c.cell(some), c.perMatch?.(some, 4)])).toEqual([
      ['Flashes', '16', undefined],
      ['Enemies flashed', '14', '3.5'],
      ['Avg blind', '2.4 s', undefined],
      ['Team flashed', '4', '1.0'],
      ['Flash → kill', '1', '6%'],
      ['HE dmg', '41', '10'],
      ['Molly dmg', '20', '5'],
      ['Team dmg', '3', undefined],
    ]);
  });

  it('use a dash instead of dividing by zero', () => {
    const cells = UTILITY_COLUMNS.flatMap((c) => [c.cell(none), c.perMatch?.(none, 1) ?? '']);
    expect(cells.join(' ')).not.toContain('NaN');
    expect(UTILITY_COLUMNS[2].cell(none)).toBe('–');
    expect(UTILITY_COLUMNS[4].perMatch?.(none, 1)).toBe('–');
  });
});
