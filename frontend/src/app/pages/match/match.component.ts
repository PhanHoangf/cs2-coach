import { Component, computed, effect, inject, input, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../api.service';
import { DeathTag, DeathsResponse, MatchOverview, PlayerStats, Round } from '../../types';
import { verdict } from '../../verdict';
import { DeathsTabComponent } from '../../components/deaths-tab/deaths-tab.component';
import { CoachTabComponent } from '../../components/coach-tab/coach-tab.component';
import { AimTabComponent } from '../../components/aim-tab/aim-tab.component';

type Tab = 'overview' | 'deaths' | 'aim' | 'coach';

/** Equipment value at the start of a round, in dollars. */
const FORCE_BUY = 1500;
const FULL_BUY = 4000;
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

  meInMatch = computed(() => !!this.data()?.players.some((p) => p.steamId === this.api.me()));
  /** Whose point of view the page shows. */
  subject = computed(() => (this.meInMatch() ? this.api.me() : this.viewAs()));
  viewAsName = computed(() => this.data()?.players.find((p) => p.steamId === this.viewAs())?.name ?? '');
  /** The viewed player's name in texts, or null when the page is about the signed-in user ("you"). */
  viewedName = computed(() => (this.meInMatch() ? null : this.viewAsName() || 'this player'));
  meTeam = computed(() => this.data()?.players.find((p) => p.steamId === this.subject())?.team ?? null);
  otherTeam = computed(() => (this.meTeam() === 'A' ? 'B' : 'A'));
  myScore = computed(() => this.finalScore(this.meTeam()));
  theirScore = computed(() => this.finalScore(this.otherTeam()));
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
    const cls = v >= FULL_BUY ? 'full buy' : v >= FORCE_BUY ? 'force buy' : 'eco';
    return { value: v, cls, pct: Math.min(100, Math.round((v / MAX_BUY) * 100)) };
  }

  mySide(round: number) {
    return this.data()?.rounds[round - 1]?.players.find((p) => p.steamId === this.subject())?.side ?? null;
  }

  prettyMap(m: string) {
    return m.replace(/^de_/, '').replace(/^\w/, (c) => c.toUpperCase());
  }

  private finalScore(team: 'A' | 'B' | null) {
    const last = this.data()?.rounds.at(-1);
    if (!last || !team) return 0;
    return team === 'A' ? last.scoreA : last.scoreB;
  }
}
