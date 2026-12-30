import { Component, computed, input, signal } from '@angular/core';
import { InsightsResponse } from '../../../core/types';
import { ChipGroupComponent } from '../../../shared/chip-group/chip-group.component';
import { TAG_LABELS } from '../../../shared/death-tags';
import { prettyMap } from '../../../shared/map-format';
import { HeatRadarComponent } from '../heat-radar/heat-radar.component';
import { deathHeatmap, SpotChoice } from './death-spots';

/** Every death of the player on one map's radar, filtered by side, Death Tag and level. */
@Component({
  selector: 'app-death-heatmap',
  imports: [ChipGroupComponent, HeatRadarComponent],
  templateUrl: './death-heatmap.component.html',
  host: { class: 'block' },
})
export class DeathHeatmapComponent {
  insights = input.required<InsightsResponse>();

  private asked = signal<SpotChoice>({ map: null, side: null, tag: null, level: null });
  protected view = computed(() => deathHeatmap(this.insights(), this.asked()));

  /** One row of chips per filter. */
  protected filters = computed(() => {
    const v = this.view();
    if (!v) return [];
    const chip = <K extends keyof SpotChoice>(label: string, key: K, value: SpotChoice[K]) => ({
      label,
      selected: v.choice[key] === value,
      // Starts from the valid choice, so a tag the map lacks doesn't come back on the next map.
      choose: () => this.asked.set({ ...v.choice, [key]: value }),
    });
    return [
      { name: 'Map', chips: v.maps.map((map) => chip(prettyMap(map), 'map', map)) },
      {
        name: 'Side',
        chips: [
          chip('Both sides', 'side', null),
          chip(`T ${v.sides.T}`, 'side', 'T'),
          chip(`CT ${v.sides.CT}`, 'side', 'CT'),
        ],
      },
      {
        name: 'Death tag',
        chips: [
          chip('All deaths', 'tag', null),
          ...v.tags.map((tag) => chip(TAG_LABELS[tag], 'tag', tag)),
        ],
      },
      ...(v.levels
        ? [
            {
              name: 'Level',
              chips: [
                chip(`Upper ${v.levels.upper}`, 'level', 'upper'),
                chip(`Lower ${v.levels.lower}`, 'level', 'lower'),
              ],
            },
          ]
        : []),
    ];
  });

  /** What the picture shows, for a screen reader. */
  protected radarLabel = computed(() => {
    const v = this.view();
    if (!v) return '';
    const { map, side, tag, level } = v.choice;
    const picture = `${prettyMap(map)} radar${level ? `, ${level} level,` : ''}`;
    const filters = `${side ? `${side} side` : 'both sides'}, ${tag ? TAG_LABELS[tag] : 'all deaths'}`;
    return `${picture} with ${v.spots.length} ${v.spots.length === 1 ? 'death' : 'deaths'} marked (${filters})`;
  });
}
