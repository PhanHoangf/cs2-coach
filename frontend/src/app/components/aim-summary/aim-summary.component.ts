import { Component, computed, input } from '@angular/core';
import {
  FIRST_HIT_TIP,
  PLACEMENT_TIP,
  fmtAccuracy,
  fmtFirstHit,
  fmtPlacement,
  fmtStrafe,
  fmtTtk,
} from '../../aim-format';
import { AimMetrics } from '../../types';

/** One player in the comparison field drawn on each metric's rail. */
export interface AimFieldEntry {
  name: string;
  metrics: AimMetrics;
}

interface MetricDef {
  name: string;
  tip: string;
  fmt: (m: AimMetrics) => { value: string; note: string };
  pick: (m: AimMetrics) => number | null;
  short: (v: number) => string;
}

const METRICS: MetricDef[] = [
  {
    name: 'Crosshair placement (approximate)',
    tip: PLACEMENT_TIP,
    fmt: fmtPlacement,
    pick: (m) => m.placement.deg,
    short: (v) => `${v.toFixed(1)}°`,
  },
  {
    name: 'Time to first hit',
    tip: FIRST_HIT_TIP,
    fmt: fmtFirstHit,
    pick: (m) => m.firstHit.ms,
    short: (v) => `${Math.round(v)} ms`,
  },
  {
    name: 'Time to kill',
    tip: '',
    fmt: fmtTtk,
    pick: (m) => m.ttk.ms,
    short: (v) => `${Math.round(v)} ms`,
  },
  {
    name: 'Accuracy',
    tip: '',
    fmt: fmtAccuracy,
    pick: (m) => m.accuracy.pct,
    short: (v) => `${Math.round(v)} %`,
  },
  {
    name: 'Counter-strafing',
    tip: '',
    fmt: fmtStrafe,
    pick: (m) => m.counterStrafe.pct,
    short: (v) => `${Math.round(v)} %`,
  },
];

const pos = (v: number, min: number, span: number) =>
  span === 0 ? 50 : Math.min(100, Math.max(0, ((v - min) / span) * 100));

/**
 * Five aim readouts for one player (or a pooled set). Neutral copy, no colouring.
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

  hasRails = computed(() => this.rows().some((r) => r.rail));

  rows = computed(() => {
    const m = this.metrics();
    const field = this.field();
    const pool = this.pool();
    return METRICS.map((def) => {
      const text = def.fmt(m);
      const own = def.pick(m);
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
