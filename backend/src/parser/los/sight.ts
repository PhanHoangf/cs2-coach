import {
  DUCK_THRESHOLD,
  EYE_Z,
  EYE_Z_DUCKED,
  FOV_HALF_PITCH_DEG,
  FOV_HALF_YAW_DEG,
  LOS_MERGE_SEC,
  TARGET_POINTS,
} from '../constants';
import { segmentBlocked, type Bvh } from './bvh';

export interface Pose {
  x: number;
  y: number;
  z: number;
  /** Positive when looking down. */
  pitch: number;
  yaw: number;
  duck: number;
}

export interface World {
  bvh: Bvh;
}

/** A smoke sphere, active for `from <= t < to`. */
export interface SmokeCloud {
  x: number;
  y: number;
  z: number;
  r: number;
  from: number;
  to: number;
}

/** Parallel arrays as returned by `parseTicks` with `structOfArrays`. */
export interface PoseColumns {
  tick: ArrayLike<number>;
  steamid: ArrayLike<string | number | bigint>;
  X: ArrayLike<number>;
  Y: ArrayLike<number>;
  Z: ArrayLike<number>;
  pitch: ArrayLike<number>;
  yaw: ArrayLike<number>;
  duck_amount: ArrayLike<number>;
  is_alive: ArrayLike<number | boolean>;
  team_num: ArrayLike<number>;
}

export interface LosSpan {
  round: number;
  player: string;
  enemy: string;
  start: number;
  end: number;
}

/** Per pair and tick: result of the head-to-head segment, shared by both directions. */
export interface HeadCache {
  state: -1 | 0 | 1; // unknown, clear, blocked
}

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

const wrap180 = (a: number): number => ((((a + 180) % 360) + 360) % 360) - 180;

const isDucked = (p: Pose): boolean => p.duck > DUCK_THRESHOLD;

const eyeZ = (p: Pose): number => p.z + (isDucked(p) ? EYE_Z_DUCKED : EYE_Z);

export function eye(p: Pose): [number, number, number] {
  return [p.x, p.y, eyeZ(p)];
}

export function inFov(
  p: Pose,
  point: ArrayLike<number>,
  halfYaw = FOV_HALF_YAW_DEG,
  halfPitch = FOV_HALF_PITCH_DEG,
): boolean {
  const [ex, ey, ez] = eye(p);
  const dx = point[0] - ex;
  const dy = point[1] - ey;
  const dz = point[2] - ez;
  if (Math.abs(wrap180(Math.atan2(dy, dx) * DEG - p.yaw)) > halfYaw) return false;
  return Math.abs(-Math.atan2(dz, Math.hypot(dx, dy)) * DEG - p.pitch) <= halfPitch;
}

/** True when the segment comes within the cloud's radius of its centre. */
export function segmentHitsSmoke(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  c: SmokeCloud,
): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const l2 = dx * dx + dy * dy + dz * dz;
  let t = l2 > 0 ? ((c.x - ax) * dx + (c.y - ay) * dy + (c.z - az) * dz) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  const px = ax + t * dx - c.x;
  const py = ay + t * dy - c.y;
  const pz = az + t * dz - c.z;
  return px * px + py * py + pz * pz <= c.r * c.r;
}

// Test order: head, chest, gun, pelvis, feet, then the rest of the body (indexes into TARGET_POINTS).
const ORDER = [0, 1, 5, 2, 3, 4, ...TARGET_POINTS.slice(6).map((_, i) => i + 6)];
const pt = new Float64Array(3);
/** No target point is further than this from the target's vertical axis. */
const REACH = Math.max(...TARGET_POINTS.map((t) => Math.hypot(t.fwd, t.right)));

/** Whether P can see E at tick t: any target point in P's field of view with a clear line. */
export function visibleAt(
  p: Pose,
  e: Pose,
  t: number,
  world: World,
  smokes: readonly SmokeCloud[],
  cache?: HeadCache,
): boolean {
  const ex = p.x;
  const ey = p.y;
  const ez = eyeZ(p);
  // Skip an enemy who is wholly to one side of the screen.
  const dist = Math.hypot(e.x - ex, e.y - ey);
  if (dist > REACH) {
    const off = Math.abs(wrap180(Math.atan2(e.y - ey, e.x - ex) * DEG - p.yaw));
    if (off - Math.asin(REACH / dist) * DEG > FOV_HALF_YAW_DEG) return false;
  }
  const fx = Math.cos(e.yaw * RAD);
  const fy = Math.sin(e.yaw * RAD);
  const k = isDucked(e) ? 1 : 0;
  for (const i of ORDER) {
    const tp = TARGET_POINTS[i];
    pt[0] = e.x + tp.fwd * fx + tp.right * fy;
    pt[1] = e.y + tp.fwd * fy - tp.right * fx;
    pt[2] = e.z + tp.z[k];
    if (!inFov(p, pt)) continue;
    let smoked = false;
    for (const c of smokes) {
      if (t >= c.from && t < c.to && segmentHitsSmoke(ex, ey, ez, pt[0], pt[1], pt[2], c)) {
        smoked = true;
        break;
      }
    }
    if (smoked) continue;
    if (i === 0 && cache) {
      if (cache.state < 0) {
        cache.state = segmentBlocked(world.bvh, ex, ey, ez, pt[0], pt[1], pt[2]) ? 1 : 0;
      }
      if (cache.state === 0) return true;
    } else if (!segmentBlocked(world.bvh, ex, ey, ez, pt[0], pt[1], pt[2])) return true;
  }
  return false;
}

