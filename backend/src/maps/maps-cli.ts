import * as fs from 'fs';
import { cs2Dir } from '../config/env';
import {
  installMaps,
  installRadars,
  importDir,
  mapsStatus,
  type InstallResult,
  type Manifest,
} from './maps-setup';

// Plain release-file URLs, not the GitHub API: the API refuses anonymous callers after a few requests (403).
const RELEASES = 'https://github.com/pnxenopoulos/awpy-data/releases';

/** URL of one release file; without a release it is the latest one. */
function assetUrl(name: string, release?: string): string {
  return release ? `${RELEASES}/download/${encodeURIComponent(release)}/${name}` : `${RELEASES}/latest/download/${name}`;
}

interface Options {
  zip?: string;
  manifest?: string;
  images?: string;
  dir?: string;
  cs2?: string;
  mapsDir?: string;
  release?: string;
}

function parseArgs(args: string[]): Options {
  const known: Record<string, keyof Options> = {
    '--zip': 'zip',
    '--manifest': 'manifest',
    '--images': 'images',
    '--dir': 'dir',
    '--cs2': 'cs2',
    '--maps-dir': 'mapsDir',
    '--release': 'release',
  };
  const opts: Options = {};
  for (let i = 0; i < args.length; i++) {
    const key = known[args[i]];
    const value = args[i + 1];
    if (!key || value === undefined || value.startsWith('--')) {
      throw new Error(`Unknown or incomplete option: ${args[i]}`);
    }
    opts[key] = value;
    i++;
  }
  return opts;
}

async function getBuffer(url: string): Promise<Buffer> {
  const res = await fetch(url, { headers: { 'User-Agent': 'maps-setup' } });
  if (!res.ok) throw new Error(`Download failed (${res.status}) for ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

async function download(release?: string): Promise<{ zip: Buffer; manifest: Manifest; images?: Buffer }> {
  const manifest = JSON.parse((await getBuffer(assetUrl('manifest.json', release))).toString('utf8')) as Manifest;
  // Pin the other files to the release the manifest describes, even if a newer one appears meanwhile.
  const pinned = release ?? manifest.release_key ?? manifest.release ?? manifest.client_version;
  console.log('Downloading geometry.zip ...');
  const zip = await getBuffer(assetUrl('geometry.zip', pinned));
  // The radar images are optional: without them the match page draws the map outline instead.
  let images: Buffer | undefined;
  try {
    console.log('Downloading images.zip ...');
    images = await getBuffer(assetUrl('images.zip', pinned));
  } catch (e) {
    console.log('Warning: could not download images.zip: ' + (e as Error).message);
  }
  return { zip, manifest, images };
}

function print(result: InstallResult, mapsDir: string): void {
  const names = Object.keys(result.maps).sort();
  console.log(result.upToDate ? 'Map data is already up to date.' : 'Installed map data.');
  if (result.release) console.log(`Release: ${result.release}`);
  console.log(`Folder: ${mapsDir}`);
  for (const n of names) console.log(`  ${n}  ${result.maps[n].id}  ${result.maps[n].bytes} bytes`);
  if (result.skipped.length) console.log(`Skipped: ${result.skipped.join(', ')}`);
  console.log('Restart the backend to re-parse affected demos.');
}

async function setup(args: string[]): Promise<void> {
  const opts = parseArgs(args);
  // storage.ts creates the data folders when imported, so it is only loaded when no --maps-dir is given.
  const mapsDir = opts.mapsDir ?? (await import('../common/storage')).DIRS.maps;
  const cs2 = opts.cs2 ?? cs2Dir();
  if (opts.dir) {
    print(importDir({ dir: opts.dir, mapsDir, cs2Dir: cs2 }), mapsDir);
    printStatus(mapsDir, cs2);
    return;
  }
  let zip: Buffer | undefined;
  let manifest: Manifest;
  let images: Buffer | undefined;
  if (opts.zip || opts.manifest || opts.images) {
    // Offline: --zip (meshes) and/or --images (radars), each with the --manifest that holds its checksum.
    if (!opts.manifest || (!opts.zip && !opts.images)) {
      throw new Error('Offline setup needs --manifest with --zip and/or --images');
    }
    manifest = JSON.parse(fs.readFileSync(opts.manifest, 'utf8')) as Manifest;
    if (opts.zip) zip = fs.readFileSync(opts.zip);
    if (opts.images) images = fs.readFileSync(opts.images);
  } else {
    ({ zip, manifest, images } = await download(opts.release));
  }
  if (zip) print(installMaps({ zip, manifest, mapsDir, cs2Dir: cs2, now: new Date() }), mapsDir);
  if (images) {
    const r = installRadars({ zip: images, manifest, mapsDir });
    console.log(`Installed ${r.installed.length} radar images in ${mapsDir}`);
  } else {
    console.log('No radar images installed (the match page draws a map outline instead).');
  }
  printStatus(mapsDir, cs2);
}

function printStatus(mapsDir: string, cs2: string | undefined, latestRelease?: string): void {
  for (const line of mapsStatus({ mapsDir, cs2Dir: cs2, latestRelease }).lines) console.log(line);
}

async function status(args: string[]): Promise<void> {
  const online = args.includes('--online');
  const opts = parseArgs(args.filter((a) => a !== '--online'));
  const mapsDir = opts.mapsDir ?? (await import('../common/storage')).DIRS.maps;
  let latest: string | undefined;
  if (online) {
    const m = JSON.parse((await getBuffer(assetUrl('manifest.json'))).toString('utf8')) as Manifest;
    latest = m.release_key ?? m.release ?? m.client_version;
  }
  printStatus(mapsDir, opts.cs2 ?? cs2Dir(), latest);
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  if (command === 'setup') return setup(rest);
  if (command === 'status') return status(rest);
  throw new Error(`Unknown command: ${command ?? '(none)'}. Use "setup" or "status".`);
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
