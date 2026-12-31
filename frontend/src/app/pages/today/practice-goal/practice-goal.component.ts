import { DatePipe } from '@angular/common';
import { Component, computed, inject, input, linkedSignal, resource, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../../core/api.service';
import { DeathTag, GoalResponse, InsightsResponse } from '../../../core/types';
import { TAG_LABELS } from '../../../shared/death-tags';
import { prettyMap } from '../../../shared/map-format';
import {
  MIN_GOAL_MATCHES,
  currentShare,
  goalProgress,
  suggestedTarget,
} from '../../../shared/practice-goal';

/** One death pattern to see less often, followed match by match. */
@Component({
  selector: 'app-practice-goal',
  imports: [RouterLink, DatePipe],
  templateUrl: './practice-goal.component.html',
})
export class PracticeGoalComponent {
  private api = inject(ApiService);
  insights = input.required<InsightsResponse>();
  /** The tag a new goal starts on: the one Today asks the player to focus on. */
  suggested = input<DeathTag>();

  protected labels = TAG_LABELS;
  protected tags = Object.keys(TAG_LABELS) as DeathTag[];
  protected minMatches = MIN_GOAL_MATCHES;
  protected prettyMap = prettyMap;

  private saved = resource({
    params: () => this.api.me() ?? undefined,
    loader: () => this.api.goal(),
  });
  /** Undefined until the goal has loaded. */
  protected response = computed<GoalResponse | undefined>(() =>
    this.saved.hasValue() ? this.saved.value() : undefined,
  );
  protected loadFailed = computed(() => !!this.saved.error());
  protected saveFailed = signal(false);
  protected busy = signal(false);

  protected tag = linkedSignal(() => this.suggested() ?? 'untraded');
  protected now = computed(() => currentShare(this.insights().demos, this.tag()));
  protected target = linkedSignal(() => suggestedTarget(this.now().pct));
  protected validTarget = computed(() => {
    const t = this.target();
    return Number.isInteger(t) && t >= 0 && t <= 100;
  });

  protected progress = computed(() => {
    const goal = this.response()?.goal;
    return goal ? goalProgress(this.insights().demos, goal) : null;
  });

  protected start() {
    return this.save(() => this.api.setGoal(this.tag(), this.target()));
  }

  protected drop() {
    return this.save(() => this.api.dropGoal());
  }

  private async save(request: () => Promise<GoalResponse>) {
    this.busy.set(true);
    this.saveFailed.set(false);
    try {
      this.saved.set(await request());
    } catch {
      this.saveFailed.set(true);
    } finally {
      this.busy.set(false);
    }
  }
}
