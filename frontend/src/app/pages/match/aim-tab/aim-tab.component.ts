import { ViewedPlayer } from '../../../shared/viewed-player';
import { DecimalPipe } from '@angular/common';
import { Component, computed, effect, inject, input, resource } from '@angular/core';
import { ApiService } from '../../../core/api.service';
import {
  AIM_STATS,
  aimText,
  classRows,
  medianSpeed,
  NO_MAP_DATA_NOTE,
} from '../../../shared/aim-stats';
import { AimMetrics, AimResponse, MatchOverview } from '../../../core/types';
import { AimRow, AimTableComponent } from '../aim-table/aim-table.component';

/** Same buy sizes as the Overview round strip. */

interface Tile {
  label: string;
  help: string;
  value: string;
  note: string;
  /** Better or worse than the match average. Null where there is no fair comparison. */
  tone: 'good' | 'bad' | null;
}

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
    const mapData = this.data()?.mapData ?? true;
    return AIM_STATS.map((stat) => {
      const tile = { label: stat.name, help: stat.help };
      // Sight-based values need map geometry; without it they read "–" with a note.
      if (stat.needsMap && !mapData) {
        return { ...tile, value: '–', note: NO_MAP_DATA_NOTE, tone: null };
      }
      const own = stat.value(o);
      // Placement and time to damage are read against the match average, where lower is better.
      const compared = stat.unit !== '%';
      const match = compared && avg ? stat.value(avg) : null;
      return {
        ...tile,
        value: aimText(stat, own),
        note:
          match !== null
            ? `match avg ${aimText(stat, match)}`
            : (medianSpeed(stat, o) ?? stat.samples(o, 'of')),
        tone: tone(own, match),
      };
    });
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
