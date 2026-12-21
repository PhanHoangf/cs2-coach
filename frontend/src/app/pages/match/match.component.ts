import { Component, computed, inject, input, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../api.service';
import { MatchOverview, PlayerStats } from '../../types';
import { DeathsTabComponent } from '../../components/deaths-tab/deaths-tab.component';
import { CoachTabComponent } from '../../components/coach-tab/coach-tab.component';

type Tab = 'overview' | 'deaths' | 'coach';

@Component({
  selector: 'app-match',
  imports: [RouterLink, DeathsTabComponent, CoachTabComponent],
  templateUrl: './match.component.html',
  styleUrl: './match.component.scss',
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
