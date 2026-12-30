import { Component, computed, input } from '@angular/core';
import { MatchOverview } from '../../../core/types';
import { matchTiles, UTILITY_COLUMNS } from '../../../shared/utility-stats';
import { ViewedPlayer } from '../../../shared/viewed-player';
import { PlayerColumn, TeamTablesComponent } from '../team-tables/team-tables.component';
import { UtilityMapComponent } from '../utility-map/utility-map.component';

/** What the viewed player's grenades did, and everyone else's for comparison. */
@Component({
  selector: 'app-utility-tab',
  imports: [TeamTablesComponent, UtilityMapComponent],
  templateUrl: './utility-tab.component.html',
  host: { class: 'block' },
})
export class UtilityTabComponent {
  viewed = input.required<ViewedPlayer>();
  match = input.required<MatchOverview>();

  protected columns: PlayerColumn[] = UTILITY_COLUMNS.map((c) => ({
    label: c.label,
    cell: (p) => c.cell(p.utility),
  }));

  protected own = computed(() =>
    this.match().stats.find((p) => p.steamId === this.viewed().steamId),
  );

  tiles = computed(() => {
    const own = this.own();
    return own ? matchTiles(own.utility) : [];
  });

  /** Most enemies flashed on top. */
  players = computed(() =>
    [...this.match().stats].sort((a, b) => b.utility.enemiesFlashed - a.utility.enemiesFlashed),
  );
}
