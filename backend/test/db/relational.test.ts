import '../helpers/temp-data-dir';
import '../helpers/temp-database';
import { dbForSchema, freshSchemaEnv, resetDb, testDb } from '../helpers/temp-database';
import { oldSchema, readTable } from '../helpers/old-schema';
import { insertDemo, readDemo, readSteamRow, touchDem } from '../helpers/rows';
import { failWrites } from '../helpers/fail-writes';
import { aimMatch, hurt, kill, shot, sighting, snap } from '../helpers/match-builders';

import { NotFoundException } from '@nestjs/common';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { MigrationExecutor } from 'typeorm';
import {
  decodeBlock,
  encodeBlock,
  readReview,
  writeReview,
  type CoachState,
  type StoredBlock,
} from '../../src/coach/coach-store';
import { CoachService } from '../../src/coach/coach.service';
import { FakeModel, coachMatch } from '../helpers/fake-model';
import { openDatabase, StartupError, UnreadableRowError, type Database } from '../../src/db/database';
import {
  bigintNumber,
  CoachBlockRow,
  CoachReviewRow,
  CoachTurnRow,
  DemoRow,
  isoTimestamp,
  sanitizeTextArray,
  SteamStateRow,
  ValveMatchRow,
} from '../../src/db/entities';
import { ShapeError } from '../../src/db/errors';
import {
  HurtRow,
  MatchPlayerRow,
  ParsedMatchRow,
  SightingRow,
  UtilityEventRow,
} from '../../src/match-data/match-entities';
import { chunkSize, loadMatch, matchToRows, rowsToMatch, saveMatch } from '../../src/match-data/match-store';
import { InitialSchema1766400000000 } from '../../src/db/migrations/1766400000000-initial-schema';
import { ParsedGeometryId1766500000000 } from '../../src/db/migrations/1766500000000-parsed-geometry-id';
import { RelationalPhase11766600000000 } from '../../src/db/migrations/1766600000000-relational-phase1';
import { RelationalPhase21766700000000 } from '../../src/db/migrations/1766700000000-relational-phase2';
import { checkDemoMeta, fromDemoRow, toDemoRow } from '../../src/demos/demo-codec';
import { DemosService, type DemoMeta } from '../../src/demos/demos.service';
import { MATCH_DATA_VERSION } from '../../src/parser/constants';
import { SettingsService } from '../../src/settings/settings.service';
import type { HitGroup, MatchData, Track, UtilityType } from '../../src/types';
import { encryptSecret } from '../../src/steam/state/secret-crypto';
import {
  signedOut,
  steamFromColumns,
  steamRowValues,
  SteamStore,
  valveMatchToColumns,
  type SteamColumns,
  type SteamState,
} from '../../src/steam/state/steam-store';

const ME = '76561198000000001';

const META_FULL: DemoMeta = {
  id: 'aaaaaaaaaaaaaaa1',
  fileName: 'full.dem',
  size: 2147483648,
  uploadedAt: '2026-12-01T00:00:00.000Z',
  status: 'ready',
  error: 'old error',
  parseMs: 4210,
  map: 'de_mirage',
  rounds: 24,
  scoreA: 13,
  scoreB: 11,
  teamA: [],
  teamB: [ME, '76561198000000002'],
  source: 'valve',
  shareCode: 'CSGO-AAAAA-BBBBB-CCCCC-DDDDD-EEEEE',
  playedAt: '2026-11-30T20:15:00.000Z',
  rankType: 11,
};

const META_MIN: DemoMeta = {
  id: 'bbbbbbbbbbbbbbb2',
  fileName: 'x.dem',
  size: 10,
  uploadedAt: '2026-12-01T00:00:00.000Z',
  status: 'queued',
};

const STEAM: SteamState = {
  identity: { steamId: ME, name: 'Zoë 🙂', signedInAt: '2026-12-01T10:00:00.000Z' },
  gc: { refreshToken: 'rt-123', connectedAt: '2026-12-01T10:01:00.000Z', logonId: 4294967295 },
  fetch: { authCode: 'ABCD-EFGHJ-KLMN', latestShareCode: 'CSGO-…-1' },
  lastCheckAt: '2026-12-02T08:00:00.000Z',
  lastError: null,
  matches: {
    M1: {
      shareCode: 'M1',
      matchId: '3456789012345678900',
      foundAt: '2026-12-01T11:00:00.000Z',
      status: 'added',
      playedAt: '2026-11-30T20:15:00.000Z',
      gameType: 8,
      rankTypes: [12, 11],
      playerCount: 10,
      mode: 'competitive',
      demoUrl: 'http://replay1.valve.net/730/m1.dem.bz2',
      demoId: 'aaaaaaaaaaaaaaa1',
      error: 'old error',
    },
    M2: {
      shareCode: 'M2',
      matchId: '3456789012345678901',
      foundAt: '2026-12-01T12:00:00.000Z',
      status: 'pending',
    },
    M3: {
      shareCode: 'M3',
      matchId: '3456789012345678902',
      foundAt: '2026-12-01T13:00:00.000Z',
      status: 'failed',
      error: 'timeout',
    },
  },
  listOwner: null,
};

test('relational: a SteamState round-trips through the column mapping [RDM-TS-15]', () => {
  const rows = Object.values(STEAM.matches).map(valveMatchToColumns);
  const state = steamFromColumns({ ...steamRowValues(STEAM, null) } as SteamColumns, rows);
  assert.deepStrictEqual(state, STEAM);
  assert.deepStrictEqual(state.matches.M1.rankTypes, [12, 11]);
  assert.equal('playedAt' in state.matches.M2, false);

  const unchanged = steamRowValues(STEAM, STEAM);
  assert.equal('refreshTokenEnc' in unchanged, false);
  assert.equal('authCodeEnc' in unchanged, false);
  assert.strictEqual(steamRowValues({ ...STEAM, gc: null }, STEAM).refreshTokenEnc, null);
});

test('relational: the column transformers round-trip and keep null [RDM-TS-1]', () => {
  const at = '2026-12-01T10:00:00.000Z';
  assert.equal(isoTimestamp.from(isoTimestamp.to(at) as Date), at);
  assert.equal(isoTimestamp.to(null), null);
  assert.equal(isoTimestamp.from(null), null);

  assert.strictEqual(bigintNumber.from('2147483648'), 2147483648);
  assert.strictEqual(bigintNumber.from(null), null);

  assert.deepStrictEqual(sanitizeTextArray.to(['a\u0000']), ['a\uFFFD']);
  assert.strictEqual(sanitizeTextArray.to(null), null);
});

test('relational: a DemoMeta round-trips through the row codec [RDM-TS-2]', () => {
  for (const meta of [META_MIN, META_FULL]) {
    assert.deepStrictEqual(fromDemoRow(toDemoRow(meta)), meta);
  }

  const row = toDemoRow(META_MIN);
  assert.equal(Object.keys(row).length, 17);
  assert.strictEqual(row.error, null);
  assert.strictEqual(row.teamA, null);

  const cleared = { ...META_FULL };
  delete cleared.error;
  assert.strictEqual(toDemoRow(cleared).error, null);
});

test('relational: a damaged DemoMeta names the field, unknown keys are listed [RDM-TS-3]', () => {
  const meta = { ...META_MIN, id: 'a1' };
  const fails = (value: unknown, field: string) =>
    assert.throws(
      () => checkDemoMeta('a1', value),
      (e) => e instanceof ShapeError && e.field === field,
    );

  fails({ ...meta, status: 'done' }, 'status');
  fails({ ...meta, size: '10' }, 'size');

  const checked = checkDemoMeta('a1', { ...meta, foo: 1, bar: 2 });
  assert.deepStrictEqual(checked.meta, meta);
  assert.deepStrictEqual(checked.dropped, ['foo', 'bar']);
});

const REVIEW: CoachState = {
  steamId: ME,
  report: '## Summary\nok',
  reportContent: [
    { type: 'thinking', thinking: 't1', signature: 'sig-A==' },
    { type: 'text', text: '## Summary\nok', citations: null },
  ],
  chat: [
    { role: 'user', content: 'why R7?' },
    {
      role: 'assistant',
      content: [
        { type: 'redacted_thinking', data: 'enc-B==' },
        { type: 'text', text: 'because' },
      ],
    },
  ],
};

