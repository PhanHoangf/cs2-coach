import * as fs from 'fs';
import { geometryId, geometryPath } from '../parser/los/map-geometry';
import { readMesh, type Mesh } from '../parser/los/mesh';

/** A triangle counts as a wall when it is steep and tall enough to stop a player. */
const WALL_MAX_NZ = 0.3;
const WALL_MIN_HEIGHT = 64;
/** Shorter pieces are props and rails, not map structure. */
const MIN_LENGTH = 16;
/** Only keep walls this close to ground the players actually walked on. */
const NEAR_RADIUS = 256;
const NEAR_CELL = 128;
/** Coordinates are rounded to this many units, which also merges duplicates. */
const QUANT = 4;

/**
 * Top-down wall segments of a map mesh, as a flat list `[x1, y1, x2, y2, ...]` in world units.
 * `walkable` is the quantized area from the parsed match; it limits the result to the played
 * part of the map, so the skybox and far-away props are left out.
 */
export function wallSegments(mesh: Mesh, walkable: [number, number][]): number[] {
  const near = new Set<number>();
  const reach = Math.ceil(NEAR_RADIUS / NEAR_CELL);
  const key = (cx: number, cy: number) => cx * 100003 + cy;
  for (const [x, y] of walkable) {
    const cx = Math.floor(x / NEAR_CELL);
    const cy = Math.floor(y / NEAR_CELL);
    for (let dx = -reach; dx <= reach; dx++) for (let dy = -reach; dy <= reach; dy++) near.add(key(cx + dx, cy + dy));
  }

  const { verts, tris } = mesh;
  const seen = new Set<string>();
  const out: number[] = [];
  for (let i = 0; i < tris.length; i += 3) {
    const a = tris[i] * 3, b = tris[i + 1] * 3, c = tris[i + 2] * 3;
    const ux = verts[b] - verts[a], uy = verts[b + 1] - verts[a + 1], uz = verts[b + 2] - verts[a + 2];
    const wx = verts[c] - verts[a], wy = verts[c + 1] - verts[a + 1], wz = verts[c + 2] - verts[a + 2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    const len = Math.hypot(nx, ny, nz);
    if (len === 0 || Math.abs(nz / len) >= WALL_MAX_NZ) continue;
    const zMin = Math.min(verts[a + 2], verts[b + 2], verts[c + 2]);
    const zMax = Math.max(verts[a + 2], verts[b + 2], verts[c + 2]);
    if (zMax - zMin < WALL_MIN_HEIGHT) continue;

    // A vertical triangle is a thin sliver from above: keep its longest edge in the XY plane.
    const idx = [a, b, c];
    let best = -1, p = 0;
    for (let e = 0; e < 3; e++) {
      const s = idx[e], t = idx[(e + 1) % 3];
      const d = Math.hypot(verts[s] - verts[t], verts[s + 1] - verts[t + 1]);
      if (d > best) { best = d; p = e; }
    }
    if (best < MIN_LENGTH) continue;
    const s = idx[p], t = idx[(p + 1) % 3];
    const x1 = Math.round(verts[s] / QUANT) * QUANT, y1 = Math.round(verts[s + 1] / QUANT) * QUANT;
    const x2 = Math.round(verts[t] / QUANT) * QUANT, y2 = Math.round(verts[t + 1] / QUANT) * QUANT;
    if (!near.has(key(Math.floor((x1 + x2) / 2 / NEAR_CELL), Math.floor((y1 + y2) / 2 / NEAR_CELL)))) continue;
    const id = x1 < x2 || (x1 === x2 && y1 <= y2) ? `${x1},${y1},${x2},${y2}` : `${x2},${y2},${x1},${y1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(x1, y1, x2, y2);
  }
  return out;
}

const cache = new Map<string, number[]>();
const CACHE_MAX = 5;

/** Wall segments for one parsed match, or null when the map has no mesh or it cannot be read. Cached per demo and mesh. */
export function loadWalls(mapsDir: string, map: string, demoId: string, walkable: [number, number][]): number[] | null {
  const file = geometryPath(mapsDir, map);
  const gid = file ? geometryId(file) : null;
  if (!file || !gid) return null;
  const k = `${demoId}:${gid}`;
  const hit = cache.get(k);
  if (hit) return hit;
  let walls: number[];
  try {
    walls = wallSegments(readMesh(fs.readFileSync(file)), walkable);
  } catch {
    return null; // a damaged mesh only costs the drawing, not the match page
  }
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(k, walls);
  return walls;
}
