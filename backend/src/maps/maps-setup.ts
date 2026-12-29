import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import { readMesh } from '../parser/los/mesh';

export const MAX_MAP_BYTES = 100 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 1024 * 1024 * 1024;

const MESH_ENTRY = /^[a-z0-9_]+\.mesh$/;

export interface ZipEntry {
  name: string;
  data: Buffer;
}

export interface ZipRead {
  entries: ZipEntry[];
  /** Names that do not match the accepted pattern (plain `<map>.mesh` files by default); not extracted. */
  skipped: string[];
}

/** Reads a zip held in memory. Supports stored (0) and deflated (8) entries; rejects ZIP64 and encryption. */
export function readZipEntries(buf: Buffer, maxEntryBytes = MAX_MAP_BYTES, accept: RegExp = MESH_ENTRY): ZipRead {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Not a zip file: end of central directory not found');
  const count = buf.readUInt16LE(eocd + 10);
  const dirSize = buf.readUInt32LE(eocd + 12);
  const dirOffset = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || dirSize === 0xffffffff || dirOffset === 0xffffffff) {
    throw new Error('ZIP64 archives are not supported');
  }
  const entries: ZipEntry[] = [];
  const skipped: string[] = [];
  let p = dirOffset;
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) {
      throw new Error('Zip central directory is damaged');
    }
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;

    if (!accept.test(name)) {
      skipped.push(name);
      continue;
    }
    if (flags & 1) throw new Error(`Encrypted zip entries are not supported (${name})`);
    if (compSize === 0xffffffff || size === 0xffffffff || localOffset === 0xffffffff) {
      throw new Error('ZIP64 archives are not supported');
    }
    if (size > maxEntryBytes) throw new Error(`Map ${name} is too large`);
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error('Zip local header is damaged');
    }
    const start =
      localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28);
    const raw = buf.subarray(start, start + compSize);
    if (raw.length !== compSize) throw new Error('Zip entry is truncated');
    let data: Buffer;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) data = zlib.inflateRawSync(raw, { maxOutputLength: Math.max(size, 1) });
    else throw new Error(`Unsupported zip compression method ${method} (${name})`);
    if (data.length !== size) throw new Error(`Zip entry ${name} has the wrong size`);
    entries.push({ name, data });
  }
  return { entries, skipped };
}

export interface MapsJson {
  source: 'awpy-data' | 'local';
  release?: string;
  buildid?: string;
  patchVersion?: string;
  installedAt: string;
  cs2ClientVersion?: string;
  maps: Record<string, { bytes: number; id: string; vpkSize?: number; vpkMtimeMs?: number }>;
}

export interface Manifest {
  sha256?: string;
  release_key?: string;
  release?: string;
  client_version?: string;
  buildid?: string;
  patch_version?: string;
  artifacts?: Record<string, { sha256?: string }>;
}

export interface Limits {
  perMap: number;
  total: number;
}

export interface InstallResult {
  upToDate: boolean;
  release?: string;
  maps: Record<string, { bytes: number; id: string }>;
  skipped: string[];
}

function meshId(data: Buffer): string {
  return crypto.createHash('sha256').update(data).digest('hex').slice(0, 16);
}

export function readMapsJson(mapsDir: string): MapsJson | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(mapsDir, 'maps.json'), 'utf8')) as MapsJson;
  } catch {
    return null;
  }
}

function checkMeshes(
  meshes: ZipEntry[],
  limits: Limits,
): { map: string; data: Buffer; id: string }[] {
  let total = 0;
  const out: { map: string; data: Buffer; id: string }[] = [];
  for (const m of meshes) {
    const map = m.name.replace(/\.mesh$/, '');
    if (m.data.length > limits.perMap) throw new Error(`Map ${map} is too large`);
    total += m.data.length;
    if (total > limits.total) throw new Error('The maps are too large in total');
    try {
      readMesh(m.data);
    } catch (e) {
      throw new Error(`Map ${map} is not a valid mesh: ${(e as Error).message}`);
    }
    out.push({ map, data: m.data, id: meshId(m.data) });
  }
  return out;
}

