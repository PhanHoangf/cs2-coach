import './helpers/temp-data-dir';
import './helpers/temp-database';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { inspect } from 'node:util';
import { MigrationExecutor } from 'typeorm';
import { openDatabase, schemaFromEnv, StartupError, DbError } from '../src/db/database';
import { CoachService, StreamSink } from '../src/coach/coach.service';
import { readReview, writeReview, type CoachState } from '../src/coach/coach-store';
import { DemosService } from '../src/demos/demos.service';
import { MATCH_DATA_VERSION } from '../src/parser/parse-demo';
import { SettingsService } from '../src/settings/settings.service';
import { SteamStore } from '../src/steam/steam-store';
import { DIRS } from '../src/storage';
import { failWrites } from './helpers/fail-writes';
import { insertDemo } from './helpers/rows';
import { match } from './helpers/match-builders';
import { CoachTurnRow, DemoRow, SettingsRow, SteamStateRow, toJsonb } from '../src/db/entities';
import { loadMatch, saveMatch } from '../src/db/match-store';
import {
  dbForSchema,
  freshSchemaEnv,
  resetDb,
  resolveTestDatabaseUrl,
  testDb,
} from './helpers/temp-database';

const ME = '76561198000000001';
const OTHER = '76561198000000002';
const TABLES = [
  'demos',
  'parsed_matches',
  'match_players',
  'rounds',
  'round_players',
  'kills',
  'kill_snapshots',
  'hurts',
  'blinds',
  'utility_events',
  'sightings',
  'shots',
  'coach_reviews',
  'coach_turns',
  'coach_content_blocks',
  'settings',
  'steam_state',
  'valve_matches',
  'json_import',
  'schema_migrations',
];

function withEnv<T>(vars: Record<string, string | undefined>, fn: () => Promise<T> | T) {
  const saved: Record<string, string | undefined> = {};
  for (const k of Object.keys(vars)) saved[k] = process.env[k];
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  const restore = () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  return Promise.resolve(fn()).finally(restore);
}

test('database: a missing DATABASE_URL is read at call time [TS-1]', async () => {
  await withEnv({ DATABASE_URL: '' }, async () => {
    const t0 = Date.now();
    await assert.rejects(openDatabase(), (e: Error) => {
      assert.ok(e instanceof StartupError);
      assert.match(e.message, /DATABASE_URL is not set/);
      assert.match(e.message, /README\.md/);
      return true;
    });
    assert.ok(Date.now() - t0 < 100);
  });
});

test('database: an unreachable server fails within the budget and hides the password [TS-2]', async () => {
  await withEnv(
    {
      DATABASE_URL: 'postgres://cs2user:Secr3tPw@127.0.0.1:1/cs2coach',
      DATABASE_SCHEMA: undefined,
    },
    async () => {
      const t0 = Date.now();
      let error: any;
      await openDatabase().catch((e) => (error = e));
      const took = Date.now() - t0;
      assert.ok(error instanceof StartupError);
      assert.equal(
        error.message,
        'Could not connect to PostgreSQL at 127.0.0.1:1, database cs2coach (connection refused). ' +
          'Check DATABASE_URL in backend/.env.',
      );
      assert.ok(!error.message.includes('Secr3tPw'));
      assert.ok(!inspect(error).includes('Secr3tPw'));
      assert.ok(took >= 6000 && took <= 8500, `took ${took} ms`);
    },
  );
});

test('database: the schema setting defaults to public [TS-3]', async () => {
  await withEnv({ DATABASE_SCHEMA: undefined }, () => assert.equal(schemaFromEnv(), 'public'));
  await withEnv({ DATABASE_SCHEMA: '' }, () => assert.equal(schemaFromEnv(), 'public'));
  await withEnv({ DATABASE_SCHEMA: 'my_schema' }, () => assert.equal(schemaFromEnv(), 'my_schema'));
});

test('database: a bad schema name is refused before connecting [TS-3]', async () => {
  await withEnv({ DATABASE_SCHEMA: 'Bad-Name' }, async () => {
    const t0 = Date.now();
    await assert.rejects(openDatabase(), (e: Error) => {
      assert.ok(e instanceof StartupError);
      assert.match(e.message, /DATABASE_SCHEMA/);
      return true;
    });
    assert.ok(Date.now() - t0 < 1000);
  });
});

