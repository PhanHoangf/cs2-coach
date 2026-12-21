import './helpers/temp-data-dir';
import { lockReads } from './helpers/lock-file';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { DemosService } from '../src/demos/demos.service';
import { SettingsService } from '../src/settings/settings.service';
import { SteamStore } from '../src/steam/steam-store';
import { DATA_DIR, readJson } from '../src/storage';

const FILE = path.join(DATA_DIR, 'some.json');

test('BUG-7: readJson gives the fallback only when the file is missing', (t) => {
  assert.equal(readJson(FILE, 'fallback'), 'fallback');
  fs.writeFileSync(FILE, '{"a":1}');
  assert.deepEqual(readJson(FILE, null), { a: 1 });

  const long = lockReads(t, 'some.json');
  assert.throws(() => readJson(FILE, null), /^Error: Could not read some\.json \(EBUSY\)/);
  long.release();
  lockReads(t, 'some.json', 2);
  assert.deepEqual(readJson(FILE, null), { a: 1 });
});

test('BUG-7: the error for a damaged file never quotes its content', () => {
  for (const content of ['', 'secret-token', '{"refreshToken":"secret-token']) {
    fs.writeFileSync(FILE, content);
    assert.throws(() => readJson(FILE, null), (e: any) => {
      assert.match(e.message, /^Could not read some\.json\. The file is damaged/);
      assert.doesNotMatch(require('util').inspect(e), /secret/);
      return true;
    });
  }
});

const steam = { identity: { steamId: '76561198000000001', name: 'Me', signedInAt: '2026-12-21T00:00:00.000Z' } };
const starts: [string, unknown, () => unknown][] = [
  ['index.json', { a: { id: 'a', fileName: 'a.dem', size: 1, uploadedAt: '2026-12-10', status: 'error' } }, () => new DemosService().list()[0].id],
  ['steam.json', steam, () => new SteamStore().get().identity?.name],
  ['settings.json', { steamId: steam.identity.steamId, name: 'Me' }, () => new SettingsService().get().name],
];

for (const [name, content, start] of starts) {
  test(`BUG-7: the backend does not start without its data when ${name} cannot be read`, (t) => {
    const file = path.join(DATA_DIR, name);
    fs.writeFileSync(file, JSON.stringify(content));
    const expected = start();

    const long = lockReads(t, name);
    assert.throws(start, /Could not read .* \(EBUSY\)/);
    long.release();
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), content);

    // A lock of about a second only delays the start.
    lockReads(t, name, 60);
    assert.equal(start(), expected);
    t.mock.restoreAll();

    fs.writeFileSync(file, '{"cut off');
    assert.throws(start, /is damaged/);
    assert.equal(fs.readFileSync(file, 'utf8'), '{"cut off');
  });
}
