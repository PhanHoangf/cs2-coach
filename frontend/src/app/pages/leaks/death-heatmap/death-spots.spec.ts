import { DeathSpot, DeathTag, InsightsResponse, RadarView, Side } from '../../../core/types';
import { SpotChoice } from '../../../shared/map-spots';
import { deathHeatmap } from './death-spots';

const spot = (side: Side, place: string, tags: DeathTag[], z = 0): DeathSpot => ({
  x: 0,
  y: 0,
  z,
  side,
  place,
  tags,
});

const DUST2: RadarView = { x: -2476, y: 3239, scale: 4.4, hasLower: false };
const NUKE: RadarView = { x: -3453, y: 2887, scale: 7, lowerBelow: -495, hasLower: true };

type Demos = InsightsResponse['demos'];
const demos = [
  { map: 'de_nuke', spots: [spot('T', 'Outside', ['moving']), spot('CT', 'Vents', [], -600)] },
  { map: 'de_dust2', spots: [spot('T', 'BombsiteB', ['untraded']), spot('T', '', ['untraded'])] },
  { map: 'de_mirage', spots: [] as DeathSpot[] },
  {
    map: 'de_dust2',
    spots: [spot('CT', 'BombsiteB', ['opening']), spot('T', 'LongA', ['untraded', 'opening'])],
  },
] as Demos;
const radars: InsightsResponse['radars'] = { de_nuke: NUKE, de_dust2: DUST2, de_mirage: null };

const show = (asked: Partial<SpotChoice<DeathTag>> = {}, data = { demos, radars }) =>
  deathHeatmap(data, { map: null, side: null, kind: null, level: null, ...asked })!;

describe('deathHeatmap', () => {
  it('starts on the busiest map with every death of all its matches', () => {
    const v = show();
    expect(v.maps).toEqual(['de_dust2', 'de_nuke']);
    expect(v.choice).toEqual({ map: 'de_dust2', side: null, kind: null, level: null });
    expect(v.radar).toBe(DUST2);
    expect(v.sides).toEqual({ T: 3, CT: 1 });
    expect(v.kinds.map((k) => k.kind)).toEqual(['untraded', 'opening']);
    expect(v.levels).toBeNull();
    expect(v.spots).toHaveLength(4);
  });

  it('counts named places only, most deaths first', () => {
    expect(show().places).toEqual([
      { place: 'BombsiteB', deaths: 2 },
      { place: 'LongA', deaths: 1 },
    ]);
  });

  it('lists 8 places at most', () => {
    const spots = Array.from({ length: 10 }, (_, i) => spot('T', `Place ${i}`, []));
    const v = show({}, { demos: [{ map: 'de_dust2', spots }] as Demos, radars });
    expect(v.places).toHaveLength(8);
    expect(v.spots).toHaveLength(10);
  });

  it('combines side and tag, and counts each side under the picked tag', () => {
    const v = show({ side: 'T', kind: 'opening' });
    expect(v.spots.map((s) => s.place)).toEqual(['LongA']);
    expect(v.sides).toEqual({ T: 1, CT: 1 });
  });

  it('can end up with no deaths', () => {
    const v = show({ side: 'CT', kind: 'untraded' });
    expect(v.spots).toEqual([]);
    expect(v.places).toEqual([]);
    expect(v.sides).toEqual({ T: 3, CT: 0 });
    expect(v.kinds.map((k) => k.kind)).toEqual(['untraded', 'opening']);
  });

  it('drops a tag, a map or a level that the data does not have', () => {
    expect(show({ map: 'de_nuke', kind: 'untraded' }).choice.kind).toBeNull();
    expect(show({ map: 'de_nuke', kind: 'moving' }).choice.kind).toBe('moving');
    expect(show({ map: 'de_mirage' }).choice.map).toBe('de_dust2');
    expect(show({ map: 'de_dust2', level: 'lower' }).choice.level).toBeNull();
  });

  it('splits a two-level map by height, upper level first', () => {
    const upper = show({ map: 'de_nuke' });
    expect(upper.choice.level).toBe('upper');
    expect(upper.levels).toEqual({ upper: 1, lower: 1 });
    expect(upper.spots.map((s) => s.place)).toEqual(['Outside']);
    const lower = show({ map: 'de_nuke', level: 'lower' });
    expect(lower.spots.map((s) => s.place)).toEqual(['Vents']);
    expect(lower.sides).toEqual({ T: 0, CT: 1 });
  });

  it('shows both levels together without a lower radar image', () => {
    const noLower = { ...NUKE, hasLower: false };
    for (const radar of [noLower, null]) {
      const v = show({ map: 'de_nuke' }, { demos, radars: { ...radars, de_nuke: radar } });
      expect(v.levels).toBeNull();
      expect(v.spots).toHaveLength(2);
    }
  });

  it('is null when no death has a position', () => {
    expect(show({}, { demos: demos.filter((d) => !d.spots.length), radars })).toBeNull();
  });
});