test('database: toJsonb cleans strings and keys without mutating the input [TS-11]', () => {
  const input = {
    'k\u0000': 'a\u0000b',
    s: '\uD800x',
    arr: ['\u0000', 1, null, true],
    n: { m: '\uDC00' },
  };
  const copy = structuredClone(input);
  assert.deepEqual(toJsonb(input), {
    'k\uFFFD': 'a\uFFFDb',
    s: '\uFFFDx',
    arr: ['\uFFFD', 1, null, true],
    n: { m: '\uFFFD' },
  });
  assert.deepEqual(input, copy);
});

test('database: a refused login or a missing database is named and hides the password [TS-2]', async () => {
  const good = process.env.DATABASE_URL!;
  const wrongPw = new URL(good);
  wrongPw.password = 'wrong-Pw-123';
  const noDb = new URL(good);
  noDb.pathname = '/cs2coach_missing_db';
  const schema = freshSchemaEnv().DATABASE_SCHEMA;

  await withEnv({ DATABASE_URL: wrongPw.toString(), DATABASE_SCHEMA: schema }, async () => {
    let error: any;
    await openDatabase().catch((e) => (error = e));
    assert.ok(error instanceof StartupError);
    assert.match(error.message, /\(login refused\)/);
    assert.ok(!error.message.includes('wrong-Pw-123'));
    assert.ok(!inspect(error).includes('wrong-Pw-123'));
  });
  await withEnv({ DATABASE_URL: noDb.toString(), DATABASE_SCHEMA: schema }, async () => {
    let error: any;
    await openDatabase().catch((e) => (error = e));
    assert.ok(error instanceof StartupError);
    assert.match(error.message, /\(no such database\)/);
  });
});

test('database: migration v1 creates the schema once [TS-4]', async () => {
  const name = freshSchemaEnv().DATABASE_SCHEMA;
  let db = await dbForSchema(name);
  await db.close();
  db = await dbForSchema(name);

  const runner = db.ds.createQueryRunner();
  try {
    for (const table of TABLES) {
      assert.equal(await runner.hasTable(`${name}.${table}`), true, table);
    }
  } finally {
    await runner.release();
  }
  const executed = await new MigrationExecutor(db.ds).getExecutedMigrations();
  assert.deepEqual(
    executed.map((m) => m.name),
    [
      'RelationalPhase21766700000000',
      'RelationalPhase11766600000000',
      'ParsedGeometryId1766500000000',
      'InitialSchema1766400000000',
    ], // newest first
  );
  const log = await db.ds.driver.createSchemaBuilder().log();
  assert.deepEqual(log.upQueries, []);
});

test('database: parsed_matches.geometry_id is a nullable text column [TS-195]', async () => {
  const name = freshSchemaEnv().DATABASE_SCHEMA;
  const db = await dbForSchema(name);
  const runner = db.ds.createQueryRunner();
  try {
    const table = await runner.getTable(`${name}.parsed_matches`);
    const col = table!.findColumnByName('geometry_id')!;
    assert.equal(col.type, 'text');
    assert.equal(col.isNullable, true);
  } finally {
    await runner.release();
  }
  const executed = await new MigrationExecutor(db.ds).getExecutedMigrations();
  assert.ok(executed.some((m) => m.name === 'ParsedGeometryId1766500000000'));
});

test('database: two schemas in one database are isolated [TS-5]', async () => {
  const a = await dbForSchema(freshSchemaEnv().DATABASE_SCHEMA);
  const b = await dbForSchema(freshSchemaEnv().DATABASE_SCHEMA);
  await a.tx((t) => t.em.getRepository(SettingsRow).save({ id: 1, steamId: ME, name: null }));
  assert.equal(await b.repo(SettingsRow).findOneBy({ id: 1 }), null);
  assert.equal((await a.repo(SettingsRow).findOneBy({ id: 1 }))?.steamId, ME);
});

