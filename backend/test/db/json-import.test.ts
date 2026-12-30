import '../helpers/temp-data-dir';
import '../helpers/temp-database';
import { dbForSchema, freshSchemaEnv } from '../helpers/temp-database';
import { lockReads } from '../helpers/lock-file';
import { insertDemo, readDemo, readSteamRow, touchDem } from '../helpers/rows';
import { after, test, TestContext } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { readReview } from '../../src/coach/coach-store';
import { Database, openDatabase } from '../../src/db/database';
import {
  CoachReviewRow,
  DemoRow,
  JsonImportRow,
  SettingsRow,
  SteamStateRow,
  ValveMatchRow,
} from '../../src/db/entities';
import { ParsedMatchRow } from '../../src/match-data/match-entities';
import { loadMatch } from '../../src/match-data/match-store';
import { DemosService } from '../../src/demos/demos.service';
import { decryptSecret, SecretKeyError } from '../../src/steam/state/secret-crypto';
import { SteamStore } from '../../src/steam/state/steam-store';
import { UnreadableFileError } from '../../src/common/storage';
import { MATCH_DATA_VERSION } from '../../src/parser/constants';

const FIXTURE = path.join(__dirname, '..', 'fixtures', 'legacy-data');
const A = 'aaaaaaaaaaaaaaa1';
const B = 'bbbbbbbbbbbbbbb2';
const CODE = 'CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2xK';
const FIXTURE_FILES = [
  'index.json',
  'settings.json',
  'steam.json',
  `parsed/${A}.json`,
  `parsed/${B}.json`,
  `reports/${A}.chat.json`,
];
const SUMMARY =
  'Imported 3 demos, 0 parsed matches, 1 reviews, Steam state, settings from JSON; old files moved to data/legacy-json/';

/** A fresh copy of the fixture folder (or an empty one) inside the test's data dir. */
function folder(copy = true): string {
  const dir = fs.mkdtempSync(path.join(process.env.DATA_DIR!, 'import-'));
  if (copy) fs.cpSync(FIXTURE, dir, { recursive: true });
  return dir;
}

const schemaName = () => freshSchemaEnv().DATABASE_SCHEMA;

const mine: Database[] = [];
after(async () => {
  for (const db of mine) await db.close().catch(() => {});
});

/** The backend's start on `schema`, reading the JSON files from `dir`. */
async function start(dir: string, schema: string): Promise<Database> {
  const saved = process.env.DATABASE_SCHEMA;
  process.env.DATABASE_SCHEMA = schema;
  const pending = openDatabase(dir); // reads the environment before its first await
  process.env.DATABASE_SCHEMA = saved;
  const db = await pending;
  mine.push(db);
  return db;
}

const read = (dir: string, rel: string) => fs.readFileSync(path.join(dir, rel));
const has = (dir: string, rel: string) => fs.existsSync(path.join(dir, rel));

/** Brings a fixture's version 2 parsed match to this version's shape, so the import keeps it. */
function makeCurrent(dir: string, id: string) {
  const file = path.join(dir, `parsed/${id}.json`);
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const hurts = data.hurts.map((h: object) => ({ hitgroup: 'chest', ...h }));
  const current = { sightings: [], shots: [], detonations: [], ...data, hurts, version: MATCH_DATA_VERSION };
  fs.writeFileSync(file, JSON.stringify(current));
}

async function tableCounts(db: Database) {
  const out: Record<string, number> = {};
  for (const e of [
    DemoRow,
    ParsedMatchRow,
    CoachReviewRow,
    SettingsRow,
    SteamStateRow,
    ValveMatchRow,
    JsonImportRow,
  ]) {
    out[e.name] = await db.repo(e).count();
  }
  return out;
}

const EMPTY = {
  DemoRow: 0,
  ParsedMatchRow: 0,
  CoachReviewRow: 0,
  SettingsRow: 0,
  SteamStateRow: 0,
  ValveMatchRow: 0,
  JsonImportRow: 0,
};

