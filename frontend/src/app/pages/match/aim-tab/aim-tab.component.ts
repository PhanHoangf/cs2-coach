import { DecimalPipe } from '@angular/common';
import { Component, computed, effect, inject, input, signal } from '@angular/core';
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
const FORCE_BUY = 1500;
const FULL_BUY = 4000;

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

@Component({
  selector: 'app-aim-tab',
  imports: [AimTableComponent, DecimalPipe],
  templateUrl: './aim-tab.component.html',
  host: { class: 'block' },
})
export class AimTabComponent {
  private api = inject(ApiService);
  demoId = input.required<string>();
  subject = input.required<string>();
  /** The viewed player's name, or null when the page is about the signed-in user. */
  viewedName = input<string | null>(null);
  match = input<MatchOverview | null>(null);

  data = signal<AimResponse | null>(null);
  error = signal<string | null>(null);
  loading = signal(true);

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

  private team = computed(() => this.match()?.players.find((p) => p.steamId === this.subject())?.team ?? null);

  /** The viewed player's team: opening duels, traded deaths and time to damage. */
  duelRows = computed(() => {
    const m = this.match();
    const team = this.team();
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
    const team = this.team();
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
      const k = kinds[avg >= FULL_BUY ? 0 : avg >= FORCE_BUY ? 1 : 2];
      k.rounds++;
      if (r.winnerTeam === team) k.won++;
    }
    return kinds.filter((k) => k.rounds).map((k) => ({ ...k, pct: Math.round((k.won / k.rounds) * 100) }));
  });

  possessive = computed(() => (this.viewedName() ? `${this.viewedName()}'s` : 'Your'));

  constructor() {
    effect(() => {
      const id = this.demoId();
      const sid = this.subject();
      this.data.set(null);
      this.error.set(null);
      this.loading.set(true);
      this.api
        .aim(id, sid)
        .then((d) => {
          if (this.subject() !== sid) return;
          this.data.set(d);
          this.loading.set(false);
        })
        .catch(() => {
          if (this.subject() !== sid) return;
          this.error.set('Could not load aim stats.');
          this.loading.set(false);
        });
    });
  }
}