const CONFLICT_ERROR = 'The answer could not be saved. The review changed, reload and try again.';
const COACH_TABLES = ['coach_reviews', 'coach_turns', 'coach_content_blocks'];

/** A schema as it was before this feature, with one `demos` row per given meta. */
const oldDemos = (
  metas: Array<Record<string, unknown>>,
  reviews: Array<{ demo_id: string; state: unknown }> = [],
) =>
  oldSchema([InitialSchema1766400000000, ParsedGeometryId1766500000000], async (m) => {
    for (const meta of metas) {
      await m.createQueryBuilder().insert().into('demos').values({ id: meta.id, meta }).execute();
    }
    for (const row of reviews) {
      await m
        .createQueryBuilder()
        .insert()
        .into('coach_states')
        .values(row as any)
        .execute();
    }
  });

test('relational: a DemoMeta written to the database loads unchanged [RDM-TS-4]', async () => {
  await resetDb();
  const db = await testDb();
  const failed: DemoMeta = { ...META_MIN, status: 'error', error: 'boom' };
  await insertDemo(db, META_FULL);
  await insertDemo(db, failed);
  // A current parsed row, so that the start doesn't queue the ready demo again.
  await db.tx((t) =>
    saveMatch(t.em, {
      ...FULL_MATCH,
      demoId: META_FULL.id,
      version: MATCH_DATA_VERSION,
      rankType: META_FULL.rankType!,
      geometryId: null, // no mesh here, so any id would queue the demo for a new parse
    }),
  );

  class Idle extends DemosService {
    protected startParse = (() => assert.fail('nothing to parse')) as any;
  }
  const service = await Idle.open(db);

  assert.deepStrictEqual(service.meta(META_FULL.id), META_FULL);
  assert.deepStrictEqual(service.meta(failed.id), failed);
  assert.strictEqual(service.meta(META_FULL.id).size, 2147483648);
  assert.equal('teamA' in service.meta(failed.id), false);
});

test('relational: phase 1 converts the demos table [RDM-TS-5]', async (t) => {
  const failed = { ...META_MIN, id: 'ccccccccccccccc3', status: 'error', error: 'boom' };
  const schema = await oldDemos([{ ...META_FULL }, { ...META_MIN }, { ...failed, legacy: true }]);
  const warn = t.mock.method(console, 'warn', () => {});
  const db = await dbForSchema(schema);

  assert.deepStrictEqual(await readDemo(db, META_FULL.id), META_FULL);
  assert.deepStrictEqual(await readDemo(db, META_MIN.id), META_MIN);
  assert.deepStrictEqual(await readDemo(db, failed.id), failed);
  const warnings = warn.mock.calls.map((c) => String(c.arguments[0])).join('\n');
  assert.ok(warnings.includes('legacy'), warnings);
  assert.ok(!warnings.includes('true'), warnings);

  const metaColumns = await db.ds
    .createQueryBuilder()
    .select('c.column_name', 'name')
    .from('information_schema.columns', 'c')
    .where("c.table_schema = :schema AND c.table_name = 'demos' AND c.column_name = 'meta'", {
      schema,
    })
    .getRawMany();
  assert.deepEqual(metaColumns, []);
});

test('relational: a damaged demo fails the start and changes nothing [RDM-TS-6]', async () => {
  const id = 'cccccccccccccccc';
  const schema = await oldDemos([{ ...META_MIN, id, status: 'done' }]);

  await assert.rejects(dbForSchema(schema), (e: Error) => {
    assert.ok(e instanceof StartupError);
    for (const part of ['table demos', `row ${id}`, 'field status']) {
      assert.ok(e.message.includes(part), e.message);
    }
    assert.ok(!e.message.includes('done'), e.message);
    return true;
  });
  const rows = await readTable(schema, 'demos');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].meta.status, 'done');
  assert.equal((await readTable(schema, 'schema_migrations')).length, 2);
});

test('relational: a value outside an enum is rejected by the database [RDM-TS-7]', async () => {
  await resetDb();
  const db = await testDb();
  for (const bad of [{ status: 'bogus' }, { source: 'bogus' }]) {
    await assert.rejects(
      db.ds
        .createQueryBuilder()
        .insert()
        .into(DemoRow)
        .values({ ...toDemoRow(META_MIN), ...(bad as any) })
        .execute(),
      (e: any) => e.driverError?.code === '22P02',
    );
  }

  const types = await db.ds
    .createQueryBuilder()
    .select('t.typname', 'name')
    .from('pg_type', 't')
    .innerJoin('pg_namespace', 'n', 'n.oid = t.typnamespace')
    .where("t.typtype = 'e' AND n.nspname = :schema", { schema: db.schema })
    .getRawMany();
  const names = types.map((r) => r.name);
  const enums = [
    'demo_status',
    'demo_source',
    'valve_match_status',
    'valve_mode',
    'coach_role',
    'coach_turn_kind',
    'coach_block_type',
  ];
  for (const name of enums) assert.ok(names.includes(name), name);

  await insertDemo(db, META_MIN);
  await db.tx((t) => writeReview(t.em, META_MIN.id, REVIEW));
  const demoId = META_MIN.id;
  const turn = { demoId, ordinal: 9, kind: 'chat', role: 'user' };
  const block = { demoId, turnOrdinal: 0, ordinal: 9, type: 'text' };
  for (const [entity, values] of [
    [CoachTurnRow, { ...turn, kind: 'bogus' }],
    [CoachTurnRow, { ...turn, role: 'system' }],
    [CoachBlockRow, { ...block, type: 'image' }],
  ] as const) {
    await assert.rejects(
      db.ds
        .createQueryBuilder()
        .insert()
        .into(entity)
        .values(values as any)
        .execute(),
      (e: any) => e.driverError?.code === '22P02',
    );
  }

  await (await SteamStore.open(db)).update(() => STEAM);
  for (const bad of [{ status: 'bogus' }, { mode: 'bogus' }]) {
    await assert.rejects(
      db.ds
        .createQueryBuilder()
        .insert()
        .into(ValveMatchRow)
        .values({ ...valveMatchToColumns(STEAM.matches.M2), shareCode: 'M9', ...(bad as any) })
        .execute(),
      (e: any) => e.driverError?.code === '22P02',
    );
  }
});

test('relational: the block codec is lossless and keeps only unknown shapes in raw [RDM-TS-8]', () => {
  const modeled = [
    { type: 'text', text: 'a' },
    { type: 'text', text: 'a', citations: null },
    { type: 'thinking', thinking: 't', signature: 's==' },
    { type: 'redacted_thinking', data: 'd' },
  ] as unknown as StoredBlock[];
  const other = [
    {
      type: 'server_tool_use',
      id: 'srvtoolu_1',
      name: 'web_search',
      input: { query: 'cs2' },
    },
    { type: 'text', text: 'a', citations: [{ type: 'char_location' }] },
    { type: 'thinking', thinking: 't', signature: 's', extra: 1 },
  ] as unknown as StoredBlock[];

  for (const b of modeled) {
    const c = encodeBlock(b);
    assert.equal(c.type, b.type);
    assert.equal(c.raw, null);
    assert.deepStrictEqual(decodeBlock(c), b);
  }
  for (const b of other) {
    const c = encodeBlock(b);
    assert.equal(c.type, 'other');
    assert.deepStrictEqual(c.raw, b);
    assert.deepStrictEqual(decodeBlock(c), b);
  }
});

/** A migrated database with one demo (`META_MIN`) and, unless `review` is null, its review. */
async function withReview(review: CoachState | null = REVIEW) {
  await resetDb();
  const db = await testDb();
  await insertDemo(db, META_MIN);
  if (review) await db.tx((t) => writeReview(t.em, META_MIN.id, review));
  return db;
}

/** A coach whose model answers with `answers` in order, after `fake.gate`. */
function fakeCoach(db: Database, answers: StoredBlock[][]) {
  const fake = new FakeModel();
  fake.queue = [...answers];
  const coach = new CoachService({ match: async () => coachMatch(ME) } as any, db, fake);
  const events: string[] = [];
  /** Runs one exchange and records `done` or its error message. */
  const record = (exchange: Promise<unknown>) =>
    exchange.then(
      () => void events.push('done'),
      (e: Error) => void events.push(e.message),
    );
  return {
    coach,
    fake,
    events,
    report: (id: string) => record(coach.report(id, ME, () => {})),
    chat: (id: string, question: string) => record(coach.chat(id, question, () => {})),
  };
}

