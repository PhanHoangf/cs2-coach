import { Component, computed, input, signal } from '@angular/core';
import { UtilityType } from '../../core/types';
import { ChipGroupComponent } from '../chip-group/chip-group.component';
import { prettyMap } from '../map-format';
import { SpotChoice, spotFilters } from '../map-spots';
import { RadarCanvasComponent } from '../radar-canvas/radar-canvas.component';
import { GRENADES, LandingSource, utilityMap } from './landings';

/** Where the player's grenades went off on one map's radar, filtered by side, type and level. */
@Component({
  selector: 'app-utility-map',
  imports: [ChipGroupComponent, RadarCanvasComponent],
  templateUrl: './utility-map.component.html',
  host: { class: 'block' },
})
export class UtilityMapComponent {
  source = input.required<LandingSource>();
  /** Whose grenades these are, as in "your" or "Bob's". */
  whose = input('your');

  protected grenades = GRENADES;
  private asked = signal<SpotChoice<UtilityType>>({
    map: null,
    side: null,
    kind: null,
    level: null,
  });
  protected view = computed(() => utilityMap(this.source(), this.asked()));

  protected filters = computed(() => {
    const v = this.view();
    const types = {
      name: 'Grenade',
      all: 'All grenades',
      label: (k: { kind: UtilityType; count: number }) => `${GRENADES[k.kind].label} ${k.count}`,
    };
    const rows = v ? spotFilters(v, types, (choice) => this.asked.set(choice)) : [];
    // One map leaves nothing to pick.
    return rows.filter((row) => row.name !== 'Map' || v!.maps.length > 1);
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
    const { map, side, kind, level } = v.choice;
    const picture = `${prettyMap(map)} radar${level ? `, ${level} level,` : ''}`;
    const filters = `${side ? `${side} side` : 'both sides'}, ${kind ? GRENADES[kind].label : 'all grenades'}`;
    return `${picture} with ${v.spots.length} ${v.spots.length === 1 ? 'landing' : 'landings'} marked (${filters})`;
  });
}
