import { Component, computed, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  cellAccuracy,
  cellHead,
  cellPlacement,
  cellSpray,
  cellStrafe,
  cellTtd,
  tipAccuracy,
  tipHead,
  tipPlacement,
  tipSpray,
  tipStrafe,
  tipTtd,
} from '../../../shared/aim-format';
import { AimMetrics } from '../../../core/types';

export interface AimRow {
  label: string;
  metrics: AimMetrics;
  highlight?: boolean;
  link?: string | unknown[];
  extra?: string;
  /** Team mark before the label (players table). */
  team?: 'A' | 'B';
  /** Kept at the bottom whatever the sort (the pooled "Match" row). */
  pinned?: boolean;
}

type SortKey = 'label' | 'placement' | 'ttd' | 'accuracy' | 'spray' | 'head' | 'strafe';

const PICK: Record<Exclude<SortKey, 'label'>, (m: AimMetrics) => number | null> = {
  placement: (m) => m.placement.deg,
  ttd: (m) => m.ttd.ms,
  accuracy: (m) => m.accuracy.pct,
  spray: (m) => m.sprayAccuracy.pct,
  head: (m) => m.headAccuracy.pct,
  strafe: (m) => m.counterStrafe.pct,
};

/** One row per player, class or demo, with the six aim metrics as columns. */
@Component({
  selector: 'app-aim-table',
  imports: [RouterLink],
  templateUrl: './aim-table.component.html',
  host: { class: 'block overflow-x-auto' },
})
export class AimTableComponent {
  rows = input.required<AimRow[]>();
  firstCol = input('Player');
  extraCol = input<string>();
  /** Column headers become sort buttons. Rows start in the given order. */
  sortable = input(false);

  readonly cols: { key: Exclude<SortKey, 'label'>; label: string; title?: string }[] = [
    { key: 'placement', label: 'Placement °', title: 'Approximate' },
    { key: 'ttd', label: 'TTD ms', title: 'Time to damage' },
    { key: 'accuracy', label: 'Accuracy %' },
    { key: 'spray', label: 'Spray %' },
    { key: 'head', label: 'HS acc %' },
    { key: 'strafe', label: 'Strafed %' },
  ];

  sort = signal<{ key: SortKey; dir: 1 | -1 } | null>(null);

  hasLinks = computed(() => this.rows().some((r) => r.link));
  hasTeams = computed(() => this.rows().some((r) => r.team));

  view = computed(() => {
    const rows = this.rows();
    const s = this.sort();
    if (!s) return rows;
    const free = rows.filter((r) => !r.pinned);
    const pinned = rows.filter((r) => r.pinned);
    const sorted =
      s.key === 'label'
        ? [...free].sort((a, b) => s.dir * a.label.localeCompare(b.label))
        : [...free].sort((a, b) => {
            const pick = PICK[s.key as Exclude<SortKey, 'label'>];
            const x = pick(a.metrics);
            const y = pick(b.metrics);
            if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1; // gaps last
            return s.dir * (x - y);
          });
    return [...sorted, ...pinned];
  });

  /** Click cycles ascending, descending, then back to the original order. */
  toggle(key: SortKey) {
    const s = this.sort();
    if (!s || s.key !== key) this.sort.set({ key, dir: 1 });
    else if (s.dir === 1) this.sort.set({ key, dir: -1 });
    else this.sort.set(null);
  }

  ariaSort(key: SortKey) {
    const s = this.sort();
    if (!this.sortable()) return null;
    if (!s || s.key !== key) return 'none';
    return s.dir === 1 ? 'ascending' : 'descending';
  }

  cell: Record<Exclude<SortKey, 'label'>, (m: AimMetrics) => string> = {
    placement: cellPlacement,
    ttd: cellTtd,
    accuracy: cellAccuracy,
    spray: cellSpray,
    head: cellHead,
    strafe: cellStrafe,
  };
  tip: Record<Exclude<SortKey, 'label'>, (m: AimMetrics) => string> = {
    placement: tipPlacement,
    ttd: tipTtd,
    accuracy: tipAccuracy,
    spray: tipSpray,
    head: tipHead,
    strafe: tipStrafe,
  };
}