const coachRows = async (db: Database) => ({
  reviews: await db.repo(CoachReviewRow).count(),
  turns: await db.repo(CoachTurnRow).count(),
  blocks: await db.repo(CoachBlockRow).count(),
});

test('relational: a review reads back unchanged, unknown blocks through raw [RDM-TS-9]', async () => {
  const db = await withReview();
  const demoId = META_MIN.id;
  const rawBlocks = async () =>
    (await db.repo(CoachBlockRow).findBy({ demoId })).filter((b) => b.raw !== null).length;

  assert.deepStrictEqual(await readReview(db.ds.manager, demoId), REVIEW);
  assert.equal(await rawBlocks(), 0);

  const unknown = {
    type: 'server_tool_use',
    id: 'srvtoolu_1',
    name: 'web_search',
    input: { query: 'cs2' },
  } as unknown as StoredBlock;
  const state = structuredClone(REVIEW);
  (state.chat[1].content as StoredBlock[]).push(unknown);
  await db.tx((t) => writeReview(t.em, demoId, state));
  assert.deepStrictEqual(await readReview(db.ds.manager, demoId), state);
  assert.equal(await rawBlocks(), 1);
});

test('relational: a chat answer appends two turns and replays the stored content [RDM-TS-10]', async () => {
  const db = await withReview(null);
  const answer = (text: string) => [{ type: 'text', text }] as StoredBlock[];
  const { coach, fake, events, report, chat } = fakeCoach(db, [
    REVIEW.reportContent,
    answer('answer 1'),
    answer('answer 2'),
  ]);
  const turns = () =>
    db.repo(CoachTurnRow).find({ where: { demoId: META_MIN.id }, order: { ordinal: 'ASC' } });

  await report(META_MIN.id);
  const [reportTurn] = await turns();
  await chat(META_MIN.id, 'q1');
  await chat(META_MIN.id, 'q2');

  assert.deepEqual(events, ['done', 'done', 'done']);
  const after = await turns();
  assert.deepEqual(
    after.map((t) => t.ordinal),
    [0, 1, 2, 3, 4],
  );
  assert.deepEqual(
    after.map((t) => t.kind),
    ['report', 'chat', 'chat', 'chat', 'chat'],
  );
  assert.deepStrictEqual(after[0].createdAt, reportTurn.createdAt);
  assert.deepStrictEqual(fake.requests[2].messages, [
    { role: 'user', content: fake.requests[0].messages[0].content },
    { role: 'assistant', content: REVIEW.reportContent },
    { role: 'user', content: 'q1' },
    { role: 'assistant', content: answer('answer 1') },
    { role: 'user', content: 'q2' },
  ]);
});

test('relational: an unreadable review is reported and never replaced [RDM-TS-11]', async () => {
  const demoId = META_MIN.id;
  const where = { demoId };
  const damages: Array<[string, (db: Database) => Promise<unknown>]> = [
    ['gap', (db) => db.repo(CoachTurnRow).update({ demoId, ordinal: 1 }, { ordinal: 3 })],
    ['no turn 0', (db) => db.repo(CoachTurnRow).delete({ demoId, ordinal: 0 })],
    [
      'turn 0 is chat',
      (db) => db.repo(CoachTurnRow).update({ demoId, ordinal: 0 }, { kind: 'chat' }),
    ],
    [
      'text and blocks',
      (db) => db.repo(CoachTurnRow).update({ demoId, ordinal: 2 }, { contentText: 'x' }),
    ],
    [
      'block',
      (db) => db.repo(CoachBlockRow).update({ ...where, type: 'thinking' }, { signature: null }),
    ],
  ];
  for (const [name, damage] of damages) {
    // Without chat blocks, so that a turn's ordinal can be changed.
    const chat: CoachState['chat'] =
      name === 'gap'
        ? [
            { role: 'user', content: 'a' },
            { role: 'assistant', content: 'b' },
          ]
        : REVIEW.chat;
    const db = await withReview({ ...REVIEW, chat });
    await damage(db);
    const stored = () => Promise.all(COACH_TABLES.map((t) => readTable(db.schema, t)));
    const before = await stored();
    const { coach, fake, events, report } = fakeCoach(db, []);

    await assert.rejects(coach.view(demoId), UnreadableRowError, name);
    await report(demoId);
    assert.equal(events.length, 1, name);
    assert.match(events[0], /stored review.*damaged/, name);
    assert.equal(fake.requests.length, 0, name);
    assert.deepStrictEqual(await stored(), before, name);
  }
});

test('relational: concurrent chat saves do not lose a turn [RDM-TS-12]', async () => {
  const db = await withReview();
  const content = [{ type: 'text', text: 'answer' }] as StoredBlock[];
  // Two services stand for two backend processes: one service alone would reject the second chat.
  const coaches = [fakeCoach(db, [content]), fakeCoach(db, [content])];
  let open!: () => void;
  const gate = new Promise<void>((r) => (open = r));
  for (const c of coaches) c.fake.gate = gate;

  const chats = coaches.map((c, i) => c.chat(META_MIN.id, `question ${i}`));
  const end = Date.now() + 5000;
  while (coaches.some((c) => !c.fake.requests.length) && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 10));
  }
  open();
  await Promise.all(chats);
  const events = coaches.flatMap((c) => c.events);

  assert.deepEqual([...events].sort(), [CONFLICT_ERROR, 'done'].sort());
  const turns = await db.repo(CoachTurnRow).find({ order: { ordinal: 'ASC' } });
  assert.deepEqual(
    turns.map((t) => t.ordinal),
    [0, 1, 2, 3, 4],
  );
});

test('relational: a chat answer for a regenerated review is not saved [RDM-TS-12]', async () => {
  const db = await withReview();
  const content = [{ type: 'text', text: 'answer' }] as StoredBlock[];
  const { fake, events, chat } = fakeCoach(db, [content]);
  let open!: () => void;
  fake.gate = new Promise<void>((r) => (open = r));

  const running = chat(META_MIN.id, 'one');
  const end = Date.now() + 5000;
  while (fake.requests.length < 1 && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
  const regenerated: CoachState = { ...REVIEW, report: 'new report', chat: [] };
  await db.tx((t) => writeReview(t.em, META_MIN.id, regenerated));
  open();
  await running;

  assert.deepEqual(events, [CONFLICT_ERROR]);
  assert.deepStrictEqual(await readReview(db.ds.manager, META_MIN.id), regenerated);
});

test('relational: phase 1 converts the stored reviews [RDM-TS-13]', async () => {
  const id = META_MIN.id;
  const schema = await oldDemos([{ ...META_MIN }], [{ demo_id: id, state: REVIEW }]);
  const db = await dbForSchema(schema);
  assert.deepStrictEqual(await readReview(db.ds.manager, id), REVIEW);
  await assert.rejects(
    readTable(schema, 'coach_states'),
    (e: any) => e.driverError?.code === '42P01',
  );

  const broken = await oldDemos(
    [{ ...META_MIN }],
    [{ demo_id: id, state: { ...REVIEW, chat: 'x' } }],
  );
  await assert.rejects(dbForSchema(broken), (e: Error) => {
    assert.ok(e instanceof StartupError);
    for (const part of ['table coach_states', `row ${id}`, 'field chat']) {
      assert.ok(e.message.includes(part), e.message);
    }
    return true;
  });
  const rows = await readTable(broken, 'coach_states');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].state.chat, 'x');
});

/** A migrated database in which `STEAM` was stored through the store. */
async function withSteam() {
  await resetDb();
  const db = await testDb();
  const store = await SteamStore.open(db);
  await store.update(() => structuredClone(STEAM));
  return { db, store };
}

const columnNames = async (db: Database, schema: string, table: string): Promise<string[]> => {
  const rows = await db.ds
    .createQueryBuilder()
    .select('c.column_name', 'name')
    .from('information_schema.columns', 'c')
    .where('c.table_schema = :schema AND c.table_name = :table', { schema, table })
    .getRawMany();
  return rows.map((r) => r.name).sort();
};

