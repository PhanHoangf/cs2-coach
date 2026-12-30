import { Component, computed, input, signal } from '@angular/core';
import { InsightsResponse, Side } from '../../../core/types';
import { prettyMap } from '../../../shared/map-format';
import { calloutReport } from './callouts';

/** Kills and deaths per place, one card per map, for both sides or one. */
@Component({
  selector: 'app-callout-report',
  templateUrl: './callout-report.component.html',
  host: { class: 'block' },
})
export class CalloutReportComponent {
  demos = input.required<InsightsResponse['demos']>();

  protected side = signal<Side | null>(null);
  protected sides: { label: string; value: Side | null }[] = [
    { label: 'All', value: null },
    { label: 'T', value: 'T' },
    { label: 'CT', value: 'CT' },
  ];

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
