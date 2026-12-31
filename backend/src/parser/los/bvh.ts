import type { Mesh } from './mesh';

/**
 * Flat bounding volume hierarchy over de-indexed triangles.
 * `info` holds two ints per node: an inner node has [left child, 0] (the right child is left + 1),
 * a leaf has [first triangle, triangle count], counted in `tris` order.
 */
export interface Bvh {
  nTris: number;
  tris: Float32Array; // 9 floats per triangle, in leaf order
  bounds: Float32Array; // 6 floats per node: min xyz, max xyz
  info: Int32Array;
  nodes: number;
  /** The triangle that blocked the last blocked segment, tried first: neighbouring rays often share it. -1 for none. */
  lastHit: number;
}

const LEAF_MAX = 4;
const BINS = 12;
const EPSILON = 1; // world units kept clear at both segment ends
const STACK_SIZE = 1024;
const stack = new Int32Array(STACK_SIZE);

function area(lx: number, ly: number, lz: number, hx: number, hy: number, hz: number): number {
  const dx = hx - lx;
  const dy = hy - ly;
  const dz = hz - lz;
  return 2 * (dx * dy + dy * dz + dz * dx);
}

export function buildBvh(mesh: Mesh): Bvh {
  const n = mesh.tris.length / 3;
  const tb = new Float32Array(n * 6); // triangle bounds
  const cen = new Float32Array(n * 3);
  for (let t = 0; t < n; t++) {
    for (let a = 0; a < 3; a++) {
      const x0 = mesh.verts[mesh.tris[t * 3] * 3 + a];
      const x1 = mesh.verts[mesh.tris[t * 3 + 1] * 3 + a];
      const x2 = mesh.verts[mesh.tris[t * 3 + 2] * 3 + a];
      const lo = Math.min(x0, x1, x2);
      const hi = Math.max(x0, x1, x2);
      tb[t * 6 + a] = lo;
      tb[t * 6 + 3 + a] = hi;
      cen[t * 3 + a] = (lo + hi) / 2;
    }
  }
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;

  let cap = Math.max(16, Math.ceil(n / 2));
  let bounds = new Float32Array(cap * 6);
  let info = new Int32Array(cap * 2);
  let nodes = 0;
  const alloc = (): number => {
    if (nodes === cap) {
      cap *= 2;
      const nb = new Float32Array(cap * 6);
      nb.set(bounds);
      bounds = nb;
      const ni = new Int32Array(cap * 2);
      ni.set(info);
      info = ni;
    }
    return nodes++;
  };

  const work: number[] = [];
  const root = alloc();
  work.push(root, 0, n);
  const binCount = new Int32Array(BINS);
  const binBox = new Float64Array(BINS * 6);
  const rightArea = new Float64Array(BINS);
  const rightCount = new Int32Array(BINS);

  while (work.length) {
    const c = work.pop()!;
    const s = work.pop()!;
    const id = work.pop()!;
    let lx = Infinity;
    let ly = Infinity;
    let lz = Infinity;
    let hx = -Infinity;
    let hy = -Infinity;
    let hz = -Infinity;
    const clo = [Infinity, Infinity, Infinity];
    const chi = [-Infinity, -Infinity, -Infinity];
    for (let i = s; i < s + c; i++) {
      const t = order[i];
      if (tb[t * 6] < lx) lx = tb[t * 6];
      if (tb[t * 6 + 1] < ly) ly = tb[t * 6 + 1];
      if (tb[t * 6 + 2] < lz) lz = tb[t * 6 + 2];
      if (tb[t * 6 + 3] > hx) hx = tb[t * 6 + 3];
      if (tb[t * 6 + 4] > hy) hy = tb[t * 6 + 4];
      if (tb[t * 6 + 5] > hz) hz = tb[t * 6 + 5];
      for (let a = 0; a < 3; a++) {
        const v = cen[t * 3 + a];
        if (v < clo[a]) clo[a] = v;
        if (v > chi[a]) chi[a] = v;
      }
    }
    if (c > 0) {
      bounds.set([lx, ly, lz, hx, hy, hz], id * 6);
    }
    if (c <= LEAF_MAX) {
      info[id * 2] = s;
      info[id * 2 + 1] = c;
      continue;
    }

    // Binned SAH over the three axes.
    let bestCost = Infinity;
    let bestAxis = -1;
    let bestSplit = -1;
    for (let a = 0; a < 3; a++) {
      const ext = chi[a] - clo[a];
      if (ext <= 0) continue;
      binCount.fill(0);
      for (let b = 0; b < BINS; b++) {
        binBox[b * 6] = binBox[b * 6 + 1] = binBox[b * 6 + 2] = Infinity;
        binBox[b * 6 + 3] = binBox[b * 6 + 4] = binBox[b * 6 + 5] = -Infinity;
      }
      for (let i = s; i < s + c; i++) {
        const t = order[i];
        const b = Math.min(BINS - 1, Math.floor(((cen[t * 3 + a] - clo[a]) / ext) * BINS));
        binCount[b]++;
        for (let k = 0; k < 3; k++) {
          if (tb[t * 6 + k] < binBox[b * 6 + k]) binBox[b * 6 + k] = tb[t * 6 + k];
          if (tb[t * 6 + 3 + k] > binBox[b * 6 + 3 + k]) binBox[b * 6 + 3 + k] = tb[t * 6 + 3 + k];
        }
      }
      // Suffix sweep for the right side of every split plane.
      let rx0 = Infinity;
      let ry0 = Infinity;
      let rz0 = Infinity;
      let rx1 = -Infinity;
      let ry1 = -Infinity;
      let rz1 = -Infinity;
      let rc = 0;
      for (let b = BINS - 1; b >= 1; b--) {
        if (binCount[b] > 0) {
          rx0 = Math.min(rx0, binBox[b * 6]);
          ry0 = Math.min(ry0, binBox[b * 6 + 1]);
          rz0 = Math.min(rz0, binBox[b * 6 + 2]);
          rx1 = Math.max(rx1, binBox[b * 6 + 3]);
          ry1 = Math.max(ry1, binBox[b * 6 + 4]);
          rz1 = Math.max(rz1, binBox[b * 6 + 5]);
          rc += binCount[b];
        }
        rightCount[b] = rc;
        rightArea[b] = rc > 0 ? area(rx0, ry0, rz0, rx1, ry1, rz1) : 0;
      }
      let lx0 = Infinity;
      let ly0 = Infinity;
      let lz0 = Infinity;
      let lx1 = -Infinity;
      let ly1 = -Infinity;
      let lz1 = -Infinity;
      let lc = 0;
      for (let b = 0; b < BINS - 1; b++) {
        if (binCount[b] > 0) {
          lx0 = Math.min(lx0, binBox[b * 6]);
          ly0 = Math.min(ly0, binBox[b * 6 + 1]);
          lz0 = Math.min(lz0, binBox[b * 6 + 2]);
          lx1 = Math.max(lx1, binBox[b * 6 + 3]);
          ly1 = Math.max(ly1, binBox[b * 6 + 4]);
          lz1 = Math.max(lz1, binBox[b * 6 + 5]);
          lc += binCount[b];
        }
        const r = rightCount[b + 1];
        if (lc === 0 || r === 0) continue;
        const cost = area(lx0, ly0, lz0, lx1, ly1, lz1) * lc + rightArea[b + 1] * r;
        if (cost < bestCost) {
          bestCost = cost;
          bestAxis = a;
          bestSplit = b;
        }
      }
    }

    let leftCount = -1;
    if (bestAxis >= 0) {
      const ext = chi[bestAxis] - clo[bestAxis];
      let i = s;
      let j = s + c - 1;
      while (i <= j) {
        const b = Math.min(
          BINS - 1,
          Math.floor(((cen[order[i] * 3 + bestAxis] - clo[bestAxis]) / ext) * BINS),
        );
        if (b <= bestSplit) i++;
        else {
          const t = order[i];
          order[i] = order[j];
          order[j] = t;
          j--;
        }
      }
      leftCount = i - s;
    }
    // All centroids equal, or a degenerate partition: split by index so a leaf never exceeds LEAF_MAX.
    if (leftCount <= 0 || leftCount >= c) leftCount = c >> 1;

    const left = alloc();
    const right = alloc();
    info[id * 2] = left;
    info[id * 2 + 1] = 0;
    work.push(right, s + leftCount, c - leftCount);
    work.push(left, s, leftCount);
  }

  const tris = new Float32Array(n * 9);
  for (let i = 0; i < n; i++) {
    const t = order[i];
    for (let k = 0; k < 3; k++) {
      const v = mesh.tris[t * 3 + k] * 3;
      tris[i * 9 + k * 3] = mesh.verts[v];
      tris[i * 9 + k * 3 + 1] = mesh.verts[v + 1];
      tris[i * 9 + k * 3 + 2] = mesh.verts[v + 2];
    }
  }
  return {
    nTris: n,
    tris,
    bounds: bounds.slice(0, nodes * 6),
    info: info.slice(0, nodes * 2),
    nodes,
    lastHit: -1,
  };
}