test('relational: a SteamState loads unchanged and no column holds plaintext [RDM-TS-16]', async () => {
  const { db } = await withSteam();

  const loaded = (await SteamStore.open(db)).get();
  assert.deepStrictEqual(loaded, STEAM);
  assert.deepEqual(Object.keys(loaded.matches), ['M1', 'M2', 'M3']);

  const [row] = await readTable(db.schema, 'steam_state');
  const text = JSON.stringify(row);
  assert.ok(!text.includes('rt-123') && !text.includes('ABCD-EFGHJ-KLMN'));
  assert.deepEqual(await columnNames(db, db.schema, 'steam_state'), [
    'auth_code_enc',
    'gc_connected_at',
    'gc_logon_id',
    'id',
    'identity_name',
    'identity_signed_in_at',
    'identity_steam_id',
    'last_check_at',
    'last_error',
    'latest_share_code',
    'list_owner',
    'refresh_token_enc',
    'updated_at',
  ]);
});

test('relational: an update writes only the matches that changed [RDM-TS-17]', async (t) => {
  const { db, store } = await withSteam();
  const written = async () =>
    Object.fromEntries(
      (await readSteamRow(db))!.matches.map((m) => [m.shareCode, m.updatedAt.getTime()]),
    );
  const before = await written();

  await store.update((s) => {
    s.matches.M2.status = 'available';
  });
  const changed = await written();
  assert.equal(changed.M1, before.M1);
  assert.equal(changed.M3, before.M3);
  assert.notEqual(changed.M2, before.M2);

  await store.update((s) => {
    delete s.matches.M3;
  });
  assert.deepEqual(Object.keys(await written()), ['M1', 'M2']);

  await store.update(signedOut);
  const out = (await readSteamRow(db))!;
  assert.deepEqual(
    out.matches.map((m) => m.shareCode),
    ['M1', 'M2'],
  );
  assert.equal(out.listOwner, ME);
  assert.deepEqual(
    [out.identitySteamId, out.identityName, out.identitySignedInAt],
    [null, null, null],
  );

  const memory = structuredClone(store.get());
  const raw = await readSteamRow(db);
  const failing = failWrites(t, db, 1);
  await assert.rejects(
    store.update((s) => {
      s.matches.M1.status = 'failed';
      delete s.matches.M2;
    }),
  );
  failing.release();
  assert.deepStrictEqual(store.get(), memory);
  assert.deepStrictEqual(await readSteamRow(db), raw);

  await store.clear();
  assert.equal(await db.repo(ValveMatchRow).count(), 0);
});

test('relational: a partly stored Steam group is unreadable [RDM-TS-18]', async () => {
  for (const columns of [{ identityName: null }, { refreshTokenEnc: null }]) {
    const { db } = await withSteam();
    await db.repo(SteamStateRow).update({ id: 1 }, columns);
    await assert.rejects(
      SteamStore.open(db),
      (e) => e instanceof UnreadableRowError && e.message.includes('Steam state'),
    );
  }
});

/** A schema as it was before this feature, with `state` as the `steam_state` row. */
const oldSteam = (state: object) =>
  oldSchema([InitialSchema1766400000000, ParsedGeometryId1766500000000], async (m) => {
    await m
      .createQueryBuilder()
      .insert()
      .into('steam_state')
      .values({
        id: 1,
        state,
        refresh_token_enc: encryptSecret('rt-123', 'gc.refreshToken'),
        auth_code_enc: encryptSecret('ABCD-EFGHJ-KLMN', 'fetch.authCode'),
      } as any)
      .execute();
  });

/** `STEAM` as the old `state` column held it: without the secrets. */
const oldState = () => {
  const state = structuredClone(STEAM) as any;
  delete state.gc.refreshToken;
  delete state.fetch.authCode;
  return state;
};

test('relational: phase 1 converts the Steam state [RDM-TS-19]', async () => {
  const schema = await oldSteam(oldState());
  const db = await dbForSchema(schema);

  assert.deepStrictEqual((await SteamStore.open(db)).get(), STEAM);
  assert.equal((await readTable(schema, 'valve_matches')).length, 3);
  assert.ok(!(await columnNames(db, schema, 'steam_state')).includes('state'));
  const checks = await db.ds
    .createQueryBuilder()
    .select('c.constraint_name', 'name')
    .from('information_schema.table_constraints', 'c')
    .where("c.table_schema = :schema AND c.table_name = 'steam_state'", { schema })
    .getRawMany();
  const names = checks.map((c) => c.name);
  assert.ok(names.includes('steam_state_single_row'), names.join());
  assert.ok(!names.includes('steam_state_no_plaintext'), names.join());

  const damaged = oldState();
  damaged.matches.M1.status = 'lost';
  const broken = await oldSteam(damaged);
  await assert.rejects(dbForSchema(broken), (e: Error) => {
    assert.ok(e instanceof StartupError);
    for (const part of ['table valve_matches', 'row M1', 'field status']) {
      assert.ok(e.message.includes(part), e.message);
    }
    assert.ok(!e.message.includes('lost'), e.message);
    return true;
  });
  const [row] = await readTable(broken, 'steam_state');
  assert.equal(row.state.matches.M1.status, 'lost');
});

test('relational: phase 1 converts a sparse Steam state and names dropped keys [RDM-TS-19]', async (t) => {
  const state = oldState();
  state.identity = null;
  state.gc = null;
  delete state.listOwner;
  state.matches = {
    M2: { ...state.matches.M2, gameType: null, legacy: true },
  };
  const schema = await oldSteam(state);
  const warn = t.mock.method(console, 'warn', () => {});
  const db = await dbForSchema(schema);

  const loaded = (await SteamStore.open(db)).get();
  assert.deepStrictEqual(loaded.matches, { M2: STEAM.matches.M2 });
  assert.deepEqual([loaded.identity, loaded.gc, loaded.listOwner], [null, null, null]);
  const warnings = warn.mock.calls.map((c) => String(c.arguments[0])).join('\n');
  assert.ok(warnings.includes('table valve_matches, row M2: legacy'), warnings);
});

test('relational: phase 1 converts the import counts to columns [RDM-TS-21]', async () => {
  const counts = { demos: 3, parsed: 2, reviews: 1, steam: 1, settings: 1, skipped: 4 };
  const oldImport = (stored: object) =>
    oldSchema([InitialSchema1766400000000, ParsedGeometryId1766500000000], async (m) => {
      await m
        .createQueryBuilder()
        .insert()
        .into('json_import')
        .values({ id: 1, counts: stored } as any)
        .execute();
    });

  const schema = await oldImport(counts);
  await dbForSchema(schema);
  const [row] = await readTable(schema, 'json_import');
  const { id, imported_at, files_moved_at, ...columns } = row;
  assert.deepStrictEqual(columns, counts);

  const broken = await oldImport({ ...counts, reviews: -1 });
  await assert.rejects(dbForSchema(broken), (e: Error) => {
    assert.ok(e instanceof StartupError);
    for (const part of ['table json_import', 'row 1', 'field reviews']) {
      assert.ok(e.message.includes(part), e.message);
    }
    return true;
  });
  const [unchanged] = await readTable(broken, 'json_import');
  assert.equal(unchanged.counts.reviews, -1);
});

test('relational: removing a demo removes its review rows [RDM-TS-14]', async () => {
  const db = await withReview();
  assert.deepEqual(await coachRows(db), { reviews: 1, turns: 3, blocks: 4 });
  class Idle extends DemosService {
    protected startParse = (() => ({ result: new Promise(() => {}), kill: () => {} })) as any;
  }
  const service = await Idle.open(db);

  service.remove(META_MIN.id);
  await service.whenWritten();

  assert.deepEqual(await coachRows(db), { reviews: 0, turns: 0, blocks: 0 });
});

/** `o` with its keys in the given order, which must name exactly the keys it has. */
const ordered = <T extends object>(o: T, keys: string): T => {
  const names = keys.split(' ');
  assert.deepEqual(Object.keys(o).sort(), [...names].sort());
  return Object.fromEntries(names.map((k) => [k, (o as any)[k]])) as T;
};

