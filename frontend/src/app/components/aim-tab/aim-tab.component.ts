import { DecimalPipe } from '@angular/common';
import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { ApiService } from '../../api.service';
import { classRows } from '../../aim-format';
import { AimMetrics, AimResponse, MatchOverview } from '../../types';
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

/** Lower is better for placement, first hit and time to kill. */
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
    return [
      {
        label: 'Placement',
        tip: "Angle the player's aim moved between first spotting the enemy and the first hit. Lower is better. Approximate: based on the demo's spotted flag; duels where it turned on too late are left out.",
        value: dash(short(o.placement.deg, '°', 1)),
        note: vs(short(avg?.placement.deg ?? null, '°', 1), `${o.placement.n} duels`),
        tone: tone(o.placement.deg, avg?.placement.deg ?? null),
      },
      {
        label: 'First hit',
        tip: "Time from the first shot of the player's opening burst to the first hit on that enemy. Not reaction time.",
        value: dash(short(o.firstHit.ms, ' ms')),
        note: vs(short(avg?.firstHit.ms ?? null, ' ms'), `${o.firstHit.n} duels`),
        tone: tone(o.firstHit.ms, avg?.firstHit.ms ?? null),
      },
      {
        label: 'Time to kill',
        tip: 'Time from the first hit on an enemy to the kill.',
        value: dash(short(o.ttk.ms, ' ms')),
        note: vs(short(avg?.ttk.ms ?? null, ' ms'), `${o.ttk.n} kills`),
        tone: tone(o.ttk.ms, avg?.ttk.ms ?? null),
      },
      {
        label: 'Accuracy',
        tip: 'Share of shots that hit an enemy.',
        value: dash(short(o.accuracy.pct, '%')),
        note: `${o.accuracy.hits} of ${o.accuracy.shots} shots`,
        tone: null,
      },
      {
        label: 'Counter-strafe',
        tip: 'Share of shots fired while nearly standing still.',
        value: dash(short(o.counterStrafe.pct, '%')),
        note: o.counterStrafe.medianSpeed === null ? `${o.counterStrafe.n} shots` : `median ${Math.round(o.counterStrafe.medianSpeed)} u/s`,
        tone: null,
      },
    ];
  });

  private team = computed(() => this.match()?.players.find((p) => p.steamId === this.subject())?.team ?? null);

  /** The viewed player's team: opening duels, traded deaths and first hit. */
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
        firstHit: aim.get(p.steamId)?.firstHit.ms ?? null,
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
