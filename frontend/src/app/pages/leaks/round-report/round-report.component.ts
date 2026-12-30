import { Component, computed, input, signal } from '@angular/core';
import { InsightsResponse } from '../../../core/types';
import { Chip, ChipGroupComponent } from '../../../shared/chip-group/chip-group.component';
import { prettyMap } from '../../../shared/map-format';
import { buyHelp, roundReport } from './rounds';

/** How many rounds the player's team wins by side, by buy and after a plant, on one map or all. */
@Component({
  selector: 'app-round-report',
  imports: [ChipGroupComponent],
  templateUrl: './round-report.component.html',
  host: { class: 'block' },
})
export class RoundReportComponent {
  insights = input.required<InsightsResponse>();

  private asked = signal<string | null>(null);
  protected report = computed(() => roundReport(this.insights().demos, this.asked()));
  protected help = computed(() => buyHelp(this.insights().rules));
  protected maps = computed((): Chip[] => {
    const r = this.report();
    return [null, ...(r?.maps ?? [])].map((map) => ({
      label: map === null ? 'All maps' : prettyMap(map),
      selected: r?.map === map,
      choose: () => this.asked.set(map),
    }));
  });
}
