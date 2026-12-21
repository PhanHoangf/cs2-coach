import { Component, DestroyRef, ElementRef, afterNextRender, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { Api } from '../api.service';
import { MatchOverview, ReplayRound, Side } from '../types';
import { BOMB_TIME_S, ROUND_TIME_S, SIDE_COLOR, View, bombAt, deathPositions, drawFrame, drawWalkable, fmtClock, sample } from './replay-render';

export interface ReplayStart {
  round: number;
  /** Tick to jump to once the round is loaded (defaults to the start of the round). */
  tick?: number;
  /** Bumped on every request so asking for the same spot twice still seeks. */
  nonce?: number;
}

const SPEEDS = [0.25, 0.5, 1, 2, 4];

/**
 * Top-down 2D replay of one round at a time: player movement and aim, shots, grenades, smokes / fires,
 * the bomb, and kills, drawn on the same walkable-area outline the death snapshots use.
 */
@Component({
  selector: 'app-replay-tab',
  host: { '(document:keydown)': 'onKey($event)' },
  template: `
    <div class="rounds">
      @for (r of match().rounds; track r.number) {
        <button class="rbtn" [class.on]="r.number === round()" [class.w]="isWin(r.winnerTeam)" [class.l]="!isWin(r.winnerTeam)"
          [title]="'Round ' + r.number + ' · ' + r.reason.replaceAll('_', ' ')" (click)="selectRound(r.number)">{{ r.number }}</button>
        @if (r.number === 12) { <span class="half"></span> }
      }
    </div>

    <div class="layout">
      <div class="stage">
        <div class="hud">
          <span class="rn">Round {{ round() }}</span>
          @if (clock(); as c) { <span class="clock" [class.bomb]="c.bomb">{{ c.label }}</span> }
          @if (alive(); as a) {
            <span class="alive"><span class="side-CT">CT {{ a.CT }}</span> v <span class="side-T">{{ a.T }} T</span></span>
          }
          @if (data(); as d) {
            @if (tick() >= d.endTick) { <span class="muted result">{{ d.winnerSide }} win · {{ d.reason.replaceAll('_', ' ') }}</span> }
          }
          <span class="spacer"></span>
          <span class="muted hint">Scroll to zoom · drag to pan · double-click to reset</span>
        </div>

        <div class="canvas-wrap" #wrap>
          <canvas #cv
            (wheel)="onWheel($event)" (pointerdown)="onDown($event)" (pointermove)="onMove($event)" (pointerup)="onUp($event)"
            (pointercancel)="drag = null" (dblclick)="resetView()"></canvas>
          @if (loading()) {
            <div class="overlay">
              <div>Building the 2D replay…</div>
              <div class="muted small">The first time you open a demo, every round is parsed at once. This takes a few seconds.</div>
            </div>
          }
          @if (error()) { <div class="overlay loss">{{ error() }}</div> }
        </div>

        @if (data(); as d) {
          <div class="timeline">
            <div class="marks">
              <span class="mark freeze" [style.left.%]="pct(d.freezeEndTick)" title="Freeze time ends"></span>
              @for (k of d.kills; track k.tick + k.victim) {
                <span class="mark kill" [class.me]="k.victim === me()" [class.mine]="k.attacker === me()" [style.left.%]="pct(k.tick)"
                  [title]="killTitle(k.attacker, k.victim, k.weapon)" (click)="seek(k.tick - 3 * d.tickRate)"></span>
              }
              @for (b of d.bomb; track b.tick) {
                @if (b.kind === 'planted' || b.kind === 'defused' || b.kind === 'exploded') {
                  <span class="mark bomb" [style.left.%]="pct(b.tick)" [title]="'Bomb ' + b.kind" (click)="seek(b.tick - 2 * d.tickRate)"></span>
                }
              }
            </div>
            <input type="range" [min]="d.firstTick" [max]="d.lastTick" step="1" [value]="tick()" (input)="onScrub($event)" aria-label="Replay position" />
          </div>

          <div class="controls">
            <button (click)="prevRound()" [disabled]="round() <= 1" title="Previous round ( [ )">⏮</button>
            <button (click)="skip(-5)" title="Back 5 s (←)">−5s</button>
            <button class="play primary" (click)="togglePlay()" [title]="playing() ? 'Pause (space)' : 'Play (space)'">{{ playing() ? '❚❚' : '▶' }}</button>
            <button (click)="skip(5)" title="Forward 5 s (→)">+5s</button>
            <button (click)="nextRound()" [disabled]="round() >= match().rounds.length" title="Next round ( ] )">⏭</button>
            <span class="sep"></span>
            @for (s of speeds; track s) {
              <button class="small" [class.sel]="speed() === s" (click)="speed.set(s)">{{ s }}×</button>
            }
            <span class="sep"></span>
            <label><input type="checkbox" [checked]="names()" (change)="names.set(!names())" /> Names</label>
            <label><input type="checkbox" [checked]="trails()" (change)="trails.set(!trails())" /> Grenade trails</label>
            <label><input type="checkbox" [checked]="autoNext()" (change)="autoNext.set(!autoNext())" /> Auto-play next round</label>
          </div>
        }
      </div>

      <aside>
        <div class="card feed">
          <h3>Kill feed</h3>
          @if (data(); as d) {
            @if (!d.kills.length) { <div class="muted small">No kills this round.</div> }
            @for (k of d.kills; track k.tick + k.victim) {
              <button class="kf" [class.future]="k.tick > tick()" [class.recent]="k.tick <= tick() && tick() - k.tick < 4 * d.tickRate"
                (click)="seek(k.tick - 3 * d.tickRate)" title="Jump to 3 s before this kill">
                <span class="t muted">{{ killClock(k.tick) }}</span>
                <span [style.color]="color(k.attacker)" [class.meName]="k.attacker === me()">{{ nameOf(k.attacker) }}</span>
                <span class="w muted">{{ k.weapon }}{{ k.headshot ? ' ◎' : '' }}{{ k.wallbang ? ' ⟂' : '' }}{{ k.throughSmoke ? ' ☁' : '' }}</span>
                <span [style.color]="color(k.victim)" [class.meName]="k.victim === me()">{{ nameOf(k.victim) }}</span>
              </button>
            }
          }
        </div>

        <div class="card teams">
          @for (side of sides; track side) {
            <div class="team">
              <div class="th side-{{ side }}">{{ side }}</div>
              @for (p of panel(); track p.steamId) {
                @if (p.side === side) {
                  <button class="pl" [class.dead]="p.hp <= 0" [class.sel]="selected() === p.steamId" (click)="toggleSelect(p.steamId)">
                    <div class="pl-top">
                      <span class="nm" [class.meName]="p.steamId === me()">{{ p.name }}</span>
                      <span class="muted small">\${{ p.money }}</span>
                    </div>
                    <div class="hpbar"><span [style.width.%]="p.hp" [style.background]="hpColor(p.hp)"></span></div>
                    <div class="pl-bot muted small">
                      <span>{{ p.hp > 0 ? p.hp + ' hp' + (p.armor > 0 ? ' · ' + p.armor + ' armor' : '') : 'dead' }}</span>
                      <span>{{ p.hp > 0 ? p.weapon : '' }}{{ p.bomb ? ' · C4' : '' }}</span>
                    </div>
                  </button>
                }
              }
            </div>
          }
        </div>
      </aside>
    </div>
  `,
  styles: `
    :host { display: block; }
    .rounds { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 12px; }
    .rbtn { width: 32px; padding: 4px 0; font-size: 12px; font-weight: 600; }
    .rbtn.w { background: #183026; border-color: #2c5a44; }
    .rbtn.l { background: #2a1a19; border-color: #5a2f2c; }
    .rbtn.on { outline: 2px solid var(--accent); outline-offset: 1px; }
    .half { width: 8px; }
    .layout { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 16px; align-items: start; }
    @media (max-width: 960px) { .layout { grid-template-columns: 1fr; } }
    .hud { display: flex; align-items: center; gap: 14px; margin-bottom: 8px; font-variant-numeric: tabular-nums; flex-wrap: wrap; }
    .rn { font-weight: 700; }
    .clock { font-size: 18px; font-weight: 700; min-width: 54px; }
    .clock.bomb { color: #ff5a52; }
    .alive { font-weight: 600; }
    .spacer { flex: 1; }
    .hint, .small { font-size: 12px; }
    .canvas-wrap { position: relative; width: 100%; }
    canvas { display: block; margin: 0 auto; border-radius: 10px; background: #0b0e11; touch-action: none; cursor: grab; }
    canvas:active { cursor: grabbing; }
    .overlay { position: absolute; inset: 0; display: grid; place-content: center; text-align: center; gap: 6px; background: rgba(11,14,17,.75); border-radius: 10px; padding: 20px; }
    .timeline { position: relative; margin-top: 10px; }
    .timeline input { width: 100%; accent-color: var(--accent); }
    .marks { position: relative; height: 14px; }
    .mark { position: absolute; top: 2px; width: 3px; height: 10px; margin-left: -1px; border-radius: 1px; background: #c9d1d9; cursor: pointer; }
    .mark.freeze { background: var(--muted); width: 1px; cursor: default; }
    .mark.kill.mine { background: var(--win); }
    .mark.kill.me { background: var(--loss); height: 12px; top: 1px; }
    .mark.bomb { background: #ff3b30; width: 8px; height: 8px; top: 3px; margin-left: -4px; transform: rotate(45deg); }
    .controls { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
    .controls .play { min-width: 52px; }
    .controls .sel { border-color: var(--accent); color: var(--accent); }
    .controls label { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--muted); cursor: pointer; }
    .sep { width: 8px; }
    aside { display: grid; gap: 12px; }
    aside .card { padding: 12px; }
    .feed { max-height: 300px; overflow-y: auto; }
    .kf { display: grid; grid-template-columns: 36px auto 1fr auto; gap: 6px; width: 100%; text-align: left; background: none; border: 1px solid transparent; padding: 3px 6px; font-size: 12px; align-items: center; }
    .kf .w { text-align: center; font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .kf.future { opacity: .35; }
    .kf.recent { background: #2a1a19; border-color: #5a2f2c; }
    .meName { font-weight: 700; text-decoration: underline; }
    .team + .team { margin-top: 10px; }
    .th { font-weight: 700; font-size: 12px; margin-bottom: 4px; }
    .pl { display: block; width: 100%; text-align: left; padding: 5px 8px; margin-bottom: 4px; background: var(--bg-3); }
    .pl.sel { border-color: var(--accent); }
    .pl.dead { opacity: .45; }
    .pl-top, .pl-bot { display: flex; justify-content: space-between; gap: 8px; }
    .nm { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; }
    .hpbar { height: 4px; background: #0b0e11; border-radius: 2px; overflow: hidden; margin: 3px 0; }
    .hpbar span { display: block; height: 100%; }
  `,
})
export class ReplayTab {
  private api = inject(Api);
  demoId = input.required<string>();
  match = input.required<MatchOverview>();
  me = input<string | null>(null);
  start = input<ReplayStart | null>(null);

  readonly speeds = SPEEDS;
  readonly sides: Side[] = ['CT', 'T'];

  round = signal(1);
  data = signal<ReplayRound | null>(null);
  loading = signal(false);
  error = signal<string | null>(null);
  tick = signal(0);
  playing = signal(false);
  speed = signal(1);
  names = signal(true);
  trails = signal(true);
  autoNext = signal(false);
  selected = signal<string | null>(null);
  private zoom = signal(1);
  private pan = signal({ x: 0, y: 0 });
  private size = signal(600);

  private wrap = viewChild.required<ElementRef<HTMLDivElement>>('wrap');
  private canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('cv');
  private cache = new Map<number, Promise<ReplayRound>>();
  private bg: { key: string; canvas: HTMLCanvasElement } | null = null;
  private dirty = true;
  private pendingTick: number | null = null;
  private resumeAfterLoad = false;
  drag: { x: number; y: number; px: number; py: number; moved: boolean } | null = null;

  private deaths = computed(() => {
    const d = this.data();
    return d ? deathPositions(d) : new Map<number, { tick: number; x: number; y: number }>();
  });
  private frameIndex = computed(() => {
    const d = this.data();
    return d ? (this.tick() - d.firstTick) / d.step : 0;
  });

  /** Sidebar state for every player at the current tick. */
  panel = computed(() => {
    const d = this.data();
    if (!d) return [];
    const f = Math.round(this.frameIndex());
    const bomb = bombAt(d, this.tick(), (i) => (d.players[i].hp[f] ?? 0) > 0);
    return d.players.map((p, i) => {
      const s = sample(d, p, f);
      return {
        steamId: p.steamId,
        name: p.name,
        side: p.side,
        hp: s?.hp ?? 0,
        armor: s?.armor ?? 0,
        money: s?.money ?? 0,
        weapon: s?.weapon ?? '',
        bomb: bomb?.kind === 'carried' && bomb.player === i,
      };
    });
  });

  alive = computed(() => {
    const c = { CT: 0, T: 0 };
    for (const p of this.panel()) if (p.hp > 0) c[p.side]++;
    return this.data() ? c : null;
  });

  clock = computed(() => {
    const d = this.data();
    if (!d) return null;
    const t = this.tick();
    const tr = d.tickRate;
    if (t < d.freezeEndTick) return { label: `Freeze ${fmtClock((d.freezeEndTick - t) / tr)}`, bomb: false };
    const plant = d.bomb.find((b) => b.kind === 'planted' && b.tick <= t);
    if (t >= d.endTick) return { label: 'Round over', bomb: false };
    if (plant) return { label: `💣 ${fmtClock(BOMB_TIME_S - (t - plant.tick) / tr)}`, bomb: true };
    return { label: fmtClock(ROUND_TIME_S - (t - d.freezeEndTick) / tr), bomb: false };
  });

  constructor() {
    // Jump requests from the parent (round tiles, "watch" buttons on deaths).
    effect(() => {
      const s = this.start();
      if (!s) return;
      untracked(() => this.load(s.round, s.tick ?? null));
    });
    // Default to round 1 when opened without a request.
    afterNextRender(() => {
      if (!this.data() && !this.loading()) this.load(this.start()?.round ?? 1, this.start()?.tick ?? null);
    });

    // Redraw whenever anything visible changes.
    effect(() => {
      this.data(); this.tick(); this.names(); this.trails(); this.selected(); this.zoom(); this.pan(); this.size(); this.me();
      this.dirty = true;
    });

    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const ro = new ResizeObserver(([e]) => {
        const w = Math.floor(e.contentRect.width);
        // Fit under the sticky top bar with the HUD, timeline and controls still on screen.
        this.size.set(Math.max(280, Math.min(w, 860, window.innerHeight - 240)));
      });
      ro.observe(this.wrap().nativeElement);

      let last = performance.now();
      let raf = 0;
      const loop = (now: number) => {
        const dt = Math.min(100, now - last);
        last = now;
        this.advance(dt);
        if (this.dirty) { this.dirty = false; this.draw(); }
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
      destroyRef.onDestroy(() => { cancelAnimationFrame(raf); ro.disconnect(); });
    });
  }

  // ---------- Loading ----------

  selectRound(n: number) {
    this.load(n, null);
  }
  prevRound() { if (this.round() > 1) this.load(this.round() - 1, null); }
  nextRound() { if (this.round() < this.match().rounds.length) this.load(this.round() + 1, null); }

  private fetch(n: number) {
    let p = this.cache.get(n);
    if (!p) {
      p = this.api.replay(this.demoId(), n);
      this.cache.set(n, p);
      p.catch(() => this.cache.delete(n));
    }
    return p;
  }

  private async load(n: number, tick: number | null) {
    const keepPlaying = this.playing() || this.resumeAfterLoad;
    this.playing.set(false);
    this.round.set(n);
    this.pendingTick = tick;
    if (this.data()?.round === n) { this.applyPending(keepPlaying); return; }
    this.loading.set(true);
    this.error.set(null);
    try {
      const d = await this.fetch(n);
      if (this.round() !== n) return; // a newer request won
      this.data.set(d);
      this.applyPending(keepPlaying);
      // Warm up the next round so stepping through is instant.
      if (n < this.match().rounds.length) this.fetch(n + 1).catch(() => {});
    } catch {
      if (this.round() === n) this.error.set('Could not build the replay for this round.');
    } finally {
      if (this.round() === n) this.loading.set(false);
    }
  }

  private applyPending(play: boolean) {
    const d = this.data()!;
    const t = this.pendingTick ?? d.freezeEndTick - 2 * d.tickRate;
    this.pendingTick = null;
    this.tick.set(clamp(t, d.firstTick, d.lastTick));
    this.resumeAfterLoad = false;
    if (play) this.playing.set(true);
  }

  // ---------- Playback ----------

  private advance(dtMs: number) {
    const d = this.data();
    if (!d || !this.playing()) return;
    const next = this.tick() + (dtMs / 1000) * d.tickRate * this.speed();
    if (next >= d.lastTick) {
      this.tick.set(d.lastTick);
      this.playing.set(false);
      if (this.autoNext() && this.round() < this.match().rounds.length) {
        this.resumeAfterLoad = true;
        this.load(this.round() + 1, null);
      }
    } else this.tick.set(next);
  }

  togglePlay() {
    const d = this.data();
    if (!d) return;
    if (!this.playing() && this.tick() >= d.lastTick) this.tick.set(d.firstTick);
    this.playing.set(!this.playing());
  }

  skip(sec: number) {
    const d = this.data();
    if (d) this.seek(this.tick() + sec * d.tickRate);
  }

  seek(t: number) {
    const d = this.data();
    if (d) this.tick.set(clamp(t, d.firstTick, d.lastTick));
  }

  onScrub(e: Event) {
    this.seek(Number((e.target as HTMLInputElement).value));
  }

  onKey(e: KeyboardEvent) {
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && (el as HTMLInputElement).type !== 'range') || el.isContentEditable)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const handled = () => e.preventDefault();
    switch (e.key) {
      case ' ': this.togglePlay(); handled(); break;
      case 'ArrowLeft': this.skip(e.shiftKey ? -1 : -5); handled(); break;
      case 'ArrowRight': this.skip(e.shiftKey ? 1 : 5); handled(); break;
      case '[': this.prevRound(); break;
      case ']': this.nextRound(); break;
      case 'n': this.names.set(!this.names()); break;
    }
  }

  // ---------- View: zoom / pan / select ----------

  private view() {
    const b = this.match().bounds;
    return new View(this.size(), b, this.zoom(), this.pan().x, this.pan().y);
  }

  onWheel(e: WheelEvent) {
    e.preventDefault();
    const rect = this.canvas().nativeElement.getBoundingClientRect();
    const cx = e.clientX - rect.left, cy = e.clientY - rect.top;
    const z = this.zoom();
    const nz = clamp(z * Math.exp(-e.deltaY * 0.0015), 1, 8);
    const p = this.pan();
    // Keep the point under the cursor fixed.
    this.zoom.set(nz);
    this.pan.set(nz === 1 ? { x: 0, y: 0 } : { x: cx - (cx - p.x) * (nz / z), y: cy - (cy - p.y) * (nz / z) });
  }

  onDown(e: PointerEvent) {
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    this.drag = { x: e.clientX, y: e.clientY, px: this.pan().x, py: this.pan().y, moved: false };
  }

  onMove(e: PointerEvent) {
    if (!this.drag) return;
    const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) this.drag.moved = true;
    if (this.drag.moved && this.zoom() > 1) this.pan.set({ x: this.drag.px + dx, y: this.drag.py + dy });
  }

  onUp(e: PointerEvent) {
    const wasClick = this.drag && !this.drag.moved;
    this.drag = null;
    if (!wasClick) return;
    // Click on a player to highlight them.
    const d = this.data();
    if (!d) return;
    const rect = this.canvas().nativeElement.getBoundingClientRect();
    const cx = e.clientX - rect.left, cy = e.clientY - rect.top;
    const v = this.view();
    let best: string | null = null, bestDist = 14;
    d.players.forEach((p) => {
      const s = sample(d, p, this.frameIndex());
      if (!s || s.hp <= 0) return;
      const dist = Math.hypot(v.x(s.x) - cx, v.y(s.y) - cy);
      if (dist < bestDist) { bestDist = dist; best = p.steamId; }
    });
    this.selected.set(best === this.selected() ? null : best);
  }

  resetView() {
    this.zoom.set(1);
    this.pan.set({ x: 0, y: 0 });
  }

  toggleSelect(id: string) {
    this.selected.set(this.selected() === id ? null : id);
  }

  // ---------- Drawing ----------

  private draw() {
    const cv = this.canvas().nativeElement;
    const size = this.size();
    const dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(size * dpr)) {
      cv.width = cv.height = Math.round(size * dpr);
      cv.style.width = cv.style.height = `${size}px`;
    }
    const ctx = cv.getContext('2d')!;
    const v = this.view();

    // The map outline only changes with the view, so keep it in an offscreen canvas.
    const key = `${v.key()}|${dpr}`;
    if (this.bg?.key !== key) {
      const off = this.bg?.canvas ?? document.createElement('canvas');
      off.width = off.height = Math.round(size * dpr);
      const octx = off.getContext('2d')!;
      octx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawWalkable(octx, v, this.match().walkable);
      this.bg = { key, canvas: off };
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.bg.canvas, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const d = this.data();
    if (!d) return;
    drawFrame(ctx, v, d, this.tick(), {
      names: this.names(),
      trails: this.trails(),
      me: this.me(),
      selected: this.selected(),
      deaths: this.deaths(),
    });
  }

  // ---------- Template helpers ----------

  pct(t: number) {
    const d = this.data();
    return d ? ((t - d.firstTick) / (d.lastTick - d.firstTick || 1)) * 100 : 0;
  }

  isWin(team: 'A' | 'B' | null) {
    const mine = this.match().players.find((p) => p.steamId === this.me())?.team;
    return !!team && team === mine;
  }

  nameOf(id: string | null) {
    if (!id) return 'World';
    if (id === this.me()) return 'You';
    return this.data()?.players.find((p) => p.steamId === id)?.name ?? this.match().players.find((p) => p.steamId === id)?.name ?? '?';
  }

  color(id: string | null) {
    const p = id ? this.data()?.players.find((x) => x.steamId === id) : null;
    return p ? SIDE_COLOR[p.side] : 'var(--muted)';
  }

  hpColor(hp: number) {
    return hp > 50 ? '#4caf7a' : hp > 20 ? '#e0b44c' : '#d9534f';
  }

  killTitle(attacker: string | null, victim: string, weapon: string) {
    return `${this.nameOf(attacker)} killed ${this.nameOf(victim)} (${weapon})`;
  }

  killClock(t: number) {
    const d = this.data();
    if (!d) return '';
    if (t < d.freezeEndTick) return '—';
    return fmtClock(ROUND_TIME_S - (t - d.freezeEndTick) / d.tickRate);
  }
}

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}
