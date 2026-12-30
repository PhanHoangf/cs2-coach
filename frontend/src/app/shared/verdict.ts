import { DeathSummary, DeathTag } from '../core/types';

/** Tags that point at something the player can change. The neutral ones (opening, early, crossfire, flashed) are left out. */
export const BAD_TAGS: DeathTag[] = ['untraded', 'team_flashed', 'isolated', 'moving', 'unused_util', 'eco_loss', 'late'];

/** Verb phrases that follow "N of M deaths" or "Another N". */
const PHRASE: Record<DeathTag, string> = {
  untraded: 'went untraded',
  team_flashed: 'came while team-flashed',
  isolated: 'happened far from teammates',
  moving: 'came while moving',
  unused_util: 'happened with utility unused',
  eco_loss: 'were losses to a cheaper buy',
  late: 'came late on CT with no plant',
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
  const ranked = BAD_TAGS.map((tag) => ({ tag, n: s.tagCounts[tag] ?? 0 }))
    .filter((r) => r.n > 0)
    .sort((a, b) => b.n - a.n);
  const [top, next] = ranked;
  if (!top) return null;

  const place = s.byPlace.find((p) => p.place);
  const side = s.bySide.T === s.bySide.CT ? null : s.bySide.T > s.bySide.CT ? 'T' : 'CT';
  const parts: string[] = [];
  if (place) parts.push(`Most often at ${place.place} (${place.deaths})`);
  if (side) parts.push(`${place ? 'mostly' : 'Mostly'} on ${side} side (${s.bySide[side]} of ${s.totalDeaths})`);

  return {
    tag: top.tag,
    count: top.n,
    headline:
      top.n < s.totalDeaths
        ? `${top.n} of ${s.totalDeaths} deaths ${PHRASE[top.tag]}`
        : s.totalDeaths === 1
          ? `The only death ${PHRASE[top.tag]}`
          : `All ${s.totalDeaths} deaths ${PHRASE[top.tag]}`,
    second: next ? `Another ${next.n} ${PHRASE[next.tag]}` : null,
    where: parts.length ? `${parts.join(', ')}.` : null,
  };
}
