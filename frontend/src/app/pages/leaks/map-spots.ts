import { InsightsResponse, Pos, Side } from '../../core/types';
import { Chip } from '../../shared/chip-group/chip-group.component';
import { prettyMap } from '../../shared/map-format';
import { onLowerLevel } from '../../shared/radar';

export type Level = 'upper' | 'lower';

/** Which spots to show. Null means no preference: the busiest map, both sides, every kind. */
export interface SpotChoice<K> {
  map: string | null;
  side: Side | null;
  kind: K | null;
  level: Level | null;
}

/**
 * The spots of one map that a choice shows, with the filters it can be changed to. `choice` is what
 * was asked for made valid for the data: a map without spots, a kind that never occurs on the map and
 * a level of a one-level map fall back. Each count is the number of spots shown if that filter were
 * picked next. `kinds` lists every kind and `kindsOf` the ones a spot has. Null without any spot.
 */
export function spotsOnMap<S extends Pos & { side: Side }, K>(
  demos: { map: string; spots: S[] }[],
  radars: InsightsResponse['radars'],
  asked: SpotChoice<K>,
  kinds: readonly K[],
  kindsOf: (spot: S) => readonly K[],
) {
  const spotsByMap = new Map<string, S[]>();
  for (const { map, spots } of demos) {
    if (spots.length) spotsByMap.set(map, [...(spotsByMap.get(map) ?? []), ...spots]);
  }
  const maps = [...spotsByMap.entries()].sort((a, b) => b[1].length - a[1].length);
  const picked = maps.find(([map]) => map === asked.map) ?? maps[0];
  if (!picked) return null;

  const [map, onMap] = picked;
  const radar = radars[map] ?? null;
  const occurring = kinds
    .map((kind) => ({ kind, total: onMap.filter((s) => kindsOf(s).includes(kind)).length }))
    .filter((k) => k.total > 0)
    .sort((a, b) => b.total - a.total)
    .map((k) => k.kind);
  const choice = {
    map,
    side: asked.side,
    kind: asked.kind !== null && occurring.includes(asked.kind) ? asked.kind : null,
    level: radar?.hasLower ? (asked.level ?? 'upper') : null,
  };

  const levelOf = (s: S): Level => (radar && onLowerLevel(radar, s.z) ? 'lower' : 'upper');
  const matching = (c: SpotChoice<K>) =>
    onMap.filter(
      (s) =>
        (!c.side || s.side === c.side) &&
        (c.kind === null || kindsOf(s).includes(c.kind)) &&
        (!c.level || levelOf(s) === c.level),
    );
  const count = (change: Partial<SpotChoice<K>>) => matching({ ...choice, ...change }).length;

  return {
    choice,
    radar,
    maps: maps.map(([name]) => name),
    sides: { T: count({ side: 'T' }), CT: count({ side: 'CT' }) },
    /** The kinds that occur on the map, most common first. */
    kinds: occurring.map((kind) => ({ kind, count: count({ kind }) })),
    /** Null for a map with one level. */
    levels: choice.level && { upper: count({ level: 'upper' }), lower: count({ level: 'lower' }) },
    spots: matching(choice),
  };
}

type View<K> = Pick<
  NonNullable<ReturnType<typeof spotsOnMap<Pos & { side: Side }, K>>>,
  'choice' | 'maps' | 'sides' | 'kinds' | 'levels'
>;

/** One row of chips per filter. `ask` gets the whole new choice when a chip is picked. */
export function spotFilters<K>(
  view: View<K>,
  kind: { name: string; all: string; label: (k: View<K>['kinds'][number]) => string },
  ask: (choice: SpotChoice<K>) => void,
): { name: string; chips: Chip[] }[] {
  const chip = <F extends keyof SpotChoice<K>>(label: string, key: F, value: SpotChoice<K>[F]) => ({
    label,
    selected: view.choice[key] === value,
    // Starts from the valid choice, so a kind the map lacks doesn't come back on the next map.
    choose: () => ask({ ...view.choice, [key]: value }),
  });
  return [
    { name: 'Map', chips: view.maps.map((map) => chip(prettyMap(map), 'map', map)) },
    {
      name: 'Side',
      chips: [
        chip('Both sides', 'side', null),
        chip(`T ${view.sides.T}`, 'side', 'T'),
        chip(`CT ${view.sides.CT}`, 'side', 'CT'),
      ],
    },
    {
      name: kind.name,
      chips: [
        chip(kind.all, 'kind', null),
        ...view.kinds.map((k) => chip(kind.label(k), 'kind', k.kind)),
      ],
    },
    ...(view.levels
      ? [
          {
            name: 'Level',
            chips: [
              chip(`Upper ${view.levels.upper}`, 'level', 'upper'),
              chip(`Lower ${view.levels.lower}`, 'level', 'lower'),
            ],
          },
        ]
      : []),
  ];
}
