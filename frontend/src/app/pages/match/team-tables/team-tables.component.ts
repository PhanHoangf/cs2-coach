import { Component, computed, input } from '@angular/core';
import { PlayerStats } from '../../../core/types';
import { ViewedPlayer } from '../../../shared/viewed-player';

/** One stat of a player in one match, as a table column. */
export interface PlayerColumn {
  label: string;
  cell: (p: PlayerStats) => string;
}

/** Everyone in the match in two team tables, the viewed player's team first and their row marked. */
@Component({
  selector: 'app-team-tables',
  templateUrl: './team-tables.component.html',
  host: { class: 'block overflow-x-auto' },
})
export class TeamTablesComponent {
  viewed = input.required<ViewedPlayer>();
  /** In the order the rows are shown in. */
  players = input.required<PlayerStats[]>();
  columns = input.required<PlayerColumn[]>();

  protected teams = computed(() => {
    const who = this.viewed();
    const players = this.players();
    return [
      { title: `${who.Possessive} team`, players: players.filter((p) => p.team === who.team) },
      { title: 'Enemy team', players: players.filter((p) => p.team !== who.team) },
    ];
  });
}
