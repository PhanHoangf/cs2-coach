import { Component, computed, effect, inject, input, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { DeathTag, DeathsResponse, MatchOverview, PlayerStats, Round } from '../../core/types';
import { teamScore, viewedPlayer } from '../../shared/viewed-player';
import { verdict } from '../../shared/verdict';
import { DeathsTabComponent } from './deaths-tab/deaths-tab.component';
import { CoachTabComponent } from './coach-tab/coach-tab.component';
import { AimTabComponent } from './aim-tab/aim-tab.component';

type Tab = 'overview' | 'deaths' | 'aim' | 'coach';

/** Equipment value that fills the buy bar under a round, in dollars. */
const MAX_BUY = 5500;

@Component({
  selector: 'app-match',
  imports: [RouterLink, DeathsTabComponent, CoachTabComponent, AimTabComponent],
  templateUrl: './match.component.html',
})
export class MatchComponent implements OnInit {
  protected api = inject(ApiService);
  id = input.required<string>();
  data = signal<MatchOverview | null>(null);
  error = signal<string | null>(null);
  tab = signal<Tab>('overview');

  /** Player picked for a demo the signed-in account isn't in. Never saved. */
  viewAs = signal<string | null>(null);

  /** Null until there is someone to read the match for. */
  viewed = computed(() => {
    const m = this.data();
    return m ? viewedPlayer(m, this.api.me(), this.viewAs()) : null;
  });
  private subject = computed(() => this.viewed()?.steamId ?? null);
  meTeam = computed(() => this.viewed()?.team ?? null);
  otherTeam = computed(() => (this.meTeam() === 'A' ? 'B' : 'A'));
  score = computed(() => {
    const last = this.data()?.rounds.at(-1);
    return last ? teamScore(last.scoreA, last.scoreB, this.meTeam()) : null;
  });
  diedIn = computed(() => new Set(this.data()?.kills.filter((k) => k.victim === this.subject()).map((k) => k.round) ?? []));

  /** Loaded once per viewed player: the overview verdict and the Deaths tab both read it. */
  deaths = signal<DeathsResponse | null>(null);
  deathsError = signal<string | null>(null);
  verdict = computed(() => {
    const d = this.deaths();
    return d ? verdict(d.summary) : null;
  });
  /** Pattern the Deaths tab opens filtered to, set by the verdict's Review button. */
  focusTag = signal<DeathTag | null>(null);
  /** Round the Deaths tab opens on, set by clicking a round or a round link in the coach text. */
  focusRound = signal<number | null>(null);

  constructor() {
    effect(() => {
      const sid = this.subject();
      const id = this.id();
      this.deaths.set(null);
      this.deathsError.set(null);
      if (!sid) return;
      this.api
        .deaths(id, sid)
        .then((d) => this.subject() === sid && this.deaths.set(d))
        .catch(() => this.deathsError.set('Could not analyze deaths.'));
    });
  }

  openTab(tab: Tab, focus: DeathTag | null = null, round: number | null = null) {
    this.focusTag.set(focus);
    this.focusRound.set(round);
    this.tab.set(tab);
  }

  async ngOnInit() {
    try {
      const m = await this.api.match(this.id());
      if (m.meta.status !== 'ready') this.error.set(`This demo is ${m.meta.status}.`);
      else this.data.set(m);
    } catch {
      this.error.set('Could not load this demo.');
    }
  }

  playersOf(team: string): PlayerStats[] {
    return (this.data()?.stats ?? []).filter((p) => p.team === team).sort((a, b) => b.kills - a.kills);
  }

  openRound(round: number) {
    this.openTab('deaths', null, round);
  }

  /** Buy size of the viewed player at the start of a round. */
  buy(r: Round) {
    const v = r.players.find((p) => p.steamId === this.subject())?.equipValue ?? 0;
    const rules = this.data()!.rules;
    const cls = v >= rules.fullBuyMin ? 'full buy' : v >= rules.forceBuyMin ? 'force buy' : 'eco';
    return { value: v, cls, pct: Math.min(100, Math.round((v / MAX_BUY) * 100)) };
  }

  mySide(round: number) {
    return this.data()?.rounds[round - 1]?.players.find((p) => p.steamId === this.subject())?.side ?? null;
  }

  prettyMap(m: string) {
    return m.replace(/^de_/, '').replace(/^\w/, (c) => c.toUpperCase());
  }
}
