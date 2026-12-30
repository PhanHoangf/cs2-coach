import { DeathSpot, DeathTag, InsightsResponse, Side } from '../../../core/types';
import { TAG_LABELS } from '../../../shared/death-tags';
import { onLowerLevel } from '../../../shared/radar';
import { isNamedPlace } from '../../../shared/verdict';

export type Level = 'upper' | 'lower';

/** Which deaths to show. Null means no preference: the busiest map, both sides, every tag. */
export interface SpotChoice {
  map: string | null;
  side: Side | null;
  tag: DeathTag | null;
  level: Level | null;
}

/** How many places the table lists. */
const TOP_PLACES = 8;

/**
 * The deaths a choice shows, with the filters it can be changed to. `choice` is what was asked for
 * made valid for the data: a map without deaths, a tag that never occurs on the map and a level of a
 * one-level map fall back. Each count is the number of deaths shown if that filter were picked next.
 * Null when no death has a position.
 */
export function deathHeatmap(
  { demos, radars }: Pick<InsightsResponse, 'demos' | 'radars'>,
  asked: SpotChoice,
) {
  const spotsByMap = new Map<string, DeathSpot[]>();
  for (const { map, spots } of demos) {
    if (spots.length) spotsByMap.set(map, [...(spotsByMap.get(map) ?? []), ...spots]);
  }
  const maps = [...spotsByMap.entries()].sort((a, b) => b[1].length - a[1].length);
  const picked = maps.find(([map]) => map === asked.map) ?? maps[0];
  if (!picked) return null;

  const [map, onMap] = picked;
  const radar = radars[map] ?? null;
  const tags = (Object.keys(TAG_LABELS) as DeathTag[])
    .map((tag) => ({ tag, deaths: onMap.filter((s) => s.tags.includes(tag)).length }))
    .filter((t) => t.deaths > 0)
    .sort((a, b) => b.deaths - a.deaths)
    .map((t) => t.tag);
  const choice = {
    map,
    side: asked.side,
    tag: asked.tag && tags.includes(asked.tag) ? asked.tag : null,
    level: radar?.hasLower ? (asked.level ?? 'upper') : null,
  };

  const levelOf = (s: DeathSpot): Level => (radar && onLowerLevel(radar, s.z) ? 'lower' : 'upper');
  const matching = (c: SpotChoice) =>
    onMap.filter(
      (s) =>
        (!c.side || s.side === c.side) &&
        (!c.tag || s.tags.includes(c.tag)) &&
        (!c.level || levelOf(s) === c.level),
    );
  const count = (change: Partial<SpotChoice>) => matching({ ...choice, ...change }).length;
  const spots = matching(choice);

  return {
    choice,
    radar,
    maps: maps.map(([name]) => name),
    sides: { T: count({ side: 'T' }), CT: count({ side: 'CT' }) },
    tags,
    /** Null for a map with one level. */
    levels: choice.level && { upper: count({ level: 'upper' }), lower: count({ level: 'lower' }) },
    spots,
    places: topPlaces(spots),
  };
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
