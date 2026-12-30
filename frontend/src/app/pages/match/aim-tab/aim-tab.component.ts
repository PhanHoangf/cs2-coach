import { ViewedPlayer } from '../../../shared/viewed-player';
import { DecimalPipe } from '@angular/common';
import { Component, computed, effect, inject, input, resource } from '@angular/core';
import { ApiService } from '../../../core/api.service';
import {
  ACCURACY_TIP,
  HEAD_TIP,
  NO_MAP_DATA_NOTE,
  PLACEMENT_TIP,
  SPRAY_TIP,
  STRAFE_TIP,
  TTD_TIP,
  classRows,
} from '../../../shared/aim-format';
import { AimMetrics, AimResponse, MatchOverview } from '../../../core/types';
import { AimRow, AimTableComponent } from '../aim-table/aim-table.component';

/** Same buy sizes as the Overview round strip. */

interface Tile {
  label: string;
  tip: string;
  value: string;
  note: string;
  /** Better or worse than the match average. Null where there is no fair comparison. */
  tone: 'good' | 'bad' | null;
}

const short = (v: number | null, unit: string, digits = 0) => (v === null ? null : `${v.toFixed(digits)}${unit}`);

/** Lower is better for placement and time to damage. */
function tone(own: number | null, avg: number | null): Tile['tone'] {
  if (own === null || avg === null || own === avg) return null;
  return own < avg ? 'good' : 'bad';
}

const REANALYSING_POLL_MS = 1500;

@Component({
  selector: 'app-aim-tab',
  imports: [AimTableComponent, DecimalPipe],
  templateUrl: './aim-tab.component.html',
  host: { class: 'block' },
})
export class AimTabComponent {
  private api = inject(ApiService);
  demoId = input.required<string>();
  viewed = input.required<ViewedPlayer>();
  private subject = computed(() => this.viewed().steamId);
  match = input<MatchOverview | null>(null);

  private response = resource({
    params: () => ({ id: this.demoId(), sid: this.subject() }),
    loader: ({ params }) => this.api.aim(params.id, params.sid),
  });
  data = computed(() => (this.response.hasValue() ? this.response.value() : null));
  error = computed(() => (this.response.error() ? 'Could not load aim stats.' : null));
  /** Only before the first answer: a reload keeps what is on screen. */
  loading = computed(() => this.response.isLoading() && !this.response.hasValue());

  classRows = computed<AimRow[]>(() => classRows(this.data()?.viewed?.byClass ?? {}));

  tiles = computed<Tile[]>(() => {
    const o = this.data()?.viewed?.overall;
    if (!o) return [];
    const avg: AimMetrics | null = this.data()?.match ?? null;
    const dash = (v: string | null) => v ?? '–';
    const vs = (v: string | null, fallback: string) => (v ? `match avg ${v}` : fallback);
    const mapData = this.data()?.mapData ?? true;
    // Sight-based values need map geometry; without it they read "–" with a note.
    const sight = (tile: Tile): Tile =>
      mapData ? tile : { ...tile, value: '–', note: NO_MAP_DATA_NOTE, tone: null };
    return [
      sight({
        label: 'Crosshair placement',
        tip: PLACEMENT_TIP,
        value: dash(short(o.placement.deg, '°', 1)),
        note: vs(short(avg?.placement.deg ?? null, '°', 1), `${o.placement.n} duels`),
        tone: tone(o.placement.deg, avg?.placement.deg ?? null),
      }),
      sight({
        label: 'Time to damage',
        tip: TTD_TIP,
        value: dash(short(o.ttd.ms, ' ms')),
        note: vs(short(avg?.ttd.ms ?? null, ' ms'), `${o.ttd.n} duels`),
        tone: tone(o.ttd.ms, avg?.ttd.ms ?? null),
      }),
      sight({
        label: 'Accuracy (enemy spotted)',
        tip: ACCURACY_TIP,
        value: dash(short(o.accuracy.pct, '%')),
        note: `${o.accuracy.hits} of ${o.accuracy.shots} shots`,
        tone: null,
      }),
      sight({
        label: 'Spray accuracy',
        tip: SPRAY_TIP,
        value: dash(short(o.sprayAccuracy.pct, '%')),
        note: `${o.sprayAccuracy.hits} of ${o.sprayAccuracy.shots} spray shots`,
        tone: null,
      }),
      {
        label: 'Headshot accuracy',
        tip: HEAD_TIP,
        value: dash(short(o.headAccuracy.pct, '%')),
        note: `${o.headAccuracy.head} of ${o.headAccuracy.hits} hits`,
        tone: null,
      },
      sight({
        label: 'Counter-strafing',
        tip: STRAFE_TIP,
        value: dash(short(o.counterStrafe.pct, '%')),
        note:
          o.counterStrafe.medianSpeed === null
            ? `${o.counterStrafe.n} shots`
            : `median ${Math.round(o.counterStrafe.medianSpeed)} u/s`,
        tone: null,
      }),
    ];
  });

  /** The viewed player's team: opening duels, traded deaths and time to damage. */
  duelRows = computed(() => {
    const m = this.match();
    const team = this.viewed().team;
    if (!m || !team) return [];
    const aim = new Map((this.data()?.players ?? []).map((p) => [p.steamId, p.aim]));
    return m.stats
      .filter((p) => p.team === team)
      .map((p) => ({
        name: p.name,
        me: p.steamId === this.subject(),
        won: p.openingKills,
        lost: p.openingDeaths,
        traded: p.tradedDeathPct,
        ttd: aim.get(p.steamId)?.ttd.ms ?? null,
      }));
  });

  /** Rounds by the team's average buy, and how many of them it won. */
  economyRows = computed(() => {
    const m = this.match();
    const team = this.viewed().team;
    if (!m || !team) return [];
    const kinds = [
      { name: 'Full buy', rounds: 0, won: 0 },
      { name: 'Force buy', rounds: 0, won: 0 },
      { name: 'Eco', rounds: 0, won: 0 },
    ];
    for (const r of m.rounds) {
      const mates = r.players.filter((p) => m.players.find((x) => x.steamId === p.steamId)?.team === team);
      if (!mates.length) continue;
      const avg = mates.reduce((n, p) => n + p.equipValue, 0) / mates.length;
      const k = kinds[avg >= m.rules.fullBuyMin ? 0 : avg >= m.rules.forceBuyMin ? 1 : 2];
      k.rounds++;
      if (r.winnerTeam === team) k.won++;
    }
    return kinds.filter((k) => k.rounds).map((k) => ({ ...k, pct: Math.round((k.won / k.rounds) * 100) }));
  });

  constructor() {
    // Ask again while the demo is being parsed for its aim stats.
    effect((onCleanup) => {
      if (this.data()?.status !== 'reanalysing') return;
      const timer = setTimeout(() => this.response.reload(), REANALYSING_POLL_MS);
      onCleanup(() => clearTimeout(timer));
    });
  }
}
