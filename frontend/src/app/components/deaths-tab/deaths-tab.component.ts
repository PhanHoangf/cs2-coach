import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { ApiService } from '../../api.service';
import { DeathTag, DeathsResponse, MatchOverview, TAG_HELP, TAG_HELP_NEUTRAL, TAG_LABELS } from '../../types';
import { SnapshotComponent } from '../snapshot/snapshot.component';

const BAD_TAGS: DeathTag[] = ['untraded', 'team_flashed', 'isolated', 'moving', 'unused_util', 'eco_loss', 'late'];

@Component({
  selector: 'app-deaths-tab',
  imports: [SnapshotComponent],
  templateUrl: './deaths-tab.component.html',
  styleUrl: './deaths-tab.component.scss',
})
export class DeathsTabComponent {
  private api = inject(ApiService);
  demoId = input.required<string>();
  steamId = input.required<string>();
  match = input.required<MatchOverview>();
  /** Name of the viewed player, or null when the match is the signed-in user's own. */
  viewedName = input<string | null>(null);

  data = signal<DeathsResponse | null>(null);
  error = signal<string | null>(null);
  filter = signal<DeathTag | null>(null);
  labels = TAG_LABELS;
  help = computed(() => (this.viewedName() ? TAG_HELP_NEUTRAL : TAG_HELP));

  shown = computed(() => {
    const f = this.filter();
    const all = this.data()?.deaths ?? [];
    return f ? all.filter((d) => d.tags.includes(f)) : all;
  });

  tagRows = computed(() => {
    const s = this.data()?.summary;
    if (!s) return [];
    return (Object.keys(s.tagCounts) as DeathTag[])
      .map((tag) => ({ tag, count: s.tagCounts[tag], pct: s.totalDeaths ? Math.round((s.tagCounts[tag] / s.totalDeaths) * 100) : 0, bad: BAD_TAGS.includes(tag) }))
      .filter((r) => r.count > 0)
      .sort((a, b) => b.count - a.count);
  });

  placesText = computed(() => this.data()?.summary.byPlace.slice(0, 4).map((p) => `${p.place} (${p.deaths})`).join(', ') || 'n/a');

  constructor() {
    effect(() => {
      const id = this.demoId(), sid = this.steamId();
      this.data.set(null);
      this.api.deaths(id, sid).then((d) => this.data.set(d)).catch(() => this.error.set('Could not analyze deaths.'));
    });
  }

  isBad(t: DeathTag) {
    return BAD_TAGS.includes(t);
  }
  clock(sec: number) {
    const left = Math.max(0, 115 - sec);
    return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} left`;
  }
}
