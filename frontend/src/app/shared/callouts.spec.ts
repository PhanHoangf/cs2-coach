import { PlaceStats, Side } from '../core/types';
import { calloutReport, placeTotals } from './callouts';

const at = (place: string, side: Side, kills: number, deaths: number): PlaceStats => ({
  place,
  side,
  kills,
  deaths,
});

const demos = [
  { map: 'de_nuke', places: [at('Outside', 'T', 1, 2)] },
  {
    map: 'de_mirage',
    places: [at('Palace', 'T', 2, 3), at('Jungle', 'CT', 4, 1), at('', 'T', 1, 2)],
  },
  { map: 'de_mirage', places: [at('Palace', 'T', 1, 1), at('Palace', 'CT', 0, 1)] },
];

describe('calloutReport', () => {
  it('adds up matches and sides per map, most deaths first', () => {
    expect(calloutReport(demos, null)).toEqual([
      {
        map: 'de_mirage',
        matches: 2,
        deaths: 8,
        places: [
          { place: 'Palace', kills: 3, deaths: 5, share: 5 / 8 },
          { place: 'Jungle', kills: 4, deaths: 1, share: 1 / 8 },
        ],
        more: 0,
      },
      {
        map: 'de_nuke',
        matches: 1,
        deaths: 2,
        places: [{ place: 'Outside', kills: 1, deaths: 2, share: 1 }],
        more: 0,
      },
    ]);
  });

  it('keeps one side, with shares of the deaths on that side', () => {
    const ct = calloutReport(demos, 'CT');
    expect(ct.map((m) => [m.map, m.matches, m.deaths])).toEqual([['de_mirage', 2, 2]]);
    expect(ct[0].places).toEqual([
      { place: 'Jungle', kills: 4, deaths: 1, share: 0.5 },
      { place: 'Palace', kills: 0, deaths: 1, share: 0.5 },
    ]);
  });

  it('counts deaths without a named place, but does not list them', () => {
    const [mirage] = calloutReport(demos, 'T');
    expect(mirage.deaths).toBe(6);
    expect(mirage.places.map((p) => p.place)).toEqual(['Palace']);
    expect(calloutReport([{ map: 'de_dust2', places: [at('', 'T', 0, 1)] }], null)).toEqual([
      { map: 'de_dust2', matches: 1, deaths: 1, places: [], more: 0 },
    ]);
  });

  it('lists a place with kills only, with no share of zero deaths', () => {
    const [m] = calloutReport([{ map: 'de_dust2', places: [at('LongA', 'T', 2, 0)] }], null);
    expect(m.places).toEqual([{ place: 'LongA', kills: 2, deaths: 0, share: 0 }]);
  });

  it('lists 8 places at most and says how many are left out', () => {
    const places = Array.from({ length: 10 }, (_, i) => at(`Place ${i}`, 'T', 0, i + 1));
    const [m] = calloutReport([{ map: 'de_dust2', places }], null);
    expect(m.places).toHaveLength(8);
    expect(m.places[0].place).toBe('Place 9');
    expect(m.more).toBe(2);
  });

  it('leaves the kills of unlisted places to placeTotals', () => {
    const places = Array.from({ length: 9 }, (_, i) => at(`Place ${i}`, 'T', 0, 1));
    const demo = { map: 'de_dust2', places: [...places, at('Long', 'T', 5, 0)] };
    expect(calloutReport([demo], null)[0].places.map((p) => p.place)).not.toContain('Long');
    expect(placeTotals([demo], null)!.places.at(-1)).toMatchObject({ place: 'Long', kills: 5 });
    expect(placeTotals([demo], 'CT')).toBeNull();
  });

  it('is empty without matches', () => {
    expect(calloutReport([], null)).toEqual([]);
  });
});
