import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as zlib from 'zlib';
import { writeMesh } from '../../src/parser/los/mesh';
import { geometryId } from '../../src/parser/los/map-geometry';
import {
  importDir,
  installMaps,
  installRadars,
  mapsStatus,
  readZipEntries,
  type MapsJson,
} from '../../src/maps/maps-setup';
import { radarPath, radarView } from '../../src/maps/radar';

function mesh(seed: number): Buffer {
  const verts = new Float32Array([0, 0, 0, 1, 0, seed, 0, 1, 0]);
  return writeMesh(verts, new Uint32Array([0, 1, 2]));
}

/** Builds a zip in memory. Method 0 = stored, 8 = deflated. */
function makeZip(files: { name: string; data: Buffer; method: 0 | 8 }[]): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name);
    const body = f.method === 8 ? zlib.deflateRawSync(f.data) : f.data;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(f.method, 8);
    lh.writeUInt32LE(body.length, 18);
    lh.writeUInt32LE(f.data.length, 22);
    lh.writeUInt16LE(name.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(f.method, 10);
    ch.writeUInt32LE(body.length, 20);
    ch.writeUInt32LE(f.data.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    locals.push(lh, name, body);
    central.push(ch, name);
    offset += lh.length + name.length + body.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
const NOW = new Date('2026-12-23T10:00:00Z');

function tmp(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'maps-setup-'));
}

function standardZip() {
  return makeZip([
    { name: 'de_a.mesh', data: mesh(1), method: 0 },
    { name: 'de_b.mesh', data: mesh(2), method: 8 },
    { name: 'readme.txt', data: Buffer.from('hello'), method: 8 },
  ]);
}

function fakeCs2(root: string): string {
  const csgo = path.join(root, 'game', 'csgo');
  fs.mkdirSync(path.join(csgo, 'maps'), { recursive: true });
  fs.writeFileSync(path.join(csgo, 'steam.inf'), 'ClientVersion=2000955\nServerVersion=2000955\n');
  fs.writeFileSync(path.join(csgo, 'maps', 'de_a.vpk'), Buffer.alloc(123));
  return root;
}

test('TS-188: installMaps writes meshes and maps.json with the CS2 info', () => {
  const mapsDir = tmp();
  const cs2 = fakeCs2(tmp());
  const zip = standardZip();
  const res = installMaps({
    zip,
    manifest: { sha256: sha(zip), release_key: '2000955', buildid: '1', patch_version: '1.0' },
    mapsDir,
    cs2Dir: cs2,
    now: NOW,
  });
  assert.equal(res.upToDate, false);
  assert.deepEqual(res.skipped, ['readme.txt']);
  assert.ok(fs.existsSync(path.join(mapsDir, 'de_a.mesh')));
  assert.ok(fs.existsSync(path.join(mapsDir, 'de_b.mesh')));
  assert.deepEqual(
    fs.readdirSync(mapsDir).filter((f) => f.endsWith('.tmp')),
    [],
  );
  const json = JSON.parse(fs.readFileSync(path.join(mapsDir, 'maps.json'), 'utf8')) as MapsJson;
  assert.equal(json.source, 'awpy-data');
  assert.equal(json.release, '2000955');
  assert.equal(json.cs2ClientVersion, '2000955');
  assert.equal(json.installedAt, NOW.toISOString());
  assert.equal(json.maps.de_a.vpkSize, 123);
  assert.equal(json.maps.de_b.vpkSize, undefined);
  for (const m of ['de_a', 'de_b']) {
    assert.equal(json.maps[m].id, geometryId(path.join(mapsDir, m + '.mesh')));
  }
});

test('TS-188: the sha256 can come from the real manifest shape (artifacts)', () => {
  const mapsDir = tmp();
  const zip = standardZip();
  installMaps({
    zip,
    manifest: { artifacts: { 'geometry.zip': { sha256: sha(zip) } }, client_version: '2000955' },
    mapsDir,
    now: NOW,
  });
  const json = JSON.parse(fs.readFileSync(path.join(mapsDir, 'maps.json'), 'utf8')) as MapsJson;
  assert.equal(json.release, '2000955');
  assert.equal(json.cs2ClientVersion, undefined);
});

test('TS-188: a wrong sha256 throws and writes nothing', () => {
  const mapsDir = tmp();
  assert.throws(
    () =>
      installMaps({ zip: standardZip(), manifest: { sha256: 'ab'.repeat(32) }, mapsDir, now: NOW }),
    /Checksum mismatch/,
  );
  assert.deepEqual(fs.readdirSync(mapsDir), []);
});

