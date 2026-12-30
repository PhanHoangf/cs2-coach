import { PlaceStats, Side } from '../core/types';
import { placeTotals } from './callouts';

const at = (place: string, side: Side, kills: number, deaths: number): PlaceStats => ({
  place,
  side,
  kills,
  deaths,
});

const stats = [
  at('Palace', 'T', 2, 3),
  at('Jungle', 'CT', 4, 1),
  at('', 'T', 1, 2),
  at('Palace', 'T', 1, 1),
  at('Palace', 'CT', 0, 1),
];

describe('placeTotals', () => {
  it('adds up a place over its entries, most deaths first', () => {
    expect(placeTotals(stats, null)!.places).toEqual([
      { place: 'Palace', kills: 3, deaths: 5, share: 5 / 8 },
      { place: 'Jungle', kills: 4, deaths: 1, share: 1 / 8 },
    ]);
  });

  it('keeps one side, with shares of the deaths on that side and more kills first when even', () => {
    expect(placeTotals(stats, 'CT')).toEqual({
      deaths: 2,
      places: [
        { place: 'Jungle', kills: 4, deaths: 1, share: 0.5 },
        { place: 'Palace', kills: 0, deaths: 1, share: 0.5 },
      ],
    });
  });

  it('counts deaths without a named place, but does not list them', () => {
    expect(placeTotals(stats, 'T')).toMatchObject({ deaths: 6, places: [{ place: 'Palace' }] });
    expect(placeTotals([at('', 'T', 0, 1)], null)).toEqual({ deaths: 1, places: [] });
  });

  it('lists a place with kills only, with no share of zero deaths', () => {
    expect(placeTotals([at('LongA', 'T', 2, 0)], null)!.places).toEqual([
      { place: 'LongA', kills: 2, deaths: 0, share: 0 },
    ]);
  });

  it('is null without a kill or death on the side', () => {
    expect(placeTotals([at('LongA', 'T', 2, 0)], 'CT')).toBeNull();
    expect(placeTotals([], null)).toBeNull();
  });
});