/** `m` with the key order of the parser and `types.ts`; the match builders use another one. */
const inTypeOrder = (m: MatchData): MatchData => {
  const rounds = m.rounds.map((r) =>
    ordered(
      r,
      'number startTick endTick winnerSide winnerTeam reason bombPlantTick bombSite players ' +
        'scoreA scoreB',
    ),
  );
  const kills = m.kills.map((k) =>
    ordered(
      k,
      'tick round attacker victim assister weapon headshot wallbang throughSmoke attackerBlind ' +
        'noscope distance victimSide attackerSide victimPlace victimSpeed victimFlashDuration ' +
        'victimEquipValue victimGrenades attackerSpeed attackerEquipValue attackerHealth snapshot',
    ),
  );
  const hurts = m.hurts.map((h) => ordered(h, 'tick round attacker victim damage weapon hitgroup'));
  const sightings = m.sightings.map((v) =>
    ordered(v, 'round player enemy start end pitch yaw weapon'),
  );
  const shots = m.shots.map((v) => ordered(v, 'tick round shooter weapon speed pitch yaw ducked aimOff'));
  return ordered(
    { ...m, rounds, kills, hurts, sightings, shots },
    'version demoId map rankType tickRate geometryId players rounds kills hurts blinds ' +
      'sightings shots utility detonations walkable bounds',
  );
};

/** A match that uses every field of `MatchData`, including each null and each enum value. */
const FULL_MATCH: MatchData = inTypeOrder(
  (() => {
    const base = aimMatch({}, 2);
    const snapshot = Array.from({ length: 10 }, (_, i) =>
      snap(`p${i}`, i < 5 ? 'T' : 'CT', -10 * i - 1, -i - 2, { z: -3, yaw: -179 }),
    );
    const death = { victim: 'p0', attacker: 'p5', snapshot };
    const hitgroups: HitGroup[] = [
      'head',
      'neck',
      'chest',
      'stomach',
      'left_arm',
      'right_arm',
      'left_leg',
      'right_leg',
      'generic',
    ];
    const utility: UtilityType[] = ['smoke', 'flash', 'he', 'molotov', 'decoy'];
    return {
      ...base,
      rankType: 12,
      geometryId: 'g-1',
      rounds: [
        base.rounds[0],
        {
          ...base.rounds[1],
          winnerSide: null,
          winnerTeam: null,
          bombPlantTick: 5000,
          bombSite: 'A',
        },
      ],
      kills: [
        kill({
          ...death,
          tick: 1100,
          attacker: null,
          assister: null,
          attackerSide: null,
          attackerSpeed: null,
          attackerEquipValue: null,
          attackerHealth: null,
        }),
        kill({ ...death, tick: 1200, victimGrenades: ['smokegrenade', 'flashbang'] }),
        kill({ ...death, tick: 1300, victimFlashDuration: 1.2345678901234 }),
      ],
      hurts: hitgroups.map((hitgroup, i) =>
        hurt({ tick: 1100 + i, attacker: i ? 'p5' : null, victim: 'p0', hitgroup }),
      ),
      blinds: [1400, 1401].map((tick) => ({
        tick,
        round: 1,
        attacker: 'p5',
        victim: 'p0',
        duration: 0.1 + 0.2,
      })),
      utility: utility.map((type, i) => ({
        tick: 1500 + i,
        round: 1,
        thrower: 'p0',
        type,
        x: -48,
        y: 96,
      })),
      detonations: utility.map((type, i) => ({
        tick: 1550 + i,
        round: 1,
        thrower: 'p0',
        type,
        x: -200,
        y: 300,
        z: -510,
      })),
      shots: [
        shot({ tick: 1600, shooter: 'p0', pitch: -12.3, yaw: 179.9, ducked: true }),
        ...[1601, 1602, 1603].map((tick) => shot({ tick, shooter: 'p0' })),
      ],
      sightings: [1700, 1800].map((start) =>
        sighting({ start, player: 'p0', enemy: 'p5', pitch: 0.1, yaw: -0.3 }),
      ),
      walkable: [
        [48, -96],
        [0, 0],
      ],
      bounds: { minX: 0, maxX: 48, minY: -96, maxY: 0 },
    };
  })(),
);

test('relational: a MatchData round-trips through the row mapping [RDM-TS-25]', () => {
  const variants: MatchData[] = [
    FULL_MATCH,
    { ...FULL_MATCH, walkable: [] },
    { ...FULL_MATCH, sightings: [] },
    { ...FULL_MATCH, geometryId: null },
    { ...FULL_MATCH, rankType: null },
  ];
  for (const m of variants) {
    const back = rowsToMatch(matchToRows(m));
    assert.deepStrictEqual(back, m);
    assert.equal(JSON.stringify(back), JSON.stringify(m));
  }

  const rows = matchToRows(FULL_MATCH);
  assert.deepEqual(rows.parsed.walkable, [48, -96, 0, 0]);
  assert.equal(rows.killSnapshots.length, 30);
  assert.deepEqual([...new Set(rows.killSnapshots.map((v) => v.killOrdinal))], [0, 1, 2]);
  assert.deepEqual([chunkSize(5), chunkSize(100)], [1000, 600]);
});

/** The names of the schema's `jsonb` columns as `table.column`. */
const jsonbColumns = async (db: Database, schema: string): Promise<string[]> => {
  const rows = await db.ds
    .createQueryBuilder()
    .select('c.table_name', 'table')
    .addSelect('c.column_name', 'column')
    .from('information_schema.columns', 'c')
    .where("c.table_schema = :schema AND c.data_type = 'jsonb'", { schema })
    .getRawMany();
  return rows.map((r) => `${r.table}.${r.column}`).sort();
};

test('relational: a whole old-format database is upgraded in one start [RDM-TS-22]', async () => {
  const a = META_FULL.id;
  const failed: DemoMeta = { ...META_MIN, id: 'ccccccccccccccc3', status: 'error', error: 'boom' };
  const counts = { demos: 3, parsed: 1, reviews: 1, steam: 1, settings: 1, skipped: 0 };
  const rows: Array<[string, object]> = [
    ...[META_FULL, META_MIN, failed].map((meta): [string, object] => [
      'demos',
      { id: meta.id, meta },
    ]),
    // Phase 2 drops this row, so the demo is parsed again.
    [
      'parsed_matches',
      {
        demo_id: a,
        version: MATCH_DATA_VERSION,
        rank_type: META_FULL.rankType,
        data: { ...FULL_MATCH, demoId: a },
      },
    ],
    ['coach_states', { demo_id: a, state: REVIEW }],
    [
      'steam_state',
      {
        id: 1,
        state: oldState(),
        refresh_token_enc: encryptSecret('rt-123', 'gc.refreshToken'),
        auth_code_enc: encryptSecret('ABCD-EFGHJ-KLMN', 'fetch.authCode'),
      },
    ],
    ['settings', { id: 1, steam_id: ME, name: 'Me' }],
    ['json_import', { id: 1, counts }],
  ];
  const schema = await oldSchema(
    [InitialSchema1766400000000, ParsedGeometryId1766500000000],
    async (m) => {
      for (const [table, values] of rows) {
        await m
          .createQueryBuilder()
          .insert()
          .into(table)
          .values(values as any)
          .execute();
      }
    },
  );
  const db = await dbForSchema(schema);
  assert.deepStrictEqual(await readDemo(db, a), META_FULL);
  assert.equal(await db.repo(ParsedMatchRow).count(), 0);

  // Two demos are parsed again after the start, so keep that parse from finishing.
  class Idle extends DemosService {
    protected startParse = (() => ({ result: new Promise(() => {}), kill: () => {} })) as any;
  }
  touchDem(a);
  touchDem(META_MIN.id);
  const service = await Idle.open(db);
  assert.equal(service.list().length, 3);
  // Its parsed match was dropped, so it waits for the new parse.
  assert.ok(['queued', 'parsing'].includes(service.meta(a).status), service.meta(a).status);
  assert.deepStrictEqual(service.meta(failed.id), failed);
  const queued = service.meta(META_MIN.id);
  assert.ok(['queued', 'parsing'].includes(queued.status), queued.status);
  assert.deepStrictEqual({ ...queued, status: 'queued' }, META_MIN);

  const coach = new CoachService(service, db, new FakeModel());
  assert.deepStrictEqual(await coach.view(a), {
    steamId: ME,
    report: REVIEW.report,
    chat: [
      { role: 'user', text: 'why R7?' },
      { role: 'assistant', text: 'because' },
    ],
  });
  assert.deepStrictEqual(await readReview(db.ds.manager, a), REVIEW);
  assert.deepStrictEqual((await SteamStore.open(db)).get(), STEAM);
  assert.deepStrictEqual((await SettingsService.open(db)).get(), { steamId: ME, name: 'Me' });

  const [{ id, imported_at, files_moved_at, ...imported }] = await readTable(schema, 'json_import');
  assert.deepStrictEqual(imported, counts);
  assert.deepEqual(await jsonbColumns(db, schema), ['coach_content_blocks.raw']);
  assert.equal((await readTable(schema, 'schema_migrations')).length, 9);
  await service.whenWritten();
});

