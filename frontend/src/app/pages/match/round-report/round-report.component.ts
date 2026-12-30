import { Component, computed, input } from '@angular/core';
import { GameRules, RoundResult } from '../../../core/types';
import { buyHelp, roundReport } from './rounds';

/** How many of a match's rounds the viewed player's team won, by side, by buy and after a plant. */
@Component({
  selector: 'app-round-report',
  templateUrl: './round-report.component.html',
  host: { class: 'block' },
})
export class RoundReportComponent {
  rounds = input.required<RoundResult[]>();
  rules = input.required<GameRules>();
  /** Whose team these are, as in "your" or "Bob's". */
  whose = input.required<string>();

  protected report = computed(() => roundReport(this.rounds()));
  protected help = computed(() => buyHelp(this.rules(), this.whose()));
}
