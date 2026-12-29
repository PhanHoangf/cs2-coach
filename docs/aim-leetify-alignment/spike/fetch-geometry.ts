// T-14: download awpy-data geometry release, verify SHA-256, extract only *.mesh entries (Node only).
// Usage: node -r ts-node/register/transpile-only fetch-geometry.ts --release 2000955 --out <dir> --maps <dir>
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import * as zlib from 'zlib';

const args = process.argv.slice(2);
const opt = (n: string): string | undefined => {
  const i = args.indexOf('--' + n);
  return i >= 0 ? args[i + 1] : undefined;
};
const release = opt('release');
const outDir = opt('out');
const mapsDir = opt('maps');
if (!release || !outDir || !mapsDir) {
  console.error('usage: --release <id> --out <download dir> --maps <maps dir>');
  process.exit(2);
}
const MAX_MAP = 100 * 1024 * 1024;
const MAX_TOTAL = 1024 * 1024 * 1024;

function fail(msg: string): never {
  console.error('SPIKE FAIL: ' + msg);
  process.exit(1);
}

function ensureEmpty(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
  if (fs.readdirSync(dir).length > 0) fail(`${dir} is not empty`);
}

async function get(url: string, accept = 'application/octet-stream'): Promise<Buffer> {
  const r = await fetch(url, { headers: { 'User-Agent': 'node-fetch', Accept: accept } });
  if (!r.ok) fail(`GET ${url} -> ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

function validateMesh(buf: Buffer): { tris: number; verts: number } {
  if (buf.length < 16 || buf.toString('latin1', 0, 4) !== 'AWMH') throw new Error('bad magic');
  if (buf.readUInt32LE(4) !== 1) throw new Error('bad version');
  const nv = buf.readUInt32LE(8);
  const nt = buf.readUInt32LE(12);
  if (16 + nv * 12 + nt * 12 !== buf.length) throw new Error('counts do not match size');
  return { tris: nt, verts: nv };
}

function* zipEntries(z: Buffer): Generator<{ name: string; method: number; csize: number; usize: number; off: number }> {
  let e = -1;
  for (let i = z.length - 22; i >= Math.max(0, z.length - 65557); i--) {
    if (z.readUInt32LE(i) === 0x06054b50) {
      e = i;
      break;
    }
  }
  if (e < 0) fail('no end-of-central-directory record');
  const n = z.readUInt16LE(e + 10);
  let p = z.readUInt32LE(e + 16);
  for (let k = 0; k < n; k++) {
    if (z.readUInt32LE(p) !== 0x02014b50) fail('bad central directory');
    const method = z.readUInt16LE(p + 10);
    const csize = z.readUInt32LE(p + 20);
    const usize = z.readUInt32LE(p + 24);
    const nl = z.readUInt16LE(p + 28);
    const xl = z.readUInt16LE(p + 30);
    const cl = z.readUInt16LE(p + 32);
    const off = z.readUInt32LE(p + 42);
    yield { name: z.toString('utf8', p + 46, p + 46 + nl), method, csize, usize, off };
    p += 46 + nl + xl + cl;
  }
}

async function main(): Promise<void> {
  ensureEmpty(outDir!);
  fs.mkdirSync(mapsDir!, { recursive: true });
  const rel = JSON.parse(
    (await get(`https://api.github.com/repos/pnxenopoulos/awpy-data/releases/tags/${release}`, 'application/vnd.github+json')).toString(),
  );
  const assets: { name: string; browser_download_url: string }[] = rel.assets ?? [];
  console.log('assets:', assets.map((a) => a.name).join(', '));
  const find = (n: string) => assets.find((a) => a.name === n) ?? fail(`asset ${n} missing`);
  const manifestBuf = await get(find('manifest.json').browser_download_url);
  fs.writeFileSync(path.join(outDir!, 'manifest.json'), manifestBuf);
  const manifest = JSON.parse(manifestBuf.toString());
  const zip = await get(find('geometry.zip').browser_download_url);
  fs.writeFileSync(path.join(outDir!, 'geometry.zip'), zip);
  const sha = crypto.createHash('sha256').update(zip).digest('hex');
  console.log('zip bytes:', zip.length);
  console.log('sha256:', sha);
  const want = String(manifest.artifacts?.['geometry.zip']?.sha256 ?? manifest.sha256);
  console.log('manifest.artifacts[geometry.zip].sha256:', want, 'bytes:', manifest.artifacts?.['geometry.zip']?.bytes);
  console.log('manifest fields:', JSON.stringify({ client_version: manifest.client_version, buildid: manifest.buildid, patch_version: manifest.patch_version }));
  console.log('manifest keys:', Object.keys(manifest).join(', '));
  if (want.toLowerCase() !== sha) fail('SHA-256 mismatch, nothing extracted');
  console.log('sha256 match: yes');

  let total = 0;
  const skipped: string[] = [];
  const done: string[] = [];
  for (const en of zipEntries(zip)) {
    if (!/^[a-z0-9_]+\.mesh$/.test(en.name)) {
      skipped.push(en.name);
      continue;
    }
    if (en.usize > MAX_MAP) fail(`${en.name} over 100 MB`);
    const nl = zip.readUInt16LE(en.off + 26);
    const xl = zip.readUInt16LE(en.off + 28);
    const data = zip.subarray(en.off + 30 + nl + xl, en.off + 30 + nl + xl + en.csize);
    const buf = en.method === 0 ? Buffer.from(data) : en.method === 8 ? zlib.inflateRawSync(data) : fail(`method ${en.method}`);
    if (buf.length !== en.usize) fail(`${en.name} size mismatch`);
    try {
      validateMesh(buf);
    } catch (err) {
      fail(`${en.name}: ${(err as Error).message}`);
    }
    total += buf.length;
    if (total > MAX_TOTAL) fail('total over 1 GB');
    fs.writeFileSync(path.join(mapsDir!, en.name), buf);
    done.push(`${en.name} ${buf.length}`);
  }
  console.log('skipped entries:', skipped.length ? skipped.join(', ') : '(none)');
  console.log('extracted:\n  ' + done.join('\n  '));
  console.log('total bytes:', total);
}

main().catch((e) => fail(String(e)));
