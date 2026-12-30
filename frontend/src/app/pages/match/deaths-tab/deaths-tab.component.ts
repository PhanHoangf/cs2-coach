import { Component, computed, effect, input, signal } from '@angular/core';
import { DeathTag, DeathsResponse, AnalyzedDeath, MatchOverview } from '../../../core/types';
import { TAG_LABELS, tagHelp } from '../../../shared/death-tags';
import { BAD_TAGS } from '../../../shared/verdict';
import { SnapshotComponent } from '../snapshot/snapshot.component';

@Component({
  selector: 'app-deaths-tab',
  imports: [SnapshotComponent],
  templateUrl: './deaths-tab.component.html',
  host: { '(window:keydown)': 'onKey($event)' },
})
export class DeathsTabComponent {
  /** Loaded by the match page, which also needs it for the overview verdict. */
  data = input<DeathsResponse | null>(null);
  error = input<string | null>(null);
  match = input.required<MatchOverview>();
  /** Name of the viewed player, or null when the match is the signed-in user's own. */
  viewedName = input<string | null>(null);
  /** Pattern to filter by when the tab opens (set by the overview's "Review" button). */
  focusTag = input<DeathTag | null>(null);
  /** Round to put on the stage when the tab opens. */
  focusRound = input<number | null>(null);

  filter = signal<DeathTag | null>(null);
  private picked = signal<number | null>(null);
  labels = TAG_LABELS;
  help = computed(() => tagHelp(this.match().rules, !!this.viewedName()));
  mapSize = typeof window !== 'undefined' && window.innerWidth < 900 ? 330 : 420;

  shown = computed(() => {
    const f = this.filter();
    const all = this.data()?.deaths ?? [];
    return f ? all.filter((d) => d.tags.includes(f)) : all;
  });

  /** The death on the stage: the picked one if it is still in the list, otherwise the first. */
  current = computed(() => {
    const list = this.shown();
    return list.find((d) => d.tick === this.picked()) ?? list[0] ?? null;
  });
  position = computed(() => {
    const cur = this.current();
    return cur ? this.shown().indexOf(cur) + 1 : 0;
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
      const t = this.focusTag();
      if (t) this.filter.set(t);
    });
    effect(() => {
      const r = this.focusRound();
      const hit = r === null ? undefined : this.data()?.deaths.find((d) => d.round === r);
      if (hit) {
        this.filter.set(null);
        this.picked.set(hit.tick);
      }
    });
    // Keep the selected row in view when stepping with the keyboard.
    effect(() => {
      const cur = this.current();
      if (cur) document.getElementById('death-' + cur.tick)?.scrollIntoView({ block: 'nearest' });
    });
  }

  select(tick: number) {
    this.picked.set(tick);
  }
  step(by: number) {
    const list = this.shown();
    const cur = this.current();
    if (!cur || !list.length) return;
    const next = list[Math.min(list.length - 1, Math.max(0, list.indexOf(cur) + by))];
    this.picked.set(next.tick);
  }
  onKey(e: KeyboardEvent) {
    const t = e.target as HTMLElement | null;
    if (e.altKey || e.ctrlKey || e.metaKey || t?.closest('input, textarea, select, [contenteditable]')) return;
    if (e.key === 'ArrowRight' || e.key === 'j') this.step(1);
    else if (e.key === 'ArrowLeft' || e.key === 'k') this.step(-1);
    else return;
    e.preventDefault();
  }

  isBad(t: DeathTag) {
    return BAD_TAGS.includes(t);
  }
  hasBad(d: AnalyzedDeath) {
    return d.tags.some((t) => BAD_TAGS.includes(t));
  }
  clock(sec: number) {
    const left = Math.max(0, this.match().rules.roundLengthSec - sec);
    return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} left`;
  }
}
