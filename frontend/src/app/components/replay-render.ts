import { ReplayBombEvent, ReplayPlayer, ReplayRound, Side, UtilityType } from '../types';

// Pure drawing helpers for the 2D replay. Nothing here touches Angular, so it stays easy to reason about.

export const SIDE_COLOR: Record<Side, string> = { CT: '#5b9bd5', T: '#e0b44c' };
const UTIL_COLOR: Record<UtilityType, string> = {
  smoke: '#c9d1d9',
  flash: '#fff6c2',
  he: '#ff6b5a',
  molotov: '#ff8a3d',
  decoy: '#7bd88f',
};
/** Rough in-game radii, in world units. */
const SMOKE_R = 144;
const FIRE_R = 110;
const WALK_CELL = 48;
export const ROUND_TIME_S = 115;
export const BOMB_TIME_S = 40;

export interface Bounds { minX: number; maxX: number; minY: number; maxY: number }

/** World → screen mapping. Base fit to the map bounds, then user zoom and pan (in CSS px). */
export class View {
  /** CSS px per world unit, zoom included. */
  readonly s: number;
  private readonly base: number;
  private readonly bx: number;
  private readonly by: number;
  constructor(readonly size: number, readonly b: Bounds, readonly zoom = 1, readonly panX = 0, readonly panY = 0) {
    const pad = 16;
    const w = b.maxX - b.minX, h = b.maxY - b.minY;
    const span = Math.max(w, h) || 1;
    this.base = (size - pad * 2) / span;
    this.s = this.base * zoom;
    this.bx = pad + ((span - w) * this.base) / 2;
    this.by = pad + ((span - h) * this.base) / 2;
  }
  x(wx: number) { return (this.bx + (wx - this.b.minX) * this.base) * this.zoom + this.panX; }
  y(wy: number) { return (this.by + (this.b.maxY - wy) * this.base) * this.zoom + this.panY; } // world Y points up
  key() { return `${this.size}|${this.zoom.toFixed(4)}|${this.panX.toFixed(1)}|${this.panY.toFixed(1)}`; }
}

export interface PlayerFrame { x: number; y: number; yaw: number; hp: number; armor: number; money: number; weapon: string }

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
function lerpAngle(a: number, b: number, t: number) {
  const d = ((b - a + 540) % 360) - 180;
  return a + d * t;
}

/** Player state at a fractional frame index, interpolated between samples while alive. */
export function sample(r: ReplayRound, p: ReplayPlayer, f: number): PlayerFrame | null {
  const n = p.x.length;
  const i = Math.max(0, Math.min(n - 1, Math.floor(f)));
  const x0 = p.x[i], y0 = p.y[i];
  if (x0 === null || y0 === null) return null;
  const base = { hp: p.hp[i], armor: p.armor[i], money: p.money[i], weapon: r.weapons[p.weapon[i]] ?? '' };
  const j = i + 1;
  const t = f - i;
  const x1 = p.x[j], y1 = p.y[j];
  if (j >= n || x1 == null || y1 == null || t <= 0 || p.hp[i] === 0 || p.hp[j] === 0) return { x: x0, y: y0, yaw: p.yaw[i], ...base };
  return { x: lerp(x0, x1, t), y: lerp(y0, y1, t), yaw: lerpAngle(p.yaw[i], p.yaw[j], t), ...base };
}

export interface BombState {
  kind: ReplayBombEvent['kind'];
  player: number;
  x?: number;
  y?: number;
  plantTick?: number;
  defuseStart?: number;
  kit?: boolean;
  /** Tick of the event that put the bomb in this state. */
  since: number;
}

export function bombAt(r: ReplayRound, tick: number, alive: (player: number) => boolean): BombState | null {
  let s: BombState | null = null;
  let plant: ReplayBombEvent | null = null;
  for (const e of r.bomb) {
    if (e.tick > tick) break;
    if (e.kind === 'planted') plant = e;
    s = { kind: e.kind, player: e.player, x: e.x, y: e.y, kit: e.kit, since: e.tick };
  }
  if (!s) return null;
  if (plant && s.kind !== 'carried' && s.kind !== 'dropped') {
    s.plantTick = plant.tick;
    s.x = plant.x;
    s.y = plant.y;
  }
  if (s.kind === 'defusing') {
    // A defuse stops when the defuser dies or lets go (the demo only tells us when it starts).
    const len = (s.kit ? 5 : 10) * r.tickRate;
    if (!alive(s.player) || tick > s.since + len) s.kind = 'planted';
    else s.defuseStart = s.since;
  }
  return s;
}