/** Entry parameter of the segment into a node box, or Infinity when it misses. */
function slab(
  bo: Float32Array,
  n: number,
  ax: number,
  ay: number,
  az: number,
  dx: number,
  dy: number,
  dz: number,
): number {
  let t0 = 0;
  let t1 = 1;
  for (let a = 0; a < 3; a++) {
    const o = a === 0 ? ax : a === 1 ? ay : az;
    const d = a === 0 ? dx : a === 1 ? dy : dz;
    const lo = bo[n * 6 + a];
    const hi = bo[n * 6 + 3 + a];
    if (Math.abs(d) < 1e-9) {
      if (o < lo || o > hi) return Infinity;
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
      if (t0 > t1) return Infinity;
    }
  }
  return t0;
}

/** Whether the segment from a along d passes through triangle i, clear of `eps` at both ends. */
function crosses(
  tris: Float32Array,
  i: number,
  ax: number,
  ay: number,
  az: number,
  dx: number,
  dy: number,
  dz: number,
  eps: number,
): boolean {
  const o = i * 9;
  const e1x = tris[o + 3] - tris[o];
  const e1y = tris[o + 4] - tris[o + 1];
  const e1z = tris[o + 5] - tris[o + 2];
  const e2x = tris[o + 6] - tris[o];
  const e2y = tris[o + 7] - tris[o + 1];
  const e2z = tris[o + 8] - tris[o + 2];
  const px = dy * e2z - dz * e2y;
  const py = dz * e2x - dx * e2z;
  const pz = dx * e2y - dy * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-12) return false;
  const inv = 1 / det;
  const tx = ax - tris[o];
  const ty = ay - tris[o + 1];
  const tz = az - tris[o + 2];
  const u = (tx * px + ty * py + tz * pz) * inv;
  if (u < 0 || u > 1) return false;
  const qx = ty * e1z - tz * e1y;
  const qy = tz * e1x - tx * e1z;
  const qz = tx * e1y - ty * e1x;
  const v = (dx * qx + dy * qy + dz * qz) * inv;
  if (v < 0 || u + v > 1) return false;
  const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
  return t >= eps && t <= 1 - eps;
}

