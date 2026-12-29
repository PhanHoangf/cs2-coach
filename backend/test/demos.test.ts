import './helpers/temp-data-dir';
import './helpers/temp-database';
import { dbForSchema, freshSchemaEnv, resetDb, testDb } from './helpers/temp-database';
import { failWrites } from './helpers/fail-writes';
import { insertDemo } from './helpers/rows';
import { test, TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import { byPlayedAtDesc, DemoMeta, DemosService, mergeExtra } from '../src/demos/demos.service';
import { DemoIdPipe } from '../src/demos/demos.controller';
import { fromDemoRow, toDemoRow } from '../src/demos/demo-codec';
import { Database, DbError, UnreadableRowError } from '../src/db/database';
import { writeReview } from '../src/coach/coach-store';
import { CoachReviewRow, DemoRow, ParsedMatchRow } from '../src/db/entities';
import { MATCH_DATA_VERSION, sharedRankType } from '../src/parser/parse-demo';
import { geometryId } from '../src/parser/los/map-geometry';
import { startParse } from '../src/parser/parse-runner';
import { DIRS } from '../src/storage';

function meta(extra: Partial<DemoMeta> = {}): DemoMeta {
  return { id: 'x', fileName: 'x.dem', size: 1, uploadedAt: '2026-12-10', status: 'ready', ...extra };
}

test('demos: mergeExtra sets every field on a new demo', () => {
  const m = meta();
  assert.equal(mergeExtra(m, { source: 'valve', shareCode: 'S', playedAt: '2026-12-01T20:00:00Z' }, true), true);
  assert.equal(m.source, 'valve');
  assert.equal(m.shareCode, 'S');
  assert.equal(m.playedAt, '2026-12-01T20:00:00Z');
});

test('demos: mergeExtra on an existing upload fills missing fields and keeps source', () => {
  const m = meta();
  assert.equal(mergeExtra(m, { source: 'valve', shareCode: 'S', playedAt: 'P' }, false), true);
  assert.equal(m.shareCode, 'S');
  assert.equal(m.playedAt, 'P');
  assert.equal(m.source, undefined);
});

test('demos: mergeExtra never overwrites an existing share code', () => {
  const m = meta({ shareCode: 'OLD', playedAt: 'P' });
  assert.equal(mergeExtra(m, { source: 'valve', shareCode: 'S', playedAt: 'Q' }, false), false);
  assert.equal(m.shareCode, 'OLD');
  assert.equal(m.playedAt, 'P');
});

test('demos: mergeExtra without extra changes nothing', () => {
  const m = meta();
  assert.equal(mergeExtra(m, undefined, true), false);
  assert.deepEqual(m, meta());
});

test('demos: list order is playedAt, then uploadedAt, newest first', () => {
  const list = [
    meta({ id: 'a', uploadedAt: '2026-12-05' }),
    meta({ id: 'b', uploadedAt: '2026-12-20', playedAt: '2026-12-01' }),
    meta({ id: 'c', uploadedAt: '2026-12-10' }),
  ].sort(byPlayedAtDesc);
  assert.deepEqual(list.map((d) => d.id), ['c', 'a', 'b']);
});

// The native parser aborts the whole process on these files, so the service runs in a child process.
test('BUG-1: demos under 16 bytes end as error, on upload and on restart (TS-85)', async () => {
  const dataDir = fs.mkdtempSync(path.join(process.env.DATA_DIR!, 'bug1-'));
  const sizes = [0, 1, 10, 15];
  const ids = sizes.map((n) => `tiny${n}`);
  fs.mkdirSync(path.join(dataDir, 'demos'));
  fs.writeFileSync(path.join(dataDir, 'upload.tmp'), 'not a demo');
  sizes.forEach((n, i) => fs.writeFileSync(path.join(dataDir, 'demos', `${ids[i]}.dem`), Buffer.alloc(n, 'PBDEMS2')));
  // What a crash used to leave behind: the demo is still marked as parsing.
  const index = Object.fromEntries(ids.map((id) => [id, meta({ id, status: 'parsing' })]));
  fs.writeFileSync(path.join(dataDir, 'index.json'), JSON.stringify(index));

  const script = `
    const { openDatabase } = require('./src/db/database');
    const { DemosService } = require('./src/demos/demos.service');
    (async () => {
      const db = await openDatabase();
      const s = await DemosService.open(db);
      await s.add(process.env.DATA_DIR + '/upload.tmp', 'broken.dem');
      await s.queue;
      await s.whenWritten();
      await db.close();
    })().catch((e) => { console.error(e.message); process.exit(1); });
  `;
  const childEnv = { ...process.env, DATA_DIR: dataDir, ...freshSchemaEnv() };
  const r = spawnSync(process.execPath, ['-r', 'ts-node/register/transpile-only', '-e', script], {
    cwd: path.resolve(__dirname, '..'),
    env: childEnv,
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);

  const db = await dbForSchema(childEnv.DATABASE_SCHEMA);
  const demos = (await db.repo(DemoRow).find()).map(fromDemoRow);
  assert.equal(demos.length, ids.length + 1);
  for (const d of demos) {
    assert.equal(d.status, 'error', d.id);
    assert.match(d.error!, /too small/);
  }
});

const CRASHED = 'This demo crashed the parser. The file is probably damaged or not supported.';

async function until(check: () => boolean, what: string, timeoutMs = 5000) {
  const end = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > end) throw new Error(`Timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

test('runner: every way a parse can end', async (t) => {
  const exitHandlers = process.listenerCount('exit');
  const pidFile = path.join(process.env.DATA_DIR!, 'hang.pid');
  process.env.TEST_MATCH_DATA_VERSION = String(MATCH_DATA_VERSION);
  process.env.TEST_PID_FILE = pidFile;
  const run = (name: string, timeoutMs?: number) =>
    startParse('x.dem', 'd1', { entry: path.join(__dirname, 'fixtures', 'parse-children', name), timeoutMs });

  await t.test('valid result', async () => {
    const data = await run('valid.js').result;
    assert.equal(data.demoId, 'd1');
    assert.equal(data.rounds.length, 1);
  });

  for (const name of ['abort.js', 'exit-0-silent.js', 'exit-3.js', 'invalid-message.js'])
    await t.test(name, () => assert.rejects(run(name).result, { message: CRASHED }));

  await t.test('no rounds', () =>
    assert.rejects(run('no-rounds.js').result, { message: 'No rounds found in this demo (is it a CS2 match demo?)' }));

  await t.test('time limit kills a blocked parser', async () => {
    const started = Date.now();
    await assert.rejects(run('hang.js', 1000).result, { message: /^Parsing took longer than/ });
    assert.ok(Date.now() - started < 5000);
    const pid = Number(fs.readFileSync(pidFile, 'utf8'));
    assert.ok(pid > 0);
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  });

  await t.test('kill() ends a running parse', async () => {
    fs.rmSync(pidFile, { force: true });
    const parse = run('hang.js');
    await until(() => fs.existsSync(pidFile), 'the parser to start');
    parse.kill();
    await assert.rejects(parse.result);
  });

  assert.equal(process.listenerCount('exit'), exitHandlers);
});

const demoFile = (id: string) => path.join(DIRS.demos, `${id}.dem`);
const reportFile = (id: string) => path.join(DIRS.reports, `${id}.md`);
/** Lets every queued promise callback run. */
const settled = () => new Promise((r) => setImmediate(r));

/** Services opened by the current test. The next seed() waits until their writes are done. */
const live: DemosService[] = [];

async function opened<T extends DemosService>(service: Promise<T>): Promise<T> {
  const s = await service;
  live.push(s);
  return s;
}

const real = async () => opened(DemosService.open(await testDb()));

/** Waits until the service has no write running or waiting (a retry timer doesn't count). */
async function idle(service: DemosService) {
  await settled();
  await service.whenWritten();
  await settled();
  await service.whenWritten();
}

/** What the database says, one meta per demo id. */
async function savedIndex(service: DemosService): Promise<Record<string, DemoMeta>> {
  await idle(service);
  const rows = await (await testDb()).repo(DemoRow).find();
  return Object.fromEntries(rows.map((r) => [r.id, fromDemoRow(r)]));
}

/** Empties the library, then stores one demo per given meta. */
async function seed(...demos: DemoMeta[]) {
  for (const s of live.splice(0)) await s.whenWritten();
  await resetDb();
  for (const dir of [DIRS.demos, DIRS.reports]) for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f));
  for (const d of demos) await insertDemo(await testDb(), d);
}

async function seedParsed(id: string, data: Record<string, any>) {
  await (await testDb()).repo(ParsedMatchRow).insert({
    demoId: id,
    version: data.version,
    rankType: typeof data.rankType === 'number' ? data.rankType : null,
    data,
  } as any);
}

/** Uploads a small file. The same content gives the same demo id. */
function upload(service: DemosService, content: string | Buffer) {
  const tmp = path.join(DIRS.tmp, 'upload.tmp');
  fs.writeFileSync(tmp, content);
  return service.add(tmp, 'x.dem');
}

const parsed = (demoId: string) => ({
  version: MATCH_DATA_VERSION, demoId, map: 'de_mirage', rankType: null, players: [], rounds: [{ number: 1, scoreA: 1, scoreB: 0 }],
});

/** Records every parse that starts. The test decides how each one ends. */
class FakeParserService extends DemosService {
  runs: { id: string; killed: number; resolve(data: unknown): void; reject(e: Error): void }[] = [];
  protected startParse = ((_file: string, id: string) => {
    const run: any = { id, killed: 0 };
    const result = new Promise((resolve, reject) => Object.assign(run, { resolve, reject }));
    this.runs.push(run);
    return { result, kill: () => run.killed++ };
  }) as any;
}

const fake = async () => opened(FakeParserService.open(await testDb()));

/** Which entities each `db.tx` call touched, in call order. The calls run as before. */
function traceTx(t: TestContext, db: Database): Set<string>[] {
  const calls: Set<string>[] = [];
  const original = db.tx.bind(db) as (...args: any[]) => Promise<any>;
  t.mock.method(db, 'tx', ((work: (tx: any) => Promise<unknown>, manager?: unknown) => {
    const touched = new Set<string>();
    calls.push(touched);
    return original((tx: any) => {
      const em = new Proxy(tx.em, {
        get(target, prop) {
          if (prop === 'getRepository') {
            return (entity: any) => {
              touched.add(entity.name);
              return target.getRepository(entity);
            };
          }
          const v = target[prop];
          return typeof v === 'function' ? v.bind(target) : v;
        },
      });
      return work({ ...tx, em });
    }, manager);
  }) as any);
  return calls;
}

/** Counts the calls of the read methods of one repository. */
function spyRepo(t: TestContext, db: Database, entity: Function) {
  const calls: { method: string; args: any[] }[] = [];
  const realRepo = db.repo.bind(db) as (e: any) => any;
  t.mock.method(db, 'repo', ((e: any) => {
    const repo = realRepo(e);
    if (e !== entity) return repo;
    return new Proxy(repo, {
      get(target, prop) {
        const v = target[prop];
        if (typeof v !== 'function') return v;
        return (...args: any[]) => {
          calls.push({ method: String(prop), args });
          return v.apply(target, args);
        };
      },
    });
  }) as any);
  return calls;
}

test('demos queue: one parse at a time, and a failure does not stop the queue', async () => {
  await seed();
  const service = await fake();
  const a = (await upload(service, 'A')).id;
  const b = (await upload(service, 'B')).id;
  await settled();
  assert.deepEqual(service.runs.map((r) => r.id), [a]);
  assert.equal(service.meta(a).status, 'parsing');
  assert.equal(service.meta(b).status, 'queued');

  service.runs[0].reject(new Error('boom'));
  await settled();
  assert.equal(service.meta(a).status, 'error');
  assert.equal(service.meta(a).error, 'boom');
  assert.deepEqual(service.runs.map((r) => r.id), [a, b]);

  service.runs[1].resolve(parsed(b));
  await idle(service);
  assert.equal(service.meta(b).status, 'ready');
  assert.equal((await savedIndex(service))[b].status, 'ready');
  const row = await (await testDb()).repo(ParsedMatchRow).findOneByOrFail({ demoId: b });
  assert.deepEqual(row.data, parsed(b));
});

test('demos queue: deleting a demo while it is parsing drops its result', async () => {
  await seed();
  const service = await fake();
  const { id } = await upload(service, 'A');
  await settled();
  service.remove(id);
  assert.equal(service.runs[0].killed, 1);
  service.runs[0].resolve(parsed(id));
  await idle(service);
  assert.deepEqual(service.list(), []);
  assert.deepEqual(await savedIndex(service), {});
  assert.equal(await (await testDb()).repo(ParsedMatchRow).count(), 0);
});

test('demos queue: delete and upload again while parsing gives a new parse', async () => {
  await seed();
  const service = await fake();
  const { id } = await upload(service, 'A');
  await settled();
  service.remove(id);
  await upload(service, 'A');
  service.runs[0].resolve({ ...parsed(id), map: 'old' });
  await idle(service);
  assert.equal(service.runs.length, 2);
  assert.equal(service.meta(id).status, 'parsing');
  assert.equal(await (await testDb()).repo(ParsedMatchRow).count(), 0);
  service.runs[1].resolve(parsed(id));
  await idle(service);
  assert.equal(service.meta(id).status, 'ready');
  assert.equal(service.meta(id).map, 'de_mirage');
});

test('demos queue: delete and upload again while queued parses once', async () => {
  await seed();
  const service = await fake();
  await upload(service, 'A');
  const { id } = await upload(service, 'B');
  service.remove(id);
  await upload(service, 'B');
  service.runs[0].reject(new Error('boom'));
  await settled();
  service.runs[1].resolve(parsed(id));
  await idle(service);
  assert.equal(service.meta(id).status, 'ready');
  assert.equal(service.runs.length, 2);
});

test('demos queue: uploading a failed file twice parses it once', async () => {
  await seed();
  const service = await fake();
  await upload(service, 'A');
  await settled();
  service.runs[0].reject(new Error('boom'));
  await settled();
  const again = await upload(service, 'A');
  await upload(service, 'A');
  await settled();
  assert.equal(service.runs.length, 2);
  assert.equal(again.error, undefined);
  service.runs[1].reject(new Error('boom'));
  await settled();
  assert.equal(service.runs.length, 2);
  assert.equal(again.status, 'error');
});

test('demos queue: a restart parses interrupted and outdated demos only', async () => {
  await seed(
    meta({ id: 'queued', status: 'queued' }),
    meta({ id: 'parsing', status: 'parsing' }),
    meta({ id: 'failed', status: 'error', error: 'boom' }),
    meta({ id: 'current', status: 'ready' }),
    meta({ id: 'old', status: 'ready' }),
  );
  await seedParsed('current', parsed('current'));
  await seedParsed('old', { ...parsed('old'), version: 0 });
  const service = await fake();
  await settled();
  await assert.rejects(service.match('old'), { status: 404, message: 'Demo is queued' });
  for (let i = 0; i < 3; i++) {
    service.runs[i].resolve(parsed(service.runs[i].id));
    await idle(service);
  }
  assert.deepEqual(service.runs.map((r) => r.id), ['queued', 'parsing', 'old']);
  assert.equal(service.meta('failed').error, 'boom');
  assert.equal((await service.match('old')).version, MATCH_DATA_VERSION);
});

test('demos queue: failed saves never stop the queue [TS-59]', async (t) => {
  await seed();
  t.mock.method(console, 'error', () => {});
  const db = await testDb();
  const service = await fake();
  const a = (await upload(service, 'A')).id;
  const b = (await upload(service, 'B')).id;
  await idle(service);
  const writes = failWrites(t, db, 1);
  service.runs[0].resolve(parsed(a));
  await idle(service);
  assert.equal(service.meta(a).status, 'error');
  assert.match(service.meta(a).error!, /^Could not save the parsed match: Database error \(08006\)/);
  writes.release();

  service.runs[1].resolve(parsed(b));
  await idle(service);
  assert.equal(service.meta(b).status, 'ready');
  assert.equal((await savedIndex(service))[b].status, 'ready');
  const c = (await upload(service, 'C')).id;
  await settled();
  assert.equal(service.runs[2].id, c);
});

test('BUG-6: an upload while the database is down is parsed, and saved after it is back', async (t) => {
  await seed();
  t.mock.method(console, 'error', () => {});
  const db = await testDb();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const service = await fake();
  const writes = failWrites(t, db);
  const { id } = await upload(service, 'A');
  await settled();
  assert.deepEqual(service.runs.map((r) => r.id), [id]);
  assert.equal(service.meta(id).status, 'parsing');
  await service.whenWritten();
  t.mock.timers.tick(1000); // still down, so it has to try once more
  await idle(service);
  assert.deepEqual(await (await testDb()).repo(DemoRow).find(), []);
  writes.release();
  t.mock.timers.tick(1000);
  assert.equal((await savedIndex(service))[id].status, 'parsing');
});

test('BUG-6: a failed demo uploaded again while the database is down is parsed', async (t) => {
  await seed();
  t.mock.method(console, 'error', () => {});
  const db = await testDb();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const service = await fake();
  const { id } = await upload(service, 'A');
  await settled();
  service.runs[0].reject(new Error('boom'));
  await idle(service);
  const writes = failWrites(t, db);
  await upload(service, 'A');
  await settled();
  assert.equal(service.runs.length, 2);
  writes.release();
  service.runs[1].resolve(parsed(id));
  await idle(service);
  assert.equal((await savedIndex(service))[id].status, 'ready');
});

test('BUG-6: the backend starts and parses waiting demos while the database cannot be written', async (t) => {
  await seed(meta({ id: 'a', status: 'parsing' }), meta({ id: 'b', status: 'queued' }));
  t.mock.method(console, 'error', () => {});
  const db = await testDb();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const writes = failWrites(t, db);
  const service = await fake();
  await settled();
  assert.deepEqual(service.runs.map((r) => r.id), ['a']);
  writes.release();
  service.runs[0].resolve(parsed('a'));
  await idle(service);
  assert.deepEqual(service.runs.map((r) => r.id), ['a', 'b']);
  assert.equal((await savedIndex(service)).a.status, 'ready');
});

test('demos: upload to ready is persisted in one transaction [TS-52]', async (t) => {
  await seed();
  const db = await testDb();
  const service = await fake();
  const calls = traceTx(t, db);
  const { id } = await upload(service, 'A');
  await idle(service);
  const before = calls.length;
  service.runs[0].resolve({ ...parsed(id), rankType: 11 });
  await idle(service);

  const row = await db.repo(DemoRow).findOneByOrFail({ id });
  assert.equal(row.status, 'ready');
  assert.equal(row.rankType, 11);
  const p = await db.repo(ParsedMatchRow).findOneByOrFail({ demoId: id });
  assert.equal(p.version, MATCH_DATA_VERSION);
  assert.equal(p.rankType, 11);
  assert.deepEqual(p.data, { ...parsed(id), rankType: 11 });
  const touching = calls.slice(before).filter((c) => c.has('ParsedMatchRow'));
  assert.equal(touching.length, 1);
  assert.ok(touching[0].has('DemoRow'));

  const fresh = await fake();
  assert.equal(fresh.meta(id).status, 'ready');
  assert.deepEqual(fresh.runs, []);
});

test('demos: startup re-queues without loading data [TS-53]', async (t) => {
  await seed(
    meta({ id: 'p', status: 'parsing' }),
    meta({ id: 'q', status: 'queued' }),
    meta({ id: 'old', status: 'ready' }),
    meta({ id: 'none', status: 'ready' }),
    meta({ id: 'cur', status: 'ready' }),
    meta({ id: 'err', status: 'error', error: 'boom' }),
  );
  await seedParsed('old', { ...parsed('old'), version: 0 });
  await seedParsed('cur', parsed('cur'));
  const db = await testDb();
  const reads = spyRepo(t, db, ParsedMatchRow);
  const service = await fake();
  await settled();
  for (let i = 0; i < 4; i++) {
    await settled();
    service.runs[i].resolve(parsed(service.runs[i].id)); // the queue starts the next parse after this one
    await idle(service);
  }
  assert.deepEqual(service.runs.map((r) => r.id), ['p', 'q', 'old', 'none']);
  const finds = reads.filter((c) => c.method === 'find');
  assert.equal(finds.length, 1);
  assert.equal(finds[0].args[0].select.data, undefined);
  assert.equal(reads.filter((c) => c.method === 'findOne').length, 0);
  await service.match('cur');
  assert.equal(reads.filter((c) => c.method === 'findOne').length, 1);
});

test('demos: a missing rank type is fixed from the parsed row without a re-parse [TS-54]', async () => {
  await seed(meta({ id: 'x', status: 'ready' }));
  await seedParsed('x', { ...parsed('x'), rankType: 11 });
  const service = await fake();
  await idle(service);
  assert.equal(service.meta('x').rankType, 11);
  assert.equal((await savedIndex(service)).x.rankType, 11);
  assert.equal(service.meta('x').status, 'ready');
  assert.deepEqual(service.runs, []);
});

test('demos: a failed meta write is retried and the request succeeds [TS-55]', async (t) => {
  await seed();
  const db = await testDb();
  const service = await fake();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const logged = t.mock.method(console, 'error', () => {});
  failWrites(t, db, 3);
  const { id } = await upload(service, 'Y');
  assert.deepEqual(service.list().map((d) => d.id), [id]);
  await idle(service);
  assert.ok(
    logged.mock.calls.some(
      (c) => c.arguments[0] === `Could not save demo ${id}, trying again in a second: Database error (08006) while saving`,
    ),
  );
  for (let i = 0; i < 3; i++) {
    t.mock.timers.tick(1000);
    await idle(service);
  }
  const row = await db.repo(DemoRow).findOneByOrFail({ id });
  assert.deepEqual(fromDemoRow(row), service.meta(id));
});

test('demos: writes are coalesced and keep their order [TS-56]', async (t) => {
  await seed();
  const db = await testDb();
  const service = await fake();
  const original = db.tx.bind(db) as (...args: any[]) => Promise<any>;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let calls = 0;
  t.mock.method(db, 'tx', (async (...args: any[]) => {
    if (calls++ === 0) await gate;
    return original(...args);
  }) as any);
  const { id } = await upload(service, 'A'); // queued
  await settled(); // parsing
  assert.equal(service.meta(id).status, 'parsing');
  service.runs[0].reject(new Error('boom')); // error
  await settled();
  assert.equal(service.meta(id).status, 'error');
  release();
  await idle(service);
  assert.equal((await db.repo(DemoRow).findOneByOrFail({ id })).status, 'error');
  assert.ok(calls <= 3, `tx was called ${calls} times`);
});

test('demos: remove deletes files and rows [TS-57]', async (t) => {
  await seed(meta({ id: 'd', status: 'ready' }));
  const db = await testDb();
  await seedParsed('d', parsed('d'));
  await db.tx((t) =>
    writeReview(t.em, 'd', { steamId: 'S', report: 'r', reportContent: [], chat: [] }),
  );
  fs.writeFileSync(demoFile('d'), 'x');
  fs.writeFileSync(reportFile('d'), 'r');
  const service = await fake();
  await idle(service);
  const calls = traceTx(t, db);
  service.remove('d');
  await idle(service);
  assert.equal(await db.repo(DemoRow).count(), 0);
  assert.equal(await db.repo(ParsedMatchRow).count(), 0);
  assert.equal(await db.repo(CoachReviewRow).count(), 0);
  assert.equal(fs.existsSync(demoFile('d')), false);
  assert.equal(fs.existsSync(reportFile('d')), false);
  assert.equal(calls.length, 1);
});

test('demos: delete or upload again during a parse [TS-58]', async () => {
  await seed();
  const db = await testDb();
  const service = await fake();
  const { id } = await upload(service, 'A');
  await settled();
  service.runs[0].resolve(parsed(id));
  service.remove(id); // before the result job runs
  await idle(service);
  assert.equal(await db.repo(DemoRow).count(), 0);
  assert.equal(await db.repo(ParsedMatchRow).count(), 0);
  assert.deepEqual(service.list(), []);

  const again = await upload(service, 'B');
  await settled();
  service.remove(again.id);
  await upload(service, 'B');
  service.runs[1].resolve({ ...parsed(again.id), map: 'old' });
  await idle(service);
  assert.equal(service.runs.length, 3);
  service.runs[2].resolve(parsed(again.id));
  await idle(service);
  assert.equal(service.meta(again.id).status, 'ready');
  assert.equal(service.meta(again.id).map, 'de_mirage');
  const rows = await db.repo(ParsedMatchRow).find();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].data.map, 'de_mirage');
});

test('demos: saving the parse result fails, and an upload again retries [TS-59]', async (t) => {
  await seed();
  t.mock.method(console, 'error', () => {});
  const db = await testDb();
  const service = await fake();
  const { id } = await upload(service, 'A');
  await idle(service);
  const writes = failWrites(t, db, 1);
  service.runs[0].resolve(parsed(id));
  await idle(service);
  assert.equal(service.meta(id).status, 'error');
  assert.match(service.meta(id).error!, /^Could not save the parsed match: Database error \(08006\)/);
  assert.equal(await db.repo(ParsedMatchRow).count(), 0);
  assert.equal((await db.repo(DemoRow).findOneByOrFail({ id })).status, 'error');
  writes.release();

  await upload(service, 'A');
  await settled();
  assert.equal(service.runs.length, 2);
  service.runs[1].resolve(parsed(id));
  await idle(service);
  assert.equal(service.meta(id).status, 'ready');
  assert.equal(service.meta(id).error, undefined);
  assert.equal(await db.repo(ParsedMatchRow).count(), 1);
});

test('demos: match() answers [TS-60]', async (t) => {
  const ids = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6'];
  await seed(meta({ id: 'nodata', status: 'ready' }), meta({ id: 'bad', status: 'ready' }), ...ids.map((id) => meta({ id, status: 'ready' })));
  const db = await testDb();
  await seedParsed('bad', parsed('bad'));
  await db.ds.createQueryBuilder().update(ParsedMatchRow).set({ data: 'x' as any }).where('demo_id = :id', { id: 'bad' }).execute();
  for (const id of ids) await seedParsed(id, parsed(id));
  const reads = spyRepo(t, db, ParsedMatchRow);
  const service = await fake();
  // 'nodata' has no parsed row, so the start queued it. Resolve nothing: the status is what counts.
  await settled();
  Object.assign(service.meta('nodata'), { status: 'ready' });
  await assert.rejects(service.match('nodata'), { status: 404, message: 'Parsed data missing' });

  await assert.rejects(service.match('bad'), (e: any) => e instanceof UnreadableRowError && /parsed match/.test(e.message));

  const findOnes = () => reads.filter((c) => c.method === 'findOne').length;
  for (const id of ids) await service.match(id);
  const afterSix = findOnes();
  await service.match('m1');
  assert.equal(findOnes(), afterSix + 1);
  await service.match('m6');
  assert.equal(findOnes(), afterSix + 1);
});

test('demos: uploading the same file twice gives one demo [TS-61]', async () => {
  await seed();
  const service = await fake();
  const a = await upload(service, 'SAME');
  const b = await upload(service, 'SAME');
  assert.equal(a.id, b.id);
  assert.match(a.id, /^[0-9a-f]{16}$/);
  await idle(service);
  assert.equal(await (await testDb()).repo(DemoRow).count(), 1);
});

test('demos: the parser does not open the database [TS-62]', () => {
  for (const f of ['parse-child.ts', 'parse-runner.ts', 'parse-demo.ts']) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'parser', f), 'utf8');
    assert.doesNotMatch(src, /typeorm|\/db\/|from 'pg'|require\('pg'\)|DATABASE_URL/, f);
  }
});

test('demos: a connection error is never "no data" [TS-63]', async (t) => {
  await seed(meta({ id: 'x', status: 'ready' }));
  await seedParsed('x', parsed('x'));
  const db = await testDb();
  const service = await fake();
  const realRepo = db.repo.bind(db) as (e: any) => any;
  t.mock.method(db, 'repo', ((e: any) =>
    e === ParsedMatchRow
      ? { findOne: async () => { throw Object.assign(new Error('x'), { code: 'ECONNREFUSED' }); } }
      : realRepo(e)) as any);
  await assert.rejects(service.match('x'), (e: any) => e instanceof DbError && e.code === 'ECONNREFUSED');
});

test('demos: a MatchData of 5 MB is saved and read back [TS-64]', async () => {
  await seed();
  const service = await fake();
  const { id } = await upload(service, 'BIG');
  await idle(service);
  const player = { steamId: '1', name: 'p'.repeat(20), x: 123.456, y: -789.012, z: 3.1, hp: 100, weapon: 'ak47' };
  const kills = Array.from({ length: 6000 }, (_, i) => ({ tick: i, round: 1, snapshot: { players: Array.from({ length: 10 }, () => player) } }));
  const big = { ...parsed(id), kills };
  assert.ok(JSON.stringify(big).length > 4_500_000);
  const started = Date.now();
  service.runs[0].resolve(big);
  await idle(service);
  assert.ok(Date.now() - started < 5000, `took ${Date.now() - started} ms`);
  assert.equal(service.meta(id).status, 'ready');
  (service as any).cache.clear();
  assert.deepEqual(await service.match(id), big);
});

// A valid header, then a class id the native parser uses as an index without a check.
const CRASH_DEMO = zlib.gunzipSync(
  Buffer.from(
    'H4sIAAAAAAACCm1SbUxTVxg+t71tD9cCl0OBemFyGTgYm8IQkWWApRehIYMVq3ysFGjpVbq1vVDKV5jxjgGRKJiiJRbYRAKbJvsD8yONMpRMByYkOhE2KQkxgUGmS4yLYcumm2WwyDg/3vM+z3nOm5PnOWplxr4cTQJYW1iBPyFRr5KxuJEtrcfjuoTEKaFDSOAQkIDAIeatAm8VkoCAECeBHJNjBA5FJEC+DKNRm/UNrE2tr7OiwHXIcFa7jTObWRuSMIzmAKu3IDFTwNnMRuTHKDljA8NZKjkra7WjAIbRZOkt7P4aM1uttnH1DcjHUmpSsXqzvQIRllLTy+u5NRYkMlntuxKQ5JCZ079scAPHmVEgc9BuzmfL7ZwthfYq6DQkZVR6q9HMptCFdBoS15is9qREJF6VIXFeuvWwmUU+5RV6m/adhGQd2sbksvY6zvbx+jClvpr9b+DGV0NLaS1brk3UIVE5x9mMCCCxV6tFgpQ0yh+GkEFyn+0A8KPxmIqgfCFGYvLtO/4h9qowSgwRGaIiKBJKSORVrZ5soQKhPymRU14Y75csUPmoA0SxExhBw42GU69C4m2IbZoBtRlJyKBgPRxqrSEQFK4lRf27E5HwWPRGA6gNmIiBok2ipP5Pwb1FVMHMJ/SKQlqG8/jSAU97wOjRzNsP5+0foAfhy5pDWQ3SJ4YfAOJZIIqSKxT5z1rq2sVjIhzLBCrer7kxcfe2Xy5kjdt7FvwJ6VB2NKytYO35mqejUPwZRvFY73yMYsA9ebfF3e5sa5l0Dg26nenvlwFe3gev40uFZ5bFLo3sq0edyxex+p7wRvp0mFpSR2MKrNLWDxyLSVkhi0n5bwQnFdzqWswX5/EYQHwCCOzTqOM+SirpwIHoTrbRwyutxLXzpw2NiRE5I1n3F5K/CMy8mPX0ghDqujDqFKb5OaaSxlXx14daFpwTRxzOlrvnTDE0qZJPTTonBh1vGmmoihofue92HHG6HaYYWqqSewbdbudEzTAPQHpf3nzqtwcNN306BRnds2G6M7OFrsIfi7dqu7VbmwWZAOIEkPIdbZE68p7vjt6jfzjPh6cy07I5T2vIr5ERqZeePwg/W/bYKG8Lvrcnej+QAXGQjEAEabJW2/XWctagr2bNJisL322kGma+o+cVeBngwVLvnReX6x7mnPzyz50rHZdKJANk//d8fnGV8fnK5bnp98Yja6/8ztzYLbIlDKza1faKXQFgmFcCYV8gmtry5PGVR99MRdXeHHldVW3QT10dgKGSfWhgLPh26Vu/NclAEICxDozqwGbwCJmC9P4Jjzz7eEfG4WOZ6uG/0vdUG17cmj1+1Ve7HDf9de7ZxpC8E3Wd59pyrul2fViws6yqf/KE1DQa9KxHUvbqr5mp6hBIlDwuDNMWlrg8IUVF8te6WwWCT5vT54pdxZRLKW7iM5o885+H/lTgCnW1Csb45hu67h6tKwykgr8B2mz7xzMFAAA=',
    'base64',
  ),
);

test('BUG-1: a file that aborts the parser ends as error, on upload and on restart', async () => {
  assert.equal(CRASH_DEMO.length, 1331);
  await seed();
  const service = await real();
  const { id } = await upload(service, CRASH_DEMO);
  await until(() => service.meta(id).status === 'error', 'the crash file to fail', 20_000);
  assert.match(service.meta(id).error!, /crashed the parser/);

  // What a crash used to leave behind: the demo is still marked as parsing.
  const db = await testDb();
  await idle(service);
  await db.repo(DemoRow).upsert(toDemoRow({ ...(await savedIndex(service))[id], status: 'parsing' }), ['id']);
  const restarted = await real();
  await until(() => restarted.meta(id).status === 'error', 'the restarted crash file to fail', 20_000);
  assert.equal((await savedIndex(restarted))[id].status, 'error');

  const next = await fake();
  await settled();
  assert.deepEqual(next.runs, []);
});

test('BUG-1: a text file ends with the error of the parser itself', async () => {
  await seed();
  const service = await real();
  const { id } = await upload(service, 'not a demo '.repeat(400).slice(0, 4096));
  await until(() => service.meta(id).status === 'error', 'the text file to fail', 20_000);
  assert.match(service.meta(id).error!, /UnknownFile/);
});

test('rank type: sharedRankType (TS-80)', () => {
  const row = (n: number, v: unknown, extra: Record<string, unknown> = {}) => ({
    steamid: '7656119800000000' + n,
    team_num: n % 2 ? 2 : 3,
    comp_rank_type: v,
    ...extra,
  });
  const rows = (vals: unknown[]) => vals.map((v, i) => row(i, v));
  // (a)
  assert.equal(sharedRankType(rows(Array(10).fill(11))), 11);
  // (b) 0, null, -1 and a missing field are ignored
  const b = [row(0, 11), row(1, 0), row(2, null), row(3, -1)];
  const { comp_rank_type: _omit, ...noField } = row(4, 0);
  assert.equal(sharedRankType([...b, noField]), 11);
  // (c)
  assert.equal(sharedRankType(rows([11, 12])), null);
  // (d)
  assert.equal(sharedRankType([]), null);
  // (e)
  assert.equal(sharedRankType(rows([0, null, 0])), null);
  // (f) a row without a side is ignored
  assert.equal(sharedRankType([row(0, 12, { team_num: 1 }), row(1, 7), row(2, 7)]), 7);
  // (g) a row without a steamid is ignored
  assert.equal(sharedRankType([row(0, 12, { steamid: null }), row(1, 11), row(2, 11)]), 11);
});

test('demos: rankType copied to DemoMeta, removed when none (TS-81)', async () => {
  await seed();
  const service = await fake();
  const a = (await upload(service, 'A')).id;
  await settled();
  service.runs[0].resolve({ ...parsed(a), rankType: 11 });
  await idle(service);
  assert.equal(service.meta(a).rankType, 11);
  assert.equal((await savedIndex(service))[a].rankType, 11);

  const b = (await upload(service, 'B')).id;
  await settled();
  service.runs[1].resolve({ ...parsed(b), rankType: null });
  await idle(service);
  assert.equal('rankType' in service.meta(b), false);

  await seed(meta({ id: 'x', status: 'ready', rankType: 12 }));
  await seedParsed('x', { ...parsed('x'), version: 0 });
  const again = await fake();
  await settled();
  again.runs[0].resolve({ ...parsed('x'), rankType: null });
  await idle(again);
  assert.equal(again.meta('x').status, 'ready');
  assert.equal('rankType' in again.meta('x'), false);
  assert.equal('rankType' in (await savedIndex(again)).x, false);

  await seed(meta({ id: 'x', status: 'ready', rankType: 12 }));
  await seedParsed('x', { ...parsed('x'), version: 0 });
  const failing = await fake();
  await settled();
  failing.runs[0].reject(new Error('boom'));
  await idle(failing);
  assert.equal(failing.meta('x').status, 'error');
  assert.equal(failing.meta('x').error, 'boom');
});

test('demos: a ready demo missing its rankType gets it from the parsed row on start, without a re-parse (TS-94)', async () => {
  await seed(meta({ id: 'x', status: 'ready' }));
  await seedParsed('x', { ...parsed('x'), rankType: 11 });
  const service = await fake();
  assert.equal(service.meta('x').rankType, 11);
  assert.equal((await savedIndex(service)).x.rankType, 11);
  assert.equal(service.meta('x').status, 'ready');
  assert.deepEqual(service.runs, []);
});

test('demos queue: version 2 re-parses a version 1 library once (TS-82)', async () => {
  await seed(
    meta({ id: 'v1', status: 'ready' }),
    meta({ id: 'parsing', status: 'parsing' }),
    meta({ id: 'failed', status: 'error', error: 'boom' }),
    meta({ id: 'current', status: 'ready' }),
  );
  await seedParsed('v1', { ...parsed('v1'), version: 1 });
  await seedParsed('current', parsed('current'));
  const service = await fake();
  await settled();
  assert.deepEqual(service.runs.map((r) => r.id), ['v1']);
  await assert.rejects(service.match('v1'), (e: any) => e.status === 404 && /^Demo is (queued|parsing)$/.test(e.message));
  service.runs[0].resolve({ ...parsed('v1'), rankType: 11 });
  await idle(service);
  assert.deepEqual(service.runs.map((r) => r.id), ['v1', 'parsing']);
  service.runs[1].resolve({ ...parsed('parsing'), rankType: 11 });
  await idle(service);
  assert.equal(service.meta('v1').status, 'ready');
  assert.equal(service.meta('v1').rankType, 11);
  assert.equal(service.meta('parsing').rankType, 11);
  assert.equal(service.meta('failed').error, 'boom');
  assert.equal((await (await testDb()).repo(ParsedMatchRow).findOneByOrFail({ demoId: 'v1' })).version, MATCH_DATA_VERSION);

  const second = await fake();
  await settled();
  assert.deepEqual(second.runs, []);
});

test('demos queue: a geometry change re-parses the demo [TS-194]', async () => {
  const mesh = (map: string, content: string) => fs.writeFileSync(path.join(DIRS.maps, map + '.mesh'), content);
  fs.mkdirSync(DIRS.maps, { recursive: true });
  for (const f of fs.readdirSync(DIRS.maps)) fs.rmSync(path.join(DIRS.maps, f), { force: true });
  mesh('de_a', 'geometry one');
  const idA = geometryId(path.join(DIRS.maps, 'de_a.mesh'))!;
  assert.match(idA, /^[0-9a-f]{16}$/);
  const row = (id: string, map: string | undefined, geo: string | null) => [
    meta({ id, map, status: 'ready' }),
    { ...parsed(id), map, geometryId: geo },
  ] as const;
  const rows = [
    row('nullnow', 'de_a', null), // no geometry stored, mesh present now
    row('same', 'de_a', idA), // unchanged
    row('other', 'de_a', '0000000000000000'), // different mesh
    row('gone', 'de_b', idA), // mesh deleted
    row('nomap', undefined, null), // no map
    row('workshop', 'workshop/1/x', null), // bad map name
  ];
  await seed(...rows.map((r) => r[0]));
  for (const r of rows) await seedParsed(r[0].id, r[1]);
  await (await testDb()).repo(ParsedMatchRow).update({ demoId: 'same' }, { geometryId: idA });
  await (await testDb()).repo(ParsedMatchRow).update({ demoId: 'other' }, { geometryId: '0000000000000000' });
  await (await testDb()).repo(ParsedMatchRow).update({ demoId: 'gone' }, { geometryId: idA });

  const service = await fake();
  await settled();
  // The queue parses one demo at a time, so each one is resolved before the next starts.
  const results: Record<string, [string, string | null]> = {
    nullnow: ['de_a', idA],
    other: ['de_a', idA],
    gone: ['de_b', null],
  };
  const ran: string[] = [];
  for (let i = 0; i < 3; i++) {
    await until(() => service.runs.length > i, 'parse start');
    const run = service.runs[i];
    ran.push(run.id);
    const [map, geo] = results[run.id];
    run.resolve({ ...parsed(run.id), map, geometryId: geo });
    await idle(service);
  }
  assert.deepEqual(ran.sort(), ['gone', 'nullnow', 'other']);
  assert.equal(service.runs.length, 3);
  const stored = async (id: string) => (await (await testDb()).repo(ParsedMatchRow).findOneByOrFail({ demoId: id })).geometryId;
  assert.equal(await stored('nullnow'), idA);
  assert.equal(await stored('other'), idA);
  assert.equal(await stored('gone'), null);

  const second = await fake();
  await settled();
  assert.deepEqual(second.runs, []);
  // A different mesh for de_a now queues the demos that were parsed against the old one.
  mesh('de_a', 'geometry changed, longer');
  const newId = geometryId(path.join(DIRS.maps, 'de_a.mesh'))!;
  assert.notEqual(newId, idA);
  const third = await fake();
  const again: string[] = [];
  for (let i = 0; i < 3; i++) {
    await until(() => third.runs.length > i, 'parse start');
    again.push(third.runs[i].id);
    third.runs[i].resolve({ ...parsed(again[i]), map: 'de_a', geometryId: newId });
    await idle(third);
  }
  assert.deepEqual(again.sort(), ['nullnow', 'other', 'same']);
});

test('demos queue: version 4 re-parses a version 3 library once [TS-129]', async () => {
  await seed(meta({ id: 'v2', status: 'ready' }), meta({ id: 'current', status: 'ready' }));
  await seedParsed('v2', { ...parsed('v2'), version: 3 });
  await seedParsed('current', parsed('current'));
  const service = await fake();
  await settled();
  assert.deepEqual(service.runs.map((r) => r.id), ['v2']);
  await assert.rejects(service.match('v2'), (e: any) => e.status === 404 && /^Demo is (queued|parsing)$/.test(e.message));
  service.runs[0].resolve({ ...parsed('v2'), rankType: 11 });
  await idle(service);
  assert.equal(service.meta('v2').status, 'ready');
  assert.equal((await (await testDb()).repo(ParsedMatchRow).findOneByOrFail({ demoId: 'v2' })).version, MATCH_DATA_VERSION);
  assert.equal(MATCH_DATA_VERSION, 4);

  const second = await fake();
  await settled();
  assert.deepEqual(second.runs, []);
});

test('review fix: prototype keys are not demos and do not poison later writes', async () => {
  await seed();
  const service = await fake();
  for (const id of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    assert.equal(service.has(id), false);
    assert.throws(() => service.meta(id), { status: 404 });
    assert.throws(() => service.remove(id), { status: 404 });
  }
  const pipe = new DemoIdPipe();
  for (const id of ['constructor', '__proto__', 'ABCDEF0123456789', '0123456789abcde'])
    assert.throws(() => pipe.transform(id), { status: 404 });
  assert.equal(pipe.transform('0123456789abcdef'), '0123456789abcdef');

  const { id } = await upload(service, 'A');
  await idle(service);
  assert.equal((await savedIndex(service))[id].status, 'parsing');
});
