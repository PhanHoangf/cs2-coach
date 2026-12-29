// LOS spike (M0). T-14 part: V-0 probes only (--v0-only). Later tasks extend this file.
// Usage: node -r ts-node/register/transpile-only los-spike.ts <demo...> --me <steamid> --maps <dir> [--cs2 <dir>] --v0-only
import * as fs from 'fs';
import * as path from 'path';
import { parseEvents, parseHeader, parseTicks } from '@laihoe/demoparser2';
import { parseDemo, sid, visTicks, visibleSamples, buildSightingSpans, VisCols } from '../../../backend/src/parser/parse-demo';
import { VIS_STEP } from '../../../backend/src/parser/constants';
import { MatchData } from '../../../backend/src/types';
import { shotPass, weaponClass, weaponClassByLabel, engagements, viewAngleDeg, MAX_SPEED } from '../../../backend/src/analysis/aim';

const argv = process.argv.slice(2);
const opt = (n: string): string | undefined => {
  const i = argv.indexOf('--' + n);
  return i >= 0 ? argv[i + 1] : undefined;
};
const demos: string[] = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith('--')) {
    if (!['--v0-only', '--no-v0', '--t16'].includes(argv[i])) i++;
  } else demos.push(argv[i]);
}
const mapsDir = opt('maps') ?? '';
const cs2Dir = opt('cs2');

// ---- prototype mesh reader (AWMH v1) and flat BVH (ADR-10) ----
interface Mesh {
  verts: Float32Array;
  tris: Uint32Array;
  nTris: number;
}
function readMesh(file: string): Mesh {
  const b = fs.readFileSync(file);
  if (b.toString('latin1', 0, 4) !== 'AWMH' || b.readUInt32LE(4) !== 1) throw new Error('bad AWMH header');
  const nv = b.readUInt32LE(8);
  const nt = b.readUInt32LE(12);
  if (16 + nv * 12 + nt * 12 !== b.length) throw new Error('size mismatch');
  const ab = b.buffer.slice(b.byteOffset + 16, b.byteOffset + b.length);
  const verts = new Float32Array(ab, 0, nv * 3);
  const tris = new Uint32Array(ab, nv * 12, nt * 3);
  for (let i = 0; i < tris.length; i++) if (tris[i] >= nv) throw new Error('index out of range');
  return { verts, tris, nTris: nt };
}

interface Bvh {
  bounds: Float32Array; // 6 per node
  left: Int32Array; // child index, or -1 for leaf
  start: Int32Array;
  count: Int32Array;
  order: Uint32Array;
  nodes: number;
}
function buildBvh(m: Mesh): Bvh {
  const n = m.nTris;
  const cen = new Float32Array(n * 3);
  const tb = new Float32Array(n * 6);
  for (let t = 0; t < n; t++) {
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < 3; k++) {
      const v = m.tris[t * 3 + k] * 3;
      for (let a = 0; a < 3; a++) {
        const x = m.verts[v + a];
        if (x < lo[a]) lo[a] = x;
        if (x > hi[a]) hi[a] = x;
      }
    }
    for (let a = 0; a < 3; a++) {
      tb[t * 6 + a] = lo[a];
      tb[t * 6 + 3 + a] = hi[a];
      cen[t * 3 + a] = (lo[a] + hi[a]) / 2;
    }
  }
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  const cap = Math.max(1, 2 * Math.ceil(n / 4) + 1);
  const bounds = new Float32Array(cap * 6);
  const left = new Int32Array(cap).fill(-1);
  const start = new Int32Array(cap);
  const count = new Int32Array(cap);
  let nodes = 0;
  const LEAF = 4;
  const stack: number[][] = [];
  const alloc = (s: number, c: number): number => {
    const id = nodes++;
    start[id] = s;
    count[id] = c;
    stack.push([id, s, c]);
    return id;
  };
  alloc(0, n);
  while (stack.length) {
    const [id, s, c] = stack.pop()!;
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    const clo = [Infinity, Infinity, Infinity];
    const chi = [-Infinity, -Infinity, -Infinity];
    for (let i = s; i < s + c; i++) {
      const t = order[i];
      for (let a = 0; a < 3; a++) {
        if (tb[t * 6 + a] < lo[a]) lo[a] = tb[t * 6 + a];
        if (tb[t * 6 + 3 + a] > hi[a]) hi[a] = tb[t * 6 + 3 + a];
        const cv = cen[t * 3 + a];
        if (cv < clo[a]) clo[a] = cv;
        if (cv > chi[a]) chi[a] = cv;
      }
    }
    for (let a = 0; a < 3; a++) {
      bounds[id * 6 + a] = lo[a];
      bounds[id * 6 + 3 + a] = hi[a];
    }
    if (c <= LEAF) continue;
    let ax = 0;
    for (let a = 1; a < 3; a++) if (chi[a] - clo[a] > chi[ax] - clo[ax]) ax = a;
    if (chi[ax] - clo[ax] <= 0) continue;
    const mid = (clo[ax] + chi[ax]) / 2;
    let i = s;
    let j = s + c - 1;
    while (i <= j) {
      if (cen[order[i] * 3 + ax] < mid) i++;
      else {
        const t = order[i];
        order[i] = order[j];
        order[j] = t;
        j--;
      }
    }
    const lc = i - s;
    if (lc === 0 || lc === c) continue;
    const l = alloc(s, lc);
    alloc(s + lc, c - lc);
    left[id] = l;
    count[id] = 0;
  }
  return { bounds, left, start, count, order, nodes };
}

// ---- V-0 helpers ----
const MB = 1024 * 1024;
const rss = () => process.memoryUsage().rss;
const line = (s: string) => console.log(s);

function v0Maps(): void {
  line('## V-0 meshes (prototype readMesh + BVH)');
  line('map | mesh bytes | triangles | BVH nodes | load ms | BVH build ms | RSS delta MB (load+build)');
  for (const map of ['de_inferno', 'de_anubis', 'de_dust2']) {
    const f = path.join(mapsDir, map + '.mesh');
    if (!fs.existsSync(f)) {
      line(`${map} | MISSING (spike fail)`);
      continue;
    }
    if (global.gc) global.gc();
    const r0 = rss();
    let t = performance.now();
    const m = readMesh(f);
    const loadMs = performance.now() - t;
    t = performance.now();
    const bvh = buildBvh(m);
    const buildMs = performance.now() - t;
    const dr = (rss() - r0) / MB;
    line(`${map} | ${fs.statSync(f).size} | ${m.nTris} | ${bvh.nodes} | ${loadMs.toFixed(0)} | ${buildMs.toFixed(0)} | ${dr.toFixed(1)}`);
  }
}