export interface DrawOptions {
  names: boolean;
  trails: boolean;
  me: string | null;
  selected: string | null;
  /** Victim index → where they died (shown as an X afterwards). */
  deaths: Map<number, { tick: number; x: number; y: number }>;
}

/** Map outline from the walkable cells, drawn once per view into an offscreen canvas. */
export function drawWalkable(ctx: CanvasRenderingContext2D, v: View, walkable: [number, number][]) {
  ctx.fillStyle = '#0b0e11';
  ctx.fillRect(0, 0, v.size, v.size);
  const cell = Math.max(1.6, WALK_CELL * v.s + 0.6);
  ctx.fillStyle = '#26303a';
  for (const [x, y] of walkable) ctx.fillRect(v.x(x) - cell / 2, v.y(y) - cell / 2, cell, cell);
}

export function drawFrame(ctx: CanvasRenderingContext2D, v: View, r: ReplayRound, tick: number, o: DrawOptions) {
  const tr = r.tickRate;
  const f = (tick - r.firstTick) / r.step;
  const frames = r.players.map((p) => sample(r, p, f));
  const alive = (i: number) => (frames[i]?.hp ?? 0) > 0;

  // ---- Smokes, fires, flash / HE bursts ----
  for (const e of r.effects) {
    if (e.start > tick) break; // sorted by start
    if (tick > e.end) continue;
    const x = v.x(e.x), y = v.y(e.y);
    const age = (tick - e.start) / tr;
    const left = (e.end - tick) / tr;
    const fade = Math.min(1, age / 0.6, left / 0.8);
    ctx.save();
    if (e.type === 'smoke') {
      ctx.globalAlpha = 0.55 * fade;
      ctx.fillStyle = '#9aa4ae';
      ctx.beginPath(); ctx.arc(x, y, SMOKE_R * v.s, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 0.9 * fade;
      ctx.strokeStyle = e.thrower >= 0 ? SIDE_COLOR[r.players[e.thrower].side] : '#c9d1d9';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    } else if (e.type === 'molotov') {
      ctx.globalAlpha = 0.35 * fade;
      ctx.fillStyle = UTIL_COLOR.molotov;
      ctx.beginPath(); ctx.arc(x, y, FIRE_R * v.s, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 0.8 * fade;
      ctx.strokeStyle = '#ffb36b';
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1.5;
      ctx.stroke();
    } else if (e.type === 'flash' || e.type === 'he') {
      const p = Math.min(1, age / 0.5);
      ctx.globalAlpha = 1 - p;
      ctx.strokeStyle = UTIL_COLOR[e.type];
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(x, y, (e.type === 'he' ? 60 : 90) * v.s * (0.3 + p), 0, Math.PI * 2); ctx.stroke();
    } else if (e.type === 'decoy') {
      ctx.globalAlpha = 0.6 * fade;
      ctx.strokeStyle = UTIL_COLOR.decoy;
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(x, y, 5 + 3 * Math.sin(age * 8), 0, Math.PI * 2); ctx.stroke();
    }
    ctx.restore();
  }

  // ---- Grenades in flight ----
  for (const g of r.grenades) {
    const p = g.path;
    const start = p[0], end = p[p.length - 3];
    if (tick < start || tick > end + tr * 0.4) continue;
    ctx.save();
    ctx.strokeStyle = UTIL_COLOR[g.type];
    ctx.fillStyle = UTIL_COLOR[g.type];
    ctx.globalAlpha = o.trails ? 0.55 : 0;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    let hx = v.x(p[1]), hy = v.y(p[2]);
    ctx.moveTo(hx, hy);
    for (let k = 3; k < p.length; k += 3) {
      if (p[k] > tick) {
        // Interpolate the head between the last two points.
        const t = (tick - p[k - 3]) / (p[k] - p[k - 3] || 1);
        hx = lerp(v.x(p[k - 2]), v.x(p[k + 1]), t);
        hy = lerp(v.y(p[k - 1]), v.y(p[k + 2]), t);
        ctx.lineTo(hx, hy);
        break;
      }
      hx = v.x(p[k + 1]); hy = v.y(p[k + 2]);
      ctx.lineTo(hx, hy);
    }
    ctx.stroke();
    if (tick <= end) {
      ctx.globalAlpha = 1;
      ctx.beginPath(); ctx.arc(hx, hy, 2.5, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  // ---- Bomb on the ground / planted ----
  const bomb = bombAt(r, tick, alive);
  if (bomb && bomb.kind !== 'carried' && bomb.x !== undefined && bomb.y !== undefined) {
    const x = v.x(bomb.x), y = v.y(bomb.y);
    ctx.save();
    if (bomb.kind === 'exploded') {
      const age = (tick - bomb.since) / tr;
      if (age < 2) {
        ctx.globalAlpha = Math.max(0, 0.7 * (1 - age / 2));
        ctx.fillStyle = '#ff7a2f';
        ctx.beginPath(); ctx.arc(x, y, 500 * v.s * Math.min(1, age * 3), 0, Math.PI * 2); ctx.fill();
      }
    } else {
      const planted = bomb.kind === 'planted' || bomb.kind === 'defusing';
      if (planted) {
        const pulse = 0.5 + 0.5 * Math.sin((tick / tr) * Math.PI * 2 * (1 + (tick - bomb.plantTick!) / (BOMB_TIME_S * tr)));
        ctx.globalAlpha = 0.25 + 0.35 * pulse;
        ctx.fillStyle = '#ff3b30';
        ctx.beginPath(); ctx.arc(x, y, 11, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = bomb.kind === 'defused' ? '#5b9bd5' : '#ff3b30';
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 1;
      ctx.fillRect(x - 4, y - 4, 8, 8);
      ctx.strokeRect(x - 4, y - 4, 8, 8);
      if (bomb.kind === 'defusing' && bomb.defuseStart !== undefined) {
        const len = (bomb.kit ? 5 : 10) * tr;
        const p = Math.min(1, (tick - bomb.defuseStart) / len);
        ctx.strokeStyle = '#5b9bd5';
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(x, y, 14, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2); ctx.stroke();
      }
    }
    ctx.restore();
  }

  // ---- Kill lines (attacker → victim), fading for 1.5 s ----
  const idx = new Map(r.players.map((p, i) => [p.steamId, i]));
  for (const k of r.kills) {
    if (k.tick > tick) break;
    const age = (tick - k.tick) / tr;
    if (age > 1.5 || !k.attacker) continue;
    const a = idx.get(k.attacker), d = o.deaths.get(idx.get(k.victim) ?? -1);
    if (a === undefined || !d) continue;
    const ap = sample(r, r.players[a], (k.tick - r.firstTick) / r.step);
    if (!ap) continue;
    ctx.save();
    ctx.globalAlpha = 1 - age / 1.5;
    ctx.strokeStyle = '#ff5a52';
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath(); ctx.moveTo(v.x(ap.x), v.y(ap.y)); ctx.lineTo(v.x(d.x), v.y(d.y)); ctx.stroke();
    ctx.restore();
  }

  // ---- Death markers ----
  for (const [i, d] of o.deaths) {
    if (d.tick > tick) continue;
    const p = r.players[i];
    const x = v.x(d.x), y = v.y(d.y);
    ctx.save();
    ctx.strokeStyle = SIDE_COLOR[p.side];
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x - 4, y - 4); ctx.lineTo(x + 4, y + 4); ctx.moveTo(x + 4, y - 4); ctx.lineTo(x - 4, y + 4); ctx.stroke();
    if (o.names && (p.steamId === o.me || p.steamId === o.selected)) {
      ctx.font = '500 10px system-ui';
      ctx.fillStyle = '#8a96a3';
      ctx.fillText(p.steamId === o.me ? 'YOU' : p.name.slice(0, 12), x + 7, y + 3);
    }
    ctx.restore();
  }

  // ---- Shots: when was each player's last shot? ----
  const lastShot = new Map<number, number>();
  for (const [t, i] of r.shots) {
    if (t > tick) break;
    if (tick - t < 5) lastShot.set(i, t);
  }
  const lastHurt = new Map<number, number>();
  for (const [t, i] of r.hurts) {
    if (t > tick) break;
    if (tick - t < tr * 0.25) lastHurt.set(i, t);
  }
  const blindUntil = new Map<number, number>();
  for (const [t, i, dur] of r.blinds) {
    if (t > tick) break;
    if (t + dur > tick) blindUntil.set(i, t + dur);
  }

  // ---- Living players (selected / me last, so they sit on top) ----
  const rank = (p: ReplayPlayer) => (p.steamId === o.selected ? 2 : p.steamId === o.me ? 1 : 0);
  const order = r.players.map((_, i) => i).sort((a, b) => rank(r.players[a]) - rank(r.players[b]));
  for (const i of order) {
    const p = r.players[i];
    const s = frames[i];
    if (!s || s.hp <= 0) continue;
    const x = v.x(s.x), y = v.y(s.y);
    const color = SIDE_COLOR[p.side];
    const a = (s.yaw * Math.PI) / 180;
    const focus = p.steamId === o.me || p.steamId === o.selected;
    const rad = focus ? 6.5 : 5.5;
    ctx.save();

    // View cone.
    ctx.globalAlpha = 0.18;
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, 34, -a - 0.35, -a + 0.35); ctx.closePath(); ctx.fill();
    ctx.globalAlpha = 1;

    // Muzzle flash / tracer.
    if (lastShot.has(i)) {
      ctx.strokeStyle = '#fff3b0';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * rad, y - Math.sin(a) * rad); ctx.lineTo(x + Math.cos(a) * 70, y - Math.sin(a) * 70); ctx.stroke();
    }
    // Flashed: white halo that shrinks as the blind wears off.
    const bu = blindUntil.get(i);
    if (bu !== undefined) {
      ctx.globalAlpha = Math.min(0.9, (bu - tick) / tr);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(x, y, rad + 5, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1;
    }
    // Body.
    ctx.fillStyle = lastHurt.has(i) ? '#ff5a52' : color;
    ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fill();
    // Health arc.
    ctx.strokeStyle = '#0b0e11';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = s.hp > 50 ? '#7ee2a8' : s.hp > 20 ? '#f0c24a' : '#ff5a52';
    ctx.beginPath(); ctx.arc(x, y, rad + 2.2, -Math.PI / 2, -Math.PI / 2 + (Math.min(100, s.hp) / 100) * Math.PI * 2); ctx.stroke();
    // Me / selected ring.
    if (focus) {
      ctx.strokeStyle = p.steamId === o.selected ? '#f0a63a' : '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(x, y, rad + 5.5, 0, Math.PI * 2); ctx.stroke();
    }
    // Bomb carrier.
    if (bomb?.kind === 'carried' && bomb.player === i) {
      ctx.fillStyle = '#ff3b30';
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 1;
      ctx.fillRect(x + rad - 1, y - rad - 5, 6, 6);
      ctx.strokeRect(x + rad - 1, y - rad - 5, 6, 6);
    }
    if (o.names || focus) {
      const label = p.steamId === o.me ? 'YOU' : p.name.slice(0, 12);
      ctx.font = `${focus ? 700 : 500} 10px system-ui`;
      const w = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(11,14,17,.65)';
      ctx.fillRect(x - w / 2 - 3, y - rad - 17, w + 6, 13);
      ctx.fillStyle = focus ? '#ffffff' : '#d5dbe1';
      ctx.fillText(label, x - w / 2, y - rad - 7);
    }
    ctx.restore();
  }
}

/** Where each player died this round, from the kill events (the frame just before death). */
export function deathPositions(r: ReplayRound) {
  const out = new Map<number, { tick: number; x: number; y: number }>();
  const idx = new Map(r.players.map((p, i) => [p.steamId, i]));
  for (const k of r.kills) {
    const i = idx.get(k.victim);
    if (i === undefined || out.has(i)) continue;
    const s = sample(r, r.players[i], Math.max(0, Math.floor((k.tick - r.firstTick) / r.step) - 1));
    if (s) out.set(i, { tick: k.tick, x: s.x, y: s.y });
  }
  // Deaths without a kill event (rare: disconnects, bugs): first frame at 0 hp.
  r.players.forEach((p, i) => {
    if (out.has(i)) return;
    for (let f = 1; f < p.hp.length; f++) {
      if (p.hp[f] === 0 && p.hp[f - 1] > 0 && p.x[f - 1] !== null) {
        out.set(i, { tick: r.firstTick + f * r.step, x: p.x[f - 1]!, y: p.y[f - 1]! });
        break;
      }
    }
  });
  return out;
}

export function fmtClock(sec: number) {
  const s = Math.max(0, Math.ceil(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
