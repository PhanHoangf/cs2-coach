import {
  InsightsResponse,
  RadarView,
  Side,
  UtilityLanding,
  UtilityType,
} from '../../../core/types';
import { SpotChoice } from '../map-spots';
import { utilityMap } from './landings';

const land = (type: UtilityType, side: Side, z = 0): UtilityLanding => ({
  type,
  side,
  x: 0,
  y: 0,
  z,
});

const NUKE: RadarView = { x: -3453, y: 2887, scale: 7, lowerBelow: -495, hasLower: true };
const radars: InsightsResponse['radars'] = { de_nuke: NUKE, de_dust2: null };
const demos = [
  { map: 'de_dust2', landings: [land('he', 'T')] },
  { map: 'de_nuke', landings: [land('flash', 'T'), land('smoke', 'CT'), land('flash', 'CT')] },
  { map: 'de_nuke', landings: [land('molotov', 'T', -600)] },
  { map: 'de_cache', landings: [] },
] as unknown as InsightsResponse['demos'];

const show = (asked: Partial<SpotChoice<UtilityType>> = {}) =>
  utilityMap({ demos, radars }, { map: null, side: null, kind: null, level: null, ...asked })!;

describe('utilityMap', () => {
  it('starts on the map with the most landings, and leaves out a map without any', () => {
    const v = show();
    expect(v.maps).toEqual(['de_nuke', 'de_dust2']);
    expect(v.choice).toEqual({ map: 'de_nuke', side: null, kind: null, level: 'upper' });
    expect(v.radar).toBe(NUKE);
    expect(v.shown).toEqual([
      { type: 'smoke', count: 1 },
      { type: 'flash', count: 2 },
    ]);
  });

  it('counts each type under the picked side and level, most common first', () => {
    expect(show({ side: 'CT', kind: 'smoke' }).kinds).toEqual([
      { kind: 'flash', count: 1 },
      { kind: 'smoke', count: 1 },
      { kind: 'molotov', count: 0 },
    ]);
  });

  it('combines side, type and level', () => {
    expect(show({ side: 'CT', kind: 'flash' }).spots).toEqual([land('flash', 'CT')]);
    expect(show({ level: 'lower' }).shown).toEqual([{ type: 'molotov', count: 1 }]);
    expect(show({ level: 'lower', kind: 'smoke' })).toMatchObject({ spots: [], shown: [] });
  });

  it('drops a type that never landed on the map', () => {
    expect(show({ map: 'de_dust2', kind: 'smoke' }).choice.kind).toBeNull();
    expect(show({ map: 'de_dust2', kind: 'he' }).choice.kind).toBe('he');
  });

  it('is null without landings', () => {
    expect(
      utilityMap(
        { demos: demos.slice(3), radars },
        { map: null, side: null, kind: null, level: null },
      ),
    ).toBeNull();
  });
});