test('TS-188: entries outside the plain <map>.mesh form are skipped', () => {
  const mapsDir = tmp();
  const zip = makeZip([
    { name: '../evil.mesh', data: mesh(1), method: 0 },
    { name: 'sub/de_c.mesh', data: mesh(1), method: 0 },
    { name: 'de_a.mesh', data: mesh(1), method: 0 },
  ]);
  const res = installMaps({
    zip,
    manifest: { sha256: sha(zip), release_key: '1' },
    mapsDir,
    now: NOW,
  });
  assert.deepEqual(res.skipped, ['../evil.mesh', 'sub/de_c.mesh']);
  assert.deepEqual(fs.readdirSync(mapsDir).sort(), ['de_a.mesh', 'maps.json']);
  assert.ok(!fs.existsSync(path.join(mapsDir, '..', 'evil.mesh')));
});

test('TS-188: an invalid mesh or a too-large map throws before anything is written', () => {
  const mapsDir = tmp();
  const bad = makeZip([
    { name: 'de_a.mesh', data: mesh(1), method: 0 },
    { name: 'de_b.mesh', data: Buffer.from('not a mesh at all, really'), method: 0 },
  ]);
  assert.throws(
    () =>
      installMaps({
        zip: bad,
        manifest: { sha256: sha(bad), release_key: '1' },
        mapsDir,
        now: NOW,
      }),
    /not a valid mesh/,
  );
  assert.deepEqual(fs.readdirSync(mapsDir), []);

  const zip = standardZip();
  assert.throws(
    () =>
      installMaps({
        zip,
        manifest: { sha256: sha(zip), release_key: '1' },
        mapsDir,
        now: NOW,
        limits: { perMap: 10, total: 1000 },
      }),
    /too large/,
  );
  assert.deepEqual(fs.readdirSync(mapsDir), []);
});

test('TS-188: the total limit is enforced', () => {
  const mapsDir = tmp();
  const zip = standardZip();
  assert.throws(
    () =>
      installMaps({
        zip,
        manifest: { sha256: sha(zip), release_key: '1' },
        mapsDir,
        now: NOW,
        limits: { perMap: 1000, total: mesh(1).length + 1 },
      }),
    /too large in total/,
  );
  assert.deepEqual(fs.readdirSync(mapsDir), []);
});

test('TS-188: the same release again is "already up to date" and changes nothing', () => {
  const mapsDir = tmp();
  const zip = standardZip();
  const manifest = { sha256: sha(zip), release_key: '2000955' };
  installMaps({ zip, manifest, mapsDir, now: NOW });
  const before = ['de_a.mesh', 'de_b.mesh', 'maps.json'].map(
    (f) => fs.statSync(path.join(mapsDir, f)).mtimeMs,
  );
  const again = installMaps({ zip, manifest, mapsDir, now: new Date('2027-01-01T00:00:00Z') });
  assert.equal(again.upToDate, true);
  const after = ['de_a.mesh', 'de_b.mesh', 'maps.json'].map(
    (f) => fs.statSync(path.join(mapsDir, f)).mtimeMs,
  );
  assert.deepEqual(after, before);
});

test('TS-188: importDir installs a folder with source local', () => {
  const dir = tmp();
  const mapsDir = tmp();
  fs.writeFileSync(path.join(dir, 'de_a.mesh'), mesh(1));
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'x');
  const res = importDir({ dir, mapsDir, now: NOW });
  assert.deepEqual(res.skipped, ['notes.txt']);
  const json = JSON.parse(fs.readFileSync(path.join(mapsDir, 'maps.json'), 'utf8')) as MapsJson;
  assert.equal(json.source, 'local');
  assert.equal(json.maps.de_a.id, geometryId(path.join(mapsDir, 'de_a.mesh')));
});

test('TS-188: the zip reader rejects ZIP64 and encrypted entries', () => {
  const zip = standardZip();
  const zip64 = Buffer.from(zip);
  zip64.writeUInt16LE(0xffff, zip.length - 22 + 10);
  assert.throws(() => readZipEntries(zip64), /ZIP64/);

  const enc = makeZip([{ name: 'de_a.mesh', data: mesh(1), method: 0 }]);
  const cd = enc.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  enc.writeUInt16LE(1, cd + 8);
  assert.throws(() => readZipEntries(enc), /Encrypted/);
});

function installed() {
  const mapsDir = tmp();
  const cs2 = fakeCs2(tmp());
  const zip = standardZip();
  installMaps({
    zip,
    manifest: { sha256: sha(zip), release_key: '2000955' },
    mapsDir,
    cs2Dir: cs2,
    now: NOW,
  });
  return { mapsDir, cs2 };
}

