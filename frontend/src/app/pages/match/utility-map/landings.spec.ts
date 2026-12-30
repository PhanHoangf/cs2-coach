import { RadarView, Side, UtilityLanding, UtilityType } from '../../../core/types';
import { SpotChoice } from '../map-spots';
import { utilityMap } from './landings';

const land = (type: UtilityType, side: Side, z = 0): UtilityLanding => ({ type, side, x: 0, y: 0, z });

const NUKE: RadarView = { x: -3453, y: 2887, scale: 7, lowerBelow: -495, hasLower: true };
const landings = [
  land('flash', 'T'),
  land('smoke', 'CT'),
  land('flash', 'CT'),
  land('molotov', 'T', -600),
];

const show = (asked: Partial<SpotChoice<UtilityType>> = {}, radar: RadarView | null = NUKE) =>
  utilityMap(landings, radar, { side: null, kind: null, level: null, ...asked })!;

describe('utilityMap', () => {
  it('starts on the upper level with both sides and every type', () => {
    const v = show();
    expect(v.choice).toEqual({ side: null, kind: null, level: 'upper' });
    expect(v.levels).toEqual({ upper: 3, lower: 1 });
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

  it('drops a type that never landed', () => {
    expect(show({ kind: 'he' }).choice.kind).toBeNull();
    expect(show({ kind: 'smoke' }).choice.kind).toBe('smoke');
  });

  it('shows both levels together without a lower radar image', () => {
    for (const radar of [{ ...NUKE, hasLower: false }, null]) {
      const v = show({ level: 'lower' }, radar);
      expect(v.levels).toBeNull();
      expect(v.spots).toHaveLength(4);
    }
  });

  it('is null without landings', () => {
    expect(utilityMap([], NUKE, { side: null, kind: null, level: null })).toBeNull();
  });
});
