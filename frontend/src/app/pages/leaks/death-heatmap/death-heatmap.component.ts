import { Component, computed, input, signal } from '@angular/core';
import { DeathTag, InsightsResponse } from '../../../core/types';
import { ChipGroupComponent } from '../../../shared/chip-group/chip-group.component';
import { TAG_LABELS } from '../../../shared/death-tags';
import { prettyMap } from '../../../shared/map-format';
import { HeatRadarComponent } from '../heat-radar/heat-radar.component';
import { SpotChoice, spotFilters } from '../../../shared/map-spots';
import { deathHeatmap } from './death-spots';

/** Every death of the player on one map's radar, filtered by side, Death Tag and level. */
@Component({
  selector: 'app-death-heatmap',
  imports: [ChipGroupComponent, HeatRadarComponent],
  templateUrl: './death-heatmap.component.html',
  host: { class: 'block' },
})
export class DeathHeatmapComponent {
  insights = input.required<InsightsResponse>();

  private asked = signal<SpotChoice<DeathTag>>({ map: null, side: null, kind: null, level: null });
  protected view = computed(() => deathHeatmap(this.insights(), this.asked()));

  protected filters = computed(() => {
    const v = this.view();
    const tags = {
      name: 'Death tag',
      all: 'All deaths',
      label: (k: { kind: DeathTag }) => TAG_LABELS[k.kind],
    };
    return v ? spotFilters(v, tags, (choice) => this.asked.set(choice)) : [];
  });

  /** What the picture shows, for a screen reader. */
  protected radarLabel = computed(() => {
    const v = this.view();
    if (!v) return '';
    const { map, side, kind, level } = v.choice;
    const picture = `${prettyMap(map)} radar${level ? `, ${level} level,` : ''}`;
    const filters = `${side ? `${side} side` : 'both sides'}, ${kind ? TAG_LABELS[kind] : 'all deaths'}`;
    return `${picture} with ${v.spots.length} ${v.spots.length === 1 ? 'death' : 'deaths'} marked (${filters})`;
  });
}
