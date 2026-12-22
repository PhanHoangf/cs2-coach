import { Component, computed, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../api.service';
import { DemoMeta, ValveStatus } from '../../types';

@Component({
  selector: 'app-library',
  imports: [RouterLink, DatePipe, DecimalPipe],
  templateUrl: './library.component.html',
  styleUrl: './library.component.scss',
})
export class LibraryComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  demos = signal<DemoMeta[]>([]);
  dragOver = signal(false);
  uploading = signal<number | null>(null);
  error = signal<string | null>(null);
  private timer?: ReturnType<typeof setInterval>;
  valve = signal<ValveStatus | null>(null);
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
    } catch {
      this.error.set('Backend not reachable. Is it running on port 3100?');
    }
  }

  async refreshValve() {
    try {
      this.valve.set(await this.api.valveStatus());
    } catch {
      // The Valve status is optional here: the Library works without it.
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
    const me = this.api.me();
    let mine = d.scoreA ?? 0, theirs = d.scoreB ?? 0, known = false;
    if (me && d.teamB?.includes(me)) { [mine, theirs] = [theirs, mine]; known = true; }
    else if (me && d.teamA?.includes(me)) known = true;
    return { text: `${mine} : ${theirs}`, result: known ? (mine > theirs ? 'W' : mine < theirs ? 'L' : 'D') : null };
  }
}
