import { Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../api.service';
import { classRows } from '../../aim-format';
import { DeathTag, InsightsResponse, TAG_HELP, TAG_LABELS } from '../../types';
import { verdict } from '../../verdict';
import { AimSummaryComponent } from '../../components/aim-summary/aim-summary.component';
import { AimRow, AimTableComponent } from '../../components/aim-table/aim-table.component';

const prettyMap = (m: string) => m.replace(/^de_/, '').replace(/^\w/, (c) => c.toUpperCase());

@Component({
  selector: 'app-insights',
  imports: [RouterLink, AimSummaryComponent, AimTableComponent],
  templateUrl: './insights.component.html',
})
export class InsightsComponent {
  protected api = inject(ApiService);
  data = signal<InsightsResponse | null>(null);
  labels = TAG_LABELS;
  help = TAG_HELP;

  tagRows = computed(() => {
    const s = this.data()?.summary;
    if (!s || !s.totalDeaths) return [];
    return (Object.keys(s.tagCounts) as DeathTag[])
      .map((tag) => ({ tag, pct: Math.round((s.tagCounts[tag] / s.totalDeaths) * 100) }))
      .sort((a, b) => b.pct - a.pct);
  });
  verdict = computed(() => {
    const s = this.data()?.summary;
    return s ? verdict(s) : null;
  });
  maxPlace = computed(() => Math.max(1, ...(this.data()?.summary.byPlace.map((p) => p.deaths) ?? [1])));

  /** Newest matches first: the latest 12, and the 12 before them for the "was" comparison. */
  private windows = computed(() => {
    const sorted = [...(this.data()?.demos ?? [])].sort((x, y) => y.playedAt.localeCompare(x.playedAt));
    return { recent: sorted.slice(0, 12), before: sorted.slice(12, 24) };
  });
  period = computed(() => {
    const { recent, before } = this.windows();
    if (!recent.length) return '';
    return before.length
      ? `Last ${recent.length} matches, compared with the ${before.length} before`
      : `${recent.length} ${recent.length === 1 ? 'match' : 'matches'}`;
  });
  stats = computed(() => {
    const d = this.data();
    if (!d || !d.demos.length) return [];
    const { recent, before } = this.windows();
    const kd = (ms: typeof recent) => ms.reduce((n, m) => n + m.kills, 0) / Math.max(1, ms.reduce((n, m) => n + m.deaths, 0));
    const adr = (ms: typeof recent) => Math.round(ms.reduce((n, m) => n + m.adr, 0) / ms.length);
    const kills = recent.reduce((n, m) => n + m.kills, 0);
    const deaths = recent.reduce((n, m) => n + m.deaths, 0);
    const topTag = this.tagRows()[0];
    return [
      { label: 'Matches', value: String(d.demos.length), note: '' },
      { label: 'K / D', value: kd(recent).toFixed(2), note: before.length ? `was ${kd(before).toFixed(2)}` : `${kills} kills, ${deaths} deaths` },
      { label: 'ADR', value: String(adr(recent)), note: before.length ? `was ${adr(before)}` : '' },
      { label: 'Deaths', value: String(d.summary.totalDeaths), note: '' },
      { label: 'Most common cause', value: topTag ? `${topTag.pct}%` : '-', note: topTag ? this.labels[topTag.tag] : '' },
    ];
  });
  aimClassRows = computed<AimRow[]>(() => classRows(this.data()?.aim?.byClass ?? {}));
  aimDemoRows = computed<AimRow[]>(() =>
    (this.data()?.demos ?? []).map((m) => ({
      label: prettyMap(m.map),
      extra: m.playedAt.slice(0, 10),
      metrics: m.aim,
      link: ['/match', m.id],
    })),
  );
  reanalysing = computed(() =>
    (this.data()?.reanalysing ?? []).map((r) => (r.map ? prettyMap(r.map) : r.id)).join(', '),
  );

  constructor() {
    effect(() => {
      const sid = this.api.me();
      if (sid) this.api.insights(sid).then((d) => this.data.set(d)).catch(() => {});
    });
  }
}
