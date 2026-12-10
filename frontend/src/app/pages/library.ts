import { Component, computed, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { Api } from '../api.service';
import { DemoMeta } from '../types';

@Component({
  selector: 'app-library',
  imports: [RouterLink, DatePipe, DecimalPipe],
  template: `
    <div
      class="drop"
      [class.over]="dragOver()"
      (dragover)="$event.preventDefault(); dragOver.set(true)"
      (dragleave)="dragOver.set(false)"
      (drop)="onDrop($event)"
      (click)="picker.click()"
    >
      <input #picker type="file" multiple hidden (change)="onPick(picker)" />
      @if (uploading() !== null) {
        <div class="big">Uploading… {{ uploading() }}%</div>
      } @else {
        <div class="big">Drop CS2 demos here</div>
        <div class="muted">or click to choose .dem files. In CS2: Watch → Your Matches → download, then find them in <code>game\\csgo\\replays</code>.</div>
      }
    </div>
    @if (error()) { <p class="loss">{{ error() }}</p> }

    <h2 style="margin-top: 28px">Your demos</h2>
    @if (!demos().length) {
      <p class="muted">No demos yet.</p>
    }
    <div class="list">
      @for (d of demos(); track d.id) {
        <div class="item card">
          <div class="map">{{ prettyMap(d.map) }}</div>
          <div class="info">
            <div class="name">{{ d.fileName }}</div>
            <div class="muted small">{{ d.uploadedAt | date: 'MMM d, HH:mm' }} · {{ d.size / 1048576 | number: '1.0-0' }} MB
              @if (d.parseMs) { · parsed in {{ d.parseMs / 1000 | number: '1.1-1' }}s }</div>
          </div>
          <div class="status">
            @switch (d.status) {
              @case ('ready') {
                @let s = score(d);
                <span class="score" [class.win]="s.result === 'W'" [class.loss]="s.result === 'L'">{{ s.text }}</span>
              }
              @case ('error') { <span class="loss" [title]="d.error ?? ''">Parse failed</span> }
              @default { <span class="muted">{{ d.status === 'queued' ? 'Queued' : 'Parsing…' }}</span> }
            }
          </div>
          <div class="actions">
            @if (d.status === 'ready') { <a class="btn primary small" [routerLink]="['/match', d.id]">Open</a> }
            <button class="small danger" (click)="remove(d)">Delete</button>
          </div>
          @if (d.status === 'error') { <div class="err muted small">{{ d.error }}</div> }
        </div>
      }
    </div>
  `,
  styles: `
    .drop { border: 2px dashed var(--line); border-radius: 12px; padding: 44px 20px; text-align: center; cursor: pointer; background: var(--bg-2); transition: .15s; }
    .drop.over, .drop:hover { border-color: var(--accent); background: #1a1712; }
    .big { font-size: 18px; font-weight: 600; margin-bottom: 6px; }
    code { background: var(--bg-3); padding: 1px 5px; border-radius: 4px; }
    .list { display: grid; gap: 10px; }
    .item { display: grid; grid-template-columns: 140px 1fr auto auto; gap: 18px; align-items: center; padding: 14px 18px; }
    .map { font-weight: 700; font-size: 15px; }
    .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .small { font-size: 12px; }
    .score { font-size: 18px; font-weight: 700; font-variant-numeric: tabular-nums; }
    .actions { display: flex; gap: 8px; }
    .err { grid-column: 1 / -1; }
  `,
})
export class LibraryPage implements OnInit, OnDestroy {
  private api = inject(Api);
  demos = signal<DemoMeta[]>([]);
  dragOver = signal(false);
  uploading = signal<number | null>(null);
  error = signal<string | null>(null);
  private timer?: ReturnType<typeof setInterval>;
  private busy = computed(() => this.demos().some((d) => d.status === 'queued' || d.status === 'parsing'));

  async ngOnInit() {
    await this.refresh();
    this.timer = setInterval(() => this.busy() && this.refresh(), 1500);
  }
  ngOnDestroy() {
    clearInterval(this.timer);
  }

  async refresh() {
    try {
      this.demos.set(await this.api.demos());
    } catch {
      this.error.set('Backend not reachable. Is it running on port 3100?');
    }
  }

  onDrop(e: DragEvent) {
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
    const me = this.api.settings().steamId;
    let mine = d.scoreA ?? 0, theirs = d.scoreB ?? 0, known = false;
    if (me && d.teamB?.includes(me)) { [mine, theirs] = [theirs, mine]; known = true; }
    else if (me && d.teamA?.includes(me)) known = true;
    return { text: `${mine} : ${theirs}`, result: known ? (mine > theirs ? 'W' : mine < theirs ? 'L' : 'D') : null };
  }
}