test('relational: phase 1 down() removes what phase 1 added [RDM-TS-23]', async () => {
  const schema = freshSchemaEnv().DATABASE_SCHEMA;
  const db = await dbForSchema(schema);

  const executor = new MigrationExecutor(db.ds);
  await executor.undoLastMigration(); // practice goals
  await executor.undoLastMigration(); // shot aim_off
  await executor.undoLastMigration(); // tracks
  await executor.undoLastMigration(); // positions
  await executor.undoLastMigration(); // detonations
  await executor.undoLastMigration(); // phase 2
  await executor.undoLastMigration();

  const tables = await db.ds
    .createQueryBuilder()
    .select('t.table_name', 'name')
    .from('information_schema.tables', 't')
    .where('t.table_schema = :schema', { schema })
    .getRawMany();
  const names = tables.map((r) => r.name);
  assert.ok(names.includes('demos'), names.join());
  for (const table of ['coach_reviews', 'coach_turns', 'coach_content_blocks', 'valve_matches']) {
    assert.ok(!names.includes(table), table);
  }
  assert.ok(!(await columnNames(db, schema, 'demos')).includes('file_name'));
});

const saved = async (db: Database, data: MatchData) => {
  await db.tx((t) => saveMatch(t.em, data));
  return loadMatch(db.ds.manager, data.demoId);
};

test('relational: a MatchData round-trips through the database [RDM-TS-26]', async () => {
  await resetDb();
  const db = await testDb();
  const demoId = META_MIN.id;
  await insertDemo(db, META_MIN);
  const full: MatchData = { ...FULL_MATCH, demoId };

  assert.equal(await loadMatch(db.ds.manager, demoId), null);
  const back = await saved(db, full);
  assert.deepStrictEqual(back, full);
  assert.equal(JSON.stringify(back), JSON.stringify(full));

  const bare: MatchData = { ...full, walkable: [], sightings: [], geometryId: null };
  assert.deepStrictEqual(await saved(db, bare), bare);
  const row = await db.repo(ParsedMatchRow).findOneByOrFail({ demoId });
  assert.equal(row.geometryId, null);
  assert.equal(await db.repo(SightingRow).count(), 0);

  const fewer: MatchData = { ...full, kills: full.kills.slice(0, 2) };
  assert.deepStrictEqual(await saved(db, fewer), fewer);
  assert.equal(await db.repo(HurtRow).count(), full.hurts.length);
  assert.equal(await db.repo(MatchPlayerRow).count(), full.players.length);
});

test('relational: inserts are chunked below the bind-parameter limit [RDM-TS-27]', async () => {
  await resetDb();
  const db = await testDb();
  await insertDemo(db, META_MIN);
  const big: MatchData = {
    ...FULL_MATCH,
    demoId: META_MIN.id,
    shots: Array.from({ length: 25000 }, (_, i) =>
      shot({ tick: i, shooter: ME, pitch: (i % 900) / 10 }),
    ),
    sightings: Array.from({ length: 12000 }, (_, i) =>
      sighting({ start: i, player: ME, enemy: 'p5' }),
    ),
  };

  const back = (await saved(db, big))!;

  assert.equal(back.shots.length, 25000);
  assert.equal(back.shots[24999].tick, 24999);
  assert.deepStrictEqual(back, big);
});

test('relational: the import stores parsed files through the match writer [RDM-TS-29]', async (t) => {
  const A = 'aaaaaaaaaaaaaaa1';
  const B = 'bbbbbbbbbbbbbbb2';
  const log = t.mock.method(console, 'log', () => {});
  const logged = () => log.mock.calls.map((c) => String(c.arguments[0]));

  /** A copy of the old store files with `file` as demo A's parsed match, imported by a start. */
  const imported = async (file: object) => {
    const dir = fs.mkdtempSync(path.join(process.env.DATA_DIR!, 'parsed-'));
    fs.cpSync(path.join(__dirname, '..', 'fixtures', 'legacy-data'), dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'parsed', `${A}.json`), JSON.stringify(file));
    const env = process.env.DATABASE_SCHEMA;
    process.env.DATABASE_SCHEMA = freshSchemaEnv().DATABASE_SCHEMA;
    const pending = openDatabase(dir); // reads the environment before its first await
    process.env.DATABASE_SCHEMA = env;
    const db = await pending;
    t.after(() => db.close());
    const [record] = await readTable(db.schema, 'json_import');
    return { db, record };
  };
  // No geometry_id: there is no mesh here, so any id would queue the demo for a new parse.
  const file = { ...FULL_MATCH, version: MATCH_DATA_VERSION, demoId: A, geometryId: null };

  const { db, record } = await imported(file);
  assert.deepStrictEqual(await loadMatch(db.ds.manager, A), file);
  assert.equal(await loadMatch(db.ds.manager, B), null);
  assert.deepEqual([record.parsed, record.skipped], [1, 1]);
  assert.ok(
    logged().includes(
      `Skipped parsed/${B}.json: stored by an older version, the demo is parsed again`,
    ),
  );

  const started: string[] = [];
  class Stub extends DemosService {
    protected startParse = ((_file: string, id: string) => {
      started.push(id);
      return { result: new Promise(() => {}), kill: () => {} };
    }) as any;
  }
  touchDem(B);
  const service = await Stub.open(db);
  assert.ok(['queued', 'parsing'].includes(service.meta(B).status), service.meta(B).status);
  assert.equal(service.meta(A).status, 'ready');
  await service.whenWritten();

  log.mock.resetCalls();
  const { shots, ...damaged } = file;
  const second = await imported(damaged);
  assert.equal(await second.db.repo(ParsedMatchRow).count(), 0);
  assert.equal(await second.db.repo(DemoRow).count(), 3);
  assert.equal(await second.db.repo(CoachReviewRow).count(), 1);
  assert.deepEqual([second.record.parsed, second.record.skipped], [0, 2]);
  assert.ok(
    logged().includes(`Skipped parsed/${A}.json: the file is damaged, the demo is parsed again`),
  );
});

/** Records every parse that starts. The test decides how each one ends. */
class FakeParserService extends DemosService {
  runs: { id: string; resolve(data: unknown): void }[] = [];
  protected startParse = ((_file: string, id: string) => {
    let resolve!: (data: unknown) => void;
    const result = new Promise((r) => (resolve = r));
    this.runs.push({ id, resolve });
    return { result, kill: () => {} };
  }) as any;
}

/** Lets the queue run and waits until the writer is idle. */
const queueSettled = async (service: DemosService) => {
  for (let i = 0; i < 2; i++) {
    await new Promise((r) => setImmediate(r));
    await service.whenWritten();
  }
};

const missingFile = (id: string) =>
  `The demo file is missing (data/demos/${id}.dem). Upload it again.`;

test('relational: a queued demo without its .dem ends as error without a parse [RDM-TS-31]', async () => {
  await resetDb();
  const db = await testDb();
  const id = 'dddddddddddddddd';
  await insertDemo(db, { id, status: 'queued' });

  const service = await FakeParserService.open(db);
  await queueSettled(service);

  assert.equal(service.meta(id).status, 'error');
  assert.equal(service.meta(id).error, missingFile(id));
  assert.equal(service.runs.length, 0);
  const stored = (await readDemo(db, id))!;
  assert.deepEqual([stored.status, stored.error], ['error', missingFile(id)]);
});