interface OpenSpan {
  round: number;
  player: number;
  enemy: number;
  start: number;
  end: number;
}

/**
 * Line-of-sight spans for every alive opposite pair, both directions. A tick extends a span when it
 * is within `mergeTicks` of the span's last visible tick; spans close at each round end.
 * `grid` must be in tick order.
 */
export function computeLosSpans(
  pose: PoseColumns,
  grid: { tick: number; round: number }[],
  world: World,
  smokes: readonly SmokeCloud[],
  mergeTicks = LOS_MERGE_SEC * 64,
): LosSpan[] {
  const rowsAt = new Map<number, number[]>();
  for (let i = 0; i < pose.tick.length; i++) {
    const list = rowsAt.get(pose.tick[i]);
    if (list) list.push(i);
    else rowsAt.set(pose.tick[i], [i]);
  }
  const ids: string[] = [];
  const idOf = new Map<string, number>();
  const out: LosSpan[] = [];
  const open = new Map<number, OpenSpan>();
  const flush = (): void => {
    for (const s of open.values()) out.push(toSpan(s, ids));
    open.clear();
  };
  const p: Pose = { x: 0, y: 0, z: 0, pitch: 0, yaw: 0, duck: 0 };
  const e: Pose = { x: 0, y: 0, z: 0, pitch: 0, yaw: 0, duck: 0 };
  const load = (pp: Pose, i: number): void => {
    pp.x = pose.X[i];
    pp.y = pose.Y[i];
    pp.z = pose.Z[i];
    pp.pitch = pose.pitch[i];
    pp.yaw = pose.yaw[i];
    pp.duck = pose.duck_amount[i];
  };
  const idFor = (row: number): number => {
    const s = String(pose.steamid[row]);
    let n = idOf.get(s);
    if (n === undefined) {
      n = ids.length;
      ids.push(s);
      idOf.set(s, n);
    }
    return n;
  };
  const mark = (round: number, tick: number, player: number, enemy: number): void => {
    const key = player * 1_000_000 + enemy;
    const cur = open.get(key);
    if (cur && tick - cur.end <= mergeTicks) cur.end = tick;
    else {
      if (cur) out.push(toSpan(cur, ids));
      open.set(key, { round, player, enemy, start: tick, end: tick });
    }
  };

  let round = -1;
  for (const g of grid) {
    if (g.round !== round) {
      flush();
      round = g.round;
    }
    const rows = rowsAt.get(g.tick);
    if (!rows) continue;
    const ts: number[] = [];
    const cts: number[] = [];
    for (const r of rows) {
      if (!pose.is_alive[r]) continue;
      if (pose.team_num[r] === 2) ts.push(r);
      else if (pose.team_num[r] === 3) cts.push(r);
    }
    if (!ts.length || !cts.length) continue;
    for (const a of ts) {
      for (const b of cts) {
        const head: HeadCache = { state: -1 };
        load(p, a);
        load(e, b);
        const ia = idFor(a);
        const ib = idFor(b);
        if (visibleAt(p, e, g.tick, world, smokes, head)) mark(g.round, g.tick, ia, ib);
        if (visibleAt(e, p, g.tick, world, smokes, head)) mark(g.round, g.tick, ib, ia);
      }
    }
  }
  flush();
  return out.sort(
    (x, y) =>
      x.round - y.round ||
      x.start - y.start ||
      (x.player < y.player ? -1 : x.player > y.player ? 1 : 0) ||
      (x.enemy < y.enemy ? -1 : x.enemy > y.enemy ? 1 : 0),
  );
}

function toSpan(s: OpenSpan, ids: string[]): LosSpan {
  return {
    round: s.round,
    player: ids[s.player],
    enemy: ids[s.enemy],
    start: s.start,
    end: s.end,
  };
}