test('TS-189: mapsStatus reports no warnings when nothing changed', () => {
  const { mapsDir, cs2 } = installed();
  const s = mapsStatus({ mapsDir, cs2Dir: cs2 });
  assert.equal(s.warnings, 0);
});

test('TS-189: a newer game version warns once', () => {
  const { mapsDir, cs2 } = installed();
  fs.writeFileSync(path.join(cs2, 'game', 'csgo', 'steam.inf'), 'ClientVersion=2001000\n');
  const s = mapsStatus({ mapsDir, cs2Dir: cs2 });
  assert.equal(s.warnings, 1);
  assert.match(s.lines.join('\n'), /newer than the map data/);
});

test('TS-189: a rewritten vpk warns for that map', () => {
  const { mapsDir, cs2 } = installed();
  fs.writeFileSync(path.join(cs2, 'game', 'csgo', 'maps', 'de_a.vpk'), Buffer.alloc(999));
  const s = mapsStatus({ mapsDir, cs2Dir: cs2 });
  assert.equal(s.warnings, 1);
  assert.match(s.lines.join('\n'), /de_a changed/);
});

test('TS-189: latestRelease equal to the installed one says nothing newer is published', () => {
  const { mapsDir, cs2 } = installed();
  const s = mapsStatus({ mapsDir, cs2Dir: cs2, latestRelease: '2000955' });
  assert.ok(s.lines.includes('no newer map data published yet; keeping release 2000955'));
  assert.equal(s.warnings, 0);
});

test('TS-189: no cs2Dir skips the comparison, an empty folder says no data', () => {
  const { mapsDir } = installed();
  assert.match(mapsStatus({ mapsDir }).lines.join('\n'), /CS2_DIR not set/);
  const empty = mapsStatus({ mapsDir: tmp() });
  assert.match(empty.lines.join('\n'), /No map data installed/);
  assert.equal(empty.warnings, 0);
});

// ---- radar images ----

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('radar')]);

function imagesZip(files: { name: string; data: Buffer }[]) {
  const zip = makeZip(files.map((f) => ({ ...f, method: 8 as const })));
  const sha256 = crypto.createHash('sha256').update(zip).digest('hex');
  return { zip, manifest: { artifacts: { 'images.zip': { sha256 } } } };
}

test('installRadars writes the radar images and checks the checksum', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radars-'));
  try {
    const { zip, manifest } = imagesZip([
      { name: 'radars/de_dust2.png', data: PNG },
      { name: 'radars/de_nuke_lower.png', data: PNG },
      { name: 'radars/readme.txt', data: Buffer.from('x') },
    ]);
    const r = installRadars({ zip, manifest, mapsDir: dir });
    assert.deepEqual(r.installed, ['de_dust2', 'de_nuke_lower']);
    assert.deepEqual(r.skipped, ['radars/readme.txt']);
    assert.ok(fs.readFileSync(path.join(dir, 'radars', 'de_dust2.png')).equals(PNG));
    assert.throws(
      () => installRadars({ zip, manifest: { artifacts: { 'images.zip': { sha256: 'abc' } } }, mapsDir: dir }),
      /Checksum mismatch/,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('installRadars rejects an entry that is not a PNG, and path tricks are skipped', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radars-'));
  try {
    const bad = imagesZip([{ name: 'radars/de_dust2.png', data: Buffer.from('not a png at all') }]);
    assert.throws(() => installRadars({ ...bad, mapsDir: dir }), /not a PNG/);
    const tricky = imagesZip([{ name: 'radars/../evil.png', data: PNG }]);
    const r = installRadars({ ...tricky, mapsDir: dir });
    assert.deepEqual(r.installed, []);
    assert.equal(fs.existsSync(path.join(dir, 'evil.png')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('radarView needs known values and an installed image; hasLower follows the lower image', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radars-'));
  try {
    assert.equal(radarView(dir, 'de_nuke'), null); // nothing installed
    fs.mkdirSync(path.join(dir, 'radars'));
    fs.writeFileSync(path.join(dir, 'radars', 'de_nuke.png'), PNG);
    fs.writeFileSync(path.join(dir, 'radars', 'de_unknown.png'), PNG);
    assert.equal(radarView(dir, 'de_nuke')?.hasLower, false);
    fs.writeFileSync(path.join(dir, 'radars', 'de_nuke_lower.png'), PNG);
    const v = radarView(dir, 'de_nuke');
    assert.equal(v?.hasLower, true);
    assert.equal(v?.lowerBelow, -495);
    assert.equal(radarView(dir, 'de_unknown'), null); // no known values
    assert.equal(radarPath(dir, '../x'), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
