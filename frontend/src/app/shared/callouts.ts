import { PlaceStats, Side } from '../core/types';
import { isNamedPlace } from './verdict';

/**
 * Kills and deaths per place on one map, on one side or both, most deaths first. Unnamed places are
 * not listed, but their deaths are in `deaths`, which `share` is a share of. Null without a kill or
 * death on that side.
 */
export function placeTotals(stats: PlaceStats[], side: Side | null) {
  const counts = new Map<string, { kills: number; deaths: number }>();
  for (const p of stats) {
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
