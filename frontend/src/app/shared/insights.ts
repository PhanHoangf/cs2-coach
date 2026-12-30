import { computed, inject, linkedSignal, resource } from '@angular/core';
import { ApiService } from '../core/api.service';
import { DeathSummary, DeathTag, InsightsResponse, TradeStats, UtilityStats } from '../core/types';
import { isNamedPlace } from './verdict';

export type DemoInsight = InsightsResponse['demos'][number];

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

const sum = (demos: DemoInsight[], pick: (d: DemoInsight) => number) =>
  demos.reduce((n, d) => n + pick(d), 0);

const sumUtility = (demos: DemoInsight[]): UtilityStats => ({
  flashesThrown: sum(demos, (d) => d.utility.flashesThrown),
  enemiesFlashed: sum(demos, (d) => d.utility.enemiesFlashed),
  enemyBlindSec: sum(demos, (d) => d.utility.enemyBlindSec),
  teammatesFlashed: sum(demos, (d) => d.utility.teammatesFlashed),
  teammateBlindSec: sum(demos, (d) => d.utility.teammateBlindSec),
  killFlashes: sum(demos, (d) => d.utility.killFlashes),
  heDamage: sum(demos, (d) => d.utility.heDamage),
  fireDamage: sum(demos, (d) => d.utility.fireDamage),
  teamDamage: sum(demos, (d) => d.utility.teamDamage),
});

const sumTrades = (demos: DemoInsight[]): TradeStats => ({
  chances: sum(demos, (d) => d.trades.chances),
  traded: sum(demos, (d) => d.trades.traded),
  tradedByMates: sum(demos, (d) => d.trades.tradedByMates),
  closeChances: sum(demos, (d) => d.trades.closeChances),
  closeTraded: sum(demos, (d) => d.trades.closeTraded),
  closeUntraded: sum(demos, (d) => d.trades.closeUntraded),
});

/** Kills, deaths, K/D, mean ADR, summed utility and trades, and every clutch over some matches. */
export function totals(demos: DemoInsight[]) {
  const kills = sum(demos, (d) => d.kills);
  const deaths = sum(demos, (d) => d.deaths);
  return {
    matches: demos.length,
    kills,
    deaths,
    kd: kills / Math.max(1, deaths),
    adr: sum(demos, (d) => d.adr) / Math.max(1, demos.length),
    utility: sumUtility(demos),
    trades: sumTrades(demos),
    clutches: demos.flatMap((d) => d.clutches),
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

/** The recent matches oldest first, each with its K/D and the share of deaths that had `tag`. */
export function trend(demos: DemoInsight[], tag: DeathTag | undefined) {
  return newestFirst(demos)
    .slice(0, FORM_MATCHES)
    .reverse()
    .map((demo) => ({
      demo,
      kd: demo.kills / Math.max(1, demo.deaths),
      tagShare: tag && demo.deaths ? (demo.summary.tagCounts[tag] ?? 0) / demo.deaths : 0,
    }));
}

/** One entry per map, most deaths first, with its named places (most deaths first). */
export function byMap(demos: DemoInsight[]) {
  const groups = new Map<string, DemoInsight[]>();
  for (const d of demos) groups.set(d.map, [...(groups.get(d.map) ?? []), d]);
  return [...groups.entries()]
    .map(([map, played]) => {
      const places = new Map<string, number>();
      for (const d of played) {
        for (const p of d.summary.byPlace) {
          if (isNamedPlace(p.place)) places.set(p.place, (places.get(p.place) ?? 0) + p.deaths);
        }
      }
      const stats = totals(played);
      const untraded = sum(played, (d) => d.summary.tagCounts.untraded ?? 0);
      return {
        map,
        ...stats,
        untradedShare: stats.deaths ? untraded / stats.deaths : null,
        places: [...places.entries()]
          .map(([place, deaths]) => ({ place, deaths }))
          .sort((a, b) => b.deaths - a.deaths),
      };
    })
    .sort((a, b) => b.deaths - a.deaths);
}

/** The place with the most deaths on any map. Null when no death has a named place. */
export function worstSpot(maps: ReturnType<typeof byMap>) {
  let worst: { place: string; map: string; deaths: number; mapDeaths: number } | null = null;
  for (const m of maps) {
    const p = m.places[0];
    if (p && (!worst || p.deaths > worst.deaths)) {
      worst = { ...p, map: m.map, mapDeaths: m.deaths };
    }
  }
  return worst;
}

/** Deaths by time into the round, with each bucket's share. The first busiest one is marked. */
export function deathsByTime(summary: DeathSummary) {
  const most = Math.max(0, ...summary.byTime.map((b) => b.deaths));
  const busiest = most > 0 ? summary.byTime.findIndex((b) => b.deaths === most) : -1;
  return summary.byTime.map((b, i) => ({
    ...b,
    share: summary.totalDeaths ? b.deaths / summary.totalDeaths : 0,
    top: i === busiest,
  }));
}
