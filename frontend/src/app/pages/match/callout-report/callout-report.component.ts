import { Component, computed, input, signal } from '@angular/core';
import { PlaceStats, Side } from '../../../core/types';
import { placeTotals } from '../../../shared/callouts';
import { Chip, ChipGroupComponent } from '../../../shared/chip-group/chip-group.component';
import { ViewedPlayer } from '../../../shared/viewed-player';

/** The viewed player's kills and deaths per place in this match, for both sides or one. */
@Component({
  selector: 'app-callout-report',
  imports: [ChipGroupComponent],
  templateUrl: './callout-report.component.html',
  host: { class: 'block' },
})
export class CalloutReportComponent {
  viewed = input.required<ViewedPlayer>();
  places = input.required<PlaceStats[]>();

  protected side = signal<Side | null>(null);
  protected sides = computed((): Chip[] =>
    ([null, 'T', 'CT'] as const).map((side) => ({
      label: side ?? 'All',
      selected: this.side() === side,
      choose: () => this.side.set(side),
    })),
  );

  /** Null without a kill or death on the picked side. */
  protected rows = computed(() => {
    const totals = placeTotals(this.places(), this.side());
    const most = totals?.places[0]?.deaths ?? 0;
    return (
      totals &&
      totals.places.map((p, i) => ({
        ...p,
        pct: Math.round(p.share * 100),
        width: most ? (p.deaths / most) * 100 : 0,
        top: i === 0,
      }))
    );
  });
}
