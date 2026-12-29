# Relational data model — Implementation plan

Status: Ready to implement
Spec: ./spec.md · Design: ./design.md · Schema: ./schema.md
Last updated: 2026-12-29

## Overview
The five `jsonb` stores become typed tables in two TypeORM migrations. The services keep their in-memory domain objects. This plan has 18 tasks in two milestones (about 38 h; 6 S, 8 M, 4 L). Phase 1 is built in vertical slices: demos, coach, Steam, json_import. Each slice extends the same unreleased phase 1 migration and switches its service, so `npm test` and `npm run build` stay green after every task. Phase 2 first fixes the test fakes, then builds the pure row mapping, then switches storage in one task. It ends with the FR-16 measurement and, only if that measurement fails, the X-5 fallback (DQ-2 = a). Critical path: T-2 → T-3 → T-4 → T-6 → T-8 → T-9 → T-10 → T-11 → T-14 → T-15 → T-16 → T-17 → T-18. The phase 1 slices are serial because they edit one migration file. T-1, T-5, T-7, T-12 and T-13 can be done in any order before the tasks that depend on them.

## Conventions for every task (read first; each task is done by a fresh agent)
- **Never start the backend against `DATABASE_URL`** (`npm run dev`, `npm start`) while a milestone is unfinished. The phase 1 and phase 2 migrations change between tasks. If an unfinished version ran once on the user's real database, it would be recorded in `schema_migrations` and the final version would never run there. Use only the tests (`TEST_DATABASE_URL`, throwaway schemas through `test/helpers/temp-database.ts`). The live checks in T-11 and T-18 use a scratch database restored from a `pg_dump`.
- Test names of this feature end with the tag `[RDM-TS-n]`, so they don't clash with the existing `[TS-n]` tags. One test: `cd backend && node --test --test-name-pattern="RDM-TS-5]" -r ts-node/register/transpile-only test/<file>.test.ts`.
- Test files that touch the database import `./helpers/temp-data-dir` and then `./helpers/temp-database` first, as the existing files do.
- TypeORM rules (CLAUDE.md): every column has an explicit `type`; enums are `type: 'enum'` with `enumName` from `db/enums.ts`; writes only through `db.tx` / repositories / the query builder; no `.query(...)` except X-1 (and X-5 if T-17 adopts it); logging stays off.
- Migrations don't import entities or app codecs. They use the `QueryRunner` schema API (`addColumn`, `createTable`, `changeColumn`, `dropColumn`, `dropTable`, `createForeignKey`) and `runner.manager.createQueryBuilder()` with **table names**. They keep literal copies of the enum values and the conversion logic, so they stay frozen. Importing `StartupError` from `../errors` is allowed.
- The existing test `database: migration v1 creates the schema once [TS-4]` in `backend/test/database.test.ts` asserts `createSchemaBuilder().log().upQueries` is `[]`. It is the check that entities and migrations agree, so it must pass after every task. Keep its executed-migrations list and the `TABLES` constant up to date.
- Domain types don't change: `backend/src/types.ts`, `frontend/src/app/types.ts`, `DemoMeta`, `SteamState`, `StoredValveMatch` and `CoachState` keep their shapes. `MATCH_DATA_VERSION` stays 4.
- Every task ends with `cd backend && npm test && npm run build`. Record anything notable in `docs/relational-data-model/dev-log.md` (create it in T-1).

## Milestones
Delivery (PQ-4 = a): two pull requests. **Only M1 is approved for implementation now.** M2 starts only after the M1 PR is merged and the user approves M2 separately.
- M1 Phase 1 (T-1..T-11), PR 1: demos, coach, Steam and json_import are typed tables, the existing data is converted, and the phase 1 docs are written. It ships on its own (A-9). T-1 (the FR-16 baseline) is part of PR 1 because it must run on the code before T-14.
- M2 Phase 2 (T-12..T-18), PR 2, branched from `main` after PR 1 is merged: `MatchData` lives in `parsed_matches` plus ten child tables, the library is re-parsed once, and FR-16 is measured. After this, `coach_content_blocks.raw` is the only `jsonb` column. Not approved yet.

## Tasks

### T-1: FR-16 baseline and output snapshot on the current code  [M]
- Refs: FR-16, FR-4 (spec feedback 3 of design)
- Depends on: none. **Must run before T-14 changes the parsed-match storage.**
- Files: `backend/test/perf/storage-perf.test.ts` (new); `docs/relational-data-model/dev-log.md` (new)
- Steps:
  1. Write `test/perf/storage-perf.test.ts`. It sits in a subfolder, so `npm test` (`test/*.test.ts`) doesn't run it. It imports `../helpers/temp-data-dir` and `../helpers/temp-database`, and it only uses public surfaces that exist both before and after the change: `DemosService` (a subclass that replaces `protected startParse`), `service.match()`, `service.whenWritten()`, `new DemosController(service)` and `db.tx`. That way the same file measures both the baseline and phase 2.
  2. Env inputs:
     - `PERF_DEMO`: an absolute path to a `.dem` file, or a folder. For a folder, parse every `.dem` in it and use the one with the most rounds. The test is skipped (`t.skip`) when `PERF_DEMO` is unset.
     - `PERF_OUT`: required, a folder **outside the repo**, because the dumps contain player names.
     - `PERF_MAPS_DIR`: default `<repo>/data/maps`.
     - The demo and map files are only read, never written.
  3. Parse once with the real runner: `startParse(PERF_DEMO, 'f'.repeat(16), { mapsDir: PERF_MAPS_DIR }).result` from `src/parser/parse-runner.ts`. Keep `base = JSON.parse(JSON.stringify(data))` (IPC already turns `-0` into `0` and drops `undefined` keys; this makes it explicit). Log the counts of rounds, kills, snapshots, hurts, shots and sightings.
  4. `class FixedParser extends DemosService { protected startParse = ((_f: string, id: string) => ({ result: Promise.resolve({ ...base, demoId: id }), kill() {} })) as any; }`. Wrap `db.tx` with `t.mock.method` (as in `test/helpers/fail-writes.ts`, calling the original) to record each call's duration.
  5. Add 20 demos: write `DIRS.tmp/perf-<i>.tmp` with the content `perf-<i>` (deterministic ids), call `service.add(tmp, 'perf-<i>.dem')`, then await the queue and `whenWritten()`, the same way `settle()` does in `database.test.ts`. The save time of a demo is the longest `db.tx` call during its parse. Report the median and the max over the 20.
  6. Load: five times `(service as any).cache.clear()`, then time `await service.match(ids[0])`. Report the median.
  7. Round trip: after `cache.clear()`, `assert.deepStrictEqual(await service.match(ids[0]), { ...base, demoId: ids[0] })`.
  8. Insights: `sid = base.players[0].steamId`. Three times `cache.clear()`, then time `await new DemosController(service).insights(sid)`. Report the median.
  9. Write `PERF_OUT/timings.json` (`{ demoRounds, counts, saveMsMedian, saveMsMax, loadMsMedian, insightsMsMedian }`), `PERF_OUT/deaths.json` (`controller.deaths(ids[0], sid)`), `PERF_OUT/aim.json` (`controller.aim(ids[0], sid)`) and `PERF_OUT/insights.json`, with every `playedAt` removed (it comes from `uploadedAt`). Print one line: `PERF save_ms=… load_ms=… insights_ms=… rounds=…`.
  10. Run it on the unchanged code (see Verify) and record the numbers, the demo id and its round count in `dev-log.md` under "FR-16 baseline".
- Tests: TS-38 (baseline run)
- Decision PQ-3 = a: the user approved reading their demos from `data/demos/` (read only) and writing the dumps, which contain player names, to `$HOME/cs2-coach-perf/` outside the repo. Don't write anywhere else, and don't commit or copy the dumps into the repo.
- Verify: `cd backend && PERF_DEMO="$(cd .. && pwd)/data/demos" PERF_OUT="$HOME/cs2-coach-perf/before" node --test -r ts-node/register/transpile-only test/perf/storage-perf.test.ts` passes and prints the `PERF` line. `git status data/` shows no change. Then `npm test` (unchanged count, since the perf file is not picked up) and `npm run build`.
- Done when: `$HOME/cs2-coach-perf/before/` holds the 4 JSON files; `dev-log.md` has the baseline save, load and insights figures and the demo's round count; `npm test` still passes.
- [x] Done

