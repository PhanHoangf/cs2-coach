import { Component, computed, inject, input, resource, signal } from '@angular/core';
import { ApiService } from '../../../core/api.service';
import { MatchOverview } from '../../../core/types';
import { ChipGroupComponent } from '../../../shared/chip-group/chip-group.component';
import { prettyMap } from '../../../shared/map-format';
import { ViewedPlayer } from '../../../shared/viewed-player';
import { filterSpots, SpotChoice, spotFilters } from '../map-spots';
import { RadarCanvasComponent } from '../radar-canvas/radar-canvas.component';
import { HEAT_LEGEND, heatLayer } from './heat-layer';

/** 400 -> '6:40'. */
const minutes = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

/** Where the viewed player spent their time alive in this match, filtered by side and level. */
@Component({
  selector: 'app-heatmap-tab',
  imports: [ChipGroupComponent, RadarCanvasComponent],
  templateUrl: './heatmap-tab.component.html',
  host: { class: 'block' },
})
export class HeatmapTabComponent {
  private api = inject(ApiService);
  demoId = input.required<string>();
  viewed = input.required<ViewedPlayer>();
  match = input.required<MatchOverview>();

  private response = resource({
    params: () => ({ id: this.demoId(), sid: this.viewed().steamId }),
    loader: ({ params }) => this.api.positions(params.id, params.sid),
  });
  protected data = computed(() => (this.response.hasValue() ? this.response.value() : null));
  protected failed = computed(() => !!this.response.error());

  protected radar = computed(() => this.match().radar ?? null);
  private asked = signal<SpotChoice<null>>({ side: null, kind: null, level: null });
  /** Null without any position. */
  protected view = computed(() =>
    filterSpots(this.data()?.positions ?? [], this.radar(), this.asked(), [], () => null),
  );
  protected filters = computed(() => {
    const v = this.view();
    return v ? spotFilters(v, { count: minutes }, (choice) => this.asked.set(choice)) : [];
  });

  /** There is one position per second, so their number is the time alive. */
  protected time = computed(() => minutes(this.view()?.spots.length ?? 0));
  protected heat = computed(() => heatLayer(this.view()?.spots ?? []));
  protected legend = HEAT_LEGEND;

  /** What the picture shows, for a screen reader. */
  protected radarLabel = computed(() => {
    const { side = null, level = null } = this.view()?.choice ?? {};
    const picture = `${prettyMap(this.match().map)} radar${level ? `, ${level} level,` : ''}`;
    return `${picture} with a heat map of ${this.time()} alive (${side ? `${side} side` : 'both sides'})`;
  });
}
