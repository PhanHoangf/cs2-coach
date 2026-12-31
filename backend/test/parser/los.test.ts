import '../helpers/temp-data-dir';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readMesh, writeMesh } from '../../src/parser/los/mesh';
import { buildBvh, segmentBlocked } from '../../src/parser/los/bvh';

test('TS-181: writeMesh then readMesh returns the same arrays', () => {
  const verts = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0.5]);
  const tris = new Uint32Array([0, 1, 2, 1, 3, 2]);
  const mesh = readMesh(writeMesh(verts, tris));
  assert.deepEqual(Array.from(mesh.verts), Array.from(verts));
  assert.deepEqual(Array.from(mesh.tris), Array.from(tris));
});

test('TS-181: invalid meshes throw', () => {
  const verts = new Float32Array(12);
  const tris = new Uint32Array([0, 1, 2, 1, 2, 3]);
  const good = writeMesh(verts, tris);

  const badMagic = Buffer.from(good);
  badMagic.write('XXXX', 0, 'latin1');
  assert.throws(() => readMesh(badMagic), /Not an AWMH v1 mesh/);

  const badVersion = Buffer.from(good);
  badVersion.writeUInt32LE(2, 4);
  assert.throws(() => readMesh(badVersion), /Not an AWMH v1 mesh/);

  const badCount = Buffer.from(good);
  badCount.writeUInt32LE(3, 12);
  assert.throws(() => readMesh(badCount), /does not match its header/);

  assert.throws(() => readMesh(writeMesh(verts, new Uint32Array([0, 1, 4]))), /index out of range/);
});

// A wall in the plane x = 500, y in [-200, 200], z in [0, 128].
function wall(reversed = false) {
  const verts = new Float32Array([500, -200, 0, 500, 200, 0, 500, 200, 128, 500, -200, 128]);
  const tris = reversed ? new Uint32Array([0, 2, 1, 0, 3, 2]) : new Uint32Array([0, 1, 2, 0, 2, 3]);
  return { verts, tris };
}

test('TS-182: segments against a wall', () => {
  const bvh = buildBvh(wall());
  assert.equal(segmentBlocked(bvh, 0, 0, 64, 1000, 0, 64), true);
  assert.equal(segmentBlocked(bvh, 0, 300, 64, 1000, 300, 64), false);
  assert.equal(segmentBlocked(bvh, 0, 0, 64, 499.5, 0, 64), false);
});

test('TS-182: the same wall with reversed winding still blocks', () => {
  const bvh = buildBvh(wall(true));
  assert.equal(segmentBlocked(bvh, 0, 0, 64, 1000, 0, 64), true);
  assert.equal(segmentBlocked(bvh, 1000, 0, 64, 0, 0, 64), true);
});

