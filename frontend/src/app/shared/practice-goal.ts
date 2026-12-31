import { DeathTag, DemoInsight, PracticeGoal } from '../core/types';
import { latest, newestFirst, share } from './insights';

/** How far under the current share a suggested target is, in percentage points. */
const SUGGESTED_DROP = 10;
/** Fewer matches than this since the goal was set are too few to judge it. */
export const MIN_GOAL_MATCHES = 3;

/** A match on a map without map data can't have the sight-based tag, so it says nothing about it. */
const judged = (demos: DemoInsight[], tag: DeathTag) =>
  tag === 'never_seen' ? demos.filter((d) => d.mapData) : demos;

/** Percent of the deaths in these matches that had the tag, or null without a death. */
function tagShare(demos: DemoInsight[], tag: DeathTag): number | null {
  const tagged = demos.reduce((n, d) => n + (d.summary.tagCounts[tag] ?? 0), 0);
  const deaths = demos.reduce((n, d) => n + d.deaths, 0);
  const pct = share(tagged, deaths, 1);
  return pct === null ? null : Math.round(pct);
}

/** The tag's share over the recent matches, which is what a new goal starts from. */
export function currentShare(demos: DemoInsight[], tag: DeathTag) {
  const recent = latest(judged(demos, tag));
  return { pct: tagShare(recent, tag), matches: recent.length };
}

export const suggestedTarget = (pct: number | null) => Math.max(0, (pct ?? 0) - SUGGESTED_DROP);

/** The goal's tag before the goal was set and in every match played after. */
export function goalProgress(demos: DemoInsight[], goal: PracticeGoal) {
  const start = Date.parse(goal.startedAt);
  const all = newestFirst(judged(demos, goal.tag));
  const since = all.filter((d) => Date.parse(d.playedAt) > start);
  const before = all.filter((d) => Date.parse(d.playedAt) <= start);
  const pct = tagShare(since, goal.tag);
  return {
    before: currentShare(before, goal.tag),
    pct,
    /** Null until there are enough matches to say. */
    met: pct === null || since.length < MIN_GOAL_MATCHES ? null : pct <= goal.targetPct,
    matches: since.reverse().map((d) => {
      const own = tagShare([d], goal.tag);
      return {
        id: d.id,
        map: d.map,
        playedAt: d.playedAt,
        pct: own,
        hit: own !== null && own <= goal.targetPct,
      };
    }),
  };
}
