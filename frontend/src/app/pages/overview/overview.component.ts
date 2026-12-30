import { Component, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Chip, ChipGroupComponent } from '../../shared/chip-group/chip-group.component';
import { DemoInsight } from '../../core/types';
import {
  byMap,
  form,
  injectInsights,
  latest,
  onMap,
  openingDuels,
  totals,
  trend,
} from '../../shared/insights';
import { prettyMap } from '../../shared/map-format';
import { TAG_LABELS, tagHelp } from '../../shared/death-tags';
import { clutchesByEnemies, perMatchTradeTiles, tradeHelp } from '../../shared/team-play-stats';
import { perMatchTiles, UTILITY_COLUMNS } from '../../shared/utility-stats';
import { rankBadTags } from '../../shared/verdict';
import { matchResult } from '../../shared/viewed-player';
import { AimSummaryComponent } from './aim-summary/aim-summary.component';
import { LobbyComparisonComponent } from './lobby-comparison/lobby-comparison.component';

const percent = (pct: number | null) => (pct === null ? '–' : `${Math.round(pct)}%`);

const RESULTS = {
  W: { word: 'Win', cls: 'border-win-line border-t-win bg-win-wash text-win' },
  L: { word: 'Loss', cls: 'border-loss-line border-t-loss bg-loss-wash text-loss' },
  D: { word: 'Draw', cls: 'border-line border-t-muted bg-sunk text-muted' },
};

/** "up from 0.91", "down from 0.91" or "same as before", coloured by whether it is better. */
function change(now: number, was: number, text: (n: number) => string) {
  if (now === was) return { arrow: '', text: 'same as before', cls: 'text-muted' };
  const up = now > was;
  return {
    arrow: up ? '▲' : '▼',
    text: `${up ? 'up' : 'down'} from ${text(was)}`,
    cls: up ? 'text-win' : 'text-loss',
  };
}

@Component({
  selector: 'app-overview',
  imports: [AimSummaryComponent, ChipGroupComponent, LobbyComparisonComponent, RouterLink],
  templateUrl: './overview.component.html',
})
export class OverviewComponent {
  private insights = injectInsights();
  failed = this.insights.failed;

  private askedMap = signal<string | null>(null);
  /** The map the page is about, or null for all of them. */
  protected map = computed(() => this.byMap().find((m) => m.map === this.askedMap()) ?? null);
  /** No chips for a player with one map, because there is nothing to choose. */
  protected mapChips = computed((): Chip[] => {
    const maps = this.byMap();
    if (maps.length < 2) return [];
    const chip = (label: string, map: string | null) => ({
      label,
      selected: (this.map()?.map ?? null) === map,
      choose: () => this.askedMap.set(map),
    });
    return [chip('All maps', null), ...maps.map((m) => chip(`${m.name} · ${m.matches}`, m.map))];
  });

  /** The insights of the picked map. Everything on the page but the comparison of maps reads this. */
  data = computed(() => {
    const all = this.insights.data();
    const map = this.map();
    return all && map ? onMap(all, map.map) : all;
  });

  /** The three most common fixable patterns. Shares are of all deaths, so they can add up to more than 100%. */
  priorities = computed(() => {
    const d = this.data();
    const s = d?.summary;
    if (!d || !s || !s.totalDeaths) return [];
    const help = tagHelp(d.rules);
    return rankBadTags(s)
      .slice(0, 3)
      .map((r, i) => ({
        ...r,
        rank: i + 1,
        label: TAG_LABELS[r.tag],
        help: help[r.tag],
        pct: Math.round((r.count / s.totalDeaths) * 100),
      }));
  });

  private form = computed(() => form(this.data()?.demos ?? []));

  subtitle = computed(() => {
    const d = this.data();
    if (!d?.demos.length) return 'Your death patterns across all matches';
    const { recent, before } = this.form();
    const total = `${d.demos.length} ${d.demos.length === 1 ? 'match' : 'matches'}, ${d.summary.totalDeaths} ${d.summary.totalDeaths === 1 ? 'death' : 'deaths'}`;
    return before
      ? `Last ${recent.matches} matches, compared with the ${before.matches} before · ${total}`
      : total;
  });

  /** Win rate over the last 12 matches, and each result, oldest first. Null when none has a score. */
  results = computed(() => {
    const { recent, before } = this.form();
    const { winPct, text } = recent.record;
    if (winPct === null) return null;
    const was = before?.record.winPct ?? null;
    return {
      winRate: `${winPct}%`,
      record: text,
      note: was === null ? null : change(winPct, was, (n) => `${n}%`),
      matches: latest(this.data()?.demos ?? []).flatMap(({ id, map, playedAt, score }) => {
        if (!score) return [];
        const result = matchResult(score.mine, score.theirs);
        const { word, cls } = RESULTS[result];
        const title = `${word} ${score.mine}:${score.theirs}, ${prettyMap(map)}, ${playedAt.slice(0, 10)}`;
        return { id, result, cls, title };
      }),
    };
  });