/** Any-hit test of the segment a to b against every triangle, both windings, ends kept clear. */
export function segmentBlocked(
  bvh: Bvh,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
): boolean {
  if (bvh.nTris === 0) return false;
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (len < 1e-6) return false;
  const eps = EPSILON / len;
  const { bounds, info, tris } = bvh;
  if (bvh.lastHit >= 0 && crosses(tris, bvh.lastHit, ax, ay, az, dx, dy, dz, eps)) return true;
  let sp = 0;
  if (slab(bounds, 0, ax, ay, az, dx, dy, dz) === Infinity) return false;
  stack[sp++] = 0;
  while (sp > 0) {
    const n = stack[--sp];
    const first = info[n * 2];
    const count = info[n * 2 + 1];
    if (count === 0) {
      const tl = slab(bounds, first, ax, ay, az, dx, dy, dz);
      const tr = slab(bounds, first + 1, ax, ay, az, dx, dy, dz);
      // Push the farther child first so the nearer one is popped next.
      if (tl <= tr) {
        if (tr !== Infinity) stack[sp++] = first + 1;
        if (tl !== Infinity) stack[sp++] = first;
      } else {
        if (tl !== Infinity) stack[sp++] = first;
        if (tr !== Infinity) stack[sp++] = first + 1;
      }
      continue;
    }
    for (let i = first; i < first + count; i++) {
      if (crosses(tris, i, ax, ay, az, dx, dy, dz, eps)) {
        bvh.lastHit = i;
        return true;
      }
    }
  }
  return false;
}
