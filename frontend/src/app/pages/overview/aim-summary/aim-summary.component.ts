import { Component, computed, input } from '@angular/core';
import {
  ACCURACY_TIP,
  HEAD_TIP,
  NO_MAP_DATA_NOTE,
  PLACEMENT_TIP,
  SPRAY_TIP,
  STRAFE_TIP,
  TTD_TIP,
  fmtAccuracy,
  fmtHead,
  fmtPlacement,
  fmtSpray,
  fmtStrafe,
  fmtTtd,
} from '../../../shared/aim-format';
import { AimMetrics } from '../../../core/types';

/** One player in the comparison field drawn on each metric's rail. */
export interface AimFieldEntry {
  name: string;
  metrics: AimMetrics;
}

interface MetricDef {
  name: string;
  tip: string;
  /** Needs map geometry: shown as a dash on a map without map data. */
  sight: boolean;
  fmt: (m: AimMetrics) => { value: string; note: string };
  pick: (m: AimMetrics) => number | null;
  short: (v: number) => string;
}

const METRICS: MetricDef[] = [
  {
    name: 'Crosshair placement',
    tip: PLACEMENT_TIP,
    sight: true,
    fmt: fmtPlacement,
    pick: (m) => m.placement.deg,
    short: (v) => `${v.toFixed(1)}°`,
  },
  {
    name: 'Time to damage',
    tip: TTD_TIP,
    sight: true,
    fmt: fmtTtd,
    pick: (m) => m.ttd.ms,
    short: (v) => `${Math.round(v)} ms`,
  },
  {
    name: 'Accuracy (enemy spotted)',
    tip: ACCURACY_TIP,
    sight: true,
    fmt: fmtAccuracy,
    pick: (m) => m.accuracy.pct,
    short: (v) => `${Math.round(v)} %`,
  },
  {
    name: 'Spray accuracy',
    tip: SPRAY_TIP,
    sight: true,
    fmt: fmtSpray,
    pick: (m) => m.sprayAccuracy.pct,
    short: (v) => `${Math.round(v)} %`,
  },
  {
    name: 'Headshot accuracy',
    tip: HEAD_TIP,
    sight: false,
    fmt: fmtHead,
    pick: (m) => m.headAccuracy.pct,
    short: (v) => `${Math.round(v)} %`,
  },
  {
    name: 'Counter-strafing',
    tip: STRAFE_TIP,
    sight: true,
    fmt: fmtStrafe,
    pick: (m) => m.counterStrafe.pct,
    short: (v) => `${Math.round(v)} %`,
  },
];

const pos = (v: number, min: number, span: number) =>
  span === 0 ? 50 : Math.min(100, Math.max(0, ((v - min) / span) * 100));

/**
 * Six aim readouts for one player (or a pooled set). Neutral copy, no colouring.
 * With a `field`, each readout gets a rail showing every player's value in the match,
 * so the number is read against the lobby rather than against an outside benchmark.
 */
@Component({
  selector: 'app-aim-summary',
  templateUrl: './aim-summary.component.html',
  host: { class: 'block' },
})
export class AimSummaryComponent {
  metrics = input.required<AimMetrics>();
  label = input<string>();
  /** Every player in the match, the viewed one included. Empty: no rails. */
  field = input<AimFieldEntry[]>([]);
  /** Pooled match value, drawn as a hollow marker on the rail. */
  pool = input<AimMetrics | null>(null);
  /** Name for the viewed player's marker in rail labels. */
  subjectName = input('This player');
  /** False when the demo's map has no geometry: the sight-based rows show a dash. */
  mapData = input(true);
  readonly noMapDataNote = NO_MAP_DATA_NOTE;

  hasRails = computed(() => this.rows().some((r) => r.rail));

  rows = computed(() => {
    const m = this.metrics();
    const field = this.field();
    const pool = this.pool();
    const mapData = this.mapData();
    return METRICS.map((def) => {
      const blank = !mapData && def.sight;
      const text = blank ? { value: '–', note: '' } : def.fmt(m);
      const own = blank ? null : def.pick(m);
      const ticks = field
        .map((f) => ({ name: f.name, v: def.pick(f.metrics) }))
        .filter((t): t is { name: string; v: number } => t.v !== null);
      let rail = null;
      if (own !== null && ticks.length >= 2) {
        const min = Math.min(...ticks.map((t) => t.v), own);
        const max = Math.max(...ticks.map((t) => t.v), own);
        const span = max - min;
        const poolV = pool ? def.pick(pool) : null;
        rail = {
          min: def.short(min),
          max: def.short(max),
          ticks: ticks.map((t) => ({ at: pos(t.v, min, span), title: `${t.name}: ${def.short(t.v)}` })),
          own: pos(own, min, span),
          pool: poolV === null ? null : pos(poolV, min, span),
          poolTitle: poolV === null ? '' : `Match, all players pooled: ${def.short(poolV)}`,
          aria:
            `${this.subjectName()} ${def.short(own)}. ${ticks.length} players in this match range ` +
            `from ${def.short(min)} to ${def.short(max)}.` +
            (poolV === null ? '' : ` Match pooled: ${def.short(poolV)}.`),
        };
      }
      return { name: def.name, tip: def.tip, text, rail };
    });
  });
}