test('database: concurrent startup migrates once [TS-6]', async () => {
  const name = freshSchemaEnv().DATABASE_SCHEMA;
  const [a, b] = await Promise.all([dbForSchema(name), dbForSchema(name)]);
  const executed = await new MigrationExecutor(a.ds).getExecutedMigrations();
  assert.equal(executed.length, 4);
  assert.equal((await new MigrationExecutor(b.ds).getExecutedMigrations()).length, 4);
});

test('database: a schema from a newer app is refused [TS-7]', async () => {
  const name = freshSchemaEnv().DATABASE_SCHEMA;
  const db = await dbForSchema(name);
  await db.ds
    .createQueryBuilder()
    .insert()
    .into('schema_migrations')
    .values({ timestamp: 1999999999999, name: 'Future1999999999999' })
    .execute();
  await db.close();
  await assert.rejects(dbForSchema(name), (e: Error) => {
    assert.ok(e instanceof StartupError);
    assert.match(e.message, /The database schema is newer than this version of the app/);
    return true;
  });
});

test('database: a DbError carries the code and no content [TS-8]', async () => {
  const db = await testDb();
  let error: any;
  await db
    .tx((t) => t.em.getRepository(SettingsRow).insert({ id: 2, name: 'LEAK-MARKER-8' }))
    .catch((e) => (error = e));
  assert.ok(error instanceof DbError);
  assert.equal(error.message, 'Database error (23514) while saving');
  const shown = inspect(error);
  for (const bad of ['LEAK-MARKER-8', 'INSERT', 'detail']) assert.ok(!shown.includes(bad), bad);
});

test('database: tx rolls back on an error and runs afterCommit after the commit [TS-9]', async () => {
  const db = await testDb();
  await resetDb();
  const stop = new Error('stop');
  let called = 0;
  await assert.rejects(
    db.tx(async (t) => {
      await t.em.getRepository(SettingsRow).save({ id: 1, steamId: ME, name: null });
      t.afterCommit(() => void called++);
      throw stop;
    }),
    (e) => e === stop,
  );
  assert.equal(called, 0);
  assert.equal(await db.ds.manager.findOneBy(SettingsRow, { id: 1 }), null);

  let seen: string | null | undefined;
  await db.tx(async (t) => {
    await t.em.getRepository(SettingsRow).save({ id: 1, steamId: OTHER, name: null });
    t.afterCommit(async () => {
      called++;
      seen = (await db.ds.manager.findOneBy(SettingsRow, { id: 1 }))?.steamId;
    });
  });
  assert.equal(called, 1);
  assert.equal(seen, OTHER);
});

test('database: the pool survives a dropped connection [TS-10]', async (t) => {
  const db = await dbForSchema(freshSchemaEnv().DATABASE_SCHEMA);
  await Promise.all([1, 2, 3].map(() => db.repo(SettingsRow).findOneBy({ id: 1 })));
  const errors = t.mock.method(console, 'error', () => {});
  let uncaught = 0;
  const onUncaught = () => void uncaught++;
  process.on('uncaughtException', onUncaught);
  try {
    await db.ds.query(
      'SELECT pg_terminate_backend(pid) FROM pg_stat_activity ' + // X-4
        'WHERE application_name = $1 AND pid <> pg_backend_pid()',
      [db.schema],
    );
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(uncaught, 0);
    assert.ok(
      errors.mock.calls.some((c) => c.arguments[0] === 'PostgreSQL connection error (57P01)'),
    );
    assert.equal(await db.repo(SettingsRow).findOneBy({ id: 1 }), null);
  } finally {
    process.off('uncaughtException', onUncaught);
  }
});

test('database: nested arrays in jsonb read back unchanged [TS-11]', async () => {
  const db = await testDb();
  await resetDb();
  // An unknown block keeps the only jsonb column of the coach tables busy.
  const review = {
    steamId: ME,
    report: 'r',
    reportContent: [{ type: 'unknown', tags: [[1, 2], []] }],
    chat: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
  } as unknown as CoachState;
  const data = match([], {
    demoId: 'aaaaaaaaaaaaaaa1',
    walkable: [
      [1, 2],
      [3, 4],
    ],
  });
  await insertDemo(db, { id: 'aaaaaaaaaaaaaaa1' });
  await db.tx(async (t) => {
    await writeReview(t.em, 'aaaaaaaaaaaaaaa1', review);
    await saveMatch(t.em, data);
  });
  assert.deepEqual(await readReview(db.ds.manager, 'aaaaaaaaaaaaaaa1'), review);
  assert.deepEqual(await loadMatch(db.ds.manager, 'aaaaaaaaaaaaaaa1'), data);
});

