import { InsightsResponse, Side } from '../../../core/types';
import { isNamedPlace } from '../../../shared/verdict';

/** How many places a map lists. */
const TOP_PLACES = 8;

/**
 * Kills and deaths per place on every map, on one side or both. Most deaths first, for the maps and
 * for the places of a map. Unnamed places are not listed, but their deaths are in the map's `deaths`,
 * which `share` is a share of. Maps without a kill or death on that side are left out.
 */
export function calloutReport(
  demos: Pick<InsightsResponse['demos'][number], 'map' | 'places'>[],
  side: Side | null,
) {
  const maps = new Map<string, { matches: number; places: Map<string, Count> }>();
  for (const demo of demos) {
    const m = maps.get(demo.map) ?? { matches: 0, places: new Map<string, Count>() };
    maps.set(demo.map, m);
    m.matches++;
    for (const p of demo.places) {
      if (side && p.side !== side) continue;
      const count = m.places.get(p.place) ?? { kills: 0, deaths: 0 };
      m.places.set(p.place, {
        kills: count.kills + p.kills,
        deaths: count.deaths + p.deaths,
      });
    }
  }
  return [...maps.entries()]
    .filter(([, m]) => m.places.size > 0)
    .map(([map, m]) => {
      const deaths = [...m.places.values()].reduce((n, p) => n + p.deaths, 0);
      const named = [...m.places.entries()]
        .filter(([place]) => isNamedPlace(place))
        .map(([place, count]) => ({
          place,
          ...count,
          share: deaths ? count.deaths / deaths : 0,
        }))
        .sort((a, b) => b.deaths - a.deaths || b.kills - a.kills);
      return {
        map,
        matches: m.matches,
        deaths,
        places: named.slice(0, TOP_PLACES),
        /** Named places that are not listed. */
        more: Math.max(0, named.length - TOP_PLACES),
      };
    })
    .sort((a, b) => b.deaths - a.deaths);
}

interface Count {
  kills: number;
  deaths: number;
}
