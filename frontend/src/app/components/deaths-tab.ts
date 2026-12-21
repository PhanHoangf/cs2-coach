import { Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { Api } from '../api.service';
import { DeathTag, DeathsResponse, MatchOverview, TAG_HELP, TAG_LABELS } from '../types';
import { SnapshotComponent } from './snapshot';

const BAD_TAGS: DeathTag[] = ['untraded', 'team_flashed', 'isolated', 'moving', 'unused_util', 'eco_loss', 'late'];

@Component({
  selector: 'app-deaths-tab',
  imports: [SnapshotComponent],
  template: `
    @if (data(); as d) {
      @if (!d.deaths.length) {
        <div class="card">You didn't die once this match. Nothing to review here.</div>
      } @else {
        <div class="card">
          <div class="row" style="justify-content: space-between">
            <h2>{{ d.summary.totalDeaths }} deaths — what they have in common</h2>
            @if (filter()) { <button class="small" (click)="filter.set(null)">Show all</button> }
          </div>
          <div class="tags">
            @for (t of tagRows(); track t.tag) {
              <button class="tagbar" [class.sel]="filter() === t.tag" [title]="help[t.tag]" (click)="filter.set(filter() === t.tag ? null : t.tag)">
                <span class="lbl">{{ labels[t.tag] }}</span>
                <span class="bar"><span [style.width.%]="t.pct" [class.bad]="t.bad"></span></span>
                <span class="pct">{{ t.count }} · {{ t.pct }}%</span>
              </button>
            }
          </div>
          <div class="facts muted">
            Deadliest spots: {{ placesText() }} · T side {{ d.summary.bySide.T }} / CT side {{ d.summary.bySide.CT }}
          </div>
        </div>

        <div class="deaths">
          @for (x of shown(); track x.tick) {
            <div class="card death">
              <app-snapshot [walkable]="match().walkable" [bounds]="match().bounds" [players]="x.snapshot" [victimId]="x.victimSteamId" [killerName]="x.killerName" [size]="260" />
              <div class="body">
                <div class="title">
                  <span class="r">R{{ x.round }}</span>
                  <span class="side-{{ x.side }}">{{ x.side }}</span>
                  <span>{{ clock(x.timeIntoRound) }}</span>
                  <span class="muted">{{ x.place || 'unknown spot' }}</span>
                  <button class="small watch" (click)="watch.emit({ round: x.round, tick: x.tick - 6 * 64 })" title="Open the 2D replay 6 seconds before this death">▶ Watch</button>
                </div>
                <div class="line">Killed by <b>{{ x.killerName }}</b> ({{ x.killerWeapon }}) while holding {{ x.myWeapon || '?' }}</div>
                <div class="line muted">
                  {{ x.teammatesAlive }} teammates vs {{ x.enemiesAlive }} enemies alive
                  @if (x.nearestTeammateDist !== null) { · nearest teammate {{ x.nearestTeammateDist }}u }
                  · {{ x.tradedBy ? 'traded by ' + x.tradedBy : 'not traded' }}
                </div>
                @if (x.attackersLast3s.length > 1) { <div class="line muted">Damaged by: {{ x.attackersLast3s.join(', ') }}</div> }
                <div class="chips">
                  @for (t of x.tags; track t) { <span class="chip" [class.bad]="isBad(t)" [title]="help[t]">{{ labels[t] }}</span> }
                  @for (f of x.flags; track f) { <span class="chip flag">{{ f.replace('_', ' ') }}</span> }
                </div>
              </div>
            </div>
          }
        </div>
      }
    } @else if (error()) {
      <p class="loss">{{ error() }}</p>
    } @else {
      <p class="muted">Analyzing…</p>
    }
  `,
  styles: `
    .tags { display: grid; gap: 6px; margin: 6px 0 12px; }
    .tagbar { display: grid; grid-template-columns: 170px 1fr 90px; gap: 12px; align-items: center; background: none; border: 1px solid transparent; padding: 4px 8px; text-align: left; }
    .tagbar:hover { border-color: var(--line); }
    .tagbar.sel { border-color: var(--accent); background: #221d14; }
    .bar { height: 8px; background: var(--bg-3); border-radius: 4px; overflow: hidden; }
    .bar span { display: block; height: 100%; background: var(--muted); }
    .bar span.bad { background: var(--warn); }
    .pct { text-align: right; font-variant-numeric: tabular-nums; color: var(--muted); font-size: 12px; }
    .facts { font-size: 13px; }
    .deaths { display: grid; gap: 12px; margin-top: 16px; }
    .death { display: grid; grid-template-columns: 260px 1fr; gap: 18px; padding: 14px; }
    .body { min-width: 0; }
    .line { overflow-wrap: anywhere; }
    .title { display: flex; flex-wrap: wrap; gap: 10px; font-weight: 600; font-size: 15px; margin-bottom: 6px; }
    .r { color: var(--accent); }
    .watch { margin-left: auto; font-weight: 500; }
    .line { margin: 3px 0; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
  `,
})
export class DeathsTab {
  private api = inject(Api);
  demoId = input.required<string>();
  steamId = input.required<string>();
  match = input.required<MatchOverview>();
  /** Asks the match page to open the 2D replay at this round / tick. */
  watch = output<{ round: number; tick: number }>();

  data = signal<DeathsResponse | null>(null);
  error = signal<string | null>(null);
  filter = signal<DeathTag | null>(null);
  labels = TAG_LABELS;
  help = TAG_HELP;

  shown = computed(() => {
    const f = this.filter();
    const all = this.data()?.deaths ?? [];
    return f ? all.filter((d) => d.tags.includes(f)) : all;
  });

  tagRows = computed(() => {
    const s = this.data()?.summary;
    if (!s) return [];
    return (Object.keys(s.tagCounts) as DeathTag[])
      .map((tag) => ({ tag, count: s.tagCounts[tag], pct: s.totalDeaths ? Math.round((s.tagCounts[tag] / s.totalDeaths) * 100) : 0, bad: BAD_TAGS.includes(tag) }))
      .filter((r) => r.count > 0)
      .sort((a, b) => b.count - a.count);
  });

  placesText = computed(() => this.data()?.summary.byPlace.slice(0, 4).map((p) => `${p.place} (${p.deaths})`).join(', ') || 'n/a');

  constructor() {
    effect(() => {
      const id = this.demoId(), sid = this.steamId();
      this.data.set(null);
      this.api.deaths(id, sid).then((d) => this.data.set(d)).catch(() => this.error.set('Could not analyze deaths.'));
    });
  }

  isBad(t: DeathTag) {
    return BAD_TAGS.includes(t);
  }
  clock(sec: number) {
    const left = Math.max(0, 115 - sec);
    return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} left`;
  }
}