function v0Demo(file: string): void {
  line(`\n## V-0 demo ${path.basename(file)}`);
  const buf = fs.readFileSync(file);
  const hdr: any = parseHeader(buf);
  line('parseHeader: ' + JSON.stringify(hdr));
  const warm: any[] = parseEvents(buf, ['round_freeze_end'], [], ['is_warmup_period']) ?? [];
  void warm;
  const extra = ['is_warmup_period'];
  const det: any[] = parseEvents(buf, ['smokegrenade_detonate'], [], extra) ?? [];
  const exp: any[] = parseEvents(buf, ['smokegrenade_expired'], [], extra) ?? [];
  line(`smokegrenade_detonate fields: ${det.length ? Object.keys(det[0]).join(', ') : '(none)'}`);
  line(`smokegrenade_expired fields: ${exp.length ? Object.keys(exp[0]).join(', ') : '(none)'}`);
  if (det.length) line('detonate sample: ' + JSON.stringify(det[0]));
  if (exp.length) line('expired sample: ' + JSON.stringify(exp[0]));
  const live = (r: any) => !r.is_warmup_period;
  const d = det.filter(live);
  const e = exp.filter(live);
  const hasXYZ = d.length > 0 && d.every((r) => r.x != null && r.y != null && r.z != null);
  const hasId = d.length > 0 && d.every((r) => r.entityid != null);
  const expIds = new Map<any, number>();
  for (const r of e) expIds.set(r.entityid, (expIds.get(r.entityid) ?? 0) + 1);
  const matched = d.filter((r) => expIds.get(r.entityid)).length;
  line(`detonations (warmup excluded): ${d.length}, expiries: ${e.length}, x/y/z present: ${hasXYZ}, entityid present: ${hasId}`);
  line(`detonations with matched expiry (by entityid): ${matched}/${d.length} = ${d.length ? ((100 * matched) / d.length).toFixed(1) : 'n/a'}%`);
}

function v0Cs2(): void {
  line('\n## V-0 CS2 install');
  if (!cs2Dir || !fs.existsSync(cs2Dir)) {
    line('not available: no CS2 install on this machine (steam.inf and vpk sizes skipped)');
    return;
  }
  const inf = path.join(cs2Dir, 'game', 'csgo', 'steam.inf');
  line(fs.existsSync(inf) ? fs.readFileSync(inf, 'utf8') : 'steam.inf not found');
}


// ======================= T-15: LOS loop, V-1..V-5, V-7 =======================
const TICK = 64;
const fovList = (opt('fov') ?? '45,53').split(',').map(Number);
const pointsList = (opt('points') ?? 'body,body+gun').split(',');
const FOV_PITCH = 37;
const EYE_Z = 64;
const EYE_Z_DUCKED = 46;
const SMOKE_R = Number(opt('smoke-r') ?? 144);
const SMOKE_Z = 40;
const SMOKE_MAX_SEC = 22;
const SPAN_GAP_SEC = 3;

// segment test against the prototype BVH (any hit, two-sided Moller-Trumbore, 1 unit end margin)
const bvhStack = new Int32Array(256);
function segmentBlocked(m: Mesh, b: Bvh, ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-6) return false;
  const eps = 1 / len;
  const bo = b.bounds;
  const verts = m.verts;
  const tris = m.tris;
  let sp = 0;
  bvhStack[sp++] = 0;
  while (sp > 0) {
    const n = bvhStack[--sp];
    // slab test of the segment (t in [0,1]) with the node box
    let t0 = 0;
    let t1 = 1;
    let miss = false;
    for (let a = 0; a < 3; a++) {
      const o = a === 0 ? ax : a === 1 ? ay : az;
      const d = a === 0 ? dx : a === 1 ? dy : dz;
      const lo = bo[n * 6 + a];
      const hi = bo[n * 6 + 3 + a];
      if (Math.abs(d) < 1e-9) {
        if (o < lo || o > hi) {
          miss = true;
          break;
        }
      } else {
        let ta = (lo - o) / d;
        let tb = (hi - o) / d;
        if (ta > tb) {
          const t = ta;
          ta = tb;
          tb = t;
        }
        if (ta > t0) t0 = ta;
        if (tb < t1) t1 = tb;
        if (t0 > t1) {
          miss = true;
          break;
        }
      }
    }
    if (miss) continue;
    const l = b.left[n];
    if (l >= 0) {
      bvhStack[sp++] = l + 1;
      bvhStack[sp++] = l;
      continue;
    }
    const s = b.start[n];
    const c = b.count[n];
    for (let i = s; i < s + c; i++) {
      const t = b.order[i];
      const i0 = tris[t * 3] * 3;
      const i1 = tris[t * 3 + 1] * 3;
      const i2 = tris[t * 3 + 2] * 3;
      const e1x = verts[i1] - verts[i0];
      const e1y = verts[i1 + 1] - verts[i0 + 1];
      const e1z = verts[i1 + 2] - verts[i0 + 2];
      const e2x = verts[i2] - verts[i0];
      const e2y = verts[i2 + 1] - verts[i0 + 1];
      const e2z = verts[i2 + 2] - verts[i0 + 2];
      const px = dy * e2z - dz * e2y;
      const py = dz * e2x - dx * e2z;
      const pz = dx * e2y - dy * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-12) continue;
      const inv = 1 / det;
      const tx = ax - verts[i0];
      const ty = ay - verts[i0 + 1];
      const tz = az - verts[i0 + 2];
      const u = (tx * px + ty * py + tz * pz) * inv;
      if (u < 0 || u > 1) continue;
      const qx = ty * e1z - tz * e1y;
      const qy = tz * e1x - tx * e1z;
      const qz = tx * e1y - ty * e1x;
      const v = (dx * qx + dy * qy + dz * qz) * inv;
      if (v < 0 || u + v > 1) continue;
      const tt = (e2x * qx + e2y * qy + e2z * qz) * inv;
      if (tt >= eps && tt <= 1 - eps) return true;
    }
  }
  return false;
}

