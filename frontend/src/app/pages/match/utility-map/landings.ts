import { RadarView, UtilityLanding, UtilityType } from '../../../core/types';
import { filterSpots, SpotChoice } from '../map-spots';

/** Each grenade type with its name and the design token (`styles.css`) of its dots. */
export const GRENADES: Record<UtilityType, { label: string; token: string }> = {
  smoke: { label: 'Smoke', token: '--text-2' },
  flash: { label: 'Flash', token: '--t' },
  he: { label: 'HE', token: '--ct' },
  molotov: { label: 'Molotov', token: '--loss' },
  decoy: { label: 'Decoy', token: '--win' },
};

const TYPES = Object.keys(GRENADES) as UtilityType[];

/** The landings of a match that a choice shows, and how many of each type. Null without any. */
export function utilityMap(
  landings: UtilityLanding[],
  radar: RadarView | null,
  asked: SpotChoice<UtilityType>,
) {
  const view = filterSpots(landings, radar, asked, TYPES, (l) => l.type);
  if (!view) return null;
  const shown = TYPES.map((type) => ({
    type,
    count: view.spots.filter((l) => l.type === type).length,
  })).filter((t) => t.count > 0);
  return { ...view, shown };
}