test('relational: phase 2 re-parses the library once and keeps the reviews [RDM-TS-32]', async () => {
  const A = 'aaaaaaaaaaaaaaa1';
  const B = 'bbbbbbbbbbbbbbb2';
  const C = 'ccccccccccccccc3';

  // The coach rows of REVIEW, as phase 1 stores them.
  await resetDb();
  const source = await testDb();
  await insertDemo(source, { id: A });
  await source.tx((t) => writeReview(t.em, A, REVIEW));
  const coachSeed: Array<[string, object[]]> = [];
  for (const table of COACH_TABLES) coachSeed.push([table, await readTable(source.schema, table)]);

  const demo = (id: string, status: 'ready' | 'error', error: string | null = null) => ({
    id,
    file_name: `${id}.dem`,
    size: 1,
    uploaded_at: '2026-12-01T00:00:00.000Z',
    status,
    error,
  });
  const parsedRow = (id: string) => ({
    demo_id: id,
    version: MATCH_DATA_VERSION,
    data: { ...FULL_MATCH, demoId: id },
  });
  const schema = await oldSchema(
    [InitialSchema1766400000000, ParsedGeometryId1766500000000, RelationalPhase11766600000000],
    async (m) => {
      const rows: Array<[string, object[]]> = [
        ['demos', [demo(A, 'ready'), demo(B, 'ready'), demo(C, 'error', 'boom')]],
        ['parsed_matches', [parsedRow(A), parsedRow(B)]],
        ...coachSeed,
      ];
      for (const [table, values] of rows) {
        await m
          .createQueryBuilder()
          .insert()
          .into(table, Object.keys(values[0]))
          .values(values)
          .execute();
      }
    },
  );
  touchDem(A);
  fs.rmSync(path.join(process.env.DATA_DIR!, 'demos', `${B}.dem`), { force: true });

  const db = await dbForSchema(schema);
  assert.ok(!(await columnNames(db, schema, 'parsed_matches')).includes('data'));
  assert.equal(await db.repo(ParsedMatchRow).count(), 0);

  const service = await FakeParserService.open(db);
  // The first demo of the queue may already be running, or B may already have failed.
  assert.match(service.meta(A).status, /^(queued|parsing)$/);
  assert.match(service.meta(B).status, /^(queued|parsing|error)$/);
  assert.equal(service.meta(C).status, 'error');
  await assert.rejects(
    service.match(A),
    (e: any) => e instanceof NotFoundException && /^Demo is (queued|parsing)$/.test(e.message),
  );

  await queueSettled(service);
  assert.deepEqual(
    service.runs.map((r) => r.id),
    [A],
  );
  service.runs[0].resolve({ ...FULL_MATCH, demoId: A });
  await queueSettled(service);

  assert.equal(service.meta(A).status, 'ready');
  assert.deepStrictEqual(await service.match(A), { ...FULL_MATCH, demoId: A });
  assert.equal(service.meta(B).status, 'error');
  assert.equal(service.meta(B).error, missingFile(B));
  assert.equal(service.meta(C).error, 'boom');
  assert.deepStrictEqual(await readReview(db.ds.manager, A), REVIEW);
  assert.equal(MATCH_DATA_VERSION, 11);
});

test('relational: the detonations migration keeps a version 4 match, and the start parses it again', async () => {
  const id = META_MIN.id;
  const seed: Array<[string, object]> = [
    [
      'demos',
      { id, file_name: 'x.dem', size: 10, uploaded_at: META_MIN.uploadedAt, status: 'ready' },
    ],
    [
      'parsed_matches',
      {
        demo_id: id,
        version: 4,
        map: 'de_test',
        tick_rate: 64,
        bounds_min_x: 0,
        bounds_max_x: 1,
        bounds_min_y: 0,
        bounds_max_y: 1,
        walkable: '{}',
      },
    ],
  ];
  const schema = await oldSchema(
    [
      InitialSchema1766400000000,
      ParsedGeometryId1766500000000,
      RelationalPhase11766600000000,
      RelationalPhase21766700000000,
    ],
    async (m) => {
      for (const [table, values] of seed) {
        await m
          .createQueryBuilder()
          .insert()
          .into(table, Object.keys(values))
          .values(values)
          .execute();
      }
    },
  );
  touchDem(id);

  const db = await dbForSchema(schema);
  const old = await loadMatch(db.ds.manager, id);
  assert.equal(old?.version, 4);
  assert.deepEqual(old?.detonations, []);

  const service = await FakeParserService.open(db);
  await queueSettled(service);
  assert.deepEqual(
    service.runs.map((r) => r.id),
    [id],
  );
  service.runs[0].resolve({ ...FULL_MATCH, demoId: id });
  await queueSettled(service);
  assert.deepStrictEqual((await service.match(id)).detonations, FULL_MATCH.detonations);
});

test('relational: a parse stores how the players moved, read by player or by round', async () => {
  await resetDb();
  const db = await testDb();
  const id = META_MIN.id;
  await insertDemo(db, { id, status: 'queued' });
  touchDem(id);
  const service = await FakeParserService.open(db);
  await queueSettled(service);
  const track = (round: number, player: string, start: number, x: number[]): Track => ({
    round,
    player,
    start,
    x,
    y: x.map((v) => -v),
    z: x.map(() => 5),
    yaw: x.map(() => -179),
  });
  const p0r1 = track(1, 'p0', 0, [1, 2, 3]);
  const p1r1 = track(1, 'p1', 0, [4]);
  const p0again = track(1, 'p0', 9, [5, 6]);
  const p0r2 = track(2, 'p0', 0, [-7]);
  service.runs[0].resolve({ ...FULL_MATCH, demoId: id, tracks: [p0r1, p1r1, p0again, p0r2] });
  await queueSettled(service);

  const read = async (of: { player: string } | { round: number }) =>
    (await service.tracks(id, of)).map((t) => ({ ...t }));
  assert.deepEqual(await read({ player: 'p0' }), [p0r1, p0again, p0r2]);
  assert.deepEqual(await read({ round: 1 }), [p0r1, p1r1, p0again]);
  assert.deepEqual(await read({ player: 'nobody' }), []);
  // They are too large to load with every match.
  assert.equal('tracks' in (await service.match(id)), false);

  // A new parse replaces them.
  await db.tx((t) => saveMatch(t.em, { ...FULL_MATCH, demoId: id }, [p0r2]));
  assert.equal(await rowCount(db, 'tracks', id), 1);
});

/** `parsed_matches` and its child tables. */
const MATCH_TABLES = [
  'parsed_matches',
  'match_players',
  'rounds',
  'round_players',
  'kills',
  'kill_snapshots',
  'hurts',
  'blinds',
  'utility_events',
  'detonations',
  'sightings',
  'shots',
  'tracks',
];

const rowCount = async (db: Database, table: string, demoId: string): Promise<number> => {
  const { n } = (await db.ds
    .createQueryBuilder()
    .select('count(*)', 'n')
    .from(`${db.schema}.${table}`, 't')
    .where('t.demo_id = :demoId', { demoId })
    .getRawOne())!;
  return Number(n);
};

const rowCounts = async (db: Database, tables: string[], demoId: string) =>
  Object.fromEntries(
    await Promise.all(tables.map(async (t) => [t, await rowCount(db, t, demoId)] as const)),
  );

const noRows = (tables: string[]) => Object.fromEntries(tables.map((t) => [t, 0]));

const tableNames = async (db: Database, schema: string): Promise<string[]> => {
  const rows = await db.ds
    .createQueryBuilder()
    .select('t.table_name', 'name')
    .from('information_schema.tables', 't')
    .where("t.table_schema = :schema AND t.table_type = 'BASE TABLE'", { schema })
    .getRawMany();
  return rows.map((r) => r.name).sort();
};

test('relational: a save that fails midway leaves no rows [RDM-TS-33]', async (t) => {
  await resetDb();
  const db = await testDb();
  const id = 'dddddddddddddddd';
  await insertDemo(db, { id, status: 'queued' });
  touchDem(id);
  t.mock.method(console, 'error', () => {});

  const service = await FakeParserService.open(db);
  await queueSettled(service);
  // The database rejects the value after the tables before `hurts` were written.
  const hurts = FULL_MATCH.hurts.map((h, i) =>
    i === FULL_MATCH.hurts.length - 1 ? { ...h, hitgroup: 'elbow' as any } : h,
  );
  service.runs[0].resolve({ ...FULL_MATCH, demoId: id, hurts });
  await queueSettled(service);

  assert.equal(service.meta(id).status, 'error');
  assert.ok(
    service.meta(id).error!.startsWith('Could not save the parsed match: Database error (22P02)'),
    service.meta(id).error,
  );
  assert.deepStrictEqual(await rowCounts(db, MATCH_TABLES, id), noRows(MATCH_TABLES));
  assert.equal((await readDemo(db, id))!.status, 'error');
});