interface PoseRow {
  id: string;
  x: number;
  y: number;
  z: number;
  pitch: number;
  yaw: number;
  duck: number;
  team: number;
  alive: boolean;
}
interface Pose {
  rowsAt: Map<number, PoseRow[]>;
  at: Map<string, PoseRow>;
  roundOf: Map<number, number>;
  cols: VisCols & Record<string, any[]>;
  readMs: number;
}
function loadPose(buf: Buffer, m: MatchData): Pose {
  const roundOf = new Map<number, number>();
  m.rounds.forEach((r, i) => {
    for (const t of visTicks([r], VIS_STEP)) roundOf.set(t, i + 1);
  });
  const t0 = performance.now();
  const cols = parseTicks(
    buf,
    ['X', 'Y', 'Z', 'pitch', 'yaw', 'duck_amount', 'is_alive', 'team_num', 'approximate_spotted_by'],
    [...roundOf.keys()],
    undefined,
    true,
  ) as VisCols & Record<string, any[]>;
  const readMs = performance.now() - t0;
  const rowsAt = new Map<number, PoseRow[]>();
  const at = new Map<string, PoseRow>();
  for (let i = 0; i < cols.tick.length; i++) {
    const id = sid(cols.steamid[i]);
    if (!id) continue;
    const row: PoseRow = {
      id,
      x: cols.X[i],
      y: cols.Y[i],
      z: cols.Z[i],
      pitch: cols.pitch[i],
      yaw: cols.yaw[i],
      duck: cols.duck_amount[i],
      team: cols.team_num[i],
      alive: !!cols.is_alive[i],
    };
    const t = cols.tick[i];
    const list = rowsAt.get(t);
    if (list) list.push(row);
    else rowsAt.set(t, [row]);
    at.set(`${t}:${id}`, row);
  }
  return { rowsAt, at, roundOf, cols, readMs };
}

interface Cloud {
  x: number;
  y: number;
  z: number;
  from: number;
  to: number;
  how: 'id' | 'pos' | 'none';
}
function loadSmokes(buf: Buffer): Cloud[] {
  const extra = ['is_warmup_period'];
  const det: any[] = (parseEvents(buf, ['smokegrenade_detonate'], [], extra) ?? []).filter((r: any) => !r.is_warmup_period);
  const exp: any[] = (parseEvents(buf, ['smokegrenade_expired'], [], extra) ?? []).filter((r: any) => !r.is_warmup_period);
  det.sort((a, b) => a.tick - b.tick);
  exp.sort((a, b) => a.tick - b.tick);
  const used = new Set<any>();
  const out: Cloud[] = [];
  for (const d of det) {
    let e = exp.find((x) => !used.has(x) && x.entityid === d.entityid && x.tick > d.tick);
    let how: Cloud['how'] = 'id';
    if (!e) {
      e = exp.find((x) => !used.has(x) && x.tick > d.tick && Math.hypot(x.x - d.x, x.y - d.y, x.z - d.z) <= 32);
      how = 'pos';
    }
    if (e) used.add(e);
    else how = 'none';
    out.push({ x: d.x, y: d.y, z: d.z + SMOKE_Z, from: d.tick, to: e ? e.tick : d.tick + SMOKE_MAX_SEC * TICK, how });
  }
  return out;
}

function segHitsSphere(ax: number, ay: number, az: number, bx: number, by: number, bz: number, c: Cloud): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const l2 = dx * dx + dy * dy + dz * dz;
  let t = l2 > 0 ? ((c.x - ax) * dx + (c.y - ay) * dy + (c.z - az) * dz) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  const px = ax + t * dx - c.x;
  const py = ay + t * dy - c.y;
  const pz = az + t * dz - c.z;
  return px * px + py * py + pz * pz <= SMOKE_R * SMOKE_R;
}

interface Cfg {
  yaw: number;
  gun: boolean;
  feet: number;
}
const wrap180 = (a: number) => {
  let x = a % 360;
  if (x > 180) x -= 360;
  if (x <= -180) x += 360;
  return x;
};

// target points of E in the test order head, chest, gun, pelvis, left foot, right foot
const PT = new Float64Array(3);
function targetPoint(e: PoseRow, k: number, feet: number): Float64Array {
  const d = e.duck > 0.5;
  const rad = (e.yaw * Math.PI) / 180;
  const fx = Math.cos(rad);
  const fy = Math.sin(rad);
  PT[0] = e.x;
  PT[1] = e.y;
  switch (k) {
    case 0:
      PT[2] = e.z + (d ? EYE_Z_DUCKED : EYE_Z);
      break;
    case 1:
      PT[2] = e.z + (d ? 38 : 52);
      break;
    case 2:
      PT[0] = e.x + 30 * fx + 6 * fy;
      PT[1] = e.y + 30 * fy - 6 * fx;
      PT[2] = e.z + (d ? 40 : 56);
      break;
    case 3:
      PT[2] = e.z + (d ? 28 : 38);
      break;
    case 4:
      PT[0] = e.x - 9 * fy;
      PT[1] = e.y + 9 * fx;
      PT[2] = e.z + feet;
      break;
    default:
      PT[0] = e.x + 9 * fy;
      PT[1] = e.y - 9 * fx;
      PT[2] = e.z + feet;
  }
  return PT;
}

