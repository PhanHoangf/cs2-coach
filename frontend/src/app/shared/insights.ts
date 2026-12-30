import { computed, inject, linkedSignal, resource } from '@angular/core';
import { ApiService } from '../core/api.service';
import { DeathSummary, DeathTag, DemoInsight, InsightsResponse, PlayerTally } from '../core/types';
import { TAG_LABELS } from './death-tags';
import { matchResult } from './viewed-player';

/** How many matches count as recent form, and how many before them they are compared with. */
const FORM_MATCHES = 12;

/**
 * The signed-in player's Insights, loaded for the component that calls this. `revision` asks again
 * when it changes, and holds the first request back while it is null.
 */
export function injectInsights(revision: () => number | null = () => 0) {
  const api = inject(ApiService);
  const response = resource({
    params: () => {
      const me = api.me();
      const at = revision();
      return me && at !== null ? { me, at } : undefined;
    },
    loader: ({ params }) => api.insights(params.me),
  });
  // A new revision keeps what is on screen until its answer arrives. Another player does not.
  const data = linkedSignal<
    { me: string | null; answer: InsightsResponse | undefined },
    InsightsResponse | null
  >({
    source: () => ({
      me: api.me(),
      answer: response.hasValue() ? response.value() : undefined,
    }),
    computation: ({ me, answer }, previous) =>
      answer ?? (previous && previous.source.me === me ? previous.value : null),
  });
  return { data: data.asReadonly(), failed: computed(() => !!response.error()) };
}

/** The player's matches added up, or the rest of their lobbies. */
export function sumTallies(tallies: PlayerTally[]): PlayerTally {
  const sum = (pick: (t: PlayerTally) => number) => tallies.reduce((n, t) => n + pick(t), 0);
  return {
    matches: sum((t) => t.matches),
    roundsPlayed: sum((t) => t.roundsPlayed),
    kills: sum((t) => t.kills),
    deaths: sum((t) => t.deaths),
    headshotKills: sum((t) => t.headshotKills),
    damage: sum((t) => t.damage),
    openingKills: sum((t) => t.openingKills),
    openingDeaths: sum((t) => t.openingDeaths),
    utility: {
      flashesThrown: sum((t) => t.utility.flashesThrown),
      enemiesFlashed: sum((t) => t.utility.enemiesFlashed),
      enemyBlindSec: sum((t) => t.utility.enemyBlindSec),
      teammatesFlashed: sum((t) => t.utility.teammatesFlashed),
      teammateBlindSec: sum((t) => t.utility.teammateBlindSec),
      killFlashes: sum((t) => t.utility.killFlashes),
      heDamage: sum((t) => t.utility.heDamage),
      fireDamage: sum((t) => t.utility.fireDamage),
      teamDamage: sum((t) => t.utility.teamDamage),
    },
    trades: {
      chances: sum((t) => t.trades.chances),
      traded: sum((t) => t.trades.traded),
      tradedByMates: sum((t) => t.trades.tradedByMates),
      closeChances: sum((t) => t.trades.closeChances),
      closeTraded: sum((t) => t.trades.closeTraded),
      closeUntraded: sum((t) => t.trades.closeUntraded),
    },
  };
}

export const killsPerDeath = (t: PlayerTally) => t.kills / Math.max(1, t.deaths);
export const damagePerRound = (t: PlayerTally) => t.damage / Math.max(1, t.roundsPlayed);

/** `part` of `whole` in percent, or null when `whole` is too small to say anything. */
export const share = (part: number, whole: number, minSamples: number) =>
  whole >= Math.max(1, minSamples) ? (part / whole) * 100 : null;

/** The first kill of a round, which the player got or died to. */
export function openingDuels(t: PlayerTally, minSamples: number) {
  const fought = t.openingKills + t.openingDeaths;
  return {
    fought,
    /** Percent of the rounds with the player in the duel. */
    takenPct: share(fought, t.roundsPlayed, minSamples),
    wonPct: share(t.openingKills, fought, minSamples),
  };
}

/** The matches won, lost and drawn. A match without a score is in none of them. */
export function matchRecord(demos: DemoInsight[]) {
  const results = demos.flatMap((d) => (d.score ? matchResult(d.score.mine, d.score.theirs) : []));
  const count = { W: 0, L: 0, D: 0 };
  for (const r of results) count[r]++;
  return {
    /** Null without a scored match. A draw counts as a match that wasn't won. */
    winPct: results.length ? Math.round((count.W / results.length) * 100) : null,
    text: `${count.W} won, ${count.L} lost${count.D ? `, ${count.D} drawn` : ''}`,
  };
}