  playing = computed(() => {
    const d = this.data();
    if (!d?.demos.length) return null;
    const { recent, before } = this.form();
    const { kd, kills, deaths } = recent;
    const adr = Math.round(recent.adr);
    const acc = d.aim?.overall.accuracy;
    const opening = openingDuels(recent, d.rules.minSamples);
    return {
      kd: kd.toFixed(2),
      kdNote: before ? change(kd, before.kd, (n) => n.toFixed(2)) : null,
      kdPlain: `${kills} kills, ${deaths} deaths`,
      adr: String(adr),
      adrNote: before ? change(adr, Math.round(before.adr), String) : null,
      accuracy: percent(acc?.pct ?? null),
      accuracyNote:
        acc?.pct == null
          ? 'not enough data'
          : `${acc.hits.toLocaleString('en-US')} of ${acc.shots.toLocaleString('en-US')} shots`,
      opening: percent(opening.wonPct),
      openingNote: opening.fought
        ? `${recent.openingKills} of ${opening.fought} won`
        : 'no opening duels',
      openingTaken:
        opening.fought && opening.takenPct !== null
          ? `taken in ${percent(opening.takenPct)} of rounds`
          : null,
    };
  });

  /** The last 12 matches, oldest to newest, for the two trend charts. */
  trend = computed(() => {
    const tag = this.priorities()[0];
    const points = trend(this.data()?.demos ?? [], tag?.tag);
    if (points.length < 2) return null;
    const kd = points.map((p) => ({ v: p.kd, m: p.demo }));
    const pct = points.map((p) => ({ v: p.tagShare * 100, m: p.demo }));
    const bars = (rows: { v: number; m: DemoInsight }[], fmt: (v: number) => string) => {
      const max = Math.max(...rows.map((r) => r.v), 0.0001);
      return rows.map((r, i) => ({
        height: Math.max(4, (r.v / max) * 100),
        latest: i === rows.length - 1,
        title: `${prettyMap(r.m.map)}, ${r.m.playedAt.slice(0, 10)}: ${fmt(r.v)}`,
      }));
    };
    const fmtKd = (v: number) => v.toFixed(2);
    const fmtPct = (v: number) => `${Math.round(v)}%`;
    return {
      kd: { bars: bars(kd, fmtKd), oldest: fmtKd(kd[0].v), latest: fmtKd(kd.at(-1)!.v) },
      tag: tag
        ? {
            label: tag.label,
            bars: bars(pct, fmtPct),
            oldest: fmtPct(pct[0].v),
            latest: fmtPct(pct.at(-1)!.v),
          }
        : null,
    };
  });

  private totals = computed(() => totals(this.data()?.demos ?? []));

  /** Per match, over every match shown. */
  utilityTiles = computed(() => perMatchTiles(this.totals().utility, this.totals().matches));
  tradeTiles = computed(() => perMatchTradeTiles(this.totals().trades, this.totals().matches));

  /** Over every match shown, 1v1 to 1v5. */
  clutchTiles = computed(() => clutchesByEnemies(this.totals().clutches));

  tradeHelp = computed(() => {
    const d = this.data();
    return d ? tradeHelp(d.rules, { name: 'you', isYou: true }) : '';
  });

  protected utilityColumns = UTILITY_COLUMNS.filter((c) => c.perMatch);

  /** One row per map the player has, busiest first, whichever map is picked. */
  byMap = computed(() =>
    byMap(this.insights.data()?.demos ?? [])
      .map((m) => ({
        map: m.map,
        name: prettyMap(m.map),
        matches: m.matches,
        winRate: percent(m.record.winPct),
        utility: UTILITY_COLUMNS.flatMap((c) => c.perMatch?.(m.utility, m.matches) ?? []),
        kd: m.kd.toFixed(2),
        bad: m.kd < 1,
        adr: Math.round(m.adr),
        untraded: m.untradedShare === null ? '–' : `${Math.round(m.untradedShare * 100)}%`,
      }))
      .sort((a, b) => b.matches - a.matches || a.name.localeCompare(b.name)),
  );

  reanalysing = computed(() =>
    (this.data()?.reanalysing ?? []).map((r) => (r.map ? prettyMap(r.map) : r.id)).join(', '),
  );

  /** Demos on maps without map data: the sight-based aim stats leave them out. */
  noMapData = computed(() => {
    const list = this.data()?.noMapData ?? [];
    if (!list.length) return null;
    const maps = [...new Set(list.map((r) => (r.map ? prettyMap(r.map) : 'unknown')))].join(', ');
    return `Sight-based aim stats leave out ${list.length} ${list.length === 1 ? 'demo' : 'demos'} on maps without map data: ${maps}`;
  });
}