test('TS-182: a degenerate triangle does not block', () => {
  const verts = new Float32Array([300, 0, 64, 300, 0, 64, 300, 0, 64]);
  const bvh = buildBvh({ verts, tris: new Uint32Array([0, 1, 2]) });
  assert.equal(segmentBlocked(bvh, 0, 0, 64, 1000, 0, 64), false);
});

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Naive reference: the same two-sided Moller-Trumbore over every triangle.
function naiveBlocked(verts: Float32Array, tris: Uint32Array, a: number[], b: number[]): boolean {
  const [ax, ay, az] = a;
  const dx = b[0] - ax;
  const dy = b[1] - ay;
  const dz = b[2] - az;
  const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const eps = 1 / len;
  for (let t = 0; t < tris.length / 3; t++) {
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
  return false;
}

test('TS-182: brute force over 2,000 random triangles and 2,000 random segments', () => {
  const rand = rng(1);
  const box = 2000;
  const nTris = 2000;
  const verts = new Float32Array(nTris * 9);
  const tris = new Uint32Array(nTris * 3);
  for (let t = 0; t < nTris; t++) {
    const cx = rand() * box;
    const cy = rand() * box;
    const cz = rand() * box;
    for (let k = 0; k < 3; k++) {
      verts[t * 9 + k * 3] = Math.min(box, Math.max(0, cx + (rand() - 0.5) * 200));
      verts[t * 9 + k * 3 + 1] = Math.min(box, Math.max(0, cy + (rand() - 0.5) * 200));
      verts[t * 9 + k * 3 + 2] = Math.min(box, Math.max(0, cz + (rand() - 0.5) * 200));
      tris[t * 3 + k] = t * 3 + k;
    }
  }
  const bvh = buildBvh({ verts, tris });
  let blocked = 0;
  for (let i = 0; i < 2000; i++) {
    const a = [rand() * box, rand() * box, rand() * box];
    const b = [rand() * box, rand() * box, rand() * box];
    const got = segmentBlocked(bvh, a[0], a[1], a[2], b[0], b[1], b[2]);
    assert.equal(got, naiveBlocked(verts, tris, a, b), `segment ${i}`);
    if (got) blocked++;
  }
  assert.ok(blocked > 0 && blocked < 2000, `mixed outcomes, blocked ${blocked}`);
});

// ---- T-18: sight, smoke and spans ----
import {
  computeLosSpans,
  eye,
  inFov,
  visibleAt,
  type Pose,
  type PoseColumns,
  type SmokeCloud,
  type World,
} from '../../src/parser/los/sight';

// Two triangles in the plane x = 500, y in [-100, 100], z in [0, top].
function wallWorld(top = 200, reversed = false): World {
  const verts = new Float32Array([500, -100, 0, 500, 100, 0, 500, 100, top, 500, -100, top]);
  const tris = reversed ? new Uint32Array([0, 2, 1, 0, 3, 2]) : new Uint32Array([0, 1, 2, 0, 2, 3]);
  return { bvh: buildBvh({ verts, tris }) };
}
const emptyWorld = (): World => ({
  bvh: buildBvh({ verts: new Float32Array(0), tris: new Uint32Array(0) }),
});
const pose = (x: number, y: number, z: number, yaw: number, duck = 0, pitch = 0): Pose => ({
  x,
  y,
  z,
  yaw,
  pitch,
  duck,
});
const P = pose(0, 0, 0, 0);
const E = pose(1000, 0, 0, 180);

test('TS-183: eye height and field of view', () => {
  assert.equal(eye(P)[2], 64);
  assert.equal(eye(pose(0, 0, 0, 0, 0.8))[2], 46);
  assert.equal(inFov(pose(0, 0, 0, 359), [1000, 17.45, 64]), true);
  assert.equal(inFov(P, [-1000, 0, 64]), false);
  assert.equal(inFov(P, [1000, 1192, 64], 53), true);
  assert.equal(inFov(P, [1000, 1192, 64], 45), false);
  assert.equal(inFov(P, [70, 0, 0]), false);
  assert.equal(inFov(pose(0, 0, 0, 0, 0.8), [70, 0, 0]), true);
});

test('TS-184: visibility against walls', () => {
  assert.equal(visibleAt(P, E, 0, wallWorld(), []), false);
  assert.equal(visibleAt(P, E, 0, wallWorld(200, true), []), false);
  assert.equal(visibleAt(P, E, 0, emptyWorld(), []), true);
  // The head at z 64 clears a wall 60 high; chest, pelvis and feet do not.
  assert.equal(visibleAt(P, E, 0, wallWorld(60), []), true);
  assert.equal(visibleAt(pose(0, 0, 0, 180), E, 0, emptyWorld(), []), false);
});

test('TS-185: smoke occlusion', () => {
  const world = emptyWorld();
  const cloud = (y = 0): SmokeCloud => ({ x: 500, y, z: 40, r: 144, from: 1000, to: 2000 });
  assert.equal(visibleAt(P, E, 999, world, [cloud()]), true);
  assert.equal(visibleAt(P, E, 1000, world, [cloud()]), false);
  assert.equal(visibleAt(P, E, 1999, world, [cloud()]), false);
  assert.equal(visibleAt(P, E, 2000, world, [cloud()]), true);
  const inside = pose(500, 0, 0, 0);
  assert.equal(visibleAt(inside, pose(1500, 0, 0, 180), 1500, world, [cloud()]), false);
  assert.equal(visibleAt(P, E, 1500, world, [cloud(1000)]), true);
});

interface Row {
  tick: number;
  id: string;
  team: number;
  alive: boolean;
  p: Pose;
}
function columns(rows: Row[]): PoseColumns {
  return {
    tick: rows.map((r) => r.tick),
    steamid: rows.map((r) => r.id),
    X: rows.map((r) => r.p.x),
    Y: rows.map((r) => r.p.y),
    Z: rows.map((r) => r.p.z),
    pitch: rows.map((r) => r.p.pitch),
    yaw: rows.map((r) => r.p.yaw),
    duck_amount: rows.map((r) => r.p.duck),
    is_alive: rows.map((r) => r.alive),
    team_num: rows.map((r) => r.team),
  };
}

function spanFixture(eFacesP: boolean, deadFrom = Infinity) {
  const grid: { tick: number; round: number }[] = [];
  for (let t = 100; t <= 400; t += 2) grid.push({ tick: t, round: 1 });
  for (let t = 402; t <= 600; t += 2) grid.push({ tick: t, round: 2 });
  const open = (t: number) =>
    (t >= 100 && t <= 140) ||
    (t >= 150 && t <= 160) ||
    t === 200 ||
    (t >= 398 && t <= 400) ||
    (t >= 402 && t <= 410);
  const rows: Row[] = [];
  for (const g of grid) {
    rows.push({ tick: g.tick, id: 'P', team: 2, alive: true, p: P });
    rows.push({
      tick: g.tick,
      id: 'E',
      team: 3,
      alive: g.tick < deadFrom,
      p: pose(1000, open(g.tick) ? 300 : 0, 0, eFacesP ? 180 : 0),
    });
  }
  return { grid, pose: columns(rows) };
}

test('TS-186: LOS spans merge within a round and split on gaps and rounds', () => {
  const f = spanFixture(true);
  const spans = computeLosSpans(f.pose, f.grid, wallWorld(), [], 16);
  const expected = [
    { round: 1, start: 100, end: 160 },
    { round: 1, start: 200, end: 200 },
    { round: 1, start: 398, end: 400 },
    { round: 2, start: 402, end: 410 },
  ];
  assert.deepEqual(
    spans.filter((s) => s.player === 'P').map(({ round, start, end }) => ({ round, start, end })),
    expected,
  );
  assert.ok(spans.every((s) => s.enemy === (s.player === 'P' ? 'E' : 'P')));
  assert.deepEqual(
    spans.filter((s) => s.player === 'E').map(({ round, start, end }) => ({ round, start, end })),
    expected,
  );
  const sorted = [...spans].sort((a, b) => a.round - b.round || a.start - b.start);
  assert.deepEqual(
    spans.map((s) => s.start),
    sorted.map((s) => s.start),
  );
});

test('TS-186: only the facing side gets spans', () => {
  const f = spanFixture(false);
  const spans = computeLosSpans(f.pose, f.grid, wallWorld(), [], 16);
  assert.ok(spans.length > 0);
  assert.ok(spans.every((s) => s.player === 'P'));
});

test('TS-186: a dead enemy is no longer tested', () => {
  let calls = 0;
  const base = emptyWorld().bvh;
  const counting: World = {
    bvh: new Proxy(base, {
      get(target, key) {
        if (key === 'nTris') calls++;
        return Reflect.get(target, key);
      },
    }),
  };
  const f = spanFixture(true);
  computeLosSpans(f.pose, f.grid, counting, [], 16);
  const all = calls;
  calls = 0;
  const dead = spanFixture(true, 300);
  computeLosSpans(dead.pose, dead.grid, counting, [], 16);
  // Ticks 300..600 (151 grid ticks) are not tested at all; ticks 100..298 (100 ticks) are.
  assert.ok(calls < all);
  assert.equal(calls, (all / 251) * 100);
  const spans = computeLosSpans(dead.pose, dead.grid, emptyWorld(), [], 16);
  assert.ok(spans.every((s) => s.end < 300));
});

test('TS-186: same-team pairs are never tested', () => {
  const grid = [{ tick: 100, round: 1 }];
  const rows: Row[] = [
    { tick: 100, id: 'A', team: 2, alive: true, p: P },
    { tick: 100, id: 'B', team: 2, alive: true, p: E },
  ];
  assert.deepEqual(computeLosSpans(columns(rows), grid, emptyWorld(), []), []);
});

import * as fs from 'fs';
import * as path from 'path';
import { DIRS } from '../../src/common/storage';
import { cs2Dir } from '../../src/config/env';
import { geometryId, geometryPath, loadWorld } from '../../src/parser/los/map-geometry';

test('TS-187: geometry id and loader', () => {
  const dir = DIRS.maps;
  assert.equal(geometryPath(dir, 'workshop/123/de_x'), null);
  assert.equal(geometryPath(dir, 'de_x'), path.join(dir, 'de_x.mesh'));
  assert.equal(geometryId(path.join(dir, 'de_none.mesh')), null);
  assert.equal(loadWorld(dir, 'de_none'), null);

  const file = path.join(dir, 'de_ok.mesh');
  const verts = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const tris = new Uint32Array([0, 1, 2]);
  fs.writeFileSync(file, writeMesh(verts, tris));
  const id = geometryId(file);
  assert.match(id!, /^[0-9a-f]{16}$/);
  assert.equal(geometryId(file), id);
  assert.equal(loadWorld(dir, 'de_ok')!.id, id);

  verts[0] = 0.5;
  fs.writeFileSync(file, writeMesh(verts, tris));
  const t = new Date(Date.now() + 5000);
  fs.utimesSync(file, t, t);
  assert.notEqual(geometryId(file), id);

  fs.writeFileSync(path.join(dir, 'de_bad.mesh'), 'XXXXXXXXXXXXXXXXXXXXXXXX');
  assert.throws(
    () => loadWorld(dir, 'de_bad'),
    /Map data for de_bad is damaged; run npm run maps:setup again/,
  );

  const before = process.env.CS2_DIR;
  process.env.CS2_DIR = 'C:/x';
  assert.equal(cs2Dir(), 'C:/x');
  if (before === undefined) delete process.env.CS2_DIR;
  else process.env.CS2_DIR = before;
});

// A wall in the plane x = 500 that ends at y = edge. P looks past that edge at E, 1000 units away.
function cornerWorld(edge: number): World {
  const verts = new Float32Array([500, -100, 0, 500, edge, 0, 500, edge, 200, 500, -100, 200]);
  return { bvh: buildBvh({ verts, tris: new Uint32Array([0, 1, 2, 0, 2, 3]) }) };
}

test('a shoulder showing past a corner is enough to see the enemy', () => {
  // E faces P, so their shoulder reaches y = 16. The line to it passes x = 500 at y = 8.
  // Head, chest, pelvis, feet and gun all pass at y = 4.5 or less, behind the wall.
  assert.equal(visibleAt(P, E, 0, cornerWorld(6), []), true);
  assert.equal(visibleAt(P, E, 0, cornerWorld(10), []), false);
});

test('an enemy centred just off screen is seen when a shoulder is on screen', () => {
  // 100 units away and 54 degrees right of where P looks, past the 53 degree edge. E faces P, so
  // one shoulder reaches back inside it.
  const at = (deg: number) => {
    const rad = (deg * Math.PI) / 180;
    return pose(100 * Math.cos(rad), 100 * Math.sin(rad), 0, deg + 180);
  };
  assert.equal(visibleAt(P, at(54), 0, emptyWorld(), []), true);
  assert.equal(visibleAt(P, at(70), 0, emptyWorld(), []), false);
});