/** Some matches as one tally, with its K/D and ADR, the match record and every clutch. */
export function totals(demos: DemoInsight[]) {
  const tally = sumTallies(demos);
  return {
    ...tally,
    kd: killsPerDeath(tally),
    adr: damagePerRound(tally),
    record: matchRecord(demos),
    clutches: demos.flatMap((d) => d.clutches),
  };
}

/** Deaths per place over some matches, most first, with the unnamed places. */
function sumPlaces(summaries: DeathSummary[]): DeathSummary['byPlace'] {
  const places = new Map<string, number>();
  for (const { place, deaths } of summaries.flatMap((s) => s.byPlace)) {
    places.set(place, (places.get(place) ?? 0) + deaths);
  }
  return [...places.entries()]
    .map(([place, deaths]) => ({ place, deaths }))
    .sort((a, b) => b.deaths - a.deaths);
}

/** The death summaries of some matches as one. */
export function sumDeaths(summaries: DeathSummary[]): DeathSummary {
  const total = (pick: (s: DeathSummary) => number) => summaries.reduce((n, s) => n + pick(s), 0);
  const tagCounts = Object.fromEntries(
    (Object.keys(TAG_LABELS) as DeathTag[]).map((tag) => [
      tag,
      total((s) => s.tagCounts[tag] ?? 0),
    ]),
  ) as Record<DeathTag, number>;
  const buckets = [...new Set(summaries.flatMap((s) => s.byTime.map((b) => b.bucket)))];
  return {
    totalDeaths: total((s) => s.totalDeaths),
    tagCounts,
    byPlace: sumPlaces(summaries),
    bySide: { T: total((s) => s.bySide.T), CT: total((s) => s.bySide.CT) },
    byTime: buckets.map((bucket) => ({
      bucket,
      deaths: total((s) => s.byTime.find((b) => b.bucket === bucket)?.deaths ?? 0),
    })),
  };
}

/** What the Insights would be if the player had only played one map. */
export function onMap(insights: InsightsResponse, map: string): InsightsResponse {
  const here = (d: { map: string | null }) => d.map === map;
  const demos = insights.demos.filter(here);
  return {
    ...insights,
    demos,
    summary: sumDeaths(demos.map((d) => d.summary)),
    aim: insights.aimByMap[map] ?? null,
    reanalysing: insights.reanalysing.filter(here),
    noMapData: insights.noMapData.filter(here),
  };
}

export const newestFirst = (demos: DemoInsight[]) =>
  [...demos].sort((a, b) => b.playedAt.localeCompare(a.playedAt));

/** The latest matches against the same number before them. `before` is null without any. */
export function form(demos: DemoInsight[]) {
  const sorted = newestFirst(demos);
  const recent = sorted.slice(0, FORM_MATCHES);
  const before = sorted.slice(FORM_MATCHES, 2 * FORM_MATCHES);
  return { recent: totals(recent), before: before.length ? totals(before) : null };
}

/** The matches that count as recent form, oldest first. */
export const latest = (demos: DemoInsight[]) => newestFirst(demos).slice(0, FORM_MATCHES).reverse();

/** The recent matches oldest first, each with its K/D and the share of deaths that had `tag`. */
export function trend(demos: DemoInsight[], tag: DeathTag | undefined) {
  return latest(demos).map((demo) => ({
    demo,
    kd: killsPerDeath(demo),
    tagShare: tag && demo.deaths ? (demo.summary.tagCounts[tag] ?? 0) / demo.deaths : 0,
  }));
}

/** One entry per map, most deaths first. */
export function byMap(demos: DemoInsight[]) {
  const groups = new Map<string, DemoInsight[]>();
  for (const d of demos) groups.set(d.map, [...(groups.get(d.map) ?? []), d]);
  return [...groups.entries()]
    .map(([map, played]) => {
      const stats = totals(played);
      const untraded = played.reduce((n, d) => n + (d.summary.tagCounts.untraded ?? 0), 0);
      return {
        map,
        ...stats,
        untradedShare: stats.deaths ? untraded / stats.deaths : null,
      };
    })
    .sort((a, b) => b.deaths - a.deaths);
}