function logs(t: TestContext) {
  const log = t.mock.method(console, 'log', () => {});
  const warn = t.mock.method(console, 'warn', () => {});
  return {
    log: () => log.mock.calls.map((c) => String(c.arguments[0])),
    warn: () => warn.mock.calls.map((c) => String(c.arguments[0])),
  };
}

test('import: a full import copies every row and moves the files (TS-71)', async (t) => {
  const out = logs(t);
  const dir = folder();
  const schema = schemaName();
  const db = await start(dir, schema);

  assert.equal(await db.repo(DemoRow).count(), 3);
  const index = JSON.parse(fs.readFileSync(path.join(FIXTURE, 'index.json'), 'utf8'));
  for (const [id, entry] of Object.entries(index)) {
    assert.deepStrictEqual(await readDemo(db, id), entry, id);
  }
  // Both parsed files are from an older version, so those demos are parsed again.
  assert.equal(await db.repo(ParsedMatchRow).count(), 0);
  assert.equal(await db.repo(CoachReviewRow).count(), 1);
  const chatFile = fs.readFileSync(path.join(FIXTURE, `reports/${A}.chat.json`), 'utf8');
  assert.deepStrictEqual(await readReview(db.ds.manager, A), JSON.parse(chatFile));
  assert.equal((await db.repo(SettingsRow).findOneByOrFail({ id: 1 })).steamId, '76561198000000001');

  const steam = (await readSteamRow(db))!;
  assert.equal(decryptSecret(steam.refreshTokenEnc!, 'gc.refreshToken'), 'fixture-refresh-token-123');
  assert.equal(decryptSecret(steam.authCodeEnc!, 'fetch.authCode'), 'ABCD-EFGHJ-KLMN');
  assert.doesNotMatch(JSON.stringify(steam), /fixture-refresh-token-123|ABCD-EFGHJ-KLMN/);
  const steamFile = JSON.parse(fs.readFileSync(path.join(FIXTURE, 'steam.json'), 'utf8'));
  assert.deepStrictEqual((await SteamStore.open(db)).get().matches, steamFile.matches);

  const imp = await db.repo(JsonImportRow).findOneByOrFail({ id: 1 });
  const { id, importedAt, filesMovedAt, ...counts } = imp;
  assert.deepEqual(counts, { demos: 3, parsed: 0, reviews: 1, steam: 1, settings: 1, skipped: 2 });
  assert.ok(filesMovedAt);

  for (const rel of FIXTURE_FILES) {
    assert.deepEqual(read(dir, `legacy-json/${rel}`), fs.readFileSync(path.join(FIXTURE, rel)), rel);
    assert.equal(has(dir, rel), false, rel);
  }
  assert.equal(has(dir, 'parsed'), false);
  assert.equal(has(dir, `reports/${A}.md`), true);
  const older = [A, B].map(
    (id) => `Skipped parsed/${id}.json: stored by an older version, the demo is parsed again`,
  );
  assert.deepEqual(out.log(), [...older, SUMMARY]);
});

test('import: a second start does not import again (TS-72)', async (t) => {
  const dir = folder();
  const schema = schemaName();
  await start(dir, schema);
  const out = logs(t);
  const before = fs.readdirSync(path.join(dir, 'legacy-json'), { recursive: true }).sort();

  const db = await start(dir, schema);
  assert.deepEqual(out.log(), []);
  assert.deepEqual(out.warn(), []);
  assert.deepEqual(await tableCounts(db), {
    DemoRow: 3, ParsedMatchRow: 0, CoachReviewRow: 1, SettingsRow: 1, SteamStateRow: 1, ValveMatchRow: 2,
    JsonImportRow: 1,
  });
  assert.deepEqual(fs.readdirSync(path.join(dir, 'legacy-json'), { recursive: true }).sort(), before);
});