function cs2Info(cs2Dir: string | undefined, maps: string[]) {
  if (!cs2Dir) return { maps: {} as Record<string, { vpkSize: number; vpkMtimeMs: number }> };
  let clientVersion: string | undefined;
  try {
    const inf = fs.readFileSync(path.join(cs2Dir, 'game', 'csgo', 'steam.inf'), 'utf8');
    clientVersion = /^ClientVersion=(\S+)/m.exec(inf)?.[1];
  } catch {
    clientVersion = undefined;
  }
  const vpks: Record<string, { vpkSize: number; vpkMtimeMs: number }> = {};
  for (const map of maps) {
    try {
      const st = fs.statSync(path.join(cs2Dir, 'game', 'csgo', 'maps', map + '.vpk'));
      vpks[map] = { vpkSize: st.size, vpkMtimeMs: st.mtimeMs };
    } catch {
      // The map is not installed there; nothing to record.
    }
  }
  return { clientVersion, maps: vpks };
}

function writeAtomic(file: string, data: Buffer | string): void {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

function writeAll(
  mapsDir: string,
  checked: { map: string; data: Buffer; id: string }[],
  json: Omit<MapsJson, 'maps'>,
  cs2Dir: string | undefined,
): MapsJson {
  fs.mkdirSync(mapsDir, { recursive: true });
  const info = cs2Info(
    cs2Dir,
    checked.map((c) => c.map),
  );
  const maps: MapsJson['maps'] = {};
  for (const c of checked) {
    writeAtomic(path.join(mapsDir, c.map + '.mesh'), c.data);
    maps[c.map] = { bytes: c.data.length, id: c.id, ...info.maps[c.map] };
  }
  const full: MapsJson = { ...json, maps };
  if (info.clientVersion) full.cs2ClientVersion = info.clientVersion;
  writeAtomic(path.join(mapsDir, 'maps.json'), JSON.stringify(full, null, 2));
  return full;
}

function summary(checked: { map: string; id: string; data: Buffer }[]) {
  const maps: InstallResult['maps'] = {};
  for (const c of checked) maps[c.map] = { bytes: c.data.length, id: c.id };
  return maps;
}

export function installMaps(opts: {
  zip: Buffer;
  manifest: Manifest;
  mapsDir: string;
  cs2Dir?: string;
  now: Date;
  limits?: Limits;
}): InstallResult {
  const limits = opts.limits ?? { perMap: MAX_MAP_BYTES, total: MAX_TOTAL_BYTES };
  const expected = opts.manifest.sha256 ?? opts.manifest.artifacts?.['geometry.zip']?.sha256;
  const actual = crypto.createHash('sha256').update(opts.zip).digest('hex');
  if (!expected || expected.toLowerCase() !== actual) {
    throw new Error('Checksum mismatch: the download is damaged or changed');
  }
  const { entries, skipped } = readZipEntries(opts.zip, limits.perMap);
  const checked = checkMeshes(entries, limits);
  const release =
    opts.manifest.release_key ?? opts.manifest.release ?? opts.manifest.client_version;

  const old = readMapsJson(opts.mapsDir);
  if (
    old &&
    old.source === 'awpy-data' &&
    old.release === release &&
    checked.every((c) => old.maps?.[c.map]?.id === c.id) &&
    checked.every((c) => fs.existsSync(path.join(opts.mapsDir, c.map + '.mesh')))
  ) {
    return { upToDate: true, release, maps: summary(checked), skipped };
  }

  writeAll(
    opts.mapsDir,
    checked,
    {
      source: 'awpy-data',
      release,
      buildid: opts.manifest.buildid,
      patchVersion: opts.manifest.patch_version,
      installedAt: opts.now.toISOString(),
    },
    opts.cs2Dir,
  );
  return { upToDate: false, release, maps: summary(checked), skipped };
}

/** Compares the installed map data with the CS2 install and the latest release. Warnings only. */
export function mapsStatus(opts: { mapsDir: string; cs2Dir?: string; latestRelease?: string }): {
  lines: string[];
  warnings: number;
} {
  const lines: string[] = [];
  let warnings = 0;
  const warn = (text: string) => {
    lines.push('Warning: ' + text);
    warnings++;
  };
  const json = readMapsJson(opts.mapsDir);
  let hasMesh = false;
  try {
    hasMesh = fs.readdirSync(opts.mapsDir).some((f) => f.endsWith('.mesh'));
  } catch {
    hasMesh = false;
  }
  if (!json && !hasMesh) {
    return { lines: ['No map data installed. Run npm run maps:setup.'], warnings: 0 };
  }
  const recorded = json?.release ?? json?.cs2ClientVersion;
  lines.push(`Map data: ${json?.source ?? 'unknown'}, release ${recorded ?? 'unknown'}`);

  if (!opts.cs2Dir) {
    lines.push('CS2_DIR not set: install comparison skipped');
  } else if (json) {
    const info = cs2Info(opts.cs2Dir, Object.keys(json.maps ?? {}));
    if (info.clientVersion && recorded && info.clientVersion !== recorded) {
      warn(
        `The game (${info.clientVersion}) is newer than the map data (${recorded}). ` +
          'Run npm run maps:setup again when a newer release exists.',
      );
    }
    for (const [map, rec] of Object.entries(json.maps ?? {})) {
      if (rec.vpkSize === undefined && rec.vpkMtimeMs === undefined) continue;
      const now = info.maps[map];
      if (!now || now.vpkSize !== rec.vpkSize || now.vpkMtimeMs !== rec.vpkMtimeMs) {
        warn(`${map} changed since the map data was made`);
      }
    }
  }

  if (opts.latestRelease) {
    if (opts.latestRelease === recorded) {
      lines.push(`no newer map data published yet; keeping release ${recorded}`);
    } else {
      lines.push(
        `Release ${opts.latestRelease} is published (installed: ${recorded ?? 'unknown'}). Run npm run maps:setup.`,
      );
    }
  }
  return { lines, warnings };
}

/** Installs the `*.mesh` files of a local folder (a manual copy of the geometry). */
export function importDir(opts: {
  dir: string;
  mapsDir: string;
  cs2Dir?: string;
  now?: Date;
  limits?: Limits;
}): InstallResult {
  const limits = opts.limits ?? { perMap: MAX_MAP_BYTES, total: MAX_TOTAL_BYTES };
  const names = fs.readdirSync(opts.dir).sort();
  const skipped = names.filter((n) => !MESH_ENTRY.test(n));
  const meshes: ZipEntry[] = [];
  for (const name of names.filter((n) => MESH_ENTRY.test(n))) {
    const file = path.join(opts.dir, name);
    if (fs.statSync(file).size > limits.perMap) throw new Error(`Map ${name} is too large`);
    meshes.push({ name, data: fs.readFileSync(file) });
  }
  if (meshes.length === 0) throw new Error('No .mesh files found in ' + opts.dir);
  const checked = checkMeshes(meshes, limits);
  writeAll(
    opts.mapsDir,
    checked,
    { source: 'local', installedAt: (opts.now ?? new Date()).toISOString() },
    opts.cs2Dir,
  );
  return { upToDate: false, maps: summary(checked), skipped };
}

const RADAR_ENTRY = /^radars\/[a-z0-9_]+\.png$/;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const MAX_RADAR_BYTES = 8 * 1024 * 1024;

/** Installs the radar images of an `images.zip` as `<mapsDir>/radars/<name>.png`, after the checksum from the manifest matches. */
export function installRadars(opts: { zip: Buffer; manifest: Manifest; mapsDir: string }): { installed: string[]; skipped: string[] } {
  const expected = opts.manifest.artifacts?.['images.zip']?.sha256;
  const actual = crypto.createHash('sha256').update(opts.zip).digest('hex');
  if (!expected || expected.toLowerCase() !== actual) {
    throw new Error('Checksum mismatch: the images download is damaged or changed');
  }
  const { entries, skipped } = readZipEntries(opts.zip, MAX_RADAR_BYTES, RADAR_ENTRY);
  for (const e of entries) {
    if (e.data.length < PNG_MAGIC.length || !e.data.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) {
      throw new Error(`Radar ${e.name} is not a PNG image`);
    }
  }
  const dir = path.join(opts.mapsDir, 'radars');
  fs.mkdirSync(dir, { recursive: true });
  const installed: string[] = [];
  for (const e of entries) {
    const name = e.name.slice('radars/'.length);
    writeAtomic(path.join(dir, name), e.data);
    installed.push(name.replace(/\.png$/, ''));
  }
  return { installed: installed.sort(), skipped };
}