test('relational: a save while the database is down leaves no rows [RDM-TS-34]', async (t) => {
  await resetDb();
  const db = await testDb();
  t.mock.method(console, 'error', () => {});
  const service = await FakeParserService.open(db);
  const upload = () => {
    const tmp = path.join(process.env.DATA_DIR!, 'upload-ts34');
    fs.writeFileSync(tmp, 'TS-34');
    return service.add(tmp, 'a.dem');
  };

  fs.mkdirSync(path.join(process.env.DATA_DIR!, 'demos'), { recursive: true });
  const { id } = await upload();
  await queueSettled(service);
  const writes = failWrites(t, db, 1);
  const data = { ...FULL_MATCH, demoId: id };
  service.runs[0].resolve(data);
  await queueSettled(service);

  assert.equal(service.meta(id).status, 'error');
  assert.match(
    service.meta(id).error!,
    /^Could not save the parsed match: Database error \(08006\)/,
  );
  assert.deepStrictEqual(await rowCounts(db, MATCH_TABLES, id), noRows(MATCH_TABLES));
  writes.release();

  await upload();
  await queueSettled(service);
  assert.equal(service.runs.length, 2);
  service.runs[1].resolve(data);
  await queueSettled(service);

  assert.equal(service.meta(id).status, 'ready');
  assert.deepStrictEqual(await loadMatch(db.ds.manager, id), data);
});

test('relational: deleting a demo leaves zero rows anywhere [RDM-TS-35]', async () => {
  const db = await withReview(null);
  const id = META_MIN.id;
  await db.repo(DemoRow).update({ id }, { status: 'ready' });
  // No geometry_id: there is no mesh here, so any id would queue the demo for a new parse.
  const tracks = [{ round: 1, player: 'p0', start: 0, x: [1], y: [2], z: [3], yaw: [4] }];
  await db.tx((t) => saveMatch(t.em, { ...FULL_MATCH, demoId: id, geometryId: null }, tracks));
  await db.tx((t) => writeReview(t.em, id, REVIEW));

  // `valve_matches.demo_id` has no foreign key and may point at a deleted demo (A-4).
  const columns = await db.ds
    .createQueryBuilder()
    .select('c.table_name', 'name')
    .from('information_schema.columns', 'c')
    .where("c.table_schema = :schema AND c.column_name = 'demo_id'", { schema: db.schema })
    .getRawMany();
  const tables: string[] = columns.map((c) => c.name).sort();
  const owned = [...MATCH_TABLES, ...COACH_TABLES];
  for (const table of owned) assert.ok(tables.includes(table), table);
  for (const [table, n] of Object.entries(await rowCounts(db, owned, id))) assert.ok(n > 0, table);

  class Idle extends DemosService {
    protected startParse = (() => assert.fail('nothing to parse')) as any;
  }
  const service = await Idle.open(db);
  service.remove(id);
  await service.whenWritten();

  assert.deepStrictEqual(await rowCounts(db, tables, id), noRows(tables));
  assert.equal(await readDemo(db, id), null);
});

test('relational: the schema catalogue matches the design [RDM-TS-36]', async () => {
  await resetDb();
  const db = await testDb();
  const where = { schema: db.schema };

  const columns: { table: string; column: string; data: string; udt: string; nullable: string }[] =
    await db.ds
      .createQueryBuilder()
      .select('c.table_name', 'table')
      .addSelect('c.column_name', 'column')
      .addSelect('c.data_type', 'data')
      .addSelect('c.udt_name', 'udt')
      .addSelect('c.is_nullable', 'nullable')
      .from('information_schema.columns', 'c')
      .where('c.table_schema = :schema', where)
      .getRawMany();
  assert.deepEqual(
    columns.filter((c) => ['json', 'jsonb'].includes(c.data)).map((c) => `${c.table}.${c.column}`),
    ['coach_content_blocks.raw'],
  );
  assert.deepEqual(
    columns.filter((c) => c.data === 'real'),
    [],
  );
  const walkable = columns.find((c) => c.table === 'parsed_matches' && c.column === 'walkable')!;
  assert.deepEqual([walkable.udt, walkable.nullable], ['_int4', 'NO']);

  const constraints: { table: string; type: string; name: string }[] = await db.ds
    .createQueryBuilder()
    .select('c.table_name', 'table')
    .addSelect('c.constraint_type', 'type')
    .addSelect('c.constraint_name', 'name')
    .from('information_schema.table_constraints', 'c')
    .where('c.table_schema = :schema', where)
    .getRawMany();
  const references: { name: string; rule: string }[] = await db.ds
    .createQueryBuilder()
    .select('r.constraint_name', 'name')
    .addSelect('r.delete_rule', 'rule')
    .from('information_schema.referential_constraints', 'r')
    .where('r.constraint_schema = :schema', where)
    .getRawMany();
  const deleteRule = new Map(references.map((r) => [r.name, r.rule]));
  const ofType = (table: string, type: string) =>
    constraints.filter((c) => c.table === table && c.type === type);

  const tables = await tableNames(db, db.schema);
  for (const table of tables.filter((name) => name !== 'schema_migrations')) {
    assert.equal(ofType(table, 'PRIMARY KEY').length, 1, table);
  }
  for (const table of [...COACH_TABLES, ...MATCH_TABLES]) {
    const keys = ofType(table, 'FOREIGN KEY');
    assert.ok(keys.length > 0, table);
    assert.deepEqual([...new Set(keys.map((k) => deleteRule.get(k.name)))], ['CASCADE'], table);
  }

  const types = await db.ds
    .createQueryBuilder()
    .select('t.typname', 'name')
    .from('pg_type', 't')
    .innerJoin('pg_namespace', 'n', 'n.oid = t.typnamespace')
    .where("t.typtype = 'e' AND n.nspname = :schema", where)
    .getRawMany();
  assert.deepEqual(types.map((r) => r.name).sort(), [
    'coach_block_type',
    'coach_role',
    'coach_turn_kind',
    'demo_source',
    'demo_status',
    'hit_group',
    'side',
    'team',
    'utility_type',
    'valve_match_status',
    'valve_mode',
  ]);

  const demoId = META_MIN.id;
  await insertDemo(db, META_MIN);
  await db.tx((t) => saveMatch(t.em, { ...FULL_MATCH, demoId }));
  const rows = matchToRows({ ...FULL_MATCH, demoId });
  for (const [entity, values] of [
    [HurtRow, { ...rows.hurts[0], ordinal: 99, hitgroup: 'elbow' }],
    [UtilityEventRow, { ...rows.utility[0], ordinal: 99, type: 'flashbang' }],
    [MatchPlayerRow, { ...rows.players[0], ordinal: 99, steamId: 'other', team: 'C' }],
  ] as const) {
    await assert.rejects(
      db.ds
        .createQueryBuilder()
        .insert()
        .into(entity)
        .values(values as any)
        .updateEntity(false)
        .execute(),
      (e: any) => e.driverError?.code === '22P02',
    );
  }
});

test('relational: phase 2 down() removes the match tables, after the tracks and detonations [RDM-TS-37]', async () => {
  const schema = freshSchemaEnv().DATABASE_SCHEMA;
  const db = await dbForSchema(schema);
  await insertDemo(db, META_MIN);
  await db.tx((t) => saveMatch(t.em, { ...FULL_MATCH, demoId: META_MIN.id }));

  const executor = new MigrationExecutor(db.ds);
  await executor.undoLastMigration(); // practice goals
  await executor.undoLastMigration(); // shot aim_off
  for (const { undone, gone } of [
    { undone: 'tracks', gone: ['tracks'] },
    { undone: 'positions', gone: ['tracks'] },
    { undone: 'detonations', gone: ['detonations', 'tracks'] },
  ]) {
    await executor.undoLastMigration();
    const left = await tableNames(db, schema);
    // The tracks replaced the positions, so undoing them brings the old table back.
    assert.equal(left.includes('positions'), undone === 'tracks', undone);
    assert.deepEqual(
      MATCH_TABLES.filter((table) => !left.includes(table)),
      gone,
    );
  }
  await executor.undoLastMigration();

  const names = await tableNames(db, schema);
  for (const table of MATCH_TABLES) assert.ok(!names.includes(table), table);
  assert.deepEqual(
    (await readTable(schema, 'demos')).map((r) => r.id),
    [META_MIN.id],
  );
});
