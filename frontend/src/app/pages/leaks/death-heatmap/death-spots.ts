import { DeathSpot, DeathTag, InsightsResponse } from '../../../core/types';
import { TAG_LABELS } from '../../../shared/death-tags';
import { isNamedPlace } from '../../../shared/verdict';
import { SpotChoice, spotsOnMap } from '../../../shared/map-spots';

/** How many places the table lists. */
const TOP_PLACES = 8;

/** The deaths on one map that a choice shows, and their worst places. Null when no death has a position. */
export function deathHeatmap(
  { demos, radars }: Pick<InsightsResponse, 'demos' | 'radars'>,
  asked: SpotChoice<DeathTag>,
) {
  const view = spotsOnMap(
    demos,
    radars,
    asked,
    Object.keys(TAG_LABELS) as DeathTag[],
    (s) => s.tags,
  );
  return view && { ...view, places: topPlaces(view.spots) };
}

function topPlaces(spots: DeathSpot[]) {
  const places = new Map<string, number>();
  for (const { place } of spots) {
    if (isNamedPlace(place)) places.set(place, (places.get(place) ?? 0) + 1);
  }
  return [...places.entries()]
    .map(([place, deaths]) => ({ place, deaths }))
    .sort((a, b) => b.deaths - a.deaths)
    .slice(0, TOP_PLACES);
}
