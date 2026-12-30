import '../helpers/temp-data-dir';
import { lockReads } from '../helpers/lock-file';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { DATA_DIR, readJson } from '../../src/common/storage';

const FILE = path.join(DATA_DIR, 'some.json');

test('BUG-7: readJson gives the fallback only when the file is missing (TS-86)', (t) => {
  assert.equal(readJson(FILE, 'fallback'), 'fallback');
  fs.writeFileSync(FILE, '{"a":1}');
  assert.deepEqual(readJson(FILE, null), { a: 1 });

  const long = lockReads(t, 'some.json');
  assert.throws(() => readJson(FILE, null), /^Error: Could not read some\.json \(EBUSY\)/);
  long.release();
  lockReads(t, 'some.json', 2);
  assert.deepEqual(readJson(FILE, null), { a: 1 });
});

test('BUG-7: the error for a damaged file never quotes its content (TS-86)', () => {
  for (const content of ['', 'secret-token', '{"refreshToken":"secret-token']) {
    fs.writeFileSync(FILE, content);
    assert.throws(() => readJson(FILE, null), (e: any) => {
      assert.match(e.message, /^Could not read some\.json\. The file is damaged/);
      assert.doesNotMatch(require('util').inspect(e), /secret/);
      return true;
    });
  }
});