test('import: a damaged store file aborts and changes nothing (TS-73)', async (t) => {
  logs(t);
  for (const rel of ['index.json', 'steam.json', 'settings.json', `reports/${A}.chat.json`]) {
    const dir = folder();
    const schema = schemaName();
    fs.writeFileSync(path.join(dir, rel), '{"cut off');
    await assert.rejects(start(dir, schema), (e: any) => {
      assert.ok(e instanceof UnreadableFileError);
      assert.ok(e.message.includes(path.basename(rel)), e.message);
      assert.match(e.message, /damaged/);
      return true;
    });
    assert.deepEqual(await tableCounts(await dbForSchema(schema)), EMPTY, rel);
    for (const f of FIXTURE_FILES) assert.equal(has(dir, f), true, `${rel}: ${f}`);
    assert.equal(has(dir, 'legacy-json'), false, rel);
  }
});

test('import: an index entry with a wrong value aborts and changes nothing [RDM-TS-21]', async (t) => {
  logs(t);
  const dir = folder();
  const schema = schemaName();
  const index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
  index[B].status = 'done';
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(index));

  await assert.rejects(start(dir, schema), (e: any) => {
    assert.ok(e instanceof UnreadableFileError);
    assert.ok(e.message.includes('index.json'), e.message);
    return true;
  });
  assert.deepEqual(await tableCounts(await dbForSchema(schema)), EMPTY);
  for (const f of FIXTURE_FILES) assert.equal(has(dir, f), true, f);
  assert.equal(has(dir, 'legacy-json'), false);
});

test('import: a chat file with a wrong value aborts and changes nothing [RDM-TS-21]', async (t) => {
  logs(t);
  const dir = folder();
  const schema = schemaName();
  const rel = `reports/${A}.chat.json`;
  const chat = JSON.parse(fs.readFileSync(path.join(dir, rel), 'utf8'));
  chat.chat[0].role = 'system';
  fs.writeFileSync(path.join(dir, rel), JSON.stringify(chat));

  await assert.rejects(start(dir, schema), (e: any) => {
    assert.ok(e instanceof UnreadableFileError);
    assert.ok(e.message.includes(path.basename(rel)), e.message);
    return true;
  });
  assert.deepEqual(await tableCounts(await dbForSchema(schema)), EMPTY);
  for (const f of FIXTURE_FILES) assert.equal(has(dir, f), true, f);
  assert.equal(has(dir, 'legacy-json'), false);
});

test('import: a Steam file with a wrong value aborts and changes nothing [RDM-TS-21]', async (t) => {
  logs(t);
  const dir = folder();
  const schema = schemaName();
  const steam = JSON.parse(fs.readFileSync(path.join(dir, 'steam.json'), 'utf8'));
  steam.matches[CODE].status = 'lost';
  fs.writeFileSync(path.join(dir, 'steam.json'), JSON.stringify(steam));

  await assert.rejects(start(dir, schema), (e: any) => {
    assert.ok(e instanceof UnreadableFileError);
    assert.ok(e.message.includes('steam.json'), e.message);
    return true;
  });
  assert.deepEqual(await tableCounts(await dbForSchema(schema)), EMPTY);
  for (const f of FIXTURE_FILES) assert.equal(has(dir, f), true, f);
  assert.equal(has(dir, 'legacy-json'), false);
});

