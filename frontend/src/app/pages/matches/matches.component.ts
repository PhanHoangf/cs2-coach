import { Component, computed, HostListener, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { DemoMeta, ValveStatus } from '../../core/types';

@Component({
  selector: 'app-matches',
  imports: [RouterLink, DatePipe],
  templateUrl: './matches.component.html',
})
export class MatchesComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  demos = signal<DemoMeta[]>([]);
  dragOver = signal(false);
  uploading = signal<number | null>(null);
  error = signal<string | null>(null);
  private timer?: ReturnType<typeof setInterval>;
  valve = signal<ValveStatus | null>(null);
  /** My kills, deaths and ADR per demo, from the insights. Missing until they load. */
  stats = signal<Record<string, { kd: string; adr: number }>>({});
  private readyCount = -1;
  private valveActive = computed(
    () =>
      !!this.valve()?.download ||
      !!this.valve()?.matches.some((m) => m.status === 'queued' || m.status === 'downloading'),
  );
  private busy = computed(
    () =>
      this.demos().some((d) => d.status === 'queued' || d.status === 'parsing') ||
      this.valveActive(),
  );

  async ngOnInit() {
    await Promise.all([this.refresh(), this.refreshValve()]);
    this.timer = setInterval(() => {
      if (this.busy()) {
        this.refresh();
        this.refreshValve();
      }
    }, 1500);
  }
  ngOnDestroy() {
    clearInterval(this.timer);
  }

  async refresh() {
    try {
      this.demos.set(await this.api.demos());
      this.loadStats();
    } catch {
      this.error.set('Backend not reachable. Is it running on port 3100?');
    }
  }

  /** Reloads the per-match numbers when the number of ready demos changes. */
  private async loadStats() {
    const ready = this.demos().filter((d) => d.status === 'ready').length;
    const me = this.api.me();
    if (!me || ready === this.readyCount) return;
    this.readyCount = ready;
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

  async refreshValve() {
    try {
      this.valve.set(await this.api.valveStatus());
    } catch {
      // The Valve status is optional here: the Library works without it.
    }
  }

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
      this.error.set('Only .dem files are supported.');
      return;
    }
    this.error.set(null);
    this.uploading.set(0);
    try {
      await this.api.upload(dems, (p) => this.uploading.set(p));
    } catch (e: any) {
      this.error.set(e?.error?.message ?? 'Upload failed');
    }
    this.uploading.set(null);
    this.refresh();
  }

  async remove(d: DemoMeta) {
    if (!confirm(`Delete ${d.fileName} and its analysis?`)) return;
    await this.api.deleteDemo(d.id);
    this.refresh();
  }

  prettyMap(m?: string) {
    return m ? m.replace(/^de_/, '').replace(/^\w/, (c) => c.toUpperCase()) : '—';
  }

  score(d: DemoMeta): { text: string; result: 'W' | 'L' | 'D' | null } {
    const me = this.api.me();
    let mine = d.scoreA ?? 0, theirs = d.scoreB ?? 0, known = false;
    if (me && d.teamB?.includes(me)) { [mine, theirs] = [theirs, mine]; known = true; }
    else if (me && d.teamA?.includes(me)) known = true;
    return { text: `${mine}:${theirs}`, result: known ? (mine > theirs ? 'W' : mine < theirs ? 'L' : 'D') : null };
  }
}