/** Visible ticks per ordered pair, key `round|a|b`. */
function computeVisible(world: { m: Mesh; b: Bvh }, pose: Pose, m: MatchData, clouds: Cloud[], cfg: Cfg): { vis: Map<string, number[]>; ms: number; tests: number } {
  const vis = new Map<string, number[]>();
  let tests = 0;
  const t0 = performance.now();
  const order = [0, 1, 2, 3, 4, 5];
  for (let ri = 0; ri < m.rounds.length; ri++) {
    const round = ri + 1;
    const ticks = visTicks([m.rounds[ri]], VIS_STEP);
    const roundClouds = clouds.filter((c) => c.to > m.rounds[ri].startTick && c.from <= m.rounds[ri].endTick);
    for (const t of ticks) {
      const rows = pose.rowsAt.get(t);
      if (!rows) continue;
      const alive = rows.filter((r) => r.alive && (r.team === 2 || r.team === 3));
      const A = alive.filter((r) => r.team === 2);
      const B = alive.filter((r) => r.team === 3);
      if (!A.length || !B.length) continue;
      const active = roundClouds.filter((c) => c.from <= t && t < c.to);
      for (const a of A) {
        for (const b of B) {
          let headState = -1; // BVH result of the head-to-head segment, shared by both directions
          const see = (p: PoseRow, e: PoseRow): boolean => {
            const ex = p.x;
            const ey = p.y;
            const ez = p.z + (p.duck > 0.5 ? EYE_Z_DUCKED : EYE_Z);
            for (const k of order) {
              if (k === 2 && !cfg.gun) continue;
              const q = targetPoint(e, k, cfg.feet);
              const dx = q[0] - ex;
              const dy = q[1] - ey;
              const dz = q[2] - ez;
              if (Math.abs(wrap180((Math.atan2(dy, dx) * 180) / Math.PI - p.yaw)) > cfg.yaw) continue;
              if (Math.abs(-(Math.atan2(dz, Math.hypot(dx, dy)) * 180) / Math.PI - p.pitch) > FOV_PITCH) continue;
              let smoked = false;
              for (const c of active) {
                if (segHitsSphere(ex, ey, ez, q[0], q[1], q[2], c)) {
                  smoked = true;
                  break;
                }
              }
              if (smoked) continue;
              tests++;
              if (k === 0) {
                if (headState < 0) headState = segmentBlocked(world.m, world.b, ex, ey, ez, q[0], q[1], q[2]) ? 1 : 0;
                if (headState === 0) return true;
              } else if (!segmentBlocked(world.m, world.b, ex, ey, ez, q[0], q[1], q[2])) return true;
            }
            return false;
          };
          if (see(a, b)) push(vis, `${round}|${a.id}|${b.id}`, t);
          if (see(b, a)) push(vis, `${round}|${b.id}|${a.id}`, t);
        }
      }
    }
  }
  return { vis, ms: performance.now() - t0, tests };
}
function push<K, V>(map: Map<K, V[]>, k: K, v: V): void {
  const l = map.get(k);
  if (l) l.push(v);
  else map.set(k, [v]);
}

interface LSpan {
  round: number;
  player: string;
  enemy: string;
  start: number;
  end: number;
}
function toSpans(vis: Map<string, number[]>, mergeSec: number): Map<string, LSpan[]> {
  const gap = mergeSec * TICK;
  const out = new Map<string, LSpan[]>();
  for (const [key, ticks] of vis) {
    const [r, player, enemy] = key.split('|');
    const list: LSpan[] = [];
    let cur: LSpan | null = null;
    for (const t of ticks) {
      if (cur && t - cur.end <= gap) cur.end = t;
      else {
        cur = { round: Number(r), player, enemy, start: t, end: t };
        list.push(cur);
      }
    }
    out.set(key, list);
  }
  return out;
}

const med = (v: number[]): number => {
  if (!v.length) return NaN;
  const s = [...v].sort((a, b) => a - b);
  const h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
};
const q90 = (v: number[]): number => {
  if (!v.length) return NaN;
  const s = [...v].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(0.9 * s.length))];
};
const p1 = (a: number, b: number) => (b ? (100 * a) / b : NaN);
const f = (n: number, d = 1) => (Number.isFinite(n) ? n.toFixed(d) : 'n/a');

interface Elig {
  who: string;
  enemy: string;
  round: number;
  hurtTick: number;
  killTick: number;
  shot?: { pitch: number; yaw: number };
}
function eligibleKills(m: MatchData): { elig: Elig[]; wall: Elig[] } {
  const elig: Elig[] = [];
  const wall: Elig[] = [];
  for (const p of m.players) {
    const pass = shotPass(m, p.steamId);
    for (const e of engagements(m, p.steamId, pass)) {
      const k = e.kill;
      if (!k || k.attacker !== p.steamId || !k.attackerSide || k.attackerSide === k.victimSide) continue;
      const rec: Elig = { who: p.steamId, enemy: e.enemy, round: e.round, hurtTick: e.firstHurt?.tick ?? 0, killTick: k.tick, shot: e.firstShot };
      if (k.wallbang) wall.push(rec);
      else if (e.firstHurt && !k.throughSmoke) elig.push(rec);
    }
  }
  return { elig, wall };
}

function getWeapons(buf: Buffer, cache: Map<string, string>, items: { tick: number; who: string }[]): void {
  const need = items.filter((i) => !cache.has(`${i.tick}:${i.who}`));
  if (!need.length) return;
  const ticks = [...new Set(need.map((i) => i.tick))].sort((a, b) => a - b);
  const rows: any[] = parseTicks(buf, ['active_weapon_name'], ticks) ?? [];
  for (const r of rows) {
    const id = sid(r.steamid);
    if (id) cache.set(`${r.tick}:${id}`, String(r.active_weapon_name ?? '').replace(/^weapon_/, ''));
  }
  for (const i of need) if (!cache.has(`${i.tick}:${i.who}`)) cache.set(`${i.tick}:${i.who}`, '');
}