test('testdb: the helper refuses unsafe setups [TS-12]', () => {
  assert.throws(
    () => resolveTestDatabaseUrl({}, ''),
    /TEST_DATABASE_URL is not set \(see README\.md, Tests\)/,
  );
  assert.throws(
    () =>
      resolveTestDatabaseUrl(
        { DATABASE_URL: 'postgres://a:b@h:5432/db' },
        'TEST_DATABASE_URL=postgres://c:d@h:5432/db',
      ),
    /same database as DATABASE_URL/,
  );
  const before = process.env.ANTHROPIC_API_KEY;
  assert.equal(
    resolveTestDatabaseUrl({}, 'TEST_DATABASE_URL=postgres://c:d@h:5432/t\nANTHROPIC_API_KEY=x'),
    'postgres://c:d@h:5432/t',
  );
  assert.equal(process.env.ANTHROPIC_API_KEY, before);
});

test('testdb: own and old schemas are dropped, young ones stay [TS-13]', async () => {
  const db = await testDb();
  const now = Math.floor(Date.now() / 1000);
  const old = `cs2coach_test_${now - 7200}_1_abcdef`;
  const young = `cs2coach_test_${now - 60}_1_ghijkl`;
  const runner = db.ds.createQueryRunner();
  const file = path.join(os.tmpdir(), `cs2coach-schema-${process.pid}-${now}.txt`);
  try {
    await runner.createSchema(old, true);
    await runner.createSchema(young, true);
    const env = { ...process.env, TESTDB_SCHEMA_FILE: file };
    delete env.NODE_TEST_CONTEXT;
    // The parent helper put the test URL in DATABASE_URL. The child must find it as TEST_DATABASE_URL.
    env.TEST_DATABASE_URL = process.env.DATABASE_URL;
    delete env.DATABASE_URL;
    const run = spawnSync(
      process.execPath,
      [
        '--test',
        '-r',
        'ts-node/register/transpile-only',
        path.join(__dirname, 'fixtures', 'testdb-child.test.ts'),
      ],
      { env, encoding: 'utf8', cwd: path.join(__dirname, '..') },
    );
    assert.equal(run.status, 0, run.stdout.slice(-500));
    const childSchema = fs.readFileSync(file, 'utf8');
    assert.match(childSchema, /^cs2coach_test_\d+_\d+_[a-z0-9]{6}$/);
    assert.equal(await runner.hasSchema(childSchema), false);
    assert.equal(await runner.hasSchema(old), false);
    assert.equal(await runner.hasSchema(young), true);
  } finally {
    await runner.dropSchema(young, true, true).catch(() => {});
    await runner.dropSchema(old, true, true).catch(() => {});
    await runner.release();
    fs.rmSync(file, { force: true });
  }
});

// ---- jsonb: NUL and lone surrogates on every write path ----

const BAD = '\u0000';
const LONE = '\uD800';
const FIXED = '\uFFFD';

async function settle(service: DemosService) {
  await (service as any).queue;
  await service.whenWritten();
  await (service as any).queue;
  await service.whenWritten();
}

function writeTmp(content: string | Buffer): string {
  const tmp = path.join(DIRS.tmp, `up-${Math.random().toString(36).slice(2)}.tmp`);
  fs.writeFileSync(tmp, content);
  return tmp;
}

