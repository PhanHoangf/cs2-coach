import { Component, computed } from '@angular/core';
import { RouterLink } from '@angular/router';
import { byMap, deathsByTime, injectInsights, worstSpot } from '../../shared/insights';
import { prettyMap } from '../../shared/map-format';
import { weakerSide } from '../../shared/verdict';
import { DeathHeatmapComponent } from './death-heatmap/death-heatmap.component';

@Component({
  selector: 'app-leaks',
  imports: [DeathHeatmapComponent, RouterLink],
  templateUrl: './leaks.component.html',
})
export class LeaksComponent {
  private insights = injectInsights();
  protected data = this.insights.data;
  protected failed = this.insights.failed;
  private grouped = computed(() => byMap(this.data()?.demos ?? []));

  /** One card per map, busiest first: its matches, deaths and top 4 places. */
  protected maps = computed(() =>
    this.grouped()
      .filter((m) => m.deaths > 0)
      .map((m) => ({
        map: m.map,
        name: prettyMap(m.map),
        matches: m.matches,
        deaths: m.deaths,
        places: m.places.slice(0, 4).map((p, i) => ({
          ...p,
          pct: Math.round((p.deaths / m.deaths) * 100),
          width: (p.deaths / m.places[0].deaths) * 100,
          top: i === 0,
        })),
      })),
  );

  /** The place and map with the most deaths. Null when no death has a named place. */
  protected worst = computed(() => {
    const spot = worstSpot(this.grouped());
    return spot && { ...spot, mapName: prettyMap(spot.map) };
  });

  protected side = computed(() => {
    const s = this.data()?.summary.bySide;
    if (!s) return null;
    const sub = `${s.T} deaths on T, ${s.CT} on CT`;
    const weak = weakerSide(s);
    if (!weak) return { value: 'Even', sub };
    return { value: `${weak} ${Math.round((s[weak] / (s.T + s.CT)) * 100)}%`, sub };
  });

  protected times = computed(() => {
    const summary = this.data()?.summary;
    return summary
      ? deathsByTime(summary).map((b) => ({ ...b, pct: Math.round(b.share * 100) }))
      : [];
  });
  protected riskiest = computed(() => this.times().find((t) => t.top) ?? null);
}