interface Result {
  v1: number;
  v1me: number;
  nElig: number;
  ttdA: number;
  ttdB: number;
  ge1A: number;
  ge1B: number;
  nA: number;
  nB: number;
  ttdAme: number;
  ttdBme: number;
  plc: number;
  plcN: number;
  v4: number;
  nV4: number;
  wallNoLos: number;
  nWall: number;
  v5: number;
  nFlag: number;
  lagMed: number;
  lagP90: number;
}
function evaluate(
  buf: Buffer,
  m: MatchData,
  pose: Pose,
  vis: Map<string, number[]>,
  mergeSec: number,
  ek: { elig: Elig[]; wall: Elig[] },
  flagSpans: LSpan[],
  weapons: Map<string, string>,
  me: string | undefined,
): Result {
  const spans = toSpans(vis, mergeSec);
  const gap = SPAN_GAP_SEC * TICK;
  const blinds = m.blinds ?? [];
  const picks: { e: Elig; fsA: number; fsB: number }[] = [];
  for (const e of ek.elig) {
    const mine = spans.get(`${e.round}|${e.who}|${e.enemy}`) ?? [];
    let best = -1;
    for (let i = 0; i < mine.length; i++) {
      const s = mine[i];
      if (s.start < e.hurtTick && s.end + gap >= e.hurtTick && (best < 0 || s.start > mine[best].start)) best = i;
    }
    if (best < 0) continue;
    let fsB = mine[best].start;
    let idx = best;
    while (idx > 0 && mine[idx].start - mine[idx - 1].end < gap) {
      idx--;
      fsB = Math.min(fsB, mine[idx].start);
    }
    picks.push({ e, fsA: mine[best].start, fsB });
  }
  getWeapons(buf, weapons, picks.flatMap((p) => [{ tick: p.fsA, who: p.e.who }, { tick: p.fsB, who: p.e.who }]));
  const ok = (who: string, fs: number) =>
    weaponClassByLabel(weapons.get(`${fs}:${who}`) ?? '') !== null &&
    !blinds.some((b) => b.victim === who && b.tick <= fs && fs <= b.tick + b.duration * TICK);
  const ms = (p: { e: Elig }, fs: number) => ((p.e.hurtTick - fs) / TICK) * 1000;
  const ttdOf = (list: typeof picks, rule: 'A' | 'B') =>
    list.filter((p) => ok(p.e.who, rule === 'A' ? p.fsA : p.fsB)).map((p) => ms(p, rule === 'A' ? p.fsA : p.fsB));
  const mineP = me ? picks.filter((p) => p.e.who === me) : [];
  const a = ttdOf(picks, 'A');
  const b = ttdOf(picks, 'B');
  const cut = (v: number[]) => v.filter((x) => x < 1000);
  const plc: number[] = [];
  for (const p of picks) {
    if (!p.e.shot || !ok(p.e.who, p.fsA)) continue;
    const row = pose.at.get(`${p.fsA}:${p.e.who}`);
    if (row) plc.push(viewAngleDeg({ pitch: row.pitch, yaw: row.yaw }, p.e.shot));
  }
  // V-4: LOS killer -> victim on the kill's grid tick or the 2 grid ticks before it
  const losNear = (e: Elig): boolean => {
    const ticks = vis.get(`${e.round}|${e.who}|${e.enemy}`);
    if (!ticks) return false;
    const g = Math.floor(e.killTick / VIS_STEP) * VIS_STEP;
    return ticks.some((t) => t <= g && t >= g - 2 * VIS_STEP);
  };
  const v4 = ek.elig.filter(losNear).length;
  const wallLos = ek.wall.filter(losNear).length;
  // V-5: flag spans overlapping a LOS span of the same pair
  let overlap = 0;
  const lag: number[] = [];
  for (const fsp of flagSpans) {
    const mine = spans.get(`${fsp.round}|${fsp.player}|${fsp.enemy}`) ?? [];
    const o = mine.filter((s) => s.start <= fsp.end && fsp.start <= s.end);
    if (!o.length) continue;
    overlap++;
    lag.push(((fsp.start - Math.min(...o.map((s) => s.start))) / TICK) * 1000);
  }
  return {
    v1: p1(picks.length, ek.elig.length),
    v1me: me ? p1(mineP.length, ek.elig.filter((e) => e.who === me).length) : NaN,
    nElig: ek.elig.length,
    ttdA: med(cut(a)),
    ttdB: med(cut(b)),
    ge1A: p1(a.filter((x) => x >= 1000).length, a.length),
    ge1B: p1(b.filter((x) => x >= 1000).length, b.length),
    nA: cut(a).length,
    nB: cut(b).length,
    ttdAme: me ? med(cut(ttdOf(mineP, 'A'))) : NaN,
    ttdBme: me ? med(cut(ttdOf(mineP, 'B'))) : NaN,
    plc: med(plc),
    plcN: plc.length,
    v4: p1(v4, ek.elig.length),
    nV4: ek.elig.length,
    wallNoLos: p1(ek.wall.length - wallLos, ek.wall.length),
    nWall: ek.wall.length,
    v5: p1(overlap, flagSpans.length),
    nFlag: flagSpans.length,
    lagMed: med(lag),
    lagP90: q90(lag),
  };
}

const inR = (v: number, lo: number, hi: number) => Number.isFinite(v) && v >= lo && v <= hi;
function passes(r: Result): { v1: boolean; v2: boolean; v3: boolean; v4: boolean; v5: boolean; rule: 'A' | 'B' } {
  const aIn = inR(r.ttdA, 450, 750);
  const bIn = inR(r.ttdB, 450, 750);
  const rule: 'A' | 'B' = !aIn && bIn ? 'B' : 'A';
  return {
    v1: r.v1 >= 90,
    v2: rule === 'A' ? aIn : bIn,
    v3: inR(r.plc, 5, 13),
    v4: r.v4 >= 95,
    v5: r.v5 >= 85,
    rule,
  };
}
function row(label: string, r: Result, ms?: number): string {
  const p = passes(r);
  const ok = (b: boolean) => (b ? 'ok' : 'FAIL');
  return (
    `${label.padEnd(26)} | V1 ${f(r.v1)}% ${ok(p.v1)} (n ${r.nElig}, me ${f(r.v1me)}%)` +
    ` | V2 A ${f(r.ttdA, 0)} B ${f(r.ttdB, 0)} ms rule ${p.rule} ${ok(p.v2)} (n ${r.nA}/${r.nB}; >=1s A ${f(r.ge1A, 0)}% B ${f(r.ge1B, 0)}%; me A ${f(r.ttdAme, 0)} B ${f(r.ttdBme, 0)})` +
    ` | V3 ${f(r.plc)} deg ${ok(p.v3)} (n ${r.plcN})` +
    ` | V4 ${f(r.v4)}% ${ok(p.v4)} (wallbang no-LOS ${f(r.wallNoLos)}% of ${r.nWall})` +
    ` | V5 ${f(r.v5)}% ${ok(p.v5)} (flag spans ${r.nFlag}; lag med ${f(r.lagMed, 0)} p90 ${f(r.lagP90, 0)} ms)` +
    (ms !== undefined ? ` | los ${(ms / 1000).toFixed(1)} s` : '')
  );
}

