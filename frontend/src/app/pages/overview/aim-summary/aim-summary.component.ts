import { Component, computed, input } from '@angular/core';
import { AimMetrics } from '../../../core/types';
import { AIM_STATS, aimText, medianSpeed } from '../../../shared/aim-stats';

/** Six aim readouts for a pooled set of samples. Neutral copy, no colouring. */
@Component({
  selector: 'app-aim-summary',
  templateUrl: './aim-summary.component.html',
  host: { class: 'block' },
})
export class AimSummaryComponent {
  metrics = input.required<AimMetrics>();

  rows = computed(() => {
    const m = this.metrics();
    return AIM_STATS.map((stat) => {
      const v = stat.value(m);
      const speed = medianSpeed(stat, m);
      const note =
        v === null ? 'not enough data' : [speed, stat.samples(m)].filter((x) => x).join(', ');
      return { name: stat.name, help: stat.help, value: aimText(stat, v), note };
    });
  });
}
