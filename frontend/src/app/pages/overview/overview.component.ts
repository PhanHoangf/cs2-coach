import { Component, computed, effect, inject, signal } from '@angular/core';
import { ApiService } from '../../core/api.service';
import { prettyMap } from '../../shared/map-format';
import { TAG_LABELS, tagHelp } from '../../shared/death-tags';
import { InsightsResponse } from '../../core/types';
import { BAD_TAGS } from '../../shared/verdict';
import { AimSummaryComponent } from './aim-summary/aim-summary.component';

type Demo = InsightsResponse['demos'][number];

const kdOf = (ms: Demo[]) => ms.reduce((n, m) => n + m.kills, 0) / Math.max(1, ms.reduce((n, m) => n + m.deaths, 0));
const adrOf = (ms: Demo[]) => Math.round(ms.reduce((n, m) => n + m.adr, 0) / Math.max(1, ms.length));

/** "up from 0.91", "down from 0.91" or "same as before", coloured by whether it is better. */
function change(now: number, was: number, text: (n: number) => string) {
  if (now === was) return { arrow: '', text: 'same as before', cls: 'text-muted' };
  const up = now > was;
  return { arrow: up ? '▲' : '▼', text: `${up ? 'up' : 'down'} from ${text(was)}`, cls: up ? 'text-win' : 'text-loss' };
}

@Component({
  selector: 'app-overview',
  imports: [AimSummaryComponent],
  templateUrl: './overview.component.html',
})
export class OverviewComponent {
  protected api = inject(ApiService);
  data = signal<InsightsResponse | null>(null);

  /** The three most common fixable patterns. Shares are of all deaths, so they can add up to more than 100%. */
  priorities = computed(() => {
    const d = this.data();
    const s = d?.summary;
    if (!d || !s || !s.totalDeaths) return [];
    const help = tagHelp(d.rules);
    return BAD_TAGS.map((tag) => ({ tag, count: s.tagCounts[tag] ?? 0 }))
      .filter((r) => r.count > 0)
      .sort((a, b) => b.count - a.count)
      .slice(0, 3)
      .map((r, i) => ({
        ...r,
        rank: i + 1,
        label: TAG_LABELS[r.tag],
        help: help[r.tag],
        pct: Math.round((r.count / s.totalDeaths) * 100),
      }));
  });

  /** Newest matches first: the latest 12, and the 12 before them for the "was" comparison. */
  private windows = computed(() => {
    const sorted = [...(this.data()?.demos ?? [])].sort((x, y) => y.playedAt.localeCompare(x.playedAt));
    return { recent: sorted.slice(0, 12), before: sorted.slice(12, 24) };
  });

  subtitle = computed(() => {
    const d = this.data();
    if (!d?.demos.length) return 'Your death patterns across all matches';
    const { recent, before } = this.windows();
    const total = `${d.demos.length} ${d.demos.length === 1 ? 'match' : 'matches'}, ${d.summary.totalDeaths} ${d.summary.totalDeaths === 1 ? 'death' : 'deaths'}`;
    return before.length ? `Last ${recent.length} matches, compared with the ${before.length} before · ${total}` : total;
  });

  playing = computed(() => {
    const d = this.data();
    if (!d?.demos.length) return null;
    const { recent, before } = this.windows();
    const kd = kdOf(recent);
    const adr = adrOf(recent);
    const kills = recent.reduce((n, m) => n + m.kills, 0);
    const deaths = recent.reduce((n, m) => n + m.deaths, 0);
    const acc = d.aim?.overall.accuracy;
    return {
      kd: kd.toFixed(2),
      kdNote: before.length ? change(kd, kdOf(before), (n) => n.toFixed(2)) : null,
      kdPlain: `${kills} kills, ${deaths} deaths`,
      adr: String(adr),
      adrNote: before.length ? change(adr, adrOf(before), String) : null,
      accuracy: acc?.pct == null ? '–' : `${Math.round(acc.pct)}%`,
      accuracyNote: acc?.pct == null ? 'not enough data' : `${acc.hits.toLocaleString('en-US')} of ${acc.shots.toLocaleString('en-US')} shots`,
    };
  });

  /** The last 12 matches, oldest to newest, for the two trend charts. */
  trend = computed(() => {
    const demos = [...(this.data()?.demos ?? [])].sort((x, y) => x.playedAt.localeCompare(y.playedAt)).slice(-12);
    if (demos.length < 2) return null;
    const tag = this.priorities()[0];
    const kd = demos.map((m) => ({ v: m.kills / Math.max(1, m.deaths), m }));
    const pct = demos.map((m) => ({ v: tag && m.deaths ? ((m.summary.tagCounts[tag.tag] ?? 0) / m.deaths) * 100 : 0, m }));
    const bars = (rows: { v: number; m: Demo }[], fmt: (v: number) => string) => {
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
      tag: tag ? { label: tag.label, bars: bars(pct, fmtPct), oldest: fmtPct(pct[0].v), latest: fmtPct(pct.at(-1)!.v) } : null,
    };
  });

  /** One row per map, busiest first. */
  byMap = computed(() => {
    const groups = new Map<string, Demo[]>();
    for (const m of this.data()?.demos ?? []) groups.set(m.map, [...(groups.get(m.map) ?? []), m]);
    return [...groups.entries()]
      .map(([map, ms]) => {
        const deaths = ms.reduce((n, m) => n + m.deaths, 0);
        const untraded = ms.reduce((n, m) => n + (m.summary.tagCounts.untraded ?? 0), 0);
        const kd = kdOf(ms);
        return {
          map,
          name: prettyMap(map),
          matches: ms.length,
          kd: kd.toFixed(2),
          bad: kd < 1,
          adr: adrOf(ms),
          untraded: deaths ? `${Math.round((untraded / deaths) * 100)}%` : '–',
        };
      })
      .sort((a, b) => b.matches - a.matches || a.name.localeCompare(b.name));
  });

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

  constructor() {
    effect(() => {
      const sid = this.api.me();
      if (sid) this.api.insights(sid).then((d) => this.data.set(d)).catch(() => {});
    });
  }
}