/** Why a kill has no LOS near the kill tick: per grid tick, per target point: F=outside FOV, S=smoke, B=BVH blocked, .=clear. */
function diagV4(world: { m: Mesh; b: Bvh }, pose: Pose, clouds: Cloud[], elig: Elig[], vis: Map<string, number[]>, cfg: Cfg): void {
  line('V-4 diagnostic (kills with no LOS at kill grid tick or the 2 before)');
  for (const e of elig) {
    const ticks = vis.get(`${e.round}|${e.who}|${e.enemy}`) ?? [];
    const g = Math.floor(e.killTick / VIS_STEP) * VIS_STEP;
    if (ticks.some((t) => t <= g && t >= g - 2 * VIS_STEP)) continue;
    const parts: string[] = [];
    for (const t of [g, g - 2, g - 4, g - 8]) {
      const k = pose.at.get(`${t}:${e.who}`);
      const v = pose.at.get(`${t}:${e.enemy}`);
      if (!k || !v) { parts.push(`t-${g - t}: no row`); continue; }
      if (!k.alive || !v.alive) { parts.push(`t-${g - t}: dead k=${k.alive} v=${v.alive}`); continue; }
      const ex = k.x, ey = k.y, ez = k.z + (k.duck > 0.5 ? EYE_Z_DUCKED : EYE_Z);
      let flags = '';
      for (let i = 0; i < 6; i++) {
        const q = targetPoint(v, i, cfg.feet);
        const dx = q[0] - ex, dy = q[1] - ey, dz = q[2] - ez;
        const yawOff = Math.abs(wrap180((Math.atan2(dy, dx) * 180) / Math.PI - k.yaw));
        const pitOff = Math.abs(-(Math.atan2(dz, Math.hypot(dx, dy)) * 180) / Math.PI - k.pitch);
        if (yawOff > cfg.yaw || pitOff > FOV_PITCH) { flags += 'F'; continue; }
        if (clouds.some((c) => c.from <= t && t < c.to && segHitsSphere(ex, ey, ez, q[0], q[1], q[2], c))) { flags += 'S'; continue; }
        flags += segmentBlocked(world.m, world.b, ex, ey, ez, q[0], q[1], q[2]) ? 'B' : '.';
      }
      parts.push(`t-${g - t}: dist ${Math.hypot(v.x - k.x, v.y - k.y, v.z - k.z).toFixed(0)} pts[head,chest,gun,pelvis,lf,rf]=${flags}`);
    }
    line(`  round ${e.round} ${e.who.slice(-4)}->${e.enemy.slice(-4)} kill ${e.killTick}: ${parts.join(' | ')}`);
  }
}

function t15Demo(file: string): void {
  line(`\n## T-15 demo ${path.basename(file)}`);
  const buf = fs.readFileSync(file);
  const demoId = path.basename(file, '.dem');
  const m = parseDemo(buf, demoId);
  const meId = opt('me');
  line(`map ${m.map}, rounds ${m.rounds.length}, kills ${m.kills.length}, players ${m.players.length}`);
  const meshFile = path.join(mapsDir, m.map + '.mesh');
  if (!fs.existsSync(meshFile)) {
    line(`geometry for ${m.map}: MISSING (spike fail)`);
    return;
  }
  const mesh = readMesh(meshFile);
  const bvh = buildBvh(mesh);
  const world = { m: mesh, b: bvh };
  const pose = loadPose(buf, m);
  line(`pose read ${pose.readMs.toFixed(0)} ms, grid ticks ${pose.roundOf.size}, rows ${pose.cols.tick.length}`);
  const clouds = loadSmokes(buf);
  line(`smoke clouds ${clouds.length}: paired by entityid ${clouds.filter((c) => c.how === 'id').length}, by position ${clouds.filter((c) => c.how === 'pos').length}, fallback ${SMOKE_MAX_SEC} s ${clouds.filter((c) => c.how === 'none').length}`);
  const ek = eligibleKills(m);
  line(`eligible kills ${ek.elig.length}, wallbang kills ${ek.wall.length}`);
  // radar flag spans merged at 0.25 s, from the same pose read
  const flagSamples = new Map<number, { tick: number; viewer: string; target: string }[]>();
  for (const s of visibleSamples(pose.cols)) {
    const r = pose.roundOf.get(s.tick);
    if (r !== undefined) push(flagSamples, r, s);
  }
  const flagSpans: LSpan[] = [];
  for (const [r, samples] of flagSamples) flagSpans.push(...buildSightingSpans(samples, r, 0.25 * TICK));
  const weapons = new Map<string, string>();

  const cfgs: { label: string; cfg: Cfg }[] = [];
  for (const yaw of fovList) {
    for (const pts of pointsList) cfgs.push({ label: `FOV ${yaw} ${pts} merge 0.25`, cfg: { yaw, gun: pts === 'body+gun', feet: 12 } });
  }
  const def: Cfg = { yaw: 53, gun: true, feet: 12 };
  const results: { label: string; cfg: Cfg; r: Result }[] = [];
  let defVis: Map<string, number[]> | null = null;
  for (const c of cfgs) {
    const out = computeVisible(world, pose, m, clouds, c.cfg);
    const r = evaluate(buf, m, pose, out.vis, 0.25, ek, flagSpans, weapons, meId);
    results.push({ ...c, r });
    line(row(c.label, r, out.ms) + ` | seg tests ${out.tests}`);
    if (c.cfg.yaw === def.yaw && c.cfg.gun === def.gun) {
      defVis = out.vis;
      const r5 = evaluate(buf, m, pose, out.vis, 0.5, ek, flagSpans, weapons, meId);
      line(row('FOV 53 body+gun merge 0.5', r5) + '  [reported, not gated]');
    }
  }
  if (defVis) {
    const out = computeVisible(world, pose, m, clouds, { ...def, feet: 4 });
    line(row('FOV 53 body+gun feet 4', evaluate(buf, m, pose, out.vis, 0.25, ek, flagSpans, weapons, meId), out.ms) + '  [reported, not gated]');
  } else line('default cell FOV 53 body+gun not in the run, merge/feet variants skipped');
  if (defVis && argv.includes('--diag-v4')) diagV4(world, pose, clouds, ek.elig, defVis, def);
}

// ======================= T-16: V-6 (with and without smoke) and V-9 =======================
interface C6 {
  allShots: number; allHits: number; shots: number; hits: number; sprayShots: number; sprayHits: number;
  hitShotsAll: number; headHitShotsAll: number; hitShotsSight: number; headHitShotsSight: number; counted: number; strafed: number;
}
const z6 = (): C6 => ({ allShots: 0, allHits: 0, shots: 0, hits: 0, sprayShots: 0, sprayHits: 0, hitShotsAll: 0, headHitShotsAll: 0, hitShotsSight: 0, headHitShotsSight: 0, counted: 0, strafed: 0 });
const REF6 = { acc: [21, 46], spray: [17, 53], head: [5, 24], strafe: [65, 90], all: [14, 30] } as const;
const mk = (v: number, r: readonly number[]) => (Number.isFinite(v) ? (v >= r[0] && v <= r[1] ? 'in' : 'OUT') : 'n/a');

