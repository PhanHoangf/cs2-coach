import { Component, computed, input } from '@angular/core';
import { MatchOverview } from '../../../core/types';
import { matchTiles, UTILITY_COLUMNS } from '../../../shared/utility-stats';
import { ViewedPlayer } from '../../../shared/viewed-player';

/** What the viewed player's grenades did, and everyone else's for comparison. */
@Component({
  selector: 'app-utility-tab',
  templateUrl: './utility-tab.component.html',
  host: { class: 'block' },
})
export class UtilityTabComponent {
  viewed = input.required<ViewedPlayer>();
  match = input.required<MatchOverview>();

  protected columns = UTILITY_COLUMNS;

  tiles = computed(() => {
    const own = this.match().stats.find((p) => p.steamId === this.viewed().steamId);
    return own ? matchTiles(own.utility) : [];
  });

  /** The viewed player's team first, most enemies flashed on top. */
  teams = computed(() => {
    const who = this.viewed();
    const players = [...this.match().stats].sort(
      (a, b) => b.utility.enemiesFlashed - a.utility.enemiesFlashed,
    );
    return [
      { title: `${who.Possessive} team`, players: players.filter((p) => p.team === who.team) },
      { title: 'Enemy team', players: players.filter((p) => p.team !== who.team) },
    ];
  });
}
