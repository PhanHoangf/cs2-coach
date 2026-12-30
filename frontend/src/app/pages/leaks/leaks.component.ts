import { Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { prettyMap } from '../../shared/map-format';
import { InsightsResponse } from '../../core/types';

/** Deaths with no named place are counted in the totals but never shown as a "spot". */
const named = (place: string) => !!place && place !== 'Unknown';

@Component({
  selector: 'app-leaks',
  imports: [RouterLink],
  templateUrl: './leaks.component.html',
})
export class LeaksComponent {
  protected api = inject(ApiService);
  protected data = signal<InsightsResponse | null>(null);
  protected failed = signal(false);

  private total = computed(() => this.data()?.summary.totalDeaths ?? 0);

  /** One card per map, busiest first: its matches, deaths and top 4 places. */
  protected maps = computed(() => {
    const byMap = new Map<string, { matches: number; deaths: number; places: Map<string, number> }>();
    for (const d of this.data()?.demos ?? []) {
      const m = byMap.get(d.map) ?? { matches: 0, deaths: 0, places: new Map() };
      m.matches++;
      m.deaths += d.summary.totalDeaths;
      for (const p of d.summary.byPlace) {
        if (named(p.place)) m.places.set(p.place, (m.places.get(p.place) ?? 0) + p.deaths);
      }
      byMap.set(d.map, m);
    }
    return [...byMap.entries()]
      .filter(([, m]) => m.deaths > 0)
      .sort((a, b) => b[1].deaths - a[1].deaths)
      .map(([map, m]) => {
        const places = [...m.places.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
        const top = places[0]?.[1] ?? 1;
        return {
          map,
          name: prettyMap(map),
          matches: m.matches,
          deaths: m.deaths,
          places: places.map(([place, deaths], i) => ({
            place,
            deaths,
            pct: Math.round((deaths / m.deaths) * 100),
            width: (deaths / top) * 100,
            top: i === 0,
          })),
        };
      });
  });

  /** The place and map with the most deaths. Null when no death has a named place. */
  protected worst = computed(() => {
    let best: { place: string; mapName: string; deaths: number; mapDeaths: number } | null = null;
    for (const m of this.maps()) {
      const p = m.places[0];
      if (p && (!best || p.deaths > best.deaths)) best = { place: p.place, mapName: m.name, deaths: p.deaths, mapDeaths: m.deaths };
    }
    return best;
  });

  protected side = computed(() => {
    const s = this.data()?.summary.bySide;
    if (!s) return null;
    const sub = `${s.T} deaths on T, ${s.CT} on CT`;
    const total = s.T + s.CT;
    if (!total || s.T === s.CT) return { value: 'Even', sub };
    const weak = s.T > s.CT ? 'T' : 'CT';
    return { value: `${weak} ${Math.round((s[weak] / total) * 100)}%`, sub };
  });

  protected times = computed(() => {
    const t = this.total();
    const rows = (this.data()?.summary.byTime ?? []).map((b) => ({
      bucket: b.bucket,
      deaths: b.deaths,
      pct: t ? Math.round((b.deaths / t) * 100) : 0,
      top: false,
    }));
    const max = Math.max(0, ...rows.map((r) => r.deaths));
    const first = rows.find((r) => r.deaths === max);
    if (first && max > 0) first.top = true;
    return rows;
  });
  protected riskiest = computed(() => this.times().find((t) => t.top) ?? null);

  constructor() {
    effect(() => {
      const sid = this.api.me();
      if (sid)
        this.api
          .insights(sid)
          .then((d) => this.data.set(d))
          .catch(() => this.failed.set(true));
    });
  }
}
