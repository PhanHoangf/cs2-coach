import { Component, computed, effect, inject, input, resource, signal } from '@angular/core';
import { ApiService } from '../../../core/api.service';
import { MatchOverview, UtilityType } from '../../../core/types';
import { clock } from '../../../shared/clock';
import { prettyMap } from '../../../shared/map-format';
import { ViewedPlayer } from '../../../shared/viewed-player';
import { RadarCanvasComponent } from '../radar-canvas/radar-canvas.component';
import { boundsProjection, onLowerLevel, radarProjection } from '../radar';
import { GRENADES } from '../utility-map/landings';
import { ReplayMarker, roundReplay } from './replay';

/** Width and height of the drawing. The page scales it to the space there is. */
const VIEW = 1024;
/** Width of a cell of `walkable`, in world units. */
const CELL = 48;

const FILL: Record<ReplayMarker['who'], string> = {
  viewed: 'fill-accent',
  team: 'fill-side-ct',
  enemy: 'fill-loss',
};

/** Plays a round back from above: where everyone was and looked, and where grenades went off. */
@Component({
  selector: 'app-replay-tab',
  imports: [RadarCanvasComponent],
  templateUrl: './replay-tab.component.html',
  host: { class: 'flex flex-col gap-4' },
})
export class ReplayTabComponent {
  private api = inject(ApiService);
  demoId = input.required<string>();
  viewed = input.required<ViewedPlayer>();
  match = input.required<MatchOverview>();
  /** Rounds in which the viewed player died. */
  diedRounds = input.required<ReadonlySet<number>>();

  protected number = signal(1);
  protected time = signal(0);
  protected playing = signal(false);

  protected rounds = computed(() =>
    this.match().rounds.map((r) => {
      const won = r.winnerTeam === this.viewed().team;
      const died = this.diedRounds().has(r.number);
      return {
        number: r.number,
        won,
        died,
        label: `Round ${r.number}, ${won ? 'won' : 'lost'}${died ? `, ${this.viewed().name} died` : ''}`,
      };
    }),
  );
  protected replay = computed(() => roundReplay(this.match(), this.number(), this.viewed()));
  protected seconds = computed(() => this.replay()?.seconds ?? 0);

  private response = resource({
    params: () => ({ id: this.demoId(), round: this.number() }),
    loader: ({ params }) => this.api.replay(params.id, params.round),
  });
  protected moves = computed(() => (this.response.hasValue() ? this.response.value() : null));
  protected failed = computed(() => !!this.response.error());

  protected radar = computed(() => this.match().radar ?? null);
  private projection = computed(() => {
    const radar = this.radar();
    return radar ? radarProjection(radar, VIEW) : boundsProjection(this.match().bounds, VIEW, 48);
  });
  private frame = computed(() => {
    const moves = this.moves();
    return moves && this.replay()?.frame(moves, this.time());
  });
  /** The picture shows the level the viewed player is on. */
  protected lower = computed(() => {
    const viewed = this.frame()?.players.find((p) => p.who === 'viewed');
    return !!viewed && this.isLower(viewed.z);
  });
  protected markers = computed(() => {
    const { tx, ty } = this.projection();
    return (this.frame()?.players ?? []).map((p) => ({
      ...p,
      place: `translate(${tx(p.x)} ${ty(p.y)})`,
      turn: `rotate(${-p.yaw})`, // screen Y is down
      fill: FILL[p.who],
      faded: this.isLower(p.z) !== this.lower(),
    }));
  });
  protected grenades = computed(() => {
    const { tx, ty, scale } = this.projection();
    return (this.frame()?.grenades ?? []).map((g) => ({
      cx: tx(g.x),
      cy: ty(g.y),
      r: g.radius * scale,
      colour: `var(${GRENADES[g.type].token})`,
      label: GRENADES[g.type].label,
      faded: this.isLower(g.z) !== this.lower(),
    }));
  });
  protected grenadeLegend = (['smoke', 'molotov', 'flash', 'he'] as UtilityType[]).map(
    (type) => GRENADES[type],
  );

  /** The map without a radar image: the walked area and the wall lines, as SVG paths. */
  protected outline = computed(() => {
    if (this.radar()) return null;
    const { walkable, walls } = this.match();
    const { tx, ty, scale } = this.projection();
    const cell = CELL * scale + 2;
    const segments: string[] = [];
    for (let i = 0; walls && i + 3 < walls.length; i += 4) {
      const [x1, y1, x2, y2] = walls.slice(i, i + 4);
      segments.push(`M${tx(x1)} ${ty(y1)}L${tx(x2)} ${ty(y2)}`);
    }
    return {
      floor: walkable
        .map(([x, y]) => `M${tx(x) - cell / 2} ${ty(y) - cell / 2}h${cell}v${cell}h${-cell}z`)
        .join(''),
      walls: segments.join(''),
    };
  });

  protected clock = clock;
  /** What the picture shows, for a screen reader. */
  protected label = computed(() => {
    const alive = (who: ReplayMarker['who'][]) =>
      this.markers().filter((p) => p.alive && who.includes(p.who)).length;
    const level = this.radar()?.hasLower ? `, ${this.lower() ? 'lower' : 'upper'} level` : '';
    return (
      `${prettyMap(this.match().map)}${level}, round ${this.number()} at ${clock(this.time())}: ` +
      `${alive(['viewed', 'team'])} of ${this.viewed().possessive} team and ${alive(['enemy'])} enemies alive`
    );
  });

  constructor() {
    // The cleanup runs on pause and when the tab closes, so no frame is requested after either.
    effect((onCleanup) => {
      if (!this.playing()) return;
      let last = performance.now();
      const step = (now: number) => {
        this.time.update((t) => Math.min(this.seconds(), t + Math.max(0, now - last) / 1000));
        last = now;
        if (this.time() >= this.seconds()) this.playing.set(false);
        else request = requestAnimationFrame(step);
      };
      let request = requestAnimationFrame(step);
      onCleanup(() => cancelAnimationFrame(request));
    });
  }

  protected open(round: number) {
    this.number.set(round);
    this.seek(0);
  }

  protected toggle() {
    if (!this.playing() && this.time() >= this.seconds()) this.time.set(0);
    this.playing.update((p) => !p);
  }

  protected seek(sec: number) {
    this.playing.set(false);
    this.time.set(sec);
  }

  private isLower(z: number) {
    const radar = this.radar();
    return !!radar && onLowerLevel(radar, z);
  }
}
