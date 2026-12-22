import { Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../api.service';
import { InsightsResponse } from '../../types';

@Component({
  selector: 'app-leaks',
  imports: [RouterLink],
  templateUrl: './leaks.component.html',
})
export class LeaksComponent {
  protected api = inject(ApiService);
  protected data = signal<InsightsResponse | null>(null);
  protected failed = signal(false);

  private total = computed(() => this.data()?.summary.totalDeaths ?? 0);
  protected places = computed(() => {
    const s = this.data()?.summary;
    const max = Math.max(1, ...(s?.byPlace.map((p) => p.deaths) ?? [1]));
    return (s?.byPlace ?? []).filter((p) => p.place).slice(0, 8).map((p) => ({ ...p, width: (p.deaths / max) * 100 }));
  });
  protected times = computed(() => {
    const t = this.total();
    return (this.data()?.summary.byTime ?? []).map((b) => ({
      bucket: b.bucket,
      deaths: b.deaths,
      pct: t ? Math.round((b.deaths / t) * 100) : 0,
    }));
  });

  constructor() {
    effect(() => {
      const sid = this.api.me();
      if (sid)
        this.api
          .insights(sid)
          .then((d) => this.data.set(d))
          .catch(() => this.failed.set(true));
    });
  }
}
