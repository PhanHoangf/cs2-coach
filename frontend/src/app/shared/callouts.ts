import { InsightsResponse, Side } from '../core/types';
import { isNamedPlace } from './verdict';

type DemoPlaces = Pick<InsightsResponse['demos'][number], 'map' | 'places'>;

interface Count {
  kills: number;
  deaths: number;
}

/** How many places a map lists. */
const TOP_PLACES = 8;

/**
 * Kills and deaths per place over some matches on one map, on one side or both, most deaths first.
 * Unnamed places are not listed, but their deaths are in `deaths`, which `share` is a share of. Null
 * without a kill or death on that side.
 */
export function placeTotals(demos: DemoPlaces[], side: Side | null) {
  const counts = new Map<string, Count>();
  for (const p of demos.flatMap((d) => d.places)) {
    if (side && p.side !== side) continue;
    const { kills, deaths } = counts.get(p.place) ?? { kills: 0, deaths: 0 };
    counts.set(p.place, { kills: kills + p.kills, deaths: deaths + p.deaths });
  }
  if (!counts.size) return null;
  const deaths = [...counts.values()].reduce((n, p) => n + p.deaths, 0);
  const places = [...counts.entries()]
    .filter(([place]) => isNamedPlace(place))
    .map(([place, count]) => ({ place, ...count, share: deaths ? count.deaths / deaths : 0 }))
    .sort((a, b) => b.deaths - a.deaths || b.kills - a.kills);
  return { deaths, places };
}

/**
 * `placeTotals` of every map with its worst places, most deaths first. Maps without a kill or death
 * on that side are left out.
 */
export function calloutReport(demos: DemoPlaces[], side: Side | null) {
  return [...new Set(demos.map((d) => d.map))]
    .flatMap((map) => {
      const played = demos.filter((d) => d.map === map);
      const totals = placeTotals(played, side);
      if (!totals) return [];
      return {
        map,
        matches: played.length,
        deaths: totals.deaths,
        places: totals.places.slice(0, TOP_PLACES),
        /** Named places that are not listed. */
        more: Math.max(0, totals.places.length - TOP_PLACES),
      };
    })
    .sort((a, b) => b.deaths - a.deaths);
}