test('jsonb: NUL and lone surrogates are replaced on every write path [TS-94]', async () => {
  const db = await testDb();
  await resetDb();

  // Demo meta (original file name) and the parsed match (player name), through the demo writer.
  class OneShotParser extends DemosService {
    protected startParse = ((_file: string, id: string) => ({
      result: Promise.resolve({
        ...match([]),
        version: MATCH_DATA_VERSION,
        demoId: id,
        map: 'de_mirage',
        players: [{ steamId: ME, name: `P${BAD}`, team: 'A' }],
      }),
      kill: () => {},
    })) as any;
  }
  const demos = await OneShotParser.open(db);
  const meta = await demos.add(writeTmp('ts-94 content 1'), `a${BAD}b${LONE}.dem`);
  await settle(demos);
  const metaRow = await db.repo(DemoRow).findOneByOrFail({ id: meta.id });
  assert.equal(metaRow.fileName, `a${FIXED}b${FIXED}.dem`);
  assert.equal(metaRow.status, 'ready');
  const stored = await loadMatch(db.ds.manager, meta.id);
  assert.equal(stored!.players[0].name, `P${FIXED}`);

  // Coach chat message.
  const coach = new CoachService(
    { match: async () => ({ players: [{ steamId: ME }] }) } as any,
    db,
  );
  const content = [{ type: 'text', text: 'answer' }];
  Object.assign(coach, {
    system: async () => [],
    client: {
      beta: {
        messages: {
          stream: () => ({
            on: () => {},
            finalMessage: async () => ({ stop_reason: 'end_turn', model: 'm', usage: {}, content }),
          }),
        },
      },
    },
  });
  const sink: StreamSink = { text: () => {}, done: () => {}, error: (m) => assert.fail(m) };
  await coach.report(meta.id, ME, sink);
  await coach.chat(meta.id, `hi${BAD}`, sink);
  const question = await db.repo(CoachTurnRow).findOneByOrFail({ demoId: meta.id, ordinal: 1 });
  assert.equal(question.contentText, `hi${FIXED}`);
  assert.equal((await readReview(db.ds.manager, meta.id))!.chat[0].content, `hi${FIXED}`);

  // Steam identity name.
  const store = await SteamStore.open(db);
  await store.update((s) => {
    s.identity = { steamId: ME, name: `N${LONE}`, signedInAt: '2026-12-01T00:00:00.000Z' };
  });
  const steamRow = await db.repo(SteamStateRow).findOneByOrFail({ id: 1 });
  assert.equal(steamRow.identityName, `N${FIXED}`);

  // Settings name.
  const settings = await SettingsService.open(db);
  await settings.set({ steamId: ME, name: `S${BAD}` });
  assert.equal((await db.repo(SettingsRow).findOneByOrFail({ id: 1 })).name, `S${FIXED}`);

  // The import path.
  const dir = fs.mkdtempSync(path.join(process.env.DATA_DIR!, 'ts94-'));
  fs.writeFileSync(
    path.join(dir, 'steam.json'),
    JSON.stringify({
      identity: { steamId: ME, name: `I${BAD}`, signedInAt: '2026-12-01T00:00:00.000Z' },
      gc: null,
      fetch: { authCode: null, latestShareCode: null },
      lastCheckAt: null,
      lastError: null,
      matches: {},
    }),
  );
  const saved = process.env.DATABASE_SCHEMA;
  const schema = freshSchemaEnv().DATABASE_SCHEMA;
  process.env.DATABASE_SCHEMA = schema;
  const pending = openDatabase(dir); // reads the environment before its first await
  process.env.DATABASE_SCHEMA = saved;
  const imported = await pending;
  try {
    const row = await imported.repo(SteamStateRow).findOneByOrFail({ id: 1 });
    assert.equal(row.identityName, `I${FIXED}`);
  } finally {
    await imported.close();
  }
});

// ---- leak: no secret or stored content in any output ----

