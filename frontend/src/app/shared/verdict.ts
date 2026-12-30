import { DeathSummary, DeathTag } from '../core/types';

/** Tags that point at something the player can change. The neutral ones (opening, early, crossfire, flashed) are left out. */
export const BAD_TAGS: DeathTag[] = ['untraded', 'team_flashed', 'isolated', 'moving', 'unused_util', 'eco_loss', 'late', 'never_seen'];

/** The changeable tags that occurred, most common first. */
export const rankBadTags = (s: DeathSummary) =>
  BAD_TAGS.map((tag) => ({ tag, count: s.tagCounts[tag] ?? 0 }))
    .filter((r) => r.count > 0)
    .sort((a, b) => b.count - a.count);

/** False for deaths the demo gave no place for: they count, but are never shown as a spot. */
export const isNamedPlace = (place: string) => !!place && place !== 'Unknown';

/** The side with more deaths, or null when even. */
export const weakerSide = ({ T, CT }: DeathSummary['bySide']) =>
  T === CT ? null : T > CT ? ('T' as const) : ('CT' as const);

/** Verb phrases that follow "N of M deaths" or "Another N". */
const PHRASE: Record<DeathTag, string> = {
  untraded: 'went untraded',
  team_flashed: 'came while team-flashed',
  isolated: 'happened far from teammates',
  moving: 'came while moving',
  unused_util: 'happened with utility unused',
  eco_loss: 'were losses to a cheaper buy',
  late: 'came late on CT with no plant',
  never_seen: 'came from an unseen enemy',
  crossfire: 'came from a crossfire',
  flashed: 'came while flashed',
  opening: 'were the opening death of the round',
  early: 'came early in the round',
};

export interface Verdict {
  tag: DeathTag;
  count: number;
  headline: string;
  /** The runner-up pattern, if there is one. */
  second: string | null;
  /** Where and on which side it happens most. */
  where: string | null;
}

/** The one thing worth fixing first, worded from a death summary. Null when there is nothing to say. */
export function verdict(s: DeathSummary): Verdict | null {
  if (!s.totalDeaths) return null;
  const [top, next] = rankBadTags(s);
  if (!top) return null;

  const place = s.byPlace.find((p) => isNamedPlace(p.place));
  const side = weakerSide(s.bySide);
  const parts: string[] = [];
  if (place) parts.push(`Most often at ${place.place} (${place.deaths})`);
  if (side) parts.push(`${place ? 'mostly' : 'Mostly'} on ${side} side (${s.bySide[side]} of ${s.totalDeaths})`);

  return {
    tag: top.tag,
    count: top.count,
    headline:
      top.count < s.totalDeaths
        ? `${top.count} of ${s.totalDeaths} deaths ${PHRASE[top.tag]}`
        : s.totalDeaths === 1
          ? `The only death ${PHRASE[top.tag]}`
          : `All ${s.totalDeaths} deaths ${PHRASE[top.tag]}`,
    second: next ? `Another ${next.count} ${PHRASE[next.tag]}` : null,
    where: parts.length ? `${parts.join(', ')}.` : null,
  };
}