function v6Counts(
  m: MatchData,
  spans: Map<string, LSpan[]>,
  det: Map<string, any>,
  hurtGroup: Map<unknown, string>,
): Map<string, C6> {
  // sight windows [start, end + 1 s] per player and round, merged
  const win = new Map<string, [number, number][]>();
  const raw = new Map<string, [number, number][]>();
  for (const list of spans.values()) {
    for (const s of list) push(raw, `${s.player}|${s.round}`, [s.start, s.end + TICK] as [number, number]);
  }
  for (const [k, iv] of raw) {
    iv.sort((a, b) => a[0] - b[0]);
    const w: [number, number][] = [];
    for (const x of iv) {
      const last = w[w.length - 1];
      if (last && x[0] <= last[1]) last[1] = Math.max(last[1], x[1]);
      else w.push([x[0], x[1]]);
    }
    win.set(k, w);
  }
  const out = new Map<string, C6>();
  for (const p of m.players) {
    const c = z6();
    const pass = shotPass(m, p.steamId);
    const shotHurts = new Map<number, unknown[]>();
    for (const [h, i] of pass.hurtShot) push(shotHurts, i, h);
    const shots = pass.shots;
    const spray = new Array<boolean>(shots.length).fill(false);
    let runStart = 0;
    const closeRun = (end: number) => {
      if (end - runStart >= 3) for (let k = runStart; k < end; k++) spray[k] = true;
    };
    for (let i = 1; i <= shots.length; i++) {
      const cont =
        i < shots.length &&
        shots[i].weapon === shots[i - 1].weapon &&
        shots[i].round === shots[i - 1].round &&
        weaponClass(shots[i].weapon) === 'rifle' &&
        shots[i].tick - shots[i - 1].tick <= 0.2 * TICK;
      if (!cont) {
        closeRun(i);
        runStart = i;
      }
    }
    shots.forEach((s, i) => {
      const cls = weaponClass(s.weapon);
      if (cls === null) return;
      const hit = shotHurts.has(i);
      const sight = (win.get(`${p.steamId}|${s.round}`) ?? []).some(([a, b]) => s.tick >= a && s.tick <= b);
      const head = (shotHurts.get(i) ?? []).some((h) => hurtGroup.get(h) === 'head');
      c.allShots++;
      if (hit) c.allHits++;
      if (s.weapon !== 'awp' && hit) {
        c.hitShotsAll++;
        if (head) c.headHitShotsAll++;
      }
      if (!sight) return;
      c.shots++;
      if (hit) c.hits++;
      if (s.weapon !== 'awp' && hit) {
        c.hitShotsSight++;
        if (head) c.headHitShotsSight++;
      }
      if (spray[i]) {
        c.sprayShots++;
        if (hit) c.sprayHits++;
      }
      if (cls === 'rifle') {
        const d = det.get(`${s.tick}:${s.shooter}`);
        const max = MAX_SPEED[s.weapon];
        if (!d || max === undefined || Number(d.duck_amount) > 0.5) return;
        const sp = Math.hypot(Number(d.velocity_X), Number(d.velocity_Y));
        if (!Number.isFinite(sp) || sp > 1.5 * max) return;
        c.counted++;
        if (sp <= 0.34 * max) c.strafed++;
      }
    });
    out.set(p.steamId, c);
  }
  return out;
}
function v6Line(name: string, c: C6): string {
  const acc = p1(c.hits, c.shots);
  const spray = p1(c.sprayHits, c.sprayShots);
  const head = p1(c.headHitShotsAll, c.hitShotsAll);
  const headSight = p1(c.headHitShotsSight, c.hitShotsSight);
  const strafe = p1(c.strafed, c.counted);
  const all = p1(c.allHits, c.allShots);
  return (
    `${name.padEnd(12)} | in-sight acc ${f(acc)}% ${mk(acc, REF6.acc)} (${c.hits}/${c.shots})` +
    ` | spray ${f(spray)}% ${mk(spray, REF6.spray)} (${c.sprayHits}/${c.sprayShots})` +
    ` | head H ${f(head)}% ${mk(head, REF6.head)} (${c.headHitShotsAll}/${c.hitShotsAll}; in-sight hits only ${f(headSight)}%)` +
    ` | strafe ${f(strafe)}% ${mk(strafe, REF6.strafe)} (${c.strafed}/${c.counted})` +
    ` | all-shots ${f(all)}% ${mk(all, REF6.all)} (${c.allHits}/${c.allShots})` +
    ` | shots kept ${f(p1(c.shots, c.allShots))}%`
  );
}
const sum6 = (list: C6[]): C6 => {
  const t = z6();
  for (const c of list) for (const k of Object.keys(t) as (keyof C6)[]) t[k] += c[k];
  return t;
};

