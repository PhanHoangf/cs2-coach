import { Component, computed, input, output } from '@angular/core';
import { MatchOverview } from '../../../core/types';
import { matchTradeTiles, TEAM_PLAY_COLUMNS, tradeHelp } from '../../../shared/team-play-stats';
import { ViewedPlayer } from '../../../shared/viewed-player';
import { TeamTablesComponent } from '../team-tables/team-tables.component';

/** The viewed player's trades and clutches, and everyone else's for comparison. */
@Component({
  selector: 'app-team-play-tab',
  imports: [TeamTablesComponent],
  templateUrl: './team-play-tab.component.html',
  host: { class: 'block' },
})
export class TeamPlayTabComponent {
  viewed = input.required<ViewedPlayer>();
  match = input.required<MatchOverview>();
  /** Rounds the viewed player died in. Only these can be opened. */
  diedRounds = input.required<Set<number>>();
  openRound = output<number>();

  protected columns = TEAM_PLAY_COLUMNS;

  private own = computed(() => this.match().stats.find((p) => p.steamId === this.viewed().steamId));
  protected tiles = computed(() => {
    const own = this.own();
    return own ? matchTradeTiles(own.trades) : [];
  });
  protected clutches = computed(() => this.own()?.clutches ?? []);
  protected help = computed(() => tradeHelp(this.match().rules, this.viewed()));

  /** Most trade kills on top. */
  protected players = computed(() =>
    [...this.match().stats].sort((a, b) => b.trades.traded - a.trades.traded),
  );
}
