import { InsightsResponse, UtilityLanding, UtilityType } from '../../core/types';
import { SpotChoice, spotsOnMap } from '../map-spots';

/** Each grenade type with its name and the design token (`styles.css`) of its dots. */
export const GRENADES: Record<UtilityType, { label: string; token: string }> = {
  smoke: { label: 'Smoke', token: '--text-2' },
  flash: { label: 'Flash', token: '--t' },
  he: { label: 'HE', token: '--ct' },
  molotov: { label: 'Molotov', token: '--loss' },
  decoy: { label: 'Decoy', token: '--win' },
};

const TYPES = Object.keys(GRENADES) as UtilityType[];

/** Landings by match, with each map's radar placement. */
export interface LandingSource {
  demos: { map: string; landings: UtilityLanding[] }[];
  radars: InsightsResponse['radars'];
}

/** The player's landings on one map that a choice shows, and how many of each type. Null without any. */
export function utilityMap(
  { demos, radars }: LandingSource,
  asked: SpotChoice<UtilityType>,
) {
  const landings = demos.map((d) => ({ map: d.map, spots: d.landings }));
  const view = spotsOnMap(landings, radars, asked, TYPES, (l) => [l.type]);
  if (!view) return null;
  const shown = TYPES.map((type) => ({
    type,
    count: view.spots.filter((l) => l.type === type).length,
  })).filter((t) => t.count > 0);
  return { ...view, shown };
}
