import { Component, computed, input, signal } from '@angular/core';
import { InsightsResponse } from '../../../core/types';
import { Chip, ChipGroupComponent } from '../../../shared/chip-group/chip-group.component';
import { TAG_LABELS, tagHelp } from '../../../shared/death-tags';
import { prettyMap } from '../../../shared/map-format';
import { mapBriefing } from './briefing';

/** What to read before queuing a map the player has played. */
@Component({
  selector: 'app-map-briefing',
  imports: [ChipGroupComponent],
  templateUrl: './map-briefing.component.html',
  host: { class: 'block' },
})
export class MapBriefingComponent {
  insights = input.required<InsightsResponse>();

  private asked = signal<string | null>(null);
  protected briefing = computed(() => mapBriefing(this.insights().demos, this.asked()));
  protected maps = computed((): Chip[] => {
    const b = this.briefing();
    return (b?.maps ?? []).map((map) => ({
      label: prettyMap(map),
      selected: b?.map === map,
      choose: () => this.asked.set(map),
    }));
  });

  protected side = computed(() => {
    const b = this.briefing();
    if (!b) return null;
    const { T, CT } = b.sides;
    if (T.pct === null || CT.pct === null) return { value: '–', sub: 'Not played on both sides' };
    return {
      value: b.weaker ?? 'Even',
      sub: `T ${T.pct}% of ${T.played} rounds, CT ${CT.pct}% of ${CT.played}`,
    };
  });

  protected mistake = computed(() => {
    const found = this.briefing()?.mistake;
    if (!found) return null;
    return {
      label: TAG_LABELS[found.tag],
      headline: found.headline,
      help: tagHelp(this.insights().rules)[found.tag],
    };
  });
}
