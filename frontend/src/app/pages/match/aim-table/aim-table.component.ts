import { Component, input } from '@angular/core';
import { AimMetrics } from '../../../core/types';
import { AIM_STATS, aimCell } from '../../../shared/aim-stats';

export interface AimRow {
  label: string;
  metrics: AimMetrics;
}

/** One row per entry, with the six aim stats as columns. */
@Component({
  selector: 'app-aim-table',
  templateUrl: './aim-table.component.html',
  host: { class: 'block overflow-x-auto' },
})
export class AimTableComponent {
  rows = input.required<AimRow[]>();
  firstCol = input.required<string>();

  protected stats = AIM_STATS;
  protected cell = aimCell;
}
