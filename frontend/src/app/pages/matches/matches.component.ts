import { Component, computed, effect, HostListener, inject, signal, untracked } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { demoScore, teamScore } from '../../shared/viewed-player';
import { injectActivity } from '../../core/activity';
import { ApiService } from '../../core/api.service';
import { DemoMeta } from '../../core/types';

@Component({
  selector: 'app-matches',
  imports: [RouterLink, DatePipe],
  templateUrl: './matches.component.html',
})
export class MatchesComponent {
  private api = inject(ApiService);
  private activity = injectActivity();
  demos = computed(() => this.activity.demos() ?? []);
  valve = this.activity.valve;
  dragOver = signal(false);
  uploading = signal<number | null>(null);
  /** A failed upload or delete. */
  private actionError = signal<string | null>(null);
  error = computed(
    () =>
      this.actionError() ??
      (this.activity.demosError() ? 'Backend not reachable. Is it running on port 3100?' : null),
  );
  /** My kills, deaths and ADR per demo, from the insights. Missing until they load. */
  stats = signal<Record<string, { kd: string; adr: number }>>({});
  /** Null until the demo list arrives. */
  private readyCount = computed(
    () => this.activity.demos()?.filter((d) => d.status === 'ready').length ?? null,
  );

  constructor() {
    effect(() => {
      if (this.readyCount() !== null) untracked(() => this.loadStats());
    });
  }

  /** Reloads the per-match numbers when the number of ready demos changes. */
  private async loadStats() {
    const me = this.api.me();
    if (!me) return;
    try {
      const r = await this.api.insights(me);
      this.stats.set(Object.fromEntries(r.demos.map((m) => [m.id, { kd: `${m.kills} / ${m.deaths}`, adr: Math.round(m.adr) }])));
    } catch {
      // The numbers are optional here: the history works without them.
    }
  }

  /** Demos that are still being read, plus the Valve download in flight. */
  queue = computed(() => {
    const demos = this.demos();
    const parsing = demos.some((d) => d.status === 'parsing');
    const rows = demos
      .filter((d) => d.status === 'queued' || d.status === 'parsing')
      .map((d) => ({
        key: d.id,
        map: d.map ? this.prettyMap(d.map) : d.fileName,
        status: d.status === 'parsing' ? 'Parsing' : 'Queued',
        pct: null as number | null,
        working: d.status === 'parsing',
        detail: d.status === 'parsing' ? 'Reading rounds and positions' : parsing ? 'Starts after the current parse' : 'Waiting to start',
      }));
    const dl = this.valve()?.download;
    if (dl) {
      const m = this.valve()?.matches.find((x) => x.shareCode === dl.shareCode);
      rows.unshift({
        key: dl.shareCode,
        map: m?.map ? this.prettyMap(m.map) : 'Valve match',
        status: 'Downloading',
        pct: dl.pct,
        working: dl.pct === null,
        detail: dl.pct !== null ? `${dl.pct}% from Valve` : 'Downloading from Valve',
      });
    }
    return rows;
  });
  history = computed(() => this.demos().filter((d) => d.status === 'ready' || d.status === 'error'));

  // The whole page takes a drop, not just the box.
  @HostListener('document:dragover', ['$event'])
  onDragOver(e: DragEvent) {
    if (!e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    this.dragOver.set(true);
  }
  @HostListener('document:dragleave', ['$event'])
  onDragLeave(e: DragEvent) {
    if (!e.relatedTarget) this.dragOver.set(false);
  }
  @HostListener('document:drop', ['$event'])
  onDrop(e: DragEvent) {
    if (!e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    this.dragOver.set(false);
    this.upload([...(e.dataTransfer?.files ?? [])]);
  }
  onPick(input: HTMLInputElement) {
    this.upload([...(input.files ?? [])]);
    input.value = '';
  }

  async upload(files: File[]) {
    // Also accept duplicate-download names like "match.dem 2".
    const dems = files.filter((f) => /\.dem( \d+)?$/i.test(f.name));
    if (!dems.length) {
      this.actionError.set('Only .dem files are supported.');
      return;
    }
    this.actionError.set(null);
    this.uploading.set(0);
    try {
      await this.api.upload(dems, (p) => this.uploading.set(p));
    } catch (e: any) {
      this.actionError.set(e?.error?.message ?? 'Upload failed');
    }
    this.uploading.set(null);
    this.activity.refreshDemos();
  }

  async remove(d: DemoMeta) {
    if (!confirm(`Delete ${d.fileName} and its analysis?`)) return;
    this.actionError.set(null);
    try {
      await this.api.deleteDemo(d.id);
    } catch (e: any) {
      this.actionError.set(e?.error?.message ?? `Could not delete ${d.fileName}`);
    }
    this.activity.refreshDemos();
  }

  prettyMap(m?: string) {
    return m ? m.replace(/^de_/, '').replace(/^\w/, (c) => c.toUpperCase()) : '—';
  }

  score(d: DemoMeta) {
    return demoScore(d, this.api.me()) ?? teamScore(0, 0, null);
  }
}