### T-2: Enums, transformers, phase 1 migration skeleton, old-schema test helper  [S]
- Refs: FR-2, FR-17, ADR-7, D-6
- Depends on: none
- Files: `backend/src/db/enums.ts` (new), `backend/src/db/entities.ts`, `backend/src/db/migrations/1766600000000-relational-phase1.ts` (new), `backend/src/db/database.ts`, `backend/test/helpers/old-schema.ts` (new), `backend/test/database.test.ts`, `backend/test/storage.test.ts` or a new `backend/test/relational.test.ts` (new, the home of this feature's unit tests)
- Steps:
  1. `enums.ts`: for each enum in schema.md "Enum types", export `as const` value arrays and the type name, for example `export const DEMO_STATUS = ['queued','parsing','ready','error'] as const; export const DEMO_STATUS_ENUM = 'demo_status';`. Cover `demo_status`, `demo_source`, `valve_match_status`, `valve_mode`, `side`, `team`, `hit_group`, `utility_type`, `coach_role`, `coach_turn_kind` and `coach_block_type`. Add a type-level check that each array equals its domain union (for example `const _s: readonly ValveMatchStatus[] = VALVE_MATCH_STATUS`, plus the reverse via `Exclude<...>` being `never`).
  2. `entities.ts`: add `isoTimestamp = { to: (s) => s == null ? s : new Date(s), from: (d) => d == null ? d : (d as Date).toISOString() }`, `bigintNumber = { to: (n) => n, from: (v) => v == null ? v : Number(v) }`, and `sanitizeTextArray` (maps `clean` over a `string[]`, passes null through). Keep `toJsonb`, `sanitizeJsonb` and `sanitizeText`.
  3. Migration skeleton: `export class RelationalPhase11766600000000 implements MigrationInterface { name = 'RelationalPhase11766600000000'; async up(runner) {} async down(runner) {} }`, plus a module helper `shapeError(table: string, id: string, field: string): StartupError`. It builds the message `Could not convert the stored data: table <table>, row <id>, field <field> has an unexpected value. Fix or delete that row (README "Upgrading"), then start again.` It never includes the value. Add a `warnDropped(table, id, keys: string[])` that logs the key names only via `console.warn`.
  4. Register it after `ParsedGeometryId1766500000000` in `newDataSource()` (`database.ts`).
  5. `test/helpers/old-schema.ts`: `export async function oldSchema(migrations: Function[], seed: (m: EntityManager) => Promise<void>): Promise<string>`. It takes a schema name from `freshSchemaEnv()` (so it is dropped after the run) and creates a `DataSource` on `process.env.DATABASE_URL` (already the test URL) with that `schema`, `entities: []`, the given `migrations`, `migrationsTableName: 'schema_migrations'`, `migrationsTransactionMode: 'all'`, `logging: false` and `extra.options: -c search_path=<schema>`. It creates the schema, runs the migrations, calls `seed(ds.manager)` (the seed inserts with `createQueryBuilder().insert().into('<table>').values(...)`), destroys the source and returns the name. Also export `readTable(schema, table): Promise<any[]>` (a select of all rows through the query builder) for "data unchanged" checks.
  6. `database.test.ts` TS-4 / TS-6: the executed list becomes `['RelationalPhase11766600000000', 'ParsedGeometryId1766500000000', 'InitialSchema1766400000000']` and the count becomes 3.
  7. Add the TS-1 tests.
- Tests: TS-1, existing TS-4/TS-6 (updated)
- Verify: `cd backend && node --test --test-name-pattern="RDM-TS-1]|TS-4]|TS-6]" -r ts-node/register/transpile-only test/relational.test.ts test/database.test.ts`, then `npm test`, `npm run build`.
- Done when: TS-1 passes; TS-4 shows 3 executed migrations and `upQueries` `[]`; `npm run build` is clean.
- [x] Done

### T-3: Demo codec (pure)  [S]
- Refs: FR-6, FR-12, ADR-9, DQ-1
- Depends on: T-2
- Files: `backend/src/demos/demo-codec.ts` (new), `backend/src/db/errors.ts`, `backend/test/relational.test.ts`
- Steps:
  1. `errors.ts`: add `export class ShapeError extends Error { constructor(readonly field: string) { super(\`unexpected value in field ${field}\`); } }`.
  2. `demo-codec.ts` exports:
     - `interface DemoColumns`: the property names of the coming `DemoRow` entity, camelCase. They are `id`, `fileName`, `size`, `uploadedAt`, `status`, `error`, `parseMs`, `map`, `rounds`, `scoreA`, `scoreB`, `teamA`, `teamB`, `source`, `shareCode`, `playedAt` and `rankType`. Every optional field is `T | null`.
     - `toDemoRow(meta: DemoMeta): DemoColumns`: every key is present, and an absent optional field becomes `null`.
     - `fromDemoRow(row: DemoColumns): DemoMeta`: a key is left out when its column is null. It builds the object in the `DemoMeta` interface key order and has no `updatedAt`.
     - `checkDemoMeta(id: string, v: unknown): { meta: DemoMeta; dropped: string[] }`: it validates each field and throws `ShapeError(field)` when a value is wrong.
       - Required: `id === id`, `fileName` string, `size` a non-negative integer, `uploadedAt` a string that `Date.parse` accepts, `status` in `DEMO_STATUS`.
       - Optional, when present: a non-null value of the right type (string, integer, `string[]`, `source` in `DEMO_SOURCE`, `playedAt` a parsable date).
       - `dropped` lists the unknown keys.
- Tests: TS-2, TS-3
- Verify: `cd backend && node --test --test-name-pattern="RDM-TS-[23]]" -r ts-node/register/transpile-only test/relational.test.ts`, `npm test`, `npm run build`.
- Done when: TS-2 and TS-3 pass, and nothing uses the codec yet (no behavior change).
- [x] Done

### T-4: Demos slice: typed `demos` table, migration step 1, DemosService and import switch  [L]
(L because the entity, the migration and every reader and writer of `DemoRow.meta` have to change together for the tests to stay green.)
- Refs: FR-1, FR-2, FR-6, FR-11, FR-12, FR-14, FR-15, ADR-1, ADR-7, DQ-1
- Depends on: T-3
- Files: `backend/src/db/entities.ts`, `backend/src/db/migrations/1766600000000-relational-phase1.ts`, `backend/src/demos/demos.service.ts`, `backend/src/db/json-import.ts`, `backend/test/helpers/rows.ts` (new), `backend/test/demos.test.ts`, `backend/test/database.test.ts`, `backend/test/coach.test.ts`, `backend/test/json-import.test.ts`, `backend/test/relational.test.ts`
- Steps:
  1. `DemoRow` gets the columns of schema.md §1 `demos`, implementing `DemoColumns`:
     - `size`: `bigint` + `bigintNumber`.
     - `uploaded_at`, `played_at`: `timestamptz` + `isoTimestamp`.
     - `status`: `enum`, `enumName: 'demo_status'`, NN.
     - `source`: enum `demo_source`, nullable.
     - `team_a`/`team_b`: `text`, `array: true`, nullable, `sanitizeTextArray`.
     - Text columns: `sanitizeText`.
     - Keep `updated_at` as `@UpdateDateColumn`.
     - Remove `meta`.
  2. Migration `up()` step 1 (demos):
     - `addColumn` for each new column, all nullable. Enum columns get `type: 'enum', enum: [...literal values], enumName`; arrays get `isArray: true`.
     - Read `id, meta` with `runner.manager.createQueryBuilder().select(['d.id AS id', 'd.meta AS meta']).from('demos', 'd').getRawMany()`.
     - For each row, run a **literal copy** of `checkDemoMeta`. On `ShapeError`, throw `shapeError('demos', id, e.field)`. Call `warnDropped` when keys were dropped. Then `update('demos').set({...snake_case columns, dates as Date}).where('id = :id', { id })`.
     - `changeColumn` to NOT NULL for `file_name`, `size`, `uploaded_at` and `status` (pass a clone of the column that differs only in `isNullable`).
     - `dropColumn('demos', 'meta')`.
     - `down()` step: drop the added columns. Dropping `status`/`source` drops their enum types, which is fine because they are not shared.
  3. `demos.service.ts`:
     - `load()`: `this.index[r.id] = fromDemoRow(r)`.
     - `flush()`: `demos.upsert(toDemoRow(meta), ['id'])`.
     - `saveResult()`: `demos.upsert(toDemoRow(next), ['id'])`. The parsed row stays unchanged in this task.
  4. `json-import.ts`: index entries go through `checkDemoMeta(id, meta)`. A `ShapeError` or a non-object throws `new UnreadableFileError(path.join(dataDir, 'index.json'), true)`, as today for a non-object (decision PQ-2 = a: abort the whole import, write nothing, never skip the entry). Then `insert(demos.map((d) => toDemoRow(d.meta)))`.
  5. `test/helpers/rows.ts` (new): `insertDemo(db: Database, meta: Partial<DemoMeta> & { id: string })`. It fills defaults (`fileName: '<id>.dem'`, `size: 1`, `uploadedAt: '2026-12-01T00:00:00.000Z'`, `status: 'ready'`) and inserts `toDemoRow(...)` through `db.tx`. Also add `readDemo(db, id): Promise<DemoMeta | null>` using `fromDemoRow`.
  6. Rewrite every `DemoRow` `.meta` use in the tests to `insertDemo` / `readDemo`. Find them with `grep -n "DemoRow" backend/test/*.ts`: `demos.test.ts` (lines ~95, 180-193, 421, 474-476, 549-550, 573), `database.test.ts` TS-11 / TS-94 / TS-95, `coach.test.ts` ~22 and ~163, and `json-import.test.ts`. Keep each test's intent.
  7. Add tests TS-4, TS-5, TS-6 and TS-7 (demos part) to `relational.test.ts`.
- Tests: TS-4, TS-5, TS-6, TS-7 (demo_status/demo_source), TS-20 (file-name part), TS-21 (existing import tests still pass)
- Verify: `cd backend && node --test --test-name-pattern="RDM-TS-[4-7]]" -r ts-node/register/transpile-only test/relational.test.ts`, then `node --test -r ts-node/register/transpile-only test/demos.test.ts test/json-import.test.ts test/database.test.ts`, then `npm test`, `npm run build`. `grep -n "meta" backend/src/db/entities.ts` → no `meta` column.
- Done when: `demos` has no `meta` column (TS-5); a bad stored demo fails the start with a message that names `demos`, the id and the field, and leaves the old row unchanged (TS-6); all backend tests pass.
- [x] Done

### T-5: Coach store, pure part: types and block codec  [M]
- Refs: FR-6, FR-7, ADR-6
- Depends on: T-2
- Files: `backend/src/coach/coach-store.ts` (new), `backend/src/coach/coach.service.ts`, `backend/test/relational.test.ts`
- Steps:
  1. Move `StoredBlock`, `ChatTurn` and `CoachState` from `coach.service.ts` into `coach-store.ts` and export them. `coach.service.ts` imports them. No behavior change.
  2. `interface BlockColumns { type: 'text'|'thinking'|'redacted_thinking'|'other'; text: string|null; citationsNull: boolean|null; thinking: string|null; signature: string|null; data: string|null; raw: unknown|null }`.
  3. `encodeBlock(b): BlockColumns` uses exact key-set matching (ADR-6). All values must be strings:
     - `text`: keys exactly `{type,text}` → `citationsNull: false`, or `{type,text,citations}` with `citations === null` → `citationsNull: true`.
     - `thinking`: exactly `{type,thinking,signature}`.
     - `redacted_thinking`: exactly `{type,data}`.
     - Anything else, including a modeled type with an extra key, a non-null `citations` or a non-string value, gives `type: 'other'` with `raw = b` and every other column null.
  4. `decodeBlock(c: BlockColumns): StoredBlock` is the exact inverse. Keys come out in the order `type`, then the fields in the order above. `other` returns `c.raw`.
  5. `checkCoachState(v: unknown): CoachState`, used by the import and copied into the migration:
     - `steamId` and `report` are strings, `reportContent` is an array of objects with a string `type`, and `chat` is an array of `{role: 'user'|'assistant', content: string | object[]}`.
     - Otherwise it throws `ShapeError(field)` with fields like `chat.3.role`.
- Tests: TS-8
- Verify: `cd backend && node --test --test-name-pattern="RDM-TS-8]" -r ts-node/register/transpile-only test/relational.test.ts`, then `node --test -r ts-node/register/transpile-only test/coach.test.ts`, `npm test`, `npm run build`.
- Done when: TS-8 passes; coach tests unchanged and passing.
- [x] Done

### T-6: Coach slice: review, turn and block tables, migration step 3, CoachService switch  [L]
(L for the same reason as T-4.)
- Refs: FR-1, FR-2, FR-3, FR-6, FR-7, FR-12, FR-14, FR-15, ADR-5, ADR-6, DQ-1
- Depends on: T-4, T-5
- Files: `backend/src/db/entities.ts`, `backend/src/db/migrations/1766600000000-relational-phase1.ts`, `backend/src/coach/coach-store.ts`, `backend/src/coach/coach.service.ts`, `backend/src/db/json-import.ts`, `backend/test/coach.test.ts`, `backend/test/database.test.ts`, `backend/test/demos.test.ts`, `backend/test/json-import.test.ts`, `backend/test/relational.test.ts`
- Steps:
  1. Entities (schema.md §3) replace `CoachStateRow`:
     - `CoachReviewRow` (`coach_reviews`): PK `demo_id`, `@OneToOne(() => DemoRow, { onDelete: 'CASCADE' })`, `steam_id` and `report` text NN with `sanitizeText`, `@UpdateDateColumn updated_at`.
     - `CoachTurnRow` (`coach_turns`): PK (`demo_id`, `ordinal` integer). `kind` is enum `coach_turn_kind`, `role` is enum `coach_role`, `content_text` is text nullable with `sanitizeText`, and `created_at` is `@CreateDateColumn timestamptz`. `@ManyToOne(() => CoachReviewRow, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'demo_id', referencedColumnName: 'demoId' })`.
     - `CoachBlockRow` (`coach_content_blocks`): PK (`demo_id`, `turn_ordinal`, `ordinal`). `type` is enum `coach_block_type`. `text`, `thinking`, `signature` and `data` are text nullable with `sanitizeText`, `citations_null` is boolean nullable, and `raw` is jsonb nullable with `sanitizeJsonb`. The composite `@ManyToOne(() => CoachTurnRow)` uses `@JoinColumn([{ name: 'demo_id', referencedColumnName: 'demoId' }, { name: 'turn_ordinal', referencedColumnName: 'ordinal' }])` with CASCADE.
     - Update `ALL_ENTITIES`.
  2. Migration step 3:
     - `createTable` for the three tables, with FKs as `TableForeignKey` (unnamed, so the default names match the entities), enum columns with literal values and `enumName`.
     - Read `demo_id, state` from `coach_states` and validate each with a literal copy of `checkCoachState`. Throw `shapeError('coach_states', id, field)` on failure.
     - Insert the review, then turn 0 (`kind 'report'`, `role 'assistant'`, `content_text` null) with the `reportContent` blocks. Then `chat[i]` becomes ordinal `i+1` with `kind 'chat'`: a string content goes into `content_text` with no blocks; otherwise `content_text` is null and the content becomes blocks. Encode blocks with a literal copy of `encodeBlock`.
     - Then `dropTable('coach_states')`. `down()` drops the three tables (blocks, turns, reviews).
  3. `coach-store.ts`:
     - `readReview(manager, id): Promise<CoachState | null>`. Three query-builder reads run inside `manager.transaction('REPEATABLE READ', ...)`, so a concurrent append can't give a turn without its blocks:
       - the review;
       - the turns `ORDER BY ordinal`;
       - the blocks `ORDER BY turn_ordinal, ordinal`.

       It returns null when there is no review. It throws `UnreadableRowError('review')` when turn 0 is missing or not `kind 'report'`, when the chat ordinals are not exactly 1..n, when a turn has `content_text` and blocks, or when a block fails to decode.
     - `writeReview(em, id, state)`: delete the `coach_reviews` row (the cascade removes the rest), then insert the review, the turns and the blocks.
     - `appendTurns(em, id, firstOrdinal, turns)`: insert the turns and their blocks only.
  4. `coach.service.ts`:
     - `state()`: `readReview(this.db.ds.manager, id)`, keeping the `isDbFailure` → `toDbError(e, 'reading the review')` mapping.
     - `report()`: `db.tx((t) => writeReview(t.em, id, state))`.
     - `chat()`: `db.tx((t) => appendTurns(t.em, id, s.chat.length + 1, [{ role: 'user', content: message }, { role: 'assistant', content }]))`.
     - Remove `upsert()`.
  5. `json-import.ts`: chats go through `checkCoachState`. A `ShapeError` throws `UnreadableFileError(<file>, true)` (decision PQ-2 = a: abort the whole import, write nothing, never skip the chat). Then `writeReview(t.em, id, state)`. The "existing data blocks the import" check uses `CoachReviewRow` instead of `CoachStateRow`.
  6. Tests: rewrite the `CoachStateRow` uses in `coach.test.ts` to `readReview`:
     - `row()` at ~66;
     - the broken-state insert at ~133: use a review without turn 0;
     - the repo mock at ~150: mock `readReview` via `t.mock.method(coachStore, 'readReview', ...)` rejecting with `{ code: 'ECONNREFUSED' }`.

     Then rewrite the rest: `database.test.ts` TS-11 (the coach part), TS-94 (`chat[0].content`) and TS-95, `demos.test.ts` ~581 (seed via `writeReview`) and `json-import.test.ts` (counts via `CoachReviewRow`, content via `readReview`). Add TS-9..TS-14 and the TS-7 coach enums.
- Tests: TS-7 (coach enums), TS-9, TS-10, TS-11, TS-12, TS-13, TS-14, TS-20 (chat part), TS-21
- Verify: `cd backend && node --test --test-name-pattern="RDM-TS-(7|9|1[0-4])]" -r ts-node/register/transpile-only test/relational.test.ts`, then `node --test -r ts-node/register/transpile-only test/coach.test.ts test/database.test.ts test/json-import.test.ts`, then `npm test`, `npm run build`. `grep -rn "CoachStateRow\|coach_states" backend/src --include=*.ts | grep -v migrations` → no output.
- Done when: `coach_states` is gone after migrating (TS-13); a chat answer inserts exactly two turn rows and doesn't touch turn 0 (TS-10); the blocks the coach produces today have `raw` null and an unknown block round-trips through `raw` (TS-9).
- [x] Done

### T-7: Steam mapping, pure part  [M]
- Refs: FR-6, FR-10, ADR-8
- Depends on: T-2
- Files: `backend/src/steam/steam-store.ts`, `backend/test/relational.test.ts`
- Steps:
  1. `interface SteamColumns` holds the `steam_state` columns of schema.md §2 as camelCase properties: `identitySteamId`, `identityName`, `identitySignedInAt`, `gcConnectedAt`, `gcLogonId`, `refreshTokenEnc`, `authCodeEnc`, `latestShareCode`, `lastCheckAt`, `lastError` and `listOwner`. `interface ValveMatchColumns` holds the `valve_matches` columns.
  2. `steamRowValues(next, current): Partial<SteamColumns>` replaces `encodeSteamRow`. It always returns the non-secret columns. It returns `refreshTokenEnc`/`authCodeEnc` only when the secret changed against `current` (`null` = everything changed), using the same rules and `encryptSecret` labels as today.
  3. `steamFromColumns(row: SteamColumns, matches: ValveMatchColumns[]): SteamState`:
     - A group is present when its key column is non-null: `identity` when `identitySteamId` is set, `gc` when `gcConnectedAt` is set.
     - It throws `UnreadableRowError('Steam state')` for a partial group (a key set but a sibling null, or a sibling set without the key) or for `gc` without `refreshTokenEnc`.
     - It decrypts the secrets as `SteamStore.open` does today.
     - `matches` is built keyed by `shareCode`, in the order of the input rows.
  4. `valveMatchToColumns(m)` / `valveMatchFromColumns(c)`: a null column means the key is absent, `rankTypes` keeps its order, and the keys come out in the `StoredValveMatch` interface order.
  5. `checkSteamState(v: unknown): SteamState`, for the import and copied into the migration:
     - It validates `identity`, `gc` (without `refreshToken`, since the old row holds no plaintext; the import's `steam.json` may hold it), `fetch`, `lastCheckAt`, `lastError`, `listOwner` and `matches`.
     - Each match key must equal its `shareCode`, and `status`/`mode` must be in their enums.
     - It throws `ShapeError(field)` otherwise.
  6. Keep `encodeSteamRow` as a thin wrapper until T-8 removes it, so callers compile.
- Tests: TS-15
- Verify: `cd backend && node --test --test-name-pattern="RDM-TS-15]" -r ts-node/register/transpile-only test/relational.test.ts`, `npm test`, `npm run build`.
- Done when: TS-15 passes; Steam behavior unchanged.
- [x] Done

### T-8: Steam slice: typed `steam_state`, `valve_matches`, migration step 2, SteamStore switch, X-2 retired  [L]
(L because `steam.test.ts`, `valve.test.ts` and `bootstrap.test.ts` read `.state` directly, about 50 places.)
- Refs: FR-1, FR-2, FR-6, FR-10, FR-11, FR-12, FR-14, FR-15, ADR-8, DQ-1
- Depends on: T-6, T-7
- Files: `backend/src/db/entities.ts`, `backend/src/db/migrations/1766600000000-relational-phase1.ts`, `backend/src/steam/steam-store.ts`, `backend/src/db/json-import.ts`, `backend/test/steam.test.ts`, `backend/test/valve.test.ts`, `backend/test/bootstrap.test.ts`, `backend/test/database.test.ts`, `backend/test/json-import.test.ts`, `backend/test/helpers/rows.ts`, `backend/test/relational.test.ts`
- Steps:
  1. Entities:
     - `SteamStateRow` gets the `SteamColumns` columns: timestamps with `isoTimestamp`, `gc_logon_id` as `bigint` with `bigintNumber`, texts with `sanitizeText`. Remove `state` and the `@Check('steam_state_no_plaintext', ...)` (X-2 retired), and keep `steam_state_single_row`.
     - New `ValveMatchRow` (`valve_matches`, schema.md §2): PK `share_code`, `steam_state_id` smallint NN default 1 with `@ManyToOne(() => SteamStateRow, { onDelete: 'CASCADE' })`. `status` is enum `valve_match_status` NN, `mode` is enum `valve_mode` nullable, `rank_types` is `integer` with `array: true`, `found_at`/`played_at` are timestamptz with `isoTimestamp`, and there is an `@UpdateDateColumn updated_at`. `demo_id` is a plain text column with no FK (A-4).
     - Add it to `ALL_ENTITIES`.
  2. Migration step 2, placed after step 1:
     - `addColumn` for each `steam_state` column, all nullable.
     - `createTable('valve_matches')` with its FK.
     - Read the row (`id, state`); if there is one, validate it with a literal copy of `checkSteamState`. Throw `shapeError('steam_state', '1', field)`, or `shapeError('valve_matches', shareCode, field)` for a match.
     - Set the columns and insert the matches in chunks of 500.
     - `dropCheckConstraint('steam_state', 'steam_state_no_plaintext')`, then `dropColumn('steam_state', 'state')`.
     - `down()`: drop `valve_matches` and the added columns.
  3. `steam-store.ts`:
     - `readSteamState(manager): Promise<SteamState | null>`: the row, plus the matches `ORDER BY share_code`, through `steamFromColumns`.
     - `writeSteamState(em, next, current)`: if `current` is null, insert row `{ id: 1, ...steamRowValues(next, null) }` and insert all matches. Otherwise update `{ id: 1 }` with `steamRowValues(next, current)` and apply the diff against `current.matches` (ADR-8): delete share codes that are gone, and upsert (`['shareCode']`) the new ones and those where `!util.isDeepStrictEqual(next.matches[c], current.matches[c])`.
     - `SteamStore.open` uses `readSteamState(db.ds.manager)` (null → `emptyState()`, `rowExists` false). `update()` calls `writeSteamState(t.em, next, this.rowExists ? this.state : null)` inside the same `db.tx`, after `also`.
     - Remove `encodeSteamRow`.
  4. `json-import.ts`: `state = checkSteamState({ ...emptyState(), ...steamJson })`. A `ShapeError` → `UnreadableFileError(steam.json, true)` (decision PQ-2 = a: abort the whole import, write nothing). Then `writeSteamState(t.em, state, null)`. Keep the secret-key check before it.
  5. Tests: add `insertSteam(db, state)` and `readSteamRow(db)` (columns plus match rows) to `test/helpers/rows.ts`. Then rewrite:
     - `steam.test.ts` ~270, ~285;
     - `valve.test.ts` ~88-241, ~952, ~1017. For "older"/"damaged" state cases, use a partial identity group or `gc_connected_at` without `refresh_token_enc`;
     - `bootstrap.test.ts` ~35, ~53, ~142;
     - `database.test.ts` TS-94 / TS-95;
     - `json-import.test.ts` (the `steam.state` checks at ~105-109 become: the secret columns decrypt, and no `steam_state` column holds the plaintext).

     Then add TS-16..TS-19 and the TS-7 Valve enums.
- Tests: TS-7 (valve enums), TS-16, TS-17, TS-18, TS-19, TS-20 (identity-name part), TS-21
- Verify: `cd backend && node --test --test-name-pattern="RDM-TS-(7|1[6-9])]" -r ts-node/register/transpile-only test/relational.test.ts`, then `node --test -r ts-node/register/transpile-only test/steam.test.ts test/valve.test.ts test/bootstrap.test.ts`, then `npm test`, `npm run build`. `grep -rn "steam_state_no_plaintext\|encodeSteamRow" backend/src | grep -v migrations` → no output.
- Done when: a status change of one Valve match updates exactly one `valve_matches` row (TS-17); `steam_state` has no `state` column and no plaintext secret column (TS-16, TS-19); all backend tests pass.
- [x] Done

### T-9: json_import slice: counts as columns  [S]
- Refs: FR-1, FR-12, FR-14, FR-15
- Depends on: T-8
- Files: `backend/src/db/entities.ts`, `backend/src/db/migrations/1766600000000-relational-phase1.ts`, `backend/src/db/json-import.ts`, `backend/test/json-import.test.ts`, `backend/test/relational.test.ts`
- Steps:
  1. `JsonImportRow`: remove `counts`. Add `demos`, `parsed`, `reviews`, `steam`, `settings` and `skipped` as `integer` NN with default 0.
  2. Migration step 4:
     - `addColumn` for the six columns as `integer NOT NULL DEFAULT 0`.
     - Read `counts`. Each of the six keys must be a non-negative integer; otherwise `shapeError('json_import', '1', key)`.
     - `update`, then `dropColumn('json_import', 'counts')`.
     - `down()`: drop the six columns.
  3. `json-import.ts`: `insert({ id: 1, importedAt: new Date(), ...counts })`.
  4. `json-import.test.ts`: the `imp.counts` assertions (~111) read the columns.
- Tests: TS-21 (counts part)
- Verify: `cd backend && node --test -r ts-node/register/transpile-only test/json-import.test.ts`, `npm test`, `npm run build`.
- Done when: `json_import` has no `jsonb` column and TS-71..TS-84 in `json-import.test.ts` pass.
- [x] Done

### T-10: Phase 1 acceptance tests  [M]
- Refs: FR-1, FR-3, FR-12, FR-14, spec AC "Phase 1"
- Depends on: T-9
- Files: `backend/test/relational.test.ts`
- Steps: add TS-22 (the whole old-format database migrated in one go and compared through the services) and TS-23 (`down()` of phase 1). Fix any gap they find in the migration (the earlier tasks only covered one table at a time).
- Tests: TS-22, TS-23
- Verify: `cd backend && node --test --test-name-pattern="RDM-TS-2[23]]" -r ts-node/register/transpile-only test/relational.test.ts`, `npm test`, `npm run build`.
- Done when: TS-22 and TS-23 pass; the only `jsonb` column in a migrated phase 1 schema is `parsed_matches.data`.
- [x] Done

### T-11: Phase 1 docs and live upgrade check  [S]
- Refs: FR-18, spec "Before upgrading", A-7, A-8
- Depends on: T-10
- Files: `CLAUDE.md`, `README.md`, `docs/relational-data-model/schema.md` (fixes only), `docs/relational-data-model/dev-log.md`
- Steps:
  1. `README.md`:
     - a new "Upgrading" subsection under "Database": take `pg_dump -Fc -f cs2coach-before-relational.dump "$DATABASE_URL"` before starting a new version, and restore with `pg_restore --clean -d "$DATABASE_URL" <file>`;
     - what to do if the start fails with "Could not convert the stored data: table …, row …, field …": open that row in psql, fix or delete it, start again;
     - the disk-size note (2–4x).
  2. `CLAUDE.md` "Storage":
     - the tables list (`demos` columns, `coach_reviews`/`coach_turns`/`coach_content_blocks`, `steam_state` columns plus `valve_matches`, `json_import` columns);
     - the codecs `demos/demo-codec.ts`, `coach/coach-store.ts` and `steam/steam-store.ts` (`readSteamState`/`writeSteamState`);
     - "TypeORM rules": X-2 retired, enums via `db/enums.ts`, migrations keep literal copies.
  3. Correct `schema.md` wherever the implementation deviates (it should not).
  4. Run TS-24 on a scratch database (the user runs `pg_dump`, see TS-24) and record the result in `dev-log.md`.
- Tests: TS-24
- Verify: `cd backend && npm test && npm run build`; `cd frontend && npm run build && npm run e2e`; TS-24 walked through.
- Delivery (PQ-4 = a): T-11 closes PR 1. After it, stop and hand back for the M1 PR; do not start T-12 (M2 is not approved yet).
- Done when: README has the `pg_dump` / restore / fix-a-row steps; CLAUDE.md lists the phase 1 tables; TS-24 is recorded in `dev-log.md`.
- [x] Done

### T-12: Complete `MatchData` in test fakes (pre-phase 2, current storage)  [S]
- Refs: FR-4, FR-8 (prepares the typed columns)
- Depends on: none in code (must be done before T-14). Delivery (PQ-4 = a): first task of PR 2, so it starts only after PR 1 (M1) is merged and M2 is approved.
- Files: `backend/test/demos.test.ts`, `backend/test/database.test.ts`, `backend/test/helpers/match-builders.ts`
- Steps:
  1. `demos.test.ts` `parsed()` (~208) returns `{ ...match([]), version: MATCH_DATA_VERSION, demoId, map: 'de_mirage', rankType: null, players: [] }`, using `match` from `./helpers/match-builders`. This keeps the one round `{ number: 1, scoreA: 1, scoreB: 0, ... }`, now complete.
  2. `database.test.ts` TS-94 `OneShotParser` returns `{ ...match([]), version: MATCH_DATA_VERSION, demoId: id, map: 'de_mirage', players: [{ steamId: ME, name: 'P\u0000', team: 'A' }] }`.
  3. Check TS-64 ("a MatchData of 5 MB") builds its bulk from complete `Shot`/`Sighting` objects (`shot()`/`sighting()` builders). Fix it if not.
  4. `test/fixtures/parse-children/valid.js` is only used by the runner test and never saved, so leave it.
- Tests: existing demos and database tests
- Verify: `cd backend && node --test -r ts-node/register/transpile-only test/demos.test.ts test/database.test.ts`, `npm test`.
- Done when: `grep -n "rounds: \[{ number: 1, scoreA" backend/test/*.ts` → no output; all tests pass.
- [x] Done

### T-13: MatchData row mapping (pure)  [M]
- Refs: FR-4, FR-5, ADR-4, D-2
- Depends on: T-2
- Files: `backend/src/db/match-store.ts` (new), `backend/test/relational.test.ts`
- Steps:
  1. In `match-store.ts`, define plain row interfaces with the camelCase property names the T-14 entities will use. Each child row has `demoId` and `ordinal`; `round_players` has `roundOrdinal` and `kill_snapshots` has `killOrdinal`. The columns are those of schema.md §4. Sightings map `start → startTick` and `end → endTick`.
  2. `matchToRows(d: MatchData): MatchRows`. `MatchRows` holds `parsed`, `players`, `rounds`, `roundPlayers`, `kills`, `killSnapshots`, `hurts`, `blinds`, `utility`, `sightings` and `shots`.
     - Ordinals are the array index.
     - `walkable` is flattened to `[x0, y0, x1, y1, ...]`.
     - `bounds` is split into `boundsMinX/MaxX/MinY/MaxY`.
     - `victimGrenades` is copied as an array.
  3. `rowsToMatch(r: MatchRows): MatchData` is the inverse.
     - It assumes rows sorted by key and groups children by parent ordinal in one pass each.
     - It builds every object with the key order of `backend/src/types.ts`: `MatchData` `version, demoId, map, rankType, tickRate, geometryId, players, rounds, kills, hurts, blinds, sightings, shots, utility, walkable, bounds`, `Round` with `players` between `bombSite` and `scoreA`, and `Kill` with `snapshot` last. Key order doesn't affect `deepStrictEqual`, but it keeps the JSON output byte-identical for TS-38.
     - `walkable` is re-paired, and an empty array gives `[]`.
     - `null` stays `null`.
  4. Export `chunkSize(columns: number) = Math.min(1000, Math.floor(60000 / columns))`.
- Tests: TS-25
- Verify: `cd backend && node --test --test-name-pattern="RDM-TS-25]" -r ts-node/register/transpile-only test/relational.test.ts`, `npm test`, `npm run build`.
- Done when: TS-25 passes; nothing imports `match-store.ts` yet.
- [x] Done

### T-14: Phase 2 switch: match tables, migration, saveMatch/loadMatch, DemosService and import  [L]
(L because the old `ParsedMatchRow.data` and the new tables can't exist together. The entity, the migration, the store, the service, the import and their tests must switch in one commit.)
- Refs: FR-1, FR-2, FR-4, FR-5, FR-8, FR-9, FR-14, FR-15, FR-17, ADR-2, ADR-3, ADR-4, D-2, D-4
- Depends on: T-1 (baseline recorded), T-11, T-12, T-13
- Files: `backend/src/db/match-entities.ts` (new), `backend/src/db/entities.ts`, `backend/src/db/migrations/1766700000000-relational-phase2.ts` (new), `backend/src/db/database.ts`, `backend/src/db/match-store.ts`, `backend/src/demos/demos.service.ts`, `backend/src/db/json-import.ts`, `backend/test/demos.test.ts`, `backend/test/database.test.ts`, `backend/test/json-import.test.ts`, `backend/test/relational.test.ts`
- Steps:
  1. `match-entities.ts`: move `ParsedMatchRow` here from `entities.ts` and rework it to the schema.md §4 columns.
     - `walkable` is `integer` with `array: true`, NN.
     - Remove `data`. Keep `version`, `rank_type`, `geometry_id` and `@UpdateDateColumn saved_at`.
     - Add `MatchPlayerRow` (`@Unique(['demoId', 'steamId'])`), `RoundRow`, `RoundPlayerRow`, `KillRow`, `KillSnapshotRow`, `HurtRow`, `BlindRow`, `UtilityEventRow`, `SightingRow` and `ShotRow`.
     - Composite PKs follow ADR-4. FKs use `@ManyToOne` with `onDelete: 'CASCADE'` to `ParsedMatchRow` (`demo_id` → `demo_id`), and to `RoundRow`/`KillRow` through `[demo_id, round_ordinal]` / `[demo_id, kill_ordinal]`.
     - Fractional columns are `double precision`. The enum columns are `side`, `team`, `hit_group` and `utility_type`; `side`/`team` are shared, with the same `enumName` on every table.
     - Text columns use `sanitizeText`, and `victim_grenades` uses `sanitizeTextArray`.
     - `ALL_ENTITIES` = the phase 1 list + `MATCH_ENTITIES`.
  2. Migration `RelationalPhase21766700000000` (`name = 'RelationalPhase21766700000000'`):
     - `dropTable('parsed_matches', true, true)`.
     - `createTable` `parsed_matches` and the ten child tables in parent-first order, with the PKs, the `UNIQUE (demo_id, steam_id)` (`TableUnique`, unnamed) and the FKs (`TableForeignKey`, unnamed). Enum columns use literal values and `enumName`. TypeORM skips creating an enum type that already exists.
     - `down()` drops the 11 tables children-first.
     - Never `dropColumn` an enum column of a shared type.
     - Register it after phase 1 in `newDataSource()`.
  3. `match-store.ts`:
     - `saveMatch(em, data)`: delete from `ParsedMatchRow` where `demoId` (the cascade removes the children). Insert the parent, then each child table in parent-first order in `chunkSize(columns)` chunks via `em.createQueryBuilder().insert().into(Entity).values(chunk).updateEntity(false).execute()`.
     - `loadMatch(manager, id): Promise<MatchData | null>`: inside `manager.transaction('REPEATABLE READ', ...)`, read the parent, then one `getRawMany()` per child table with explicit `alias.column AS "prop"` selects and `ORDER BY` the key. Return `rowsToMatch(...)`, or null when there is no parent.
     - `readParsedIndex(manager)`: `demo_id, version, rank_type, geometry_id` only.
  4. `demos.service.ts`:
     - `load()` uses `readParsedIndex(this.db.ds.manager)`.
     - `match()` uses `loadMatch(this.db.ds.manager, id)`. Keep the 404 "Parsed data missing" for null and the `toDbError(e, 'reading the parsed match')` mapping. Remove the jsonb shape check.
     - `saveResult()` calls `saveMatch(t.em, data)` in the same `db.tx`, after the demo upsert (FR-8).
  5. `json-import.ts`, for each `parsed/<id>.json` that reads as an object:
     - If `data.version !== MATCH_DATA_VERSION`: log `Skipped <rel>: stored by an older version, the demo is parsed again`, increment `counts.skipped` (decision PQ-1 = a: an old-version file counts as skipped, so `parsed + skipped` equals the parsed files found), and continue.
     - Otherwise `await t.em.transaction((sp) => saveMatch(sp, data))` (a savepoint). If it fails, log `Skipped <rel>: the file is damaged, the demo is parsed again`, increment `counts.skipped`, and go on.
  6. Tests:
     - `database.test.ts`: TS-4 (4 migrations; `TABLES` += the 10 child tables), TS-6 (count 4), TS-11 (the parsed part goes through `saveMatch`/`loadMatch`), TS-94 (the player name read via `loadMatch`), TS-195 (`geometry_id` still nullable text).
     - `demos.test.ts`: `ParsedMatchRow.insert/findOne` (~193, 292-293, 307, 321, 477-480) become `saveMatch`/`loadMatch`. TS-53 (~490-513) asserts that `loadMatch` is never called and `readParsedIndex` once (`t.mock.method(matchStore, ...)`). Seeds of "outdated" parsed rows use `saveMatch` with `version: 3` or a different `geometryId`.
     - `json-import.test.ts` TS-71 / TS-74 / TS-195 for the new outcome (TS-29).
     - Add TS-26, TS-27 and TS-28.
- Tests: TS-26, TS-27, TS-28, TS-29, TS-30, TS-20 (player-name part)
- Verify: `cd backend && node --test --test-name-pattern="RDM-TS-(2[6-9]|30)]" -r ts-node/register/transpile-only test/relational.test.ts`, then `node --test -r ts-node/register/transpile-only test/demos.test.ts test/database.test.ts test/json-import.test.ts`, then `npm test`, `npm run build`. `grep -rn "\.data\b" backend/src/demos/demos.service.ts` → no `row.data`. `grep -rn "\.query(" backend/src` → only the two X-1 lines in `database.ts`.
- Done when: a synthetic `MatchData` covering every field round-trips `deepStrictEqual` through the database (TS-26); `load()` reads no event rows (TS-28); all backend tests pass.
- [x] Done

### T-15: Missing `.dem` check and the phase 2 re-parse  [M]
- Refs: FR-13, spec edge cases "missing .dem", "error stays error", "coach review waiting for re-parse"
- Depends on: T-14
- Files: `backend/src/demos/demos.service.ts`, `backend/test/demos.test.ts`, `backend/test/relational.test.ts`
- Steps:
  1. In `parse()`, after setting `parsing`: `const file = path.join(DIRS.demos, \`${id}.dem\`)`. If `!fs.existsSync(file)`, set `m.status = 'error'`, `m.error = \`The demo file is missing (data/demos/${id}.dem). Upload it again.\``, `markDirty`, and return without calling `startParse`.
  2. Tests in `demos.test.ts` that seed `queued`/`parsing`/outdated rows without a file (for example "a restart parses interrupted and outdated demos only" ~361, TS-53, TS-54, TS-82, TS-129, TS-194) must now create `DIRS.demos/<id>.dem`. Add `touchDem(id)` to `test/helpers/rows.ts` and call it where the test expects a parse.
  3. Add TS-31 and TS-32.
- Tests: TS-31, TS-32
- Verify: `cd backend && node --test --test-name-pattern="RDM-TS-3[12]]" -r ts-node/register/transpile-only test/relational.test.ts`, then `node --test -r ts-node/register/transpile-only test/demos.test.ts`, then `npm test`, `npm run build`.
- Done when: TS-31 and TS-32 pass; `MATCH_DATA_VERSION` is still 4 (`grep -n "MATCH_DATA_VERSION = 4" backend/src/parser/constants.ts`).
- [x] Done

### T-16: Phase 2 integrity tests  [M]
- Refs: FR-1, FR-2, FR-3, FR-5, FR-8, FR-14, spec AC 1-3, 6, 7
- Depends on: T-15
- Files: `backend/test/relational.test.ts`
- Steps: add TS-33, TS-34, TS-35, TS-36 and TS-37. The catalogue checks use the query builder on `information_schema.columns`, `information_schema.table_constraints` and `pg_type`/`pg_enum` (`createQueryBuilder().select(...).from('information_schema.columns', 'c').where('c.table_schema = :s', { s: db.schema })`), with no `.query(...)`. Fix whatever they reveal.
- Tests: TS-33, TS-34, TS-35, TS-36, TS-37
- Verify: `cd backend && node --test --test-name-pattern="RDM-TS-3[3-7]]" -r ts-node/register/transpile-only test/relational.test.ts`, `npm test`, `npm run build`.
- Done when: all five pass, and TS-36 finds exactly one `jsonb` column (`coach_content_blocks.raw`).
- [x] Done

### T-17: FR-16 measurement, conditional X-5 fallback  [M]
- Refs: FR-16, FR-4, ADR-2, ADR-3, DQ-2 (= a)
- Depends on: T-16
- Decision PQ-3 = a: same demo source (`data/demos/`, read only) and output root (`$HOME/cs2-coach-perf/`) as T-1.
- Files: `docs/relational-data-model/dev-log.md`. Only if the save fails: `backend/src/db/match-store.ts`, `CLAUDE.md` (X-5 entry).
- Steps:
  1. Run the T-1 script unchanged with the same `PERF_DEMO` and `PERF_OUT="$HOME/cs2-coach-perf/after"`. Compare with the baseline: `diff -r "$HOME/cs2-coach-perf/before" "$HOME/cs2-coach-perf/after" -x timings.json` must print nothing. Record save, load and insights against the limits (save ≤ 2000 ms, load ≤ 500 ms, insights ≤ 2 × baseline) in `dev-log.md`.
  2. **Only if the save median is over 2000 ms**: in `match-store.ts`, replace the query-builder insert of `shots`, `sightings`, `kill_snapshots` and `hurts` with one statement per table and chunk.
     - The statement: `em.query('INSERT INTO "<table>" (<cols>) SELECT * FROM unnest($1::text[], $2::int[], ..., $n::hit_group[])', [arrays])`, marked `// X-5`.
     - Apply `sanitizeText`'s `clean` to the text arrays yourself, because transformers don't run on raw queries.
     - Keep it inside the same `t.em` (the `db.tx` transaction).
     - Re-run TS-26, TS-27, TS-33 and the perf script.
     - Add X-5 to CLAUDE.md "TypeORM rules" (file, reason, tables).
     - Do not adopt X-5 for any other reason.
  3. If the load or insights limit fails: profile `loadMatch`/`rowsToMatch` first (one query per table, assembly in JS). If it still misses, record the numbers and stop: report it as upstream feedback for the design. No new raw SQL is pre-approved for reads.
- Tests: TS-38
- Verify: the perf command (see TS-38) passes and prints the `PERF` line; the `diff -r` prints nothing; `cd backend && npm test && npm run build`.
- Done when: `dev-log.md` has before/after save, load and insights figures, each within its FR-16 limit (or an explicit escalation note); the output diff is empty; `grep -rn "X-5" backend/src` matches only if step 2 was needed.
- [x] Done

### T-18: Phase 2 docs and live upgrade walkthrough  [S]
- Refs: FR-18, spec "First start after phase 2", AC "schema.md exists", AC "CLAUDE.md and README.md"
- Depends on: T-17
- Files: `CLAUDE.md`, `README.md`, `docs/relational-data-model/schema.md` (status line and fixes only), `docs/relational-data-model/dev-log.md`
- Steps:
  1. `CLAUDE.md`:
     - The data flow becomes "`MatchData` in `parsed_matches` plus child tables (`db/match-store.ts`, `db/match-entities.ts`)".
     - The tables list.
     - The `MATCH_DATA_VERSION` paragraph: a re-parse is also triggered by a missing parsed row.
     - The missing-`.dem` error.
     - "TypeORM rules": recheck `updateEntity(false)`, savepoint nesting and the enum-type handling on a TypeORM upgrade; X-5 if T-17 adopted it.
     - The note that `docs/relational-data-model/schema.md` is the schema reference.
  2. `README.md`: what the first start after phase 2 looks like (every demo re-parsed once, Insights fills up gradually, a missing `.dem` ends as `error`); repeat the `pg_dump` step.
  3. Set the `schema.md` status to "Implemented".
  4. Walk through TS-39 and TS-40 and record them in `dev-log.md`.
- Tests: TS-39, TS-40
- Verify: `cd backend && npm test && npm run build`; `cd frontend && npm run build && npm run e2e`; TS-39/TS-40 recorded.
- Done when: every DoD item below is ticked.
- [ ] Done — implemented, manual check pending (TS-39, TS-40)

## Test scenarios

Shared fixtures for `relational.test.ts`:
- `ME = '76561198000000001'`.
- `META_FULL`: a `DemoMeta` with every field set: `teamA: []`, `teamB: [ME, '76561198000000002']`, `source: 'valve'`, `shareCode: 'CSGO-AAAAA-BBBBB-CCCCC-DDDDD-EEEEE'`, `playedAt: '2026-11-30T20:15:00.000Z'`, `rankType: 11`, `size: 2147483648`, `parseMs: 4210`, `rounds: 24`, `scoreA: 13`, `scoreB: 11`, `map: 'de_mirage'`, `status: 'ready'`.
- `META_MIN`: `{ id, fileName: 'x.dem', size: 10, uploadedAt: '2026-12-01T00:00:00.000Z', status: 'queued' }`.
- `REVIEW`: `steamId: ME`, `report: '## Summary\nok'`. `reportContent: [{type:'thinking', thinking:'t1', signature:'sig-A=='}, {type:'text', text:'## Summary\nok', citations:null}]`. `chat: [{role:'user', content:'why R7?'}, {role:'assistant', content:[{type:'redacted_thinking', data:'enc-B=='}, {type:'text', text:'because'}]}]`.
- `STEAM`:
  - `identity: { steamId: ME, name: 'Zoë 🙂', signedInAt: '2026-12-01T10:00:00.000Z' }`;
  - `gc: { refreshToken: 'rt-123', connectedAt: '2026-12-01T10:01:00.000Z', logonId: 4294967295 }`;
  - `fetch: { authCode: 'ABCD-EFGHJ-KLMN', latestShareCode: 'CSGO-…-1' }`;
  - `lastCheckAt: '2026-12-02T08:00:00.000Z'`, `lastError: null`, `listOwner: null`;
  - `matches`: `M1` has every field, with `rankTypes: [12, 11]`, `mode: 'competitive'`, `demoUrl` and `demoId`. `M2` is minimal (`shareCode`, `matchId: '3456789012345678901'`, `foundAt`, `status: 'pending'`). `M3` has `status: 'failed', error: 'timeout'`.
- `FULL_MATCH`: `aimMatch({}, 2)` from `helpers/match-builders.ts`, extended to cover every field:
  - `rankType: 12`, `geometryId: 'g-1'`;
  - 3 kills: one with `attacker: null, assister: null, attackerSide: null, attackerSpeed: null, attackerEquipValue: null, attackerHealth: null`, one with `victimGrenades: ['smokegrenade', 'flashbang']`, one with `victimFlashDuration: 1.2345678901234`. Each kill has 10 snapshots with negative `x/y/z` and `yaw: -179`;
  - rounds with `winnerSide: null, winnerTeam: null, bombPlantTick: 5000, bombSite: 'A'` on one round;
  - 9 hurts, one per `HitGroup`, one with `attacker: null`;
  - 2 blinds (`duration: 0.1 + 0.2`);
  - 5 utility events, one per `UtilityType`;
  - 4 shots (`pitch: -12.3, yaw: 179.9, ducked: true` on one);
  - 2 sightings (`pitch: 0.1, yaw: -0.3`);
  - `walkable: [[48, -96], [0, 0]]`, `bounds: { minX: 0, maxX: 48, minY: -96, maxY: 0 }`.

  No `-0` and no `undefined`-valued keys (design spec feedback 1).

### TS-1: Transformers  [unit]
- Covers: ADR-7, FR-6
- Given `isoTimestamp` and `bigintNumber`. When `isoTimestamp.from(isoTimestamp.to('2026-12-01T10:00:00.000Z'))` runs, Then it equals the input string, and `to(null)`/`from(null)` give `null`. When `bigintNumber.from('2147483648')` runs, Then it gives the number `2147483648`, and `from(null)` gives `null`. `sanitizeTextArray.to(['a\u0000'])` → `['a\uFFFD']`.

### TS-2: Demo codec round trip  [unit]
- Covers: FR-6
- Given `META_MIN` and `META_FULL`. When `fromDemoRow(toDemoRow(m))` runs, Then the result is `deepStrictEqual` to `m` (no extra keys on `META_MIN`, and `teamA: []` stays `[]`). `toDemoRow(META_MIN)` has all 17 keys, with `error === null` and `teamA === null`. Given `m = {...META_FULL}; delete m.error`, `toDemoRow(m).error === null`.

### TS-3: Demo meta validation  [unit]
- Covers: FR-12, DQ-1
- Given `checkDemoMeta('a1', {...META_MIN, id: 'a1', status: 'done'})`, Then it throws `ShapeError` with `field === 'status'`. With `size: '10'` → `field === 'size'`. With `foo: 1, bar: 2` added → `meta` equals `META_MIN` and `dropped` equals `['foo', 'bar']`.

### TS-4: DemoMeta through the database  [unit]
- Covers: FR-6, FR-11, FR-1
- Given an empty DB. When a `DemosService` subclass writes `META_FULL` (via `insertDemo`) and `META_MIN` with status `error` and `error: 'boom'`, and a fresh `DemosService.open(db)` loads them, Then `service.meta(id)` is `deepStrictEqual` to each stored meta, `size` is `2147483648` as a number, and `META_MIN` has no `teamA` key.

### TS-5: Phase 1 converts `demos`  [unit]
- Covers: FR-12, FR-14
- Given `oldSchema([Initial, Geometry], seed)` with three `demos` rows: `META_FULL` (id `aaaaaaaaaaaaaaa1`), `META_MIN` (id `bbbbbbbbbbbbbbb2`), and an `error` demo with `error: 'boom'` and the extra key `legacy: true`. When `dbForSchema(name)` opens it, Then `readDemo` gives each meta minus `legacy`, `console.warn` was called with a text containing `legacy` and not `true`, and `information_schema.columns` has no `demos.meta`.

### TS-6: Phase 1 fails on a damaged demo, data unchanged  [unit]
- Covers: DQ-1, spec "If a migration fails"
- Given an old schema with demo `cccccccccccccccc` whose `meta.status` is `'done'`. When `dbForSchema(name)` runs, Then it rejects with a `StartupError` whose message contains `table demos`, `row cccccccccccccccc` and `field status`, and not `done`. `readTable(name, 'demos')` still has the `meta` column with `status: 'done'`, and `schema_migrations` has 2 rows.

### TS-7: Out-of-enum values are rejected  [unit]
- Covers: FR-2
- Given a migrated DB. When inserting through the query builder (`values({ ..., status: 'bogus' as any })`) into each table:
  - `demos.status` = `'bogus'` (T-4);
  - `coach_turns.role` = `'system'`, `coach_content_blocks.type` = `'image'` (T-6);
  - `valve_matches.status` = `'gone'`, `valve_matches.mode` = `'casual'` (T-8);

  Then each insert rejects with SQLSTATE `22P02`. `pg_type` (query builder, `typtype = 'e'`, the app schema's namespace) lists every phase 1 enum name.

### TS-8: Coach block codec  [unit]
- Covers: FR-7, ADR-6
- Given the blocks `{type:'text', text:'a'}`, `{type:'text', text:'a', citations:null}`, `{type:'thinking', thinking:'t', signature:'s=='}` and `{type:'redacted_thinking', data:'d'}`. When encoded, Then `type` is the block type and `raw` is null. Given `{type:'server_tool_use', id:'srvtoolu_1', name:'web_search', input:{query:'cs2'}}`, `{type:'text', text:'a', citations:[{type:'char_location'}]}` and `{type:'thinking', thinking:'t', signature:'s', extra:1}`, Then `type === 'other'` and `raw` is the block. For all seven, `decodeBlock(encodeBlock(b))` is `deepStrictEqual` to `b`.

### TS-9: CoachState through the database, raw fallback  [unit]
- Covers: FR-6, FR-7, AC "content block of an unknown type"
- Given a demo row. When `writeReview(em, id, REVIEW)` and then `readReview` run, Then the result is `deepStrictEqual` to `REVIEW`, the signatures `sig-A==` and `enc-B==` match byte for byte, and `coach_content_blocks` has no row with `raw IS NOT NULL` for `id`. Given a review whose assistant chat content includes the `server_tool_use` block from TS-8, Then it reads back unchanged and exactly one block row has `raw` not null.

### TS-10: Chat appends only new turns, replay is unchanged  [unit]
- Covers: FR-6, design "Coach / digest impact"
- Given a faked stream client (as in `database.test.ts` TS-94) that records each `stream()` params and returns `REVIEW.reportContent`, then `[{type:'text', text:'answer 1'}]`, then `'answer 2'`. When `report()` and two `chat()` calls run, Then `coach_turns` ordinals are `[0,1,2,3,4]`, with kinds `report, chat, chat, chat, chat`, and the `created_at` of turn 0 is unchanged after the chats. The `messages` of the second chat are `deepStrictEqual` to `[REPORT_REQUEST user, {role:'assistant', content: REVIEW.reportContent}, user 'q1', assistant [answer 1], user 'q2']`.

### TS-11: An unreadable review is reported and never replaced  [unit]
- Covers: spec edge case "unreadable", FR-6
- Given review rows for demo `d` with turns `0, 1, 3` (a gap), or with no turn 0. When `coach.view('d')` runs, Then it rejects with `UnreadableRowError`. When `coach.report('d', ME, sink)` runs, Then `sink.error` gets the unreadable message, the stream is never started, and the rows are unchanged (`readTable` before and after are equal).

### TS-12: Concurrent chat saves don't lose a turn  [unit]
- Covers: design behavior change (spec "Coach")
- Given a stored `REVIEW` and a fake client whose `finalMessage()` waits for a shared gate. When two `chat()` calls start on the same demo and the gate opens, Then one ends with `done` and the other with `error('The answer could not be saved. The database is not reachable. Try again.')`. `coach_turns` has ordinals `0..4` (REVIEW's 2 chat turns plus 2 new ones), never 6.

### TS-13: Phase 1 converts `coach_states`  [unit]
- Covers: FR-12, FR-14, DQ-1
- Given an old schema with demo `aaaaaaaaaaaaaaa1` and `coach_states.state = REVIEW`. When opened, Then `readReview` is `deepStrictEqual` to `REVIEW` and the `coach_states` table no longer exists. Given instead `state.chat = 'x'`, Then the start rejects with a `StartupError` containing `table coach_states`, `row aaaaaaaaaaaaaaa1` and `field chat`, and `coach_states` still exists with the row.

### TS-14: Deleting a demo removes its review rows  [unit]
- Covers: FR-3
- Given a demo with `REVIEW` stored. When `service.remove(id)` and `whenWritten()` run, Then `coach_reviews`, `coach_turns` and `coach_content_blocks` have 0 rows with `demo_id = id`.

### TS-15: Steam mapping round trip (pure)  [unit]
- Covers: FR-6, FR-10
- Given `STEAM`. When `steamFromColumns({ ...steamRowValues(STEAM, null) } as SteamColumns, Object.values(STEAM.matches).map(valveMatchToColumns))` runs, Then the result is `deepStrictEqual` to `STEAM`. `rankTypes` stays `[12, 11]`, and `M2` has no `playedAt` key. `steamRowValues(STEAM, STEAM)` has no `refreshTokenEnc`/`authCodeEnc` key. `steamRowValues({...STEAM, gc: null}, STEAM).refreshTokenEnc === null`.

### TS-16: SteamState through the database, no plaintext  [unit]
- Covers: FR-6, FR-10, FR-11
- Given an empty DB. When `store.update(() => STEAM)` runs and then a fresh `SteamStore.open(db)` reads it back, Then `get()` is `deepStrictEqual` to `STEAM` (matches compared as a key set, read order `share_code`). No `steam_state` column value contains `rt-123` or `ABCD-EFGHJ-KLMN`, and `information_schema.columns` for `steam_state` has no column other than the listed schema.md §2 columns.

### TS-17: Valve match diff and memory-first  [unit]
- Covers: FR-10, FR-11, ADR-8, spec edge cases "account switch", "sign-out"
- Given `STEAM` stored. When `update((s) => { s.matches.M2.status = 'available'; })` runs, Then only `M2`'s `updated_at` changes. When `update((s) => { delete s.matches.M3; })` runs, Then `valve_matches` has `M1, M2`. When `update(signedOut)` runs, Then `M1` and `M2` stay, `list_owner = ME` and the identity columns are null. When `clear()` runs, Then `valve_matches` is empty. With `failWrites(t, db, 1)` an update rejects, and `get()` and the `valve_matches` rows are unchanged.

### TS-18: An unreadable Steam row  [unit]
- Covers: FR-10, spec edge case
- Given `steam_state` id 1 with `identity_steam_id = ME` and `identity_name` null, or with `gc_connected_at` set and `refresh_token_enc` null. When `SteamStore.open(db)` runs, Then it rejects with `UnreadableRowError` whose message contains `Steam state`.

### TS-19: Phase 1 converts `steam_state`  [unit]
- Covers: FR-12, FR-14, X-2 retired
- Given an old schema with `steam_state` id 1: `state` = `STEAM` without `gc.refreshToken` and `fetch.authCode`, and `refresh_token_enc`/`auth_code_enc` = `encryptSecret('rt-123', 'gc.refreshToken')` / `encryptSecret('ABCD-EFGHJ-KLMN', 'fetch.authCode')`. When opened, Then `SteamStore.open(db).get()` is `deepStrictEqual` to `STEAM`, `valve_matches` has 3 rows, and `steam_state` has no `state` column and no `steam_state_no_plaintext` check (`information_schema.table_constraints`). Given instead `matches.M1.status = 'lost'`, Then the start rejects with a message containing `table valve_matches`, `row M1` and `field status`.

### TS-20: NUL and lone surrogates are cleaned on every write path  [unit]
- Covers: spec edge case "U+0000", FR-1
- The existing `jsonb: NUL and lone surrogates are replaced on every write path [TS-94]` in `database.test.ts`, rewritten slice by slice. A demo file name `a\u0000b\uD800.dem` → `file_name` `a\uFFFDb\uFFFD.dem` (T-4). The chat message `hi\u0000` → `content_text` `hi\uFFFD` (T-6). The identity name `N\uD800` → `identity_name` `N\uFFFD`, and the import path the same (T-8). A player name `P\u0000` → `match_players.name` `P\uFFFD` (T-14). The settings name is unchanged.

### TS-21: JSON import into the new tables  [unit]
- Covers: FR-15, FR-12
- The existing `json-import.test.ts` tests TS-71..TS-84 pass after the slice rewrites. TS-71 then checks:
  - 3 demos via `readDemo` equal the fixture `index.json` entries;
  - 1 review via `readReview` equals `reports/aaaaaaaaaaaaaaa1.chat.json`;
  - the Steam state via `SteamStore.open` has the fixture's matches;
  - `json_import.demos = 3` and `reviews = 1`;
  - (from T-14: `parsed`/`skipped` as in TS-29).

  Added for PQ-2: an `index.json` entry with `status: 'done'` aborts the import with `UnreadableFileError` naming `index.json`, and no table has rows (like TS-73).

### TS-22: Whole old-format database upgraded in one start  [unit]
- Covers: FR-12, FR-14, AC "Phase 1"
- Given `oldSchema([Initial, Geometry])` seeded with: demos `META_FULL` (A), `META_MIN` (B) and an error demo (C); `parsed_matches` for A (`version: 4`, `data = {...FULL_MATCH, demoId: A}`); `coach_states` A = `REVIEW`; `steam_state` per TS-19; `settings` `{ id: 1, steam_id: ME, name: 'Me' }`; `json_import` with counts `{demos:3, parsed:1, reviews:1, steam:1, settings:1, skipped:0}`. When it is opened once, Then:
  - `DemosService.open(db).list()` has the 3 metas;
  - `coach.view(A)` equals `{ steamId: ME, report: REVIEW.report, chat: [{role:'user', text:'why R7?'}, {role:'assistant', text:'because'}] }`;
  - `readReview(A)` equals `REVIEW`;
  - `SteamStore.open(db).get()` equals `STEAM`;
  - `SettingsService.open(db)` has `ME`;
  - the `json_import` columns equal the counts;
  - the only `jsonb` column in the schema is `parsed_matches.data`;
  - `schema_migrations` has 3 rows.

### TS-23: Phase 1 `down()`  [unit]
- Covers: FR-14, A-7
- Given a freshly migrated schema. When `new MigrationExecutor(db.ds).undoLastMigration()` runs (after T-14: undo twice), Then it doesn't throw, `coach_reviews`, `coach_turns`, `coach_content_blocks` and `valve_matches` no longer exist, and `demos` has no `file_name` column.

### TS-24: Live phase 1 upgrade on a copy of your database  [manual-ui]
- Covers: FR-12, spec "First start after phase 1". This is manual because it needs your real data and a visual check that nothing changed.
- Steps for the user:
  1. Before any upgrade, on the **old** code: `pg_dump -Fc -f cs2coach-before-relational.dump "$DATABASE_URL"`.
  2. Create a scratch database: `createdb cs2coach_upgrade_check`, then `pg_restore -d cs2coach_upgrade_check cs2coach-before-relational.dump`.
  3. Start the phase 1 backend with `DATABASE_URL=<scratch url> npm run dev` (from the root) and open http://localhost:4310. Expect:
     - Library: the same demos, statuses and scores as before.
     - A match page with a review: the same report and chat.
     - Valve page: the same matches and statuses.
     - You are still signed in.
  4. Stop it. In psql on the scratch database, `\d demos` shows typed columns and no `meta`.

### TS-25: MatchData row mapping round trip (pure)  [unit]
- Covers: FR-4, FR-5
- Given `FULL_MATCH`, plus the variants `walkable: []`, `sightings: []`, `geometryId: null` and `rankType: null`. When `rowsToMatch(matchToRows(m))` runs, Then the result is `deepStrictEqual` to `m`, and `JSON.stringify` of both is identical (key order). `matchToRows(FULL_MATCH).parsed.walkable` equals `[48, -96, 0, 0]`, and `killSnapshots` has 30 rows with `killOrdinal` 0..2.

### TS-26: MatchData through the database  [unit]
- Covers: FR-4, FR-5, AC "round-trip test"
- Given a demo row. When `db.tx((t) => saveMatch(t.em, {...FULL_MATCH, demoId: id}))` and then `loadMatch(db.ds.manager, id)` run, Then the result is `deepStrictEqual` to the input. The same holds for the `walkable: []` / `sightings: []` / `geometryId: null` variant, where `parsed_matches` has a row with `geometry_id` null and `sightings` has 0 rows. Then `saveMatch` again with 1 kill fewer: `loadMatch` has 2 kills (the old rows were replaced).

### TS-27: Chunked inserts over the bind-parameter limit  [unit]
- Covers: spec edge case "very long matches"
- Given `FULL_MATCH` with 25,000 shots (`shot({ tick: i, shooter: ME, pitch: (i % 900) / 10 })`) and 12,000 sightings. When saved and loaded, Then `shots.length === 25000`, `shots[24999].tick === 24999`, and the whole value is `deepStrictEqual`.

### TS-28: Startup reads no event data  [unit]
- Covers: FR-9
- The rewritten `demos: startup re-queues without loading data [TS-53]`. Given 2 ready demos with saved matches. When `t.mock.method(matchStore, 'loadMatch')` and `t.mock.method(matchStore, 'readParsedIndex')` are set and `DemosService.open(db)` runs, Then `loadMatch` has 0 calls and `readParsedIndex` 1.

### TS-29: Import of `parsed/*.json` through the match writer  [unit]
- Covers: FR-15, PQ-1
- Given a copy of `test/fixtures/legacy-data` where `parsed/aaaaaaaaaaaaaaa1.json` is replaced with `{...FULL_MATCH, version: MATCH_DATA_VERSION, demoId: 'aaaaaaaaaaaaaaa1'}` and `parsed/bbbbbbbbbbbbbbb2.json` stays at `version: 2`. When the start imports it, Then `loadMatch(A)` is `deepStrictEqual` to the file, there is no parsed row for B, `json_import.parsed = 1` and `skipped = 1`, and the log contains `Skipped parsed/bbbbbbbbbbbbbbb2.json: stored by an older version`. A `DemosService.open` (fake parser) re-queues B and not A. Given instead A's file without `shots` (version 4), Then A is skipped as damaged inside its savepoint, the demos and review are still imported, and `skipped = 2`.

### TS-30: Entities and migrations agree  [unit]
- Covers: FR-1, FR-17
- The existing `database: migration v1 creates the schema once [TS-4]`. After both phases, the executed migrations newest first are `RelationalPhase21766700000000, RelationalPhase11766600000000, ParsedGeometryId1766500000000, InitialSchema1766400000000`. Every table in `TABLES` exists, and `createSchemaBuilder().log().upQueries` is `[]`.

### TS-31: A missing `.dem` ends as error without a parse  [unit]
- Covers: FR-13, spec edge case
- Given a `queued` demo row `dddddddddddddddd` and no file in `DIRS.demos`. When a `FakeParserService.open(db)` runs and the queue settles, Then `meta.status === 'error'`, `meta.error === 'The demo file is missing (data/demos/dddddddddddddddd.dem). Upload it again.'`, `runs.length === 0`, and the stored row says the same after `whenWritten()`.

### TS-32: Phase 2 upgrade re-queues and re-parses; reviews survive  [unit]
- Covers: FR-13, FR-14, spec "First start after phase 2", AC "Phase 2"
- Given `oldSchema([Initial, Geometry, RelationalPhase1])` seeded through table-name inserts with these demos:
  - A `ready`, with `DIRS.demos/A.dem` present;
  - B `ready`, with no file;
  - C `error`;

  plus `parsed_matches` rows (old `data` jsonb) for A and B and a review for A (`coach_reviews`/`coach_turns`/`coach_content_blocks` rows equal to `REVIEW`). When `dbForSchema(name)` opens it and a `FakeParserService.open(db)` runs, Then:
  - `parsed_matches` has no `data` column and 0 rows;
  - A and B are `queued`, C stays `error`;
  - `service.match(A)` rejects with `NotFoundException('Demo is queued')`;
  - after A's fake parse resolves with `FULL_MATCH`, A is `ready` and `match(A)` equals it;
  - B is `error` with the missing-file message;
  - `readReview(A)` equals `REVIEW`;
  - `MATCH_DATA_VERSION === 4`.

### TS-33: A save that fails midway leaves no rows  [unit]
- Covers: FR-8, AC "failed parsed-match save" (design spec feedback 2)
- Given a fake parser whose result is `FULL_MATCH` with the last hurt's `hitgroup: 'elbow' as any`. When the demo is parsed and settles, Then `meta.status === 'error'`, `meta.error` starts with `Could not save the parsed match: Database error (22P02)`, and every match table (`parsed_matches` and its 10 children) has 0 rows with `demo_id = id`. The stored demo row is `error`.

### TS-34: A save while the database is down leaves no rows  [unit]
- Covers: FR-8
- The existing `demos: saving the parse result fails, and an upload again retries [TS-59]`, extended. With `failWrites(t, db)` during the save, the demo ends `error` and the 11 match tables have 0 rows for the id. After `release()` and an upload again, it is `ready` and `loadMatch` equals the data.

### TS-35: Deleting a demo leaves zero rows anywhere  [unit]
- Covers: FR-3, AC "zero rows"
- Given demo A with `FULL_MATCH` saved and `REVIEW` stored. When `service.remove(A)` and `whenWritten()` run, Then for every table in the app schema that has a `demo_id` column (listed from `information_schema.columns`; it must include the 11 match tables and the 3 coach tables) the count with `demo_id = A` is 0, and `demos` has no row A.

### TS-36: Schema catalogue  [unit]
- Covers: FR-1, FR-2, FR-5, AC 1-3
- Given a fully migrated schema. Then:
  - `information_schema.columns` with `data_type IN ('json','jsonb')` returns exactly `[coach_content_blocks.raw]`;
  - no column has `data_type = 'real'`;
  - `parsed_matches.walkable` has `udt_name = '_int4'` and `is_nullable = 'NO'`;
  - every base table in the schema except `schema_migrations` has a `PRIMARY KEY` constraint;
  - every child table of schema.md §3–4 has a `FOREIGN KEY` whose `delete_rule` (`information_schema.referential_constraints`) is `CASCADE`;
  - `pg_type` has all 11 enum names;
  - inserting `hurts.hitgroup = 'elbow'`, `utility_events.type = 'flashbang'` or `match_players.team = 'C'` rejects with `22P02`.

### TS-37: Phase 2 `down()`  [unit]
- Covers: FR-14
- Given a fully migrated schema. When `undoLastMigration()` runs once, Then the 10 child tables and `parsed_matches` are gone and `demos` still has its rows.

### TS-38: FR-16 timings, real-demo round trip and unchanged outputs  [unit, opt-in perf]
- Covers: FR-16, FR-4, spec success "every API response is the same"
- Given `PERF_DEMO` (the demo in `data/demos/` with the most rounds, ≥ 30 if available, read only) and `PERF_OUT`. When `cd backend && PERF_DEMO="$(cd .. && pwd)/data/demos" PERF_OUT="$HOME/cs2-coach-perf/after" node --test -r ts-node/register/transpile-only test/perf/storage-perf.test.ts` runs, Then:
  - the round-trip assertion passes;
  - `timings.json` has `saveMsMedian ≤ 2000`, `loadMsMedian ≤ 500` and `insightsMsMedian ≤ 2 ×` the baseline value in `dev-log.md`;
  - `diff -r "$HOME/cs2-coach-perf/before" "$HOME/cs2-coach-perf/after" -x timings.json` prints nothing.

### TS-39: Live phase 2 upgrade walkthrough  [manual-ui]
- Covers: FR-13, spec "First start after phase 2". This is manual because it needs your real demos, takes minutes of re-parsing, and checks the library view.
- See "Manual end-to-end walkthrough" steps 5–10.

### TS-40: schema.md example queries  [manual-ui (psql, no browser)]
- Covers: FR-18. This is manual because running them from a test would need a new raw SQL exception.
- On the scratch database after TS-39, run each of the 8 queries of `schema.md` in psql with `\set demo '''<an id>'''` and `\set me '''<your SteamID64>'''`. Each runs without error. Query 6 (`raw IS NOT NULL`) returns 0 rows. Query 7 returns 0 rows once the re-parse has finished. Query 1 lists your kills in round order.

## Verification
### Per task
Each task's "Verify" line.

### Full feature
```
cd backend && npm test
cd backend && npm run build
cd backend && PERF_DEMO="$(cd .. && pwd)/data/demos" PERF_OUT="$HOME/cs2-coach-perf/after" node --test -r ts-node/register/transpile-only test/perf/storage-perf.test.ts
diff -r "$HOME/cs2-coach-perf/before" "$HOME/cs2-coach-perf/after" -x timings.json
cd frontend && npm run build
cd frontend && npm run e2e
grep -rn "\.query(" backend/src          # only the X-1 lines in db/database.ts (+ X-5 in db/match-store.ts if adopted)
grep -rn "type: 'jsonb'" backend/src --include=*.ts | grep -v migrations   # only coach_content_blocks.raw
```

### Manual end-to-end walkthrough
Use a scratch database, never your real one, until step 10.
1. On the current (pre-feature) code, run `pg_dump -Fc -f cs2coach-before-relational.dump "$DATABASE_URL"` → a dump file exists.
2. `createdb cs2coach_upgrade_check && pg_restore -d cs2coach_upgrade_check cs2coach-before-relational.dump` → no errors.
3. Check out the finished branch. In `backend/.env`, temporarily set `DATABASE_URL` to the scratch database. Run `npm run dev` from the repo root → the backend log shows no "Could not convert" error and the server listens on 3100.
4. Open http://localhost:4310 → you are still signed in, and the Library lists the same demos as before.
5. Watch the Library → the previously ready demos show `queued`/`parsing` and turn `ready` one at a time. A demo whose `.dem` you deleted by hand shows `error` "The demo file is missing (data/demos/<id>.dem). Upload it again."
6. While a demo is still queued, open it → the page shows the not-ready state ("Demo is queued"), not a crash.
7. After the queue finishes, open a match → the Deaths tab shows the same deaths and tags, the Aim tab the same six stats, and the coach panel the same report and chat as before the upgrade.
8. Send one chat message (needs `ANTHROPIC_API_KEY`) → an answer streams and is still there after a page reload.
9. Open Insights → the same totals as before (compare with a screenshot from step 1's version), and Valve → the same matches and statuses.
10. Stop the backend, run TS-40 in psql, then restore `DATABASE_URL` in `backend/.env`. Upgrading the real database is the user's decision, after their own `pg_dump`.

## Traceability
| FR | Tasks | Tests |
|---|---|---|
| FR-1 keys, types, FKs | T-4, T-6, T-8, T-9, T-14, T-16 | TS-4, TS-20, TS-30, TS-36 |
| FR-2 enums | T-2, T-4, T-6, T-8, T-14, T-16 | TS-7, TS-33, TS-36 |
| FR-3 cascade delete | T-6, T-14, T-16 | TS-14, TS-35 |
| FR-4 MatchData round trip | T-12, T-13, T-14, T-17 | TS-25, TS-26, TS-27, TS-38 |
| FR-5 MatchData layout | T-13, T-14 | TS-25, TS-26, TS-36 |
| FR-6 other round trips | T-3, T-4, T-5, T-6, T-7, T-8 | TS-1, TS-2, TS-4, TS-8, TS-9, TS-10, TS-15, TS-16 |
| FR-7 coach blocks + raw | T-5, T-6 | TS-8, TS-9 |
| FR-8 one-tx save, no partial rows | T-14, T-16 | TS-33, TS-34 |
| FR-9 startup reads no events | T-14 | TS-28 |
| FR-10 Steam tx + encryption | T-7, T-8 | TS-15, TS-16, TS-17, TS-18 |
| FR-11 memory-first, single writer | T-4, T-8 | TS-4, TS-17 |
| FR-12 phase 1 conversion | T-3, T-4, T-6, T-8, T-9, T-10, T-11 | TS-3, TS-5, TS-6, TS-13, TS-19, TS-21, TS-22, TS-24 |
| FR-13 phase 2 re-parse | T-14, T-15, T-18 | TS-31, TS-32, TS-39 |
| FR-14 drop jsonb, down() | T-4, T-6, T-8, T-9, T-10, T-14, T-16 | TS-5, TS-13, TS-19, TS-22, TS-23, TS-32, TS-37 |
| FR-15 JSON import | T-4, T-6, T-8, T-9, T-14 | TS-21, TS-29 |
| FR-16 performance | T-1, T-17 | TS-38 |
| FR-17 TypeORM only, X-n | T-2, T-14, T-17 | TS-30, "Full feature" grep |
| FR-18 schema.md | T-11, T-18 | TS-40 |

## Definition of Done
- [ ] Every task's "Done when" is met. TS-1..TS-38 pass, and TS-24, TS-39 and TS-40 are walked through and recorded in `dev-log.md`.
- [x] `backend: npm test` and `npm run build` pass after M1 and after M2. `frontend: npm run build` passes with no new warnings, and `npm run e2e` passes.
- [x] `backend/src/types.ts` and `frontend/src/app/types.ts` are unchanged (`git diff --stat main -- backend/src/types.ts frontend/src/app/types.ts` is empty).
- [ ] `MATCH_DATA_VERSION` is still 4. Existing demos are re-parsed after phase 2 because their parsed row is missing, and each ends `ready` or `error` (TS-32, TS-39).
- [x] No new files under `data/`. `DemosService.remove` leaves zero rows referencing the id in any table (TS-35).
- [x] After both phases, exactly one `jsonb` column exists (`coach_content_blocks.raw`). Every table has a PK and explicit types, the FKs cascade, and the 11 enum types exist (TS-36).
- [x] The round-trip tests for `MatchData`, `DemoMeta`, `SteamState` and `CoachState` pass (TS-2, TS-4, TS-9, TS-15, TS-16, TS-25, TS-26). An unknown block round-trips through `raw`, and today's block types leave `raw` null (TS-8, TS-9).
- [x] A failed parsed-match save leaves no event rows and marks the demo `error` (TS-33, TS-34).
- [x] The phase 1 conversion keeps the demos, reviews, Valve matches, settings and sign-in (TS-22, TS-24). A damaged row fails the start with table, row and field, and changes nothing (TS-6, TS-13, TS-19).
- [x] `json-import.ts` imports the old `data/` folder into the new tables (TS-21, TS-29).
- [x] The FR-16 timings, before and after, are in `dev-log.md`, within limits, and the output diff is empty (TS-38). X-5 exists only if the save measurement required it.
- [x] The only raw SQL in `backend/src` is X-1 (plus X-5 if adopted). X-2 is retired.
- [x] `schema.md` documents every table, column and enum and has the 8 example queries. `CLAUDE.md` (storage, tables, TypeORM rules, re-parse trigger, missing `.dem`) and `README.md` (Upgrading with `pg_dump`/restore, fixing a row that fails conversion, re-parse after phase 2, disk size) are updated.
- [ ] Every spec acceptance criterion is checked.

## Risks during implementation
- **An unfinished migration reaches the real database.** Mitigation: the first convention rule; live checks only on a restored scratch copy (TS-24, TS-39).
- **TypeORM's `changeColumn` on an enum column does more than `SET NOT NULL`** (it may rename or recreate the type). Mitigation: pass a clone that differs only in `isNullable`. TS-30 (`upQueries` `[]`) and TS-5 catch a mismatch. Fallback: add `status` as NOT NULL with a temporary `DEFAULT 'queued'` before the update, then drop the default.
- **The schema builder reports a diff for composite FKs or shared enums** (TS-30 fails although the tables look right). Mitigation: leave FK and unique names unnamed on both sides so the default naming strategy matches, use the same `enumName` everywhere, and compare `log().upQueries` to see which side differs.
- **A `StartupError` thrown inside a migration is wrapped by `MigrationExecutor`.** TS-6 asserts `instanceof StartupError`. If it is wrapped, unwrap it in `migrate.ts` (`e.cause` or a rethrow) and keep the message free of values.
- **A parser value outside a column's domain** (a non-integer where an `integer` column is planned). Mitigation: TS-38 runs a real demo through the round trip before docs are written. If one appears, change that column to `double precision` in both the entity and the phase 2 migration (still unreleased), and update `schema.md`.
- **The save time misses 2 s.** Mitigation: the DQ-2 path in T-17 (X-5, four tables, one file). **The load or Insights time misses its limit.** Mitigation: profile `rowsToMatch` first; otherwise escalate (no pre-approved fallback).
- **Test rewrite volume (about 220 direct `.meta`/`.state`/`.data` uses).** Mitigation: the `test/helpers/rows.ts` helpers, plus `grep -n "DemoRow\|SteamStateRow\|CoachStateRow\|ParsedMatchRow" backend/test/*.ts` at the end of each slice.
- **The missing-`.dem` check turns seeded test demos into `error`.** Mitigation: T-15 step 2 (`touchDem`).
- **`readReview` without a snapshot sees a turn before its blocks.** Mitigation: the `REPEATABLE READ` transaction in T-6.

## Upstream feedback
1. Several test fakes produce an incomplete `MatchData`: `demos.test.ts` `parsed()` with `rounds: [{ number: 1, scoreA: 1, scoreB: 0 }]` and `players: []`, and `database.test.ts` TS-94 `OneShotParser`. With typed NOT NULL columns, `saveMatch` would reject them and the demos would become `error`. The design doesn't mention this. T-12 fixes them first.
2. `test/fixtures/legacy-data/parsed/*.json` are `version: 2`. Under design spec feedback 5 they are skipped, so the current import tests' "2 parsed matches" expectation changes and FR-15 needs a version-4 file to be tested at all (TS-29). The committed `test/fixtures/api-baseline/` was captured on version 2 data and is stale. This plan uses the T-1/T-17 output dumps for the "same API responses" check instead.
3. The design's missing-`.dem` check in `parse()` affects existing tests that seed `queued` or outdated demos without a file. T-15 covers it.
4. The design doesn't say how `json-import.ts` treats an `index.json` entry, a `chat.json` or a `steam.json` that is valid JSON but has the wrong shape. Today they are inserted as-is, which typed columns can't do. This plan aborts the import with `UnreadableFileError`, like the existing damaged-file case (PQ-2 = a, confirmed by the user).
5. `readReview` reads three tables. The design gives `loadMatch` a `REPEATABLE READ` snapshot but not `readReview`. This plan adds one, because a concurrent `appendTurns` could otherwise show a turn without its blocks.

## Planning questions
All answered on 2026-12-29. Open questions: none.

Decisions:
- PQ-1 = a: an older-version `parsed/*.json` counts in `json_import.skipped` and is logged (T-14 step, TS-29).
- PQ-2 = a: a wrong-shape `index.json` entry, `reports/*.chat.json` or `steam.json` aborts the import with `UnreadableFileError` naming the file, and nothing is written (T-4 step 4, T-6 step 5, T-8 step 4).
- PQ-3 = a: the FR-16 measurement reads from `data/demos/` (read only) and writes to `$HOME/cs2-coach-perf/` (T-1, T-17).
- PQ-4 = a: two PRs, M1 = PR 1 and M2 = PR 2. Only M1 is approved for implementation now (Milestones, T-11, T-12).

Original questions, kept for reference:

PQ-1 [answered: a] During the JSON import, should a `parsed/*.json` from an older `version` (skipped and re-parsed, design spec feedback 5) count in `json_import.skipped`? (options: a) yes, counted in `skipped` and logged / b) not counted anywhere. Recommended: a, because it matches how a damaged parsed file is counted today and keeps `parsed + skipped` equal to the number of parsed files found.)

PQ-2 [answered: a] What should the JSON import do when an old `index.json` entry, a `reports/*.chat.json` or `steam.json` is valid JSON but has the wrong shape (for example an unknown demo status)? (options: a) abort the import with the existing `UnreadableFileError` naming the file, change nothing, and let the user fix the file / b) skip that entry, log it, count it in `skipped`. Recommended: a, because it matches DQ-1 for the migration and today's handling of damaged store files, and nothing is lost silently.)

PQ-3 [answered: a] The FR-16 measurement (T-1, T-17) reads one of your demos from `data/demos/` (read only, nothing written there) and writes its output dumps to `$HOME/cs2-coach-perf/`, outside the repo, because they contain player names. Is that acceptable? (options: a) yes / b) you provide a copied `.dem` path and an output folder. Recommended: a, because a 30-round real demo is required and nothing in `data/` changes.)

PQ-4 [answered: a] Should M1 (phase 1) be merged and released as its own PR before M2 starts? (options: a) yes, two PRs / b) one PR for both phases. Recommended: a, because A-9 allows it and a problem in the phase 1 conversion can then be fixed before the whole library is re-parsed.)
