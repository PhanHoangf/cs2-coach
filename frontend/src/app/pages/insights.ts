import { Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../api.service';
import { DeathTag, InsightsResponse, TAG_HELP, TAG_LABELS } from '../types';

@Component({
  selector: 'app-insights',
  imports: [RouterLink],
  template: `
    <h1>Your death patterns across all demos</h1>
    @if (!api.settings().steamId) {
      <p class="muted">Open a demo and pick your player first.</p>
    } @else if (data(); as d) {
      @if (!d.demos.length) {
        <p class="muted">None of your parsed demos include you yet.</p>
      } @else {
        <p class="muted">{{ d.summary.totalDeaths }} deaths over {{ d.demos.length }} matches.</p>
        <div class="grid two">
          <div class="card">
            <h2>Why you die</h2>
            @for (t of tagRows(); track t.tag) {
              <div class="bar-row" [title]="help[t.tag]">
                <span>{{ labels[t.tag] }}</span>
                <span class="bar"><span [style.width.%]="t.pct"></span></span>
                <span class="pct">{{ t.pct }}%</span>
              </div>
            }
          </div>
          <div class="card">
            <h2>Where you die</h2>
            @for (p of d.summary.byPlace.slice(0, 10); track p.place) {
              <div class="bar-row">
                <span>{{ p.place }}</span>
                <span class="bar"><span [style.width.%]="(p.deaths / maxPlace()) * 100"></span></span>
                <span class="pct">{{ p.deaths }}</span>
              </div>
            }
            <h2 style="margin-top: 18px">When you die</h2>
            @for (b of d.summary.byTime; track b.bucket) {
              <div class="bar-row">
                <span>{{ b.bucket }} into round</span>
                <span class="bar"><span [style.width.%]="d.summary.totalDeaths ? (b.deaths / d.summary.totalDeaths) * 100 : 0"></span></span>
                <span class="pct">{{ b.deaths }}</span>
              </div>
            }
          </div>
        </div>
        <div class="card" style="margin-top: 16px">
          <h2>Per match</h2>
          <table>
            <thead><tr><th>Map</th><th class="num">K</th><th class="num">D</th><th class="num">ADR</th><th class="num">Untraded</th><th class="num">Isolated</th><th></th></tr></thead>
            <tbody>
              @for (m of d.demos; track m.id) {
                <tr>
                  <td>{{ m.map }}</td><td class="num">{{ m.kills }}</td><td class="num">{{ m.deaths }}</td><td class="num">{{ m.adr }}</td>
                  <td class="num">{{ m.summary.tagCounts.untraded }}</td><td class="num">{{ m.summary.tagCounts.isolated }}</td>
                  <td><a [routerLink]="['/match', m.id]">Open</a></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    } @else {
      <p class="muted">Loading…</p>
    }
  `,
  styles: `
    .two { grid-template-columns: 1fr 1fr; }
    .bar-row { display: grid; grid-template-columns: 170px 1fr 50px; gap: 12px; align-items: center; padding: 4px 0; }
    .bar { height: 8px; background: var(--bg-3); border-radius: 4px; overflow: hidden; }
    .bar span { display: block; height: 100%; background: var(--warn); }
    .pct { text-align: right; color: var(--muted); font-variant-numeric: tabular-nums; font-size: 12px; }
  `,
})
export class InsightsPage {
  protected api = inject(Api);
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
  maxPlace = computed(() => Math.max(1, ...(this.data()?.summary.byPlace.map((p) => p.deaths) ?? [1])));

  constructor() {
    effect(() => {
      const sid = this.api.settings().steamId;
      if (sid) this.api.insights(sid).then((d) => this.data.set(d)).catch(() => {});
    });
  }
}