test('leak: no secret or content reaches the output or a rejection [TS-95]', async (t) => {
  const db = await testDb();
  await resetDb();
  const MARKER = 'LEAK-MARKER-95';
  const SECRET = 'tok-LEAK-77';
  const captured: string[] = [];
  const rejections: unknown[] = [];
  const line = (args: unknown[]) => captured.push(args.map((a) => (typeof a === 'string' ? a : inspect(a))).join(' '));
  const writeSpy = (chunk: unknown) => {
    captured.push(String(chunk));
    return true;
  };
  t.mock.method(console, 'log', (...a: unknown[]) => line(a));
  t.mock.method(console, 'warn', (...a: unknown[]) => line(a));
  t.mock.method(console, 'error', (...a: unknown[]) => line(a));
  t.mock.method(process.stderr, 'write', writeSpy as any);

  // The secret is stored (encrypted) before anything fails.
  const store = await SteamStore.open(db);
  await store.update((s) => {
    s.gc = { refreshToken: SECRET, connectedAt: '2026-12-01T00:00:00.000Z', logonId: 1 } as any;
  });

  // 1. A real constraint failure that carries the marker.
  await db
    .tx((tx) => tx.em.getRepository(SettingsRow).insert({ id: 2, name: MARKER }))
    .catch((e) => rejections.push(e));

  // 2. A failed demo meta write.
  const demos = await DemosService.open(db);
  const writes = failWrites(t, db);
  const meta = await demos.add(writeTmp('ts-95 content'), `${MARKER}.dem`);
  await settle(demos);
  clearTimeout((demos as any).saveTimer);
  writes.release();
  (demos as any).scheduleFlush(); // the retry that the cleared timer would have made
  await settle(demos);
  assert.equal(meta.fileName, `${MARKER}.dem`);

  // 3. A failed coach save.
  await insertDemo(db, { id: 'leakdemo00000001' });
  const coach = new CoachService(
    { match: async () => ({ players: [{ steamId: ME }] }) } as any,
    db,
  );
  Object.assign(coach, {
    system: async () => [],
    client: {
      beta: {
        messages: {
          stream: () => ({
            on: () => {},
            finalMessage: async () => ({
              stop_reason: 'end_turn',
              model: 'm',
              usage: {},
              content: [{ type: 'text', text: MARKER }],
            }),
          }),
        },
      },
    },
  });
  const events: string[] = [];
  const failing = failWrites(t, db);
  await coach.report('leakdemo00000001', ME, {
    text: () => {},
    done: () => events.push('done'),
    error: (m) => events.push(m),
  });
  failing.release();
  assert.equal(events.length, 1);
  assert.notEqual(events[0], 'done');
  captured.push(...events);
  assert.equal(rejections.length, 1);

  const password = (() => {
    try {
      return decodeURIComponent(new URL(process.env.DATABASE_URL!).password);
    } catch {
      return '';
    }
  })();
  const everything = [...captured, ...rejections.map((e) => inspect(e))].join('\n');
  const forbidden = [MARKER, SECRET, process.env.STEAM_SECRET_KEY!, 'INSERT', 'UPDATE'];
  if (password) forbidden.push(password);
  for (const bad of forbidden) assert.ok(!everything.includes(bad), `output contains ${bad === password ? 'the password' : bad}`);
});

// ---- files: no JSON store files are written ----

test('files: no JSON store file is written while the stores work [TS-96]', async () => {
  const dataDir = fs.mkdtempSync(path.join(process.env.DATA_DIR!, 'ts96-'));
  fs.mkdirSync(path.join(dataDir, 'demos'));
  const script = `
    const { openDatabase } = require('./src/db/database');
    const { DemosService } = require('./src/demos/demos.service');
    const { SettingsService } = require('./src/settings/settings.service');
    const { SteamStore } = require('./src/steam/steam-store');
    (async () => {
      const db = await openDatabase();
      const settings = await SettingsService.open(db);
      await settings.set({ steamId: '${ME}', name: 'Me' });
      const store = await SteamStore.open(db);
      await store.update((s) => {
        s.identity = { steamId: '${ME}', name: 'Me', signedInAt: '2026-12-01T00:00:00.000Z' };
      });
      const demos = await DemosService.open(db);
      await demos.add(process.env.DATA_DIR + '/upload.tmp', 'tiny.dem');
      await demos.queue;
      await demos.whenWritten();
      await db.close();
    })().catch((e) => { console.error(e.message); process.exit(1); });
  `;
  fs.writeFileSync(path.join(dataDir, 'upload.tmp'), 'tiny');
  const childEnv = { ...process.env, DATA_DIR: dataDir, ...freshSchemaEnv() };
  const r = spawnSync(process.execPath, ['-r', 'ts-node/register/transpile-only', '-e', script], {
    cwd: path.resolve(__dirname, '..'),
    env: childEnv,
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  const written = fs.readdirSync(dataDir, { recursive: true }).map(String);
  assert.ok(written.includes(path.join('demos')), 'the demo folder is there');
  assert.deepEqual(
    written.filter((f) => f.endsWith('.json')),
    [],
  );
});