test('import: a damaged parsed file is skipped and parsed again (TS-74)', async (t) => {
  const out = logs(t);
  const dir = folder();
  makeCurrent(dir, A);
  fs.writeFileSync(path.join(dir, `parsed/${B}.json`), '{"version":');
  const db = await start(dir, schemaName());

  assert.equal((await readDemo(db, B))?.id, B);
  assert.equal(await db.repo(ParsedMatchRow).countBy({ demoId: B }), 0);
  const kept = await db.repo(ParsedMatchRow).findOneByOrFail({ demoId: A });
  assert.equal(kept.geometryId, null); // TS-195
  assert.equal((await db.repo(JsonImportRow).findOneByOrFail({ id: 1 })).skipped, 1);
  assert.ok(out.log().some((l) => l.startsWith(`Skipped parsed/${B}.json`)));

  const started: string[] = [];
  class Stub extends DemosService {
    protected startParse = ((_file: string, id: string) => {
      started.push(id);
      return { result: new Promise(() => {}), kill: () => {} };
    }) as any;
  }
  touchDem(B);
  await Stub.open(db);
  const end = Date.now() + 3000;
  while (!started.includes(B) && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  assert.ok(started.includes(B));
  assert.ok(!started.includes(A));
});

test('import: a database failure while saving a parsed match aborts and is retried', async (t) => {
  const out = logs(t);
  const dir = folder();
  makeCurrent(dir, A);
  makeCurrent(dir, B);
  const schema = schemaName();
  await start(folder(false), schema); // creates the tables, imports nothing
  const raw = await dbForSchema(schema);
  await raw.ds.query(
    `CREATE FUNCTION "${schema}".refuse() RETURNS trigger LANGUAGE plpgsql AS
     $$ BEGIN RAISE EXCEPTION 'SECRET_ROW_VALUE' USING ERRCODE = '53100'; END $$`,
  );
  await raw.ds.query(
    `CREATE TRIGGER refuse BEFORE INSERT ON "${schema}".parsed_matches
     FOR EACH ROW EXECUTE FUNCTION "${schema}".refuse()`,
  );

  await assert.rejects(start(dir, schema), (e: any) => {
    assert.match(e.message, /53100/);
    assert.doesNotMatch(e.message, /SECRET_ROW_VALUE/);
    return true;
  });
  assert.deepEqual(await tableCounts(raw), EMPTY);
  for (const f of FIXTURE_FILES) assert.equal(has(dir, f), true, f);
  assert.equal(has(dir, 'legacy-json'), false);
  assert.deepEqual(out.log(), []);

  await raw.ds.query(`DROP TRIGGER refuse ON "${schema}".parsed_matches`);
  const db = await start(dir, schema);
  assert.equal(await db.repo(ParsedMatchRow).count(), 2);
});

test('import: a parsed file with bad data is skipped, only the error code is logged', async (t) => {
  const out = logs(t);
  const dir = folder();
  makeCurrent(dir, A);
  makeCurrent(dir, B);
  const edit = (id: string, change: (data: any) => void) => {
    const file = path.join(dir, `parsed/${id}.json`);
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    change(data);
    fs.writeFileSync(file, JSON.stringify(data));
  };
  edit(A, (data) => (data.tickRate = 'SECRET_ROW_VALUE')); // refused by the database
  edit(B, (data) => delete data.kills); // fails before any statement, without a code
  const db = await start(dir, schemaName());

  assert.equal(await db.repo(ParsedMatchRow).count(), 0);
  assert.equal((await db.repo(JsonImportRow).findOneByOrFail({ id: 1 })).skipped, 2);
  const damaged = (id: string) =>
    `Skipped parsed/${id}.json: the file is damaged, the demo is parsed again`;
  assert.deepEqual(out.log().slice(0, 2), [`${damaged(A)} (22P02)`, damaged(B)]);
  assert.doesNotMatch(out.log().join('\n'), /SECRET_ROW_VALUE/);
});

test('import: orphan parsed and review files are skipped and moved (TS-75)', async (t) => {
  const out = logs(t);
  const dir = folder();
  const orphan = 'zzzzzzzzzzzzzzz9';
  makeCurrent(dir, A);
  makeCurrent(dir, B);
  fs.copyFileSync(path.join(dir, `parsed/${A}.json`), path.join(dir, `parsed/${orphan}.json`));
  fs.copyFileSync(path.join(dir, `reports/${A}.chat.json`), path.join(dir, `reports/${orphan}.chat.json`));
  const db = await start(dir, schemaName());

  assert.equal(await db.repo(ParsedMatchRow).countBy({ demoId: orphan }), 0);
  assert.equal(await db.repo(CoachReviewRow).countBy({ demoId: orphan }), 0);
  assert.equal((await db.repo(JsonImportRow).findOneByOrFail({ id: 1 })).skipped, 2);
  assert.ok(out.log().includes(`Skipped parsed/${orphan}.json: no demo with that id`));
  assert.ok(has(dir, `legacy-json/parsed/${orphan}.json`));
  assert.ok(has(dir, `legacy-json/reports/${orphan}.chat.json`));
});

test('import: leftover temp files are moved, not imported (TS-76)', async (t) => {
  logs(t);
  const dir = folder();
  fs.writeFileSync(path.join(dir, 'index.json.tmp'), JSON.stringify({ zzz: { id: 'zzz' } }));
  const db = await start(dir, schemaName());

  assert.equal(await db.repo(DemoRow).count(), 3);
  assert.equal(await db.repo(DemoRow).countBy({ id: 'zzz' }), 0);
  assert.ok(has(dir, 'legacy-json/index.json.tmp'));
  assert.equal(has(dir, 'index.json.tmp'), false);
});

test('import: partial old data (TS-77)', async (t) => {
  const out = logs(t);
  const dir = folder(false);
  fs.copyFileSync(path.join(FIXTURE, 'steam.json'), path.join(dir, 'steam.json'));
  const db = await start(dir, schemaName());

  assert.equal(await db.repo(SteamStateRow).count(), 1);
  assert.equal(await db.repo(DemoRow).count(), 0);
  const { id, importedAt, filesMovedAt, ...counts } = await db
    .repo(JsonImportRow)
    .findOneByOrFail({ id: 1 });
  assert.deepEqual(counts, { demos: 0, parsed: 0, reviews: 0, steam: 1, settings: 0, skipped: 0 });
  assert.deepEqual(out.log(), [
    'Imported 0 demos, 0 parsed matches, 0 reviews, Steam state from JSON; old files moved to data/legacy-json/',
  ]);
});

test('import: secrets without a key commit nothing (TS-78)', async (t) => {
  logs(t);
  const savedKey = process.env.STEAM_SECRET_KEY;
  process.env.STEAM_SECRET_KEY = '';
  try {
    const dir = folder();
    const schema = schemaName();
    await assert.rejects(start(dir, schema), (e: any) => {
      assert.ok(e instanceof SecretKeyError);
      assert.match(e.message, /STEAM_SECRET_KEY/);
      return true;
    });
    assert.deepEqual(await tableCounts(await dbForSchema(schema)), EMPTY);
    for (const f of FIXTURE_FILES) assert.equal(has(dir, f), true, f);

    const noSecrets = folder();
    const steam = JSON.parse(fs.readFileSync(path.join(FIXTURE, 'steam.json'), 'utf8'));
    steam.gc = null;
    steam.fetch.authCode = null;
    fs.writeFileSync(path.join(noSecrets, 'steam.json'), JSON.stringify(steam));
    const db = await start(noSecrets, schemaName());
    assert.equal(await db.repo(SteamStateRow).count(), 1);
  } finally {
    process.env.STEAM_SECRET_KEY = savedKey;
  }
});

test('import: a failed move is retried on the next start (TS-79)', async (t) => {
  const out = logs(t);
  const dir = folder();
  const schema = schemaName();
  const rename = fs.renameSync;
  const mock = t.mock.method(require('fs'), 'renameSync', (from: string, to: string) => {
    if (path.basename(from) === 'steam.json') throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
    rename(from, to);
  });

  const db = await start(dir, schema);
  assert.ok(out.warn().some((w) => w.includes('steam.json')));
  assert.equal((await db.repo(JsonImportRow).findOneByOrFail({ id: 1 })).filesMovedAt, null);
  assert.ok(
    out.log().some((l) => l.endsWith('moving the old files failed, they stay where they are and the move is retried on the next start')),
  );
  assert.ok(has(dir, 'steam.json'));
  const counts = await tableCounts(db);

  mock.mock.restore();
  const again = await start(dir, schema);
  assert.deepEqual(await tableCounts(again), counts);
  assert.ok((await again.repo(JsonImportRow).findOneByOrFail({ id: 1 })).filesMovedAt);
  assert.equal(has(dir, 'steam.json'), false);
  assert.ok(has(dir, 'legacy-json/steam.json'));
});

test('import: existing data blocks the import (TS-80)', async (t) => {
  const out = logs(t);
  // (a) one demo and no import record
  const dirA = folder();
  const schemaA = schemaName();
  const dbA = await dbForSchema(schemaA);
  await insertDemo(dbA, { id: 'x' });
  const startedA = await start(dirA, schemaA);
  assert.ok(out.warn().some((w) => w.includes('left in place')));
  for (const f of FIXTURE_FILES) assert.equal(has(dirA, f), true, f);
  assert.equal(await startedA.repo(JsonImportRow).count(), 0);
  assert.equal(await startedA.repo(DemoRow).count(), 1);

  // (b) an import that finished, then a new index.json
  const dirB = folder();
  const schemaB = schemaName();
  await start(dirB, schemaB);
  const warned = out.warn().length;
  fs.writeFileSync(path.join(dirB, 'index.json'), '{}');
  const dbB = await start(dirB, schemaB);
  assert.equal(out.warn().length, warned + 1);
  assert.match(out.warn().at(-1)!, /left in place/);
  assert.equal(has(dirB, 'index.json'), true);
  assert.equal(await dbB.repo(DemoRow).count(), 3);
});

test('import: concurrent starts import once (TS-81)', async (t) => {
  const out = logs(t);
  const dir = folder();
  const schema = schemaName();
  const [one, two] = await Promise.all([start(dir, schema), start(dir, schema)]);

  assert.equal(await one.repo(DemoRow).count(), 3);
  assert.equal(await two.repo(JsonImportRow).count(), 1);
  assert.equal(out.log().filter((l) => l.startsWith('Imported')).length, 1);
});

test('import: a locked file delays the import, a long lock aborts it (TS-82)', async (t) => {
  logs(t);
  const dir = folder();
  const schema = schemaName();
  lockReads(t, 'index.json');
  await assert.rejects(start(dir, schema), /Could not read index\.json \(EBUSY\)/);
  t.mock.restoreAll();
  logs(t);
  assert.deepEqual(await tableCounts(await dbForSchema(schema)), EMPTY);

  lockReads(t, 'index.json', 60);
  const db = await start(dir, schema);
  assert.equal(await db.repo(DemoRow).count(), 3);
});

test('import: stored values keep their content (TS-83)', async (t) => {
  logs(t);
  const dir = folder();
  makeCurrent(dir, A);
  const db = await start(dir, schemaName());

  const chat = JSON.parse(fs.readFileSync(path.join(FIXTURE, `reports/${A}.chat.json`), 'utf8'));
  const review = (await readReview(db.ds.manager, A))!;
  assert.deepEqual(review.reportContent, chat.reportContent);
  assert.ok(JSON.stringify(review.reportContent).includes('sig-fixture-1'));

  const steamFile = JSON.parse(fs.readFileSync(path.join(FIXTURE, 'steam.json'), 'utf8'));
  const state = (await SteamStore.open(db)).get();
  assert.equal(state.matches[CODE].demoUrl, steamFile.matches[CODE].demoUrl);
  assert.equal(state.listOwner, steamFile.listOwner);

  const match = (await loadMatch(db.ds.manager, A))!;
  assert.ok(match.players.some((p) => p.name === 'Zoë 🙂'));
});

test('import: an existing target is never overwritten (TS-84)', async (t) => {
  logs(t);
  const dir = folder();
  fs.mkdirSync(path.join(dir, 'legacy-json'));
  fs.writeFileSync(path.join(dir, 'legacy-json/settings.json'), '{"old":true}');
  await start(dir, schemaName());

  assert.equal(read(dir, 'legacy-json/settings.json').toString(), '{"old":true}');
  const moved = fs.readdirSync(path.join(dir, 'legacy-json')).find((f) => /^settings\.json\.\d+$/.test(f));
  assert.ok(moved);
  assert.deepEqual(read(dir, `legacy-json/${moved}`), fs.readFileSync(path.join(FIXTURE, 'settings.json')));
});
