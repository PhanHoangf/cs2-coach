import { DatePipe } from '@angular/common';
import { Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { InsightsResponse } from '../../core/types';
import { TAG_LABELS, tagHelp } from '../../shared/death-tags';
import { verdict } from '../../shared/verdict';

const prettyMap = (m: string) => m.replace(/^de_/, '').replace(/^\w/, (c) => c.toUpperCase());

@Component({
  selector: 'app-today',
  imports: [RouterLink, DatePipe],
  templateUrl: './today.component.html',
})
export class TodayComponent {
  protected api = inject(ApiService);
  protected data = signal<InsightsResponse | null>(null);
  protected failed = signal(false);
  protected labels = TAG_LABELS;
  protected help = computed(() => {
    const rules = this.data()?.rules;
    return rules ? tagHelp(rules) : null;
  });
  protected today = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });

  protected focus = computed(() => {
    const s = this.data()?.summary;
    return s ? verdict(s) : null;
  });
  protected focusShare = computed(() => {
    const f = this.focus();
    const total = this.data()?.summary.totalDeaths;
    return f && total ? Math.round((f.count / total) * 100) : 0;
  });
  protected recent = computed(() =>
    [...(this.data()?.demos ?? [])]
      .sort((a, b) => b.playedAt.localeCompare(a.playedAt))
      .slice(0, 5)
      .map((m) => ({
        id: m.id,
        map: prettyMap(m.map),
        date: m.playedAt,
        kd: `${m.kills} / ${m.deaths}`,
        adr: Math.round(m.adr),
      })),
  );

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
