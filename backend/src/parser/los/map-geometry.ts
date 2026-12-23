import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { buildBvh, type Bvh } from './bvh';
import { readMesh } from './mesh';

const MAP_NAME = /^[a-z0-9_]+$/;

export function geometryPath(mapsDir: string, map: string): string | null {
  return MAP_NAME.test(map) ? path.join(mapsDir, map + '.mesh') : null;
}

const idCache = new Map<string, { size: number; mtimeMs: number; id: string }>();

/** First 16 hex characters of the SHA-256 of the file, or null when it is missing. */
export function geometryId(file: string): string | null {
  let st: fs.Stats;
  try {
    st = fs.statSync(file);
  } catch {
    return null;
  }
  const hit = idCache.get(file);
  if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) return hit.id;
  const id = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 16);
  idCache.set(file, { size: st.size, mtimeMs: st.mtimeMs, id });
  return id;
}

export function loadWorld(mapsDir: string, map: string): { id: string; bvh: Bvh } | null {
  const file = geometryPath(mapsDir, map);
  if (!file) return null;
  const id = geometryId(file);
  if (!id) return null;
  try {
    return { id, bvh: buildBvh(readMesh(fs.readFileSync(file))) };
  } catch {
    throw new Error(`Map data for ${map} is damaged; run npm run maps:setup again`);
  }
}
