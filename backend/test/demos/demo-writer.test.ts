import '../helpers/temp-data-dir';
import { resetDb, testDb } from '../helpers/temp-database';
import { failWrites } from '../helpers/fail-writes';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DemoWriter } from '../../src/demos/demo-writer';
import type { DemoMeta } from '../../src/demos/demos.service';
import { DemoRow } from '../../src/db/entities';
import { match } from '../helpers/match-builders';

const ID = '0123456789abcdef';
const entry = (p: Partial<DemoMeta> = {}): DemoMeta => ({
  id: ID, fileName: 'a.dem', size: 1, uploadedAt: '2026-12-01T00:00:00.000Z', status: 'queued', ...p,
});

/** A writer over a one-entry library that the test changes by hand. */
async function setup() {
  await resetDb();
  const db = await testDb();
  const library: { [id: string]: DemoMeta | undefined } = {};
  const writer = new DemoWriter(db, (id) => library[id]);
  const stored = async () => (await db.repo(DemoRow).find()).map((r) => r.fileName);
  return { db, library, writer, stored };
}

test('the writer stores what the entry holds when it gets to write', async () => {
  const { library, writer, stored } = await setup();
  library[ID] = entry();
  writer.changed(ID);
  library[ID]!.fileName = 'renamed.dem';
  await writer.idle();
  assert.deepEqual(await stored(), ['renamed.dem']);
});

test('a delete removes the row, and a demo added again replaces it', async () => {
  const { library, writer, stored } = await setup();
  library[ID] = entry();
  writer.changed(ID);
  await writer.idle();
  delete library[ID];
  writer.deleted(ID);
  await writer.idle();
  assert.deepEqual(await stored(), []);
  library[ID] = entry({ fileName: 'again.dem' });
  writer.changed(ID);
  await writer.idle();
  assert.deepEqual(await stored(), ['again.dem']);
});

test('a parse result that is no longer wanted writes nothing', async () => {
  const { writer, stored } = await setup();
  await writer.saveParsed(ID, () => null, () => assert.fail('nothing to fail'));
  assert.deepEqual(await stored(), []);
});

test('a parse result that cannot be stored goes to `failed`, and nothing is published', async (t) => {
  const { db, library, writer, stored } = await setup();
  library[ID] = entry();
  t.mock.method(console, 'error', () => {});
  const writes = failWrites(t, db);
  const errors: Error[] = [];
  await writer.saveParsed(
    ID,
    () => ({ next: entry({ status: 'ready' }), data: {} as any, committed: () => assert.fail('not stored') }),
    (e) => errors.push(e),
  );
  writes.release();
  assert.equal(errors.length, 1);
  assert.deepEqual(await stored(), []);
});

test('a delete while a parse result is being stored still wins', async () => {
  const { library, writer, stored } = await setup();
  library[ID] = entry();
  await writer.saveParsed(
    ID,
    () => {
      // Runs once the transaction has been started, like a request that arrives meanwhile.
      queueMicrotask(() => {
        delete library[ID];
        writer.deleted(ID);
      });
      return { next: entry({ status: 'ready' }), data: match([], { demoId: ID }), committed: () => {} };
    },
    (e) => assert.fail(e.message),
  );
  await writer.idle();
  assert.deepEqual(await stored(), []);
});
