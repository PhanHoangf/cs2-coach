import { Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../api.service';
import { DeathTag, InsightsResponse, TAG_HELP, TAG_LABELS } from '../../types';
import { verdict } from '../../verdict';

@Component({
  selector: 'app-insights',
  imports: [RouterLink],
  templateUrl: './insights.component.html',
  styleUrl: './insights.component.scss',
})
export class InsightsComponent {
  protected api = inject(ApiService);
  data = signal<InsightsResponse | null>(null);
  labels = TAG_LABELS;
  help = TAG_HELP;

  tagRows = computed(() => {
    const s = this.data()?.summary;
    if (!s || !s.totalDeaths) return [];
    return (Object.keys(s.tagCounts) as DeathTag[])
      .map((tag) => ({ tag, pct: Math.round((s.tagCounts[tag] / s.totalDeaths) * 100) }))
      .sort((a, b) => b.pct - a.pct);
  });
  verdict = computed(() => {
    const s = this.data()?.summary;
    return s ? verdict(s) : null;
  });
  maxPlace = computed(() => Math.max(1, ...(this.data()?.summary.byPlace.map((p) => p.deaths) ?? [1])));

  constructor() {
    effect(() => {
      const sid = this.api.me();
      if (sid) this.api.insights(sid).then((d) => this.data.set(d)).catch(() => {});
    });
  }
}
