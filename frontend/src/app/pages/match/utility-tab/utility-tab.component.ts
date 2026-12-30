import { Component, computed, input } from '@angular/core';
import { MatchOverview } from '../../../core/types';
import { matchTiles, UTILITY_COLUMNS } from '../../../shared/utility-stats';
import { LandingSource } from '../../../shared/utility-map/landings';
import { UtilityMapComponent } from '../../../shared/utility-map/utility-map.component';
import { ViewedPlayer } from '../../../shared/viewed-player';
import { PlayerColumn, TeamTablesComponent } from '../team-tables/team-tables.component';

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

  private own = computed(() =>
    this.match().stats.find((p) => p.steamId === this.viewed().steamId),
  );

  /** This match's landings of the viewed player, for the radar. */
  landings = computed((): LandingSource => {
    const { map, radar } = this.match();
    return {
      demos: [{ map, landings: this.own()?.landings ?? [] }],
      radars: { [map]: radar ?? null },
    };
  });

  tiles = computed(() => {
    const own = this.own();
    return own ? matchTiles(own.utility) : [];
  });

  /** Most enemies flashed on top. */
  players = computed(() =>
    [...this.match().stats].sort((a, b) => b.utility.enemiesFlashed - a.utility.enemiesFlashed),
  );
}
