import { Pos, RadarView, Side } from '../../core/types';
import { Chip } from '../../shared/chip-group/chip-group.component';
import { onLowerLevel } from './radar';

export type Level = 'upper' | 'lower';

/** Which spots to show. Null means no preference: both sides, every kind. */
export interface SpotChoice<K> {
  side: Side | null;
  kind: K | null;
  level: Level | null;
}

/**
 * The spots on the match's map that a choice shows, with the filters it can be changed to. `choice`
 * is what was asked for made valid for the data: a kind that never occurs and a level of a one-level
 * map fall back. Each count is the number of spots shown if that filter were picked next. `kinds`
 * lists every kind. Null without any spot.
 */
export function filterSpots<S extends Pos & { side: Side }, K>(
  spots: S[],
  radar: RadarView | null,
  asked: SpotChoice<K>,
  kinds: readonly K[],
  kindOf: (spot: S) => K,
) {
  if (!spots.length) return null;
  const occurring = kinds
    .map((kind) => ({ kind, total: spots.filter((s) => kindOf(s) === kind).length }))
    .filter((k) => k.total > 0)
    .sort((a, b) => b.total - a.total)
    .map((k) => k.kind);
  const choice = {
    side: asked.side,
    kind: asked.kind !== null && occurring.includes(asked.kind) ? asked.kind : null,
    level: radar?.hasLower ? (asked.level ?? 'upper') : null,
  };

  const levelOf = (s: S): Level => (radar && onLowerLevel(radar, s.z) ? 'lower' : 'upper');
  const matching = (c: SpotChoice<K>) =>
    spots.filter(
      (s) =>
        (!c.side || s.side === c.side) &&
        (c.kind === null || kindOf(s) === c.kind) &&
        (!c.level || levelOf(s) === c.level),
    );
  const count = (change: Partial<SpotChoice<K>>) => matching({ ...choice, ...change }).length;

  return {
    choice,
    sides: { T: count({ side: 'T' }), CT: count({ side: 'CT' }) },
    /** The kinds that occur, most common first. */
    kinds: occurring.map((kind) => ({ kind, count: count({ kind }) })),
    /** Null for a map with one level. */
    levels: choice.level && { upper: count({ level: 'upper' }), lower: count({ level: 'lower' }) },
    spots: matching(choice),
  };
}

/** How the chips word the numbers and the kinds. Without `kind` there is no row for it. */
interface FilterWords<K> {
  count: (n: number) => string;
  kind?: { name: string; all: string; label: (kind: K) => string };
}

type View<K> = Pick<
  NonNullable<ReturnType<typeof filterSpots<Pos & { side: Side }, K>>>,
  'choice' | 'sides' | 'kinds' | 'levels'
>;

/** One row of chips per filter. `ask` gets the whole new choice when a chip is picked. */
export function spotFilters<K>(
  view: View<K>,
  { count, kind }: FilterWords<K>,
  ask: (choice: SpotChoice<K>) => void,
): { name: string; chips: Chip[] }[] {
  const chip = <F extends keyof SpotChoice<K>>(label: string, key: F, value: SpotChoice<K>[F]) => ({
    label,
    selected: view.choice[key] === value,
    choose: () => ask({ ...view.choice, [key]: value }),
  });
  return [
    {
      name: 'Side',
      chips: [
        chip('Both sides', 'side', null),
        chip(`T ${count(view.sides.T)}`, 'side', 'T'),
        chip(`CT ${count(view.sides.CT)}`, 'side', 'CT'),
      ],
    },
    ...(kind
      ? [
          {
            name: kind.name,
            chips: [
              chip(kind.all, 'kind', null),
              ...view.kinds.map((k) =>
                chip(`${kind.label(k.kind)} ${count(k.count)}`, 'kind', k.kind),
              ),
            ],
          },
        ]
      : []),
    ...(view.levels
      ? [
          {
            name: 'Level',
            chips: [
              chip(`Upper ${count(view.levels.upper)}`, 'level', 'upper'),
              chip(`Lower ${count(view.levels.lower)}`, 'level', 'lower'),
            ],
          },
        ]
      : []),
  ];
}
