import { Component, computed, input, signal } from '@angular/core';
import { RadarView, UtilityLanding, UtilityType } from '../../../core/types';
import { ChipGroupComponent } from '../../../shared/chip-group/chip-group.component';
import { prettyMap } from '../../../shared/map-format';
import { SpotChoice, spotFilters } from '../map-spots';
import { RadarCanvasComponent } from '../radar-canvas/radar-canvas.component';
import { GRENADES, utilityMap } from './landings';

/** Where the viewed player's grenades went off on the match's radar, filtered by side, type and level. */
@Component({
  selector: 'app-utility-map',
  imports: [ChipGroupComponent, RadarCanvasComponent],
  templateUrl: './utility-map.component.html',
  host: { class: 'block' },
})
export class UtilityMapComponent {
  map = input.required<string>();
  radar = input.required<RadarView | null>();
  landings = input.required<UtilityLanding[]>();
  /** Whose grenades these are, as in "your" or "Bob's". */
  whose = input.required<string>();

  protected grenades = GRENADES;
  private asked = signal<SpotChoice<UtilityType>>({ side: null, kind: null, level: null });
  protected view = computed(() => utilityMap(this.landings(), this.radar(), this.asked()));

  protected filters = computed(() => {
    const v = this.view();
    const words = {
      count: String,
      kind: {
        name: 'Grenade',
        all: 'All grenades',
        label: (type: UtilityType) => GRENADES[type].label,
      },
    };
    return v ? spotFilters(v, words, (choice) => this.asked.set(choice)) : [];
  });

  protected dots = computed(() => {
    const tokens = getComputedStyle(document.documentElement);
    return (this.view()?.spots ?? []).map(({ x, y, type }) => ({
      x,
      y,
      colour: tokens.getPropertyValue(GRENADES[type].token),
    }));
  });

  /** What the picture shows, for a screen reader. */
  protected radarLabel = computed(() => {
    const v = this.view();
    if (!v) return '';
    const { side, kind, level } = v.choice;
    const picture = `${prettyMap(this.map())} radar${level ? `, ${level} level,` : ''}`;
    const filters = `${side ? `${side} side` : 'both sides'}, ${kind ? GRENADES[kind].label : 'all grenades'}`;
    return `${picture} with ${v.spots.length} ${v.spots.length === 1 ? 'landing' : 'landings'} marked (${filters})`;
  });
}