function t16Demo(file: string): void {
  line(`\n## T-16 demo ${path.basename(file)}`);
  const buf = fs.readFileSync(file);
  const m = parseDemo(buf, path.basename(file, '.dem'));
  const meId = opt('me');
  const nRounds = m.rounds.length;
  line(`map ${m.map}, rounds ${nRounds}, kills ${m.kills.length}, players ${m.players.length}, shots ${m.shots.length}, hurts ${m.hurts.length}`);
  const meshFile = path.join(mapsDir, m.map + '.mesh');
  if (!fs.existsSync(meshFile)) {
    line(`geometry for ${m.map}: MISSING (spike fail)`);
    return;
  }
  const geoBytes = fs.statSync(meshFile).size;
  let t0 = performance.now();
  const mesh = readMesh(meshFile);
  const loadMs = performance.now() - t0;
  t0 = performance.now();
  const bvh = buildBvh(mesh);
  const buildMs = performance.now() - t0;
  const world = { m: mesh, b: bvh };
  const pose = loadPose(buf, m);
  const grid = [...pose.roundOf.keys()];
  const clouds = loadSmokes(buf);
  const cfg: Cfg = { yaw: 53, gun: true, feet: 12 };

  // pose read delta: v3 call (3 props) against the 9-prop call, median of 3
  const timeCall = (props: string[]) => {
    const a = performance.now();
    parseTicks(buf, props, grid, undefined, true);
    return performance.now() - a;
  };
  const t3: number[] = [];
  const t9: number[] = [];
  const lean = argv.includes("--lean");
  for (let k = 0; k < (lean ? 0 : 3); k++) {
    t3.push(timeCall(['approximate_spotted_by', 'team_num', 'is_alive']));
    t9.push(timeCall(['approximate_spotted_by', 'team_num', 'is_alive', 'X', 'Y', 'Z', 'pitch', 'yaw', 'duck_amount']));
  }
  const poseDelta = med(t9) - med(t3);

  // detail call: v3 props against v3 props + velocity + duck
  const shotTicks = [...new Set(m.shots.map((s) => s.tick))].sort((a, b) => a - b);
  const timeDetail = (props: string[]) => {
    const a = performance.now();
    const rows = parseTicks(buf, props, shotTicks) ?? [];
    return { ms: performance.now() - a, rows };
  };
  const d5: number[] = [];
  const d8: number[] = [];
  let detRows: any[] = [];
  for (let k = 0; k < (lean ? 1 : 3); k++) {
    if (!lean) d5.push(timeDetail(['X', 'Y', 'pitch', 'yaw', 'active_weapon_name']).ms);
    const r = timeDetail(['X', 'Y', 'pitch', 'yaw', 'active_weapon_name', 'velocity_X', 'velocity_Y', 'duck_amount']);
    d8.push(r.ms);
    detRows = r.rows as any[];
  }
  const detailDelta = med(d8) - med(d5);
  const det = new Map<string, any>();
  for (const r of detRows) {
    const id = sid(r.steamid);
    if (id) det.set(`${r.tick}:${id}`, r);
  }
  // hitgroup per hurt (events call, matched on tick/attacker/victim/dmg)
  const hgRows: any[] = parseEvents(buf, ['player_hurt'], [], ['is_warmup_period']) ?? [];
  const hgQueue = new Map<string, string[]>();
  for (const r of hgRows) {
    if (r.is_warmup_period) continue;
    push(hgQueue, `${r.tick}|${sid(r.attacker_steamid)}|${sid(r.user_steamid)}|${Math.round(Number(r.dmg_health))}`, String(r.hitgroup));
  }
  const hurtGroup = new Map<unknown, string>();
  for (const h of m.hurts) {
    const q = hgQueue.get(`${h.tick}|${h.attacker}|${h.victim}|${Math.round(h.damage)}`);
    if (q?.length) hurtGroup.set(h, q.shift()!);
  }

  line(`\n### V-6 (cell FOV 53 body+gun, merge 0.25, feet 12; reference marks only, not gated)`);
  let losMsOn = 0;
  let spanCount = 0;
  let spanBytes = 0;
  for (const smoke of lean ? [true] : [true, false]) {
    const out = computeVisible(world, pose, m, smoke ? clouds : [], cfg);
    if (smoke) losMsOn = out.ms;
    const spans = toSpans(out.vis, 0.25);
    if (smoke) {
      const flat = [...spans.values()].flat().map((s) => ({ round: s.round, player: s.player, enemy: s.enemy, start: s.start, end: s.end }));
      spanCount = flat.length;
      spanBytes = Buffer.byteLength(JSON.stringify(flat));
    }
    const per = v6Counts(m, spans, det, hurtGroup);
    line(`smoke ${smoke ? 'on' : 'off'} (los loop ${(out.ms / 1000).toFixed(1)} s, ${out.tests} segment tests)`);
    line('  ' + v6Line('MATCH pooled', sum6([...per.values()])));
    if (meId && per.has(meId)) line('  ' + v6Line('ME', per.get(meId)!));
  }

  // V-9
  const v3Bytes = Buffer.byteLength(JSON.stringify(m));
  const extraDetailBytes = m.shots.length * 15 + m.hurts.length * 20;
  const extraBytes = spanBytes + extraDetailBytes;
  const scaled = (extraBytes * 30) / nRounds;
  const extraSec = (poseDelta + loadMs + buildMs + losMsOn + detailDelta) / 1000;
  const peakMb = process.resourceUsage().maxRSS / 1024; // maxRSS is in KB
  line(`\n### V-9`);
  line(`pose read delta (3 -> 9 props, median of 3) ${poseDelta.toFixed(0)} ms (3 props ${med(t3).toFixed(0)}, 9 props ${med(t9).toFixed(0)})`);
  line(`mesh load ${loadMs.toFixed(0)} ms, BVH build ${buildMs.toFixed(0)} ms, LOS loop single-thread ${losMsOn.toFixed(0)} ms (smoke on)`);
  line(`detail call delta (5 -> 8 props, median of 3) ${detailDelta.toFixed(0)} ms (5 props ${med(d5).toFixed(0)}, 8 props ${med(d8).toFixed(0)}); the hitgroup events call is an extra parseEvents and is not in this delta`);
  line(`extra parse time = ${extraSec.toFixed(1)} s (budget +30 s; v3 median 2900 ms)`);
  line(`spans ${spanCount}, span JSON ${spanBytes} B, ducked/hitgroup (shots ${m.shots.length} x 15 + hurts ${m.hurts.length} x 20) ${extraDetailBytes} B, total ${extraBytes} B, scaled to 30 rounds ${(scaled / 1048576).toFixed(2)} MB (budget 1 MB); v3 JSON ${v3Bytes} B`);
  line(`geometry ${path.basename(meshFile)} ${(geoBytes / 1048576).toFixed(2)} MB (limit 100 MB per map)`);
  line(`child peak RSS (whole fresh process, includes v3 parseDemo and the spike prototypes): ${peakMb.toFixed(0)} MB (limit 2048 MB)`);
}

function main(): void {
  if (!argv.includes('--no-v0')) {
    v0Maps();
    v0Cs2();
  }
  for (const d of demos) {
    if (!fs.existsSync(d)) {
      line(`\n## demo ${d}: not available`);
      continue;
    }
    if (argv.includes('--v0-only')) v0Demo(d);
    else if (argv.includes('--t16')) t16Demo(d);
    else t15Demo(d);
  }
}
main();
