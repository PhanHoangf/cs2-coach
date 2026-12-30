import { Component, computed, input, signal } from '@angular/core';
import { InsightsResponse, Side } from '../../../core/types';
import { calloutReport } from '../../../shared/callouts';
import { Chip, ChipGroupComponent } from '../../../shared/chip-group/chip-group.component';
import { prettyMap } from '../../../shared/map-format';

/** Kills and deaths per place, one card per map, for both sides or one. */
@Component({
  selector: 'app-callout-report',
  imports: [ChipGroupComponent],
  templateUrl: './callout-report.component.html',
  host: { class: 'block' },
})
export class CalloutReportComponent {
  demos = input.required<InsightsResponse['demos']>();

  protected side = signal<Side | null>(null);
  protected sides = computed((): Chip[] =>
    ([null, 'T', 'CT'] as const).map((side) => ({
      label: side ?? 'All',
      selected: this.side() === side,
      choose: () => this.side.set(side),
    })),
  );

  protected maps = computed(() =>
    calloutReport(this.demos(), this.side()).map((m) => {
      const most = m.places[0]?.deaths ?? 0;
      return {
        ...m,
        name: prettyMap(m.map),
        places: m.places.map((p, i) => ({
          ...p,
          pct: Math.round(p.share * 100),
          width: most ? (p.deaths / most) * 100 : 0,
          top: i === 0,
        })),
      };
    }),
  );
}
