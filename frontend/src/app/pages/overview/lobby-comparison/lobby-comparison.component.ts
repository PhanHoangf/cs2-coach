import { Component, computed, input } from '@angular/core';
import { InsightsResponse } from '../../../core/types';
import { lobbyRows } from './lobby-stats';

/** The player's stats next to the average of the other players in the same matches. */
@Component({
  selector: 'app-lobby-comparison',
  templateUrl: './lobby-comparison.component.html',
  host: { class: 'block' },
})
export class LobbyComparisonComponent {
  insights = input.required<InsightsResponse>();

  groups = computed(() => {
    const { play, aim } = lobbyRows(this.insights());
    return [
      { name: 'Play', rows: play },
      { name: 'Aim', rows: aim },
    ].filter((g) => g.rows.length);
  });
}
