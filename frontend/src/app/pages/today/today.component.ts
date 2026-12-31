import { DatePipe } from '@angular/common';
import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { damagePerRound, injectInsights, newestFirst } from '../../shared/insights';
import { prettyMap } from '../../shared/map-format';
import { TAG_LABELS, tagHelp } from '../../shared/death-tags';
import { verdict } from '../../shared/verdict';
import { MapBriefingComponent } from './map-briefing/map-briefing.component';
import { PracticeGoalComponent } from './practice-goal/practice-goal.component';

@Component({
  selector: 'app-today',
  imports: [RouterLink, DatePipe, MapBriefingComponent, PracticeGoalComponent],
  templateUrl: './today.component.html',
})
export class TodayComponent {
  private insights = injectInsights();
  protected data = this.insights.data;
  protected failed = this.insights.failed;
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
    newestFirst(this.data()?.demos ?? [])
      .slice(0, 5)
      .map((m) => ({
        id: m.id,
        map: prettyMap(m.map),
        date: m.playedAt,
        kd: `${m.kills} / ${m.deaths}`,
        adr: Math.round(damagePerRound(m)),
      })),
  );
}
