import { Component, computed, inject, input, resource, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { DeathTag, PlayerStats, Round } from '../../core/types';
import { teamScore, viewedPlayer } from '../../shared/viewed-player';
import { verdict } from '../../shared/verdict';
import { RoundReportComponent } from './round-report/round-report.component';
import { DeathsTabComponent } from './deaths-tab/deaths-tab.component';
import { CoachTabComponent } from './coach-tab/coach-tab.component';
import { HeatmapTabComponent } from './heatmap-tab/heatmap-tab.component';
import { ReplayTabComponent } from './replay-tab/replay-tab.component';
import { AimTabComponent } from './aim-tab/aim-tab.component';
import { UtilityTabComponent } from './utility-tab/utility-tab.component';
import { TeamPlayTabComponent } from './team-play-tab/team-play-tab.component';

type Tab = 'overview' | 'deaths' | 'heatmap' | 'replay' | 'aim' | 'utility' | 'team' | 'coach';

/** Equipment value that fills the buy bar under a round, in dollars. */
const MAX_BUY = 5500;

@Component({
  selector: 'app-match',
  imports: [
    RouterLink,
    RoundReportComponent,
    DeathsTabComponent,
    CoachTabComponent,
    HeatmapTabComponent,
    ReplayTabComponent,
    AimTabComponent,
    UtilityTabComponent,
    TeamPlayTabComponent,
  ],
  templateUrl: './match.component.html',
})
export class MatchComponent {
  protected api = inject(ApiService);
  id = input.required<string>();
  private overview = resource({
    params: () => this.id(),
    loader: ({ params }) => this.api.match(params),
  });
  data = computed(() => {
    const m = this.overview.hasValue() ? this.overview.value() : undefined;
    return m?.meta.status === 'ready' ? m : null;
  });
  error = computed(() => {
    if (this.overview.error()) return 'Could not load this demo.';
    const status = this.overview.hasValue() ? this.overview.value().meta.status : 'ready';
    return status === 'ready' ? null : `This demo is ${status}.`;
  });
  tab = signal<Tab>('overview');

  /** Player picked for a demo the signed-in account isn't in. Never saved. */
  viewAs = signal<string | null>(null);

  /** Null until there is someone to read the match for. */
  viewed = computed(() => {
    const m = this.data();
    return m ? viewedPlayer(m, this.api.me(), this.viewAs()) : null;
  });
  private subject = computed(() => this.viewed()?.steamId ?? null);
  protected own = computed(() => this.data()?.stats.find((p) => p.steamId === this.subject()));
  meTeam = computed(() => this.viewed()?.team ?? null);
  otherTeam = computed(() => (this.meTeam() === 'A' ? 'B' : 'A'));
  score = computed(() => {
    const last = this.data()?.rounds.at(-1);
    return last ? teamScore(last.scoreA, last.scoreB, this.meTeam()) : null;
  });
  diedIn = computed(
    () =>
      new Set(
        this.data()
          ?.kills.filter((k) => k.victim === this.subject())
          .map((k) => k.round) ?? [],
      ),
  );

  /** Loaded once per viewed player: the overview verdict and the Deaths tab both read it. */
  private analysis = resource({
    params: () => {
      const sid = this.subject();
      return sid ? { id: this.id(), sid } : undefined;
    },
    loader: ({ params }) => this.api.deaths(params.id, params.sid),
  });
  deaths = computed(() => (this.analysis.hasValue() ? this.analysis.value() : null));
  deathsError = computed(() => (this.analysis.error() ? 'Could not analyze deaths.' : null));
  verdict = computed(() => {
    const d = this.deaths();
    return d ? verdict(d.summary) : null;
  });
  /** Pattern the Deaths tab opens filtered to, set by the verdict's Review button. */
  focusTag = signal<DeathTag | null>(null);
  /** Round the Deaths tab opens on, set by clicking a round or a round link in the coach text. */
  focusRound = signal<number | null>(null);

  openTab(tab: Tab, focus: DeathTag | null = null, round: number | null = null) {
    this.focusTag.set(focus);
    this.focusRound.set(round);
    this.tab.set(tab);
  }

  playersOf(team: string): PlayerStats[] {
    return (this.data()?.stats ?? [])
      .filter((p) => p.team === team)
      .sort((a, b) => b.kills - a.kills);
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
    return (
      this.data()?.rounds[round - 1]?.players.find((p) => p.steamId === this.subject())?.side ??
      null
    );
  }

  prettyMap(m: string) {
    return m.replace(/^de_/, '').replace(/^\w/, (c) => c.toUpperCase());
  }
}
