import './helpers/temp-data-dir';
import { lockFile, lockReads } from './helpers/lock-file';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import { byPlayedAtDesc, DemoMeta, DemosService, mergeExtra } from '../src/demos/demos.service';
import { MATCH_DATA_VERSION, sharedRankType } from '../src/parser/parse-demo';
import { startParse } from '../src/parser/parse-runner';
import { DATA_DIR, DIRS } from '../src/storage';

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
test('BUG-1: demos under 16 bytes end as error, on upload and on restart', () => {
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
    const { DemosService } = require('./src/demos/demos.service');
    const service = new DemosService();
    service.add(process.env.DATA_DIR + '/upload.tmp', 'broken.dem').then(() => service.queue);
  `;
  const r = spawnSync(process.execPath, ['-r', 'ts-node/register/transpile-only', '-e', script], {
    cwd: path.resolve(__dirname, '..'),
    env: { ...process.env, DATA_DIR: dataDir },
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);

  const demos: DemoMeta[] = Object.values(JSON.parse(fs.readFileSync(path.join(dataDir, 'index.json'), 'utf8')));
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

const INDEX_FILE = path.join(DATA_DIR, 'index.json');
const demoFile = (id: string) => path.join(DIRS.demos, `${id}.dem`);
const parsedFile = (id: string) => path.join(DIRS.parsed, `${id}.json`);
const savedIndex = (): Record<string, DemoMeta> => JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8'));
/** Lets every queued promise callback run. */
const settled = () => new Promise((r) => setImmediate(r));

/** Empties the library, then stores one demo per given status. */
function seed(...demos: DemoMeta[]) {
  for (const dir of [DIRS.demos, DIRS.parsed]) for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f));
  fs.writeFileSync(INDEX_FILE, JSON.stringify(Object.fromEntries(demos.map((d) => [d.id, d]))));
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

test('demos queue: one parse at a time, and a failure does not stop the queue', async () => {
  seed();
  const service = new FakeParserService();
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
  await settled();
  assert.equal(service.meta(b).status, 'ready');
  assert.equal(savedIndex()[b].status, 'ready');
  assert.deepEqual(JSON.parse(fs.readFileSync(parsedFile(b), 'utf8')), parsed(b));
});

test('demos queue: deleting a demo while it is parsing drops its result', async () => {
  seed();
  const service = new FakeParserService();
  const { id } = await upload(service, 'A');
  await settled();
  service.remove(id);
  assert.equal(service.runs[0].killed, 1);
  service.runs[0].resolve(parsed(id));
  await settled();
  assert.deepEqual(service.list(), []);
  assert.deepEqual(savedIndex(), {});
  assert.deepEqual(fs.readdirSync(DIRS.parsed), []);
});

test('demos queue: delete and upload again while parsing gives a new parse', async () => {
  seed();
  const service = new FakeParserService();
  const { id } = await upload(service, 'A');
  await settled();
  service.remove(id);
  await upload(service, 'A');
  service.runs[0].resolve({ ...parsed(id), map: 'old' });
  await settled();
  assert.equal(service.runs.length, 2);
  assert.equal(service.meta(id).status, 'parsing');
  assert.equal(fs.existsSync(parsedFile(id)), false);
  service.runs[1].resolve(parsed(id));
  await settled();
  assert.equal(service.meta(id).status, 'ready');
  assert.equal(service.meta(id).map, 'de_mirage');
});

test('demos queue: delete and upload again while queued parses once', async () => {
  seed();
  const service = new FakeParserService();
  await upload(service, 'A');
  const { id } = await upload(service, 'B');
  service.remove(id);
  await upload(service, 'B');
  service.runs[0].reject(new Error('boom'));
  await settled();
  service.runs[1].resolve(parsed(id));
  await settled();
  assert.equal(service.meta(id).status, 'ready');
  assert.equal(service.runs.length, 2);
});

test('demos queue: uploading a failed file twice parses it once', async () => {
  seed();
  const service = new FakeParserService();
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
  seed(
    meta({ id: 'queued', status: 'queued' }),
    meta({ id: 'parsing', status: 'parsing' }),
    meta({ id: 'failed', status: 'error', error: 'boom' }),
    meta({ id: 'current', status: 'ready' }),
    meta({ id: 'old', status: 'ready' }),
  );
  fs.writeFileSync(parsedFile('current'), JSON.stringify(parsed('current')));
  fs.writeFileSync(parsedFile('old'), JSON.stringify({ ...parsed('old'), version: 0 }));
  const service = new FakeParserService();
  await settled();
  assert.throws(() => service.match('old'), { status: 404, message: 'Demo is queued' });
  for (let i = 0; i < 3; i++) {
    service.runs[i].resolve(parsed(service.runs[i].id));
    await settled();
  }
  assert.deepEqual(service.runs.map((r) => r.id), ['queued', 'parsing', 'old']);
  assert.equal(service.meta('failed').error, 'boom');
  assert.equal(service.match('old').version, MATCH_DATA_VERSION);
});

test('demos queue: a locked index.json is retried, and never stops the queue', async (t) => {
  seed();
  const service = new FakeParserService();
  const a = (await upload(service, 'A')).id;
  const b = (await upload(service, 'B')).id;
  await settled();
  const rename = fs.renameSync;
  let failures = 2;
  t.mock.method(require('fs'), 'renameSync', (from: string, to: string) => {
    if (failures-- > 0) throw Object.assign(new Error('locked'), { code: 'EPERM' });
    rename(from, to);
  });
  service.runs[0].resolve(parsed(a));
  await settled();
  assert.equal(savedIndex()[a].status, 'ready');

  failures = Infinity;
  service.runs[1].resolve(parsed(b));
  await settled();
  assert.equal(service.meta(b).status, 'error');
  t.mock.restoreAll();
  const c = (await upload(service, 'C')).id;
  await settled();
  assert.equal(service.runs[2].id, c);
});

test('BUG-6: an upload while index.json is locked is parsed, and saved after the lock ends', async (t) => {
  seed();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const service = new FakeParserService();
  const lock = lockFile(t, 'index.json');
  const { id } = await upload(service, 'A');
  await settled();
  assert.deepEqual(service.runs.map((r) => r.id), [id]);
  service.runs[0].resolve(parsed(id));
  await settled();
  assert.equal(service.meta(id).status, 'ready');
  t.mock.timers.tick(1000); // still locked, so it has to try once more
  assert.deepEqual(savedIndex(), {});
  lock.release();
  t.mock.timers.tick(1000);
  assert.equal(savedIndex()[id].status, 'ready');
});

test('BUG-6: a failed demo uploaded again while index.json is locked is parsed', async (t) => {
  seed();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const service = new FakeParserService();
  const { id } = await upload(service, 'A');
  await settled();
  service.runs[0].reject(new Error('boom'));
  await settled();
  const lock = lockFile(t, 'index.json');
  await upload(service, 'A');
  await settled();
  assert.equal(service.runs.length, 2);
  lock.release();
  service.runs[1].resolve(parsed(id));
  await settled();
  assert.equal(savedIndex()[id].status, 'ready');
});

test('BUG-6: the backend starts and parses waiting demos while index.json is locked', async (t) => {
  seed(meta({ id: 'a', status: 'parsing' }), meta({ id: 'b', status: 'queued' }));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const lock = lockFile(t, 'index.json');
  const service = new FakeParserService();
  await settled();
  assert.deepEqual(service.runs.map((r) => r.id), ['a']);
  lock.release();
  service.runs[0].resolve(parsed('a'));
  await settled();
  assert.deepEqual(service.runs.map((r) => r.id), ['a', 'b']);
  assert.equal(savedIndex().a.status, 'ready');
});

test('BUG-7: a parsed match that cannot be read at the start stays ready, a damaged one is parsed again', async (t) => {
  seed(meta({ id: 'locked', status: 'ready' }), meta({ id: 'damaged', status: 'ready' }), meta({ id: 'missing', status: 'ready' }));
  fs.writeFileSync(parsedFile('locked'), JSON.stringify(parsed('locked')));
  fs.writeFileSync(parsedFile('damaged'), '{"version":');
  const lock = lockReads(t, 'locked.json');
  const service = new FakeParserService();
  await settled();
  assert.equal(service.meta('locked').status, 'ready');
  assert.throws(() => service.match('locked'), /Could not read locked\.json/);
  lock.release();
  assert.equal(service.match('locked').map, 'de_mirage');
  for (const [i, id] of ['damaged', 'missing'].entries()) {
    service.runs[i].resolve(parsed(id));
    await settled();
    assert.equal(service.match(id).map, 'de_mirage');
  }
  assert.deepEqual(service.runs.map((r) => r.id), ['damaged', 'missing']);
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
  seed();
  const service = new DemosService();
  const { id } = await upload(service, CRASH_DEMO);
  await until(() => service.meta(id).status === 'error', 'the crash file to fail', 20_000);
  assert.match(service.meta(id).error!, /crashed the parser/);

  // What a crash used to leave behind: the demo is still marked as parsing.
  fs.writeFileSync(INDEX_FILE, JSON.stringify({ [id]: { ...savedIndex()[id], status: 'parsing' } }));
  const restarted = new DemosService();
  await until(() => restarted.meta(id).status === 'error', 'the restarted crash file to fail', 20_000);
  assert.equal(savedIndex()[id].status, 'error');

  const next = new FakeParserService();
  await settled();
  assert.deepEqual(next.runs, []);
});

test('BUG-1: a text file ends with the error of the parser itself', async () => {
  seed();
  const service = new DemosService();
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
  seed();
  const service = new FakeParserService();
  const a = (await upload(service, 'A')).id;
  await settled();
  service.runs[0].resolve({ ...parsed(a), rankType: 11 });
  await settled();
  assert.equal(service.meta(a).rankType, 11);
  assert.equal(savedIndex()[a].rankType, 11);

  const b = (await upload(service, 'B')).id;
  await settled();
  service.runs[1].resolve({ ...parsed(b), rankType: null });
  await settled();
  assert.equal('rankType' in service.meta(b), false);

  seed(meta({ id: 'x', status: 'ready', rankType: 12 }));
  fs.writeFileSync(parsedFile('x'), JSON.stringify({ ...parsed('x'), version: 0 }));
  const again = new FakeParserService();
  await settled();
  again.runs[0].resolve({ ...parsed('x'), rankType: null });
  await settled();
  assert.equal(again.meta('x').status, 'ready');
  assert.equal('rankType' in again.meta('x'), false);

  seed(meta({ id: 'x', status: 'ready', rankType: 12 }));
  fs.writeFileSync(parsedFile('x'), JSON.stringify({ ...parsed('x'), version: 0 }));
  const failing = new FakeParserService();
  await settled();
  failing.runs[0].reject(new Error('boom'));
  await settled();
  assert.equal(failing.meta('x').status, 'error');
  assert.equal(failing.meta('x').error, 'boom');
});

test('demos: a ready demo missing its rankType gets it from the parsed file on start, without a re-parse (TS-94)', () => {
  seed(meta({ id: 'x', status: 'ready' }));
  fs.writeFileSync(parsedFile('x'), JSON.stringify({ ...parsed('x'), rankType: 11 }));
  const service = new DemosService();
  assert.equal(service.meta('x').rankType, 11);
  assert.equal(savedIndex()['x'].rankType, 11);
  assert.equal(service.meta('x').status, 'ready');
});

test('demos queue: version 2 re-parses a version 1 library once (TS-82)', async () => {
  seed(
    meta({ id: 'v1', status: 'ready' }),
    meta({ id: 'parsing', status: 'parsing' }),
    meta({ id: 'failed', status: 'error', error: 'boom' }),
    meta({ id: 'current', status: 'ready' }),
  );
  fs.writeFileSync(parsedFile('v1'), JSON.stringify({ ...parsed('v1'), version: 1 }));
  fs.writeFileSync(parsedFile('current'), JSON.stringify(parsed('current')));
  const service = new FakeParserService();
  await settled();
  assert.deepEqual(service.runs.map((r) => r.id), ['v1']);
  assert.throws(() => service.match('v1'), (e: any) => e.status === 404 && /^Demo is (queued|parsing)$/.test(e.message));
  service.runs[0].resolve({ ...parsed('v1'), rankType: 11 });
  await settled();
  assert.deepEqual(service.runs.map((r) => r.id), ['v1', 'parsing']);
  service.runs[1].resolve({ ...parsed('parsing'), rankType: 11 });
  await settled();
  assert.equal(service.meta('v1').status, 'ready');
  assert.equal(service.meta('v1').rankType, 11);
  assert.equal(service.meta('parsing').rankType, 11);
  assert.equal(service.meta('failed').error, 'boom');
  assert.equal(JSON.parse(fs.readFileSync(parsedFile('v1'), 'utf8')).version, MATCH_DATA_VERSION);
  assert.equal(MATCH_DATA_VERSION, 2);

  const second = new FakeParserService();
  await settled();
  assert.deepEqual(second.runs, []);
});
