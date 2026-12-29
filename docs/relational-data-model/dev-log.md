# Relational data model — Dev log

## FR-16 baseline

Measured on 2026-12-29 with the code before this feature (`main` at e873fc6), against `TEST_DATABASE_URL`.

- Source demo: `data/demos/b613b969282fd665.dem` (de_anubis, **24 rounds**, map geometry `685fae82a5d01cc9`). It is the longest of the 5 demos there; none has 30 rounds, which FR-16 names.
- Counts: 24 rounds, 175 kills, 1750 snapshots, 812 hurts, 3352 shots, 623 sightings.
- Demo id used for the load timing and the dumps: `ids[0]` of the script (SHA-1 of the content `perf-0`).

| Figure | Baseline | Limit after phase 2 (FR-16) |
|---|---|---|
| Save, median of 20 (max) | 47 ms (69 ms) | 2000 ms |
| Load on an LRU miss, median of 5 | 10 ms | 500 ms |
| Insights over 20 demos, median of 3 | 267 ms | 534 ms (2 x baseline) |

A second run gave save 46 ms, load 10 ms and insights 318 ms, so insights varies by about 20% between runs.

Dumps: `$HOME/cs2-coach-perf/before/` (`timings.json`, `deaths.json`, `aim.json`, `insights.json`). They contain player names, so they stay outside the repo. T-17 must use the same demo.

## T-1: FR-16 baseline and output snapshot on the current code — DONE
Date: 2026-12-29
Changed: `backend/test/perf/storage-perf.test.ts` (new), `docs/relational-data-model/dev-log.md` (new), `docs/relational-data-model/plan.md` (T-1 checkbox)
Tests added: `FR-16: save, load and insights timings and output snapshot [RDM-TS-38]` → TS-38 (baseline run)
Verification:
- `PERF_DEMO="$(cd .. && pwd)/data/demos" PERF_OUT="$HOME/cs2-coach-perf/before" node --test -r ts-node/register/transpile-only test/perf/storage-perf.test.ts` → pass (`PERF save_ms=47 load_ms=10 insights_ms=267 rounds=24`)
- Second run into a temporary folder under `$HOME/cs2-coach-perf/` (removed afterwards), `diff -r ... -x timings.json` → no differences
- File list, sizes and modification times of `data/` before and after the first run → identical
- `npx tsc --noEmit` on the perf file → pass
- `cd backend && npm test` → pass (356 tests, 0 fail; the perf file is not picked up)
- `cd backend && npm run build` → pass
Done when: 4 JSON files in `before/` → met; baseline figures and round count in this log → met; `npm test` passes → met
Deviations: minor: the dumps are written with sorted object keys (array order kept), so that the `diff -r` of T-17 doesn't fail only because phase 2 rebuilds objects in another key order. A demo of the folder that fails to parse is skipped with a message (none did).
Manual checks pending: none
Suggested commit: "test: add FR-16 storage baseline and output snapshot"

## T-2: Enums, transformers, phase 1 migration skeleton, old-schema test helper — DONE
Date: 2026-12-29
Changed: `backend/src/db/enums.ts` (new), `backend/src/db/entities.ts`, `backend/src/db/migrations/1766600000000-relational-phase1.ts` (new), `backend/src/db/database.ts`, `backend/test/helpers/old-schema.ts` (new), `backend/test/database.test.ts`, `backend/test/relational.test.ts` (new), `docs/relational-data-model/plan.md` (T-2 checkbox)
Tests added: `relational: the column transformers round-trip and keep null [RDM-TS-1]` → TS-1. Updated TS-4 and TS-6 to 3 migrations.
Verification:
- `node --test --test-name-pattern="RDM-TS-1]|TS-4]|TS-6]" -r ts-node/register/transpile-only test/relational.test.ts test/database.test.ts` → pass (3 tests, 0 fail)
- `cd backend && npm test` → pass (357 tests, 0 fail)
- `cd backend && npm run build` → pass (exit 0)
- Temporary smoke test of `oldSchema`/`readTable` (seed an old schema, open it with the app, rows unchanged, 2 then 3 migrations) → pass, file removed afterwards
- Temporary edit of `SIDE` and `TEAM` in `enums.ts` → `tsc` fails on both lines; restored
Done when: TS-1 passes → met; TS-4 shows 3 executed migrations and `upQueries` `[]` → met; `npm run build` clean → met
Deviations:
- minor: `coach_role`, `coach_turn_kind` and `coach_block_type` have no type-level union check, because no exported domain union exists (`ChatTurn` is private to `coach.service.ts`, which T-2 doesn't list). T-5 adds the coach types; T-5 or T-6 can add the three checks to `EnumChecks`.
- minor: `readTable` returns the rows sorted by their JSON text, so that "data unchanged" comparisons don't depend on the order PostgreSQL returns.
Notes for later tasks: `shapeError` and `warnDropped` are module functions in the phase 1 migration, not yet called. `oldSchema` seeds through `insert().into('<table>')` and needs the old migration classes passed in.
Manual checks pending: none
Suggested commit: "feat: add enum values, column transformers and phase 1 migration skeleton"

## T-3: Demo codec (pure) — DONE
Date: 2026-12-29
Changed: `backend/src/demos/demo-codec.ts` (new), `backend/src/db/errors.ts`, `backend/test/relational.test.ts`, `docs/relational-data-model/plan.md` (T-3 checkbox)
Tests added: `relational: a DemoMeta round-trips through the row codec [RDM-TS-2]` → TS-2; `relational: a damaged DemoMeta names the field, unknown keys are listed [RDM-TS-3]` → TS-3
Verification:
- `cd backend && node --test --test-name-pattern="RDM-TS-[23]]" -r ts-node/register/transpile-only test/relational.test.ts` → pass (2 tests, 0 fail)
- `cd backend && npm test` → pass (359 tests, 0 fail)
- `cd backend && npm run build` → pass (exit 0)
Done when: TS-2 and TS-3 pass → met; nothing uses the codec yet → met (only `test/relational.test.ts` imports it)
Deviations: none
Notes for later tasks: `checkDemoMeta` throws `ShapeError('meta')` when the value is not an object (or is an array). An optional key that is present with `null` is an error. `ME`, `META_FULL` and `META_MIN` are constants in `test/relational.test.ts`. `META_FULL` also has `error: 'old error'`, because the scenario sets every field.
Manual checks pending: none
Suggested commit: "feat: add DemoMeta row codec and shape validation"

## T-4: Demos slice: typed `demos` table, migration step 1, DemosService and import switch — DONE
Date: 2026-12-29
Changed: `backend/src/db/entities.ts`, `backend/src/db/migrations/1766600000000-relational-phase1.ts`, `backend/src/demos/demos.service.ts`, `backend/src/db/json-import.ts`, `backend/test/helpers/rows.ts` (new), `backend/test/demos.test.ts`, `backend/test/database.test.ts`, `backend/test/coach.test.ts`, `backend/test/json-import.test.ts`, `backend/test/relational.test.ts`, `docs/relational-data-model/plan.md` (T-4 checkbox)
Tests added: `[RDM-TS-4]`, `[RDM-TS-5]`, `[RDM-TS-6]`, `[RDM-TS-7]` (demo_status, demo_source) in `relational.test.ts`; `import: an index entry with a wrong value aborts and changes nothing [RDM-TS-21]` (PQ-2) in `json-import.test.ts`; TS-71 now compares the 3 demos with the fixture `index.json`; TS-94 checks `file_name` (TS-20 file-name part)
Verification:
- `node --test --test-name-pattern="RDM-TS-[4-7]]" -r ts-node/register/transpile-only test/relational.test.ts` → pass (4 tests, 0 fail)
- `node --test -r ts-node/register/transpile-only test/demos.test.ts test/json-import.test.ts test/database.test.ts` → pass (82 tests, 0 fail)
- `cd backend && npm test` → pass (364 tests, 0 fail)
- `cd backend && npm run build` → pass
- `grep -n "meta" backend/src/db/entities.ts` → no match
- Temporary test of `undoLastMigration()` (`demos` is left with `id`, `updated_at`) → pass, file removed
Done when: `demos` has no `meta` column → met (TS-5); a bad stored demo fails the start naming `demos`, the id and the field, old row unchanged → met (TS-6); all backend tests pass → met
Deviations:
- minor: the migration can't use `runner.manager.createQueryBuilder()` with a table name, as the plan and design say. TypeORM matches the name `'demos'` to the registered `DemoRow` entity and then expects entity property names (`EntityPropertyNotFoundError: Property "file_name" was not found in "DemoRow"`). The migration has a helper `tableQuery(runner)`: a query builder of an entity-less, never initialized `DataSource` on the migration's runner (same transaction, no raw SQL).
- minor: the frozen converter throws `shapeError` itself instead of throwing `ShapeError` and catching it.
Notes for later tasks: **T-6, T-8, T-9 and T-14 must use `tableQuery(runner)`** for every data statement in a migration, on new tables too. `down()` drops the added columns only (`meta` is not restored). TS-7 lists only the two demo enums in `pg_type`; extend it with each slice. `insertDemo`/`readDemo` are in `test/helpers/rows.ts`. `runner.getTable` makes pg print a `client.query()` deprecation warning once (parallel queries inside TypeORM, not app code).
Manual checks pending: none
Suggested commit: "feat: store demos in typed columns"

## T-5: Coach store, pure part: types and block codec — DONE
Date: 2026-12-29
Changed: `backend/src/coach/coach-store.ts` (new), `backend/src/coach/coach.service.ts`, `backend/test/relational.test.ts`, `docs/relational-data-model/plan.md` (T-5 checkbox)
Tests added: `relational: the block codec is lossless and keeps only unknown shapes in raw [RDM-TS-8]` → TS-8
Verification:
- `cd backend && node --test --test-name-pattern="RDM-TS-8]" -r ts-node/register/transpile-only test/relational.test.ts` → pass (1 test, 0 fail)
- `node --test -r ts-node/register/transpile-only test/coach.test.ts` → pass (9 tests, 0 fail)
- `cd backend && npm test` → pass (365 tests, 0 fail)
- `cd backend && npm run build` → pass (exit 0). The first run failed (`Object.hasOwn` is not in the tsconfig `lib`); fixed in `coach-store.ts`, then everything above was rerun.
- Temporary smoke test of `checkCoachState` (valid value returned as is, field paths for 8 bad values) → pass, file removed afterwards
Done when: TS-8 passes → met; coach tests unchanged by this task and passing → met
Deviations: none
Notes for T-6: `decodeBlock` does not validate its columns (a `text` row with null `text` decodes to `{type:'text', text:null}`), so "a block fails to decode" in `readReview` needs that check. `checkCoachState` throws `ShapeError('state')` for a non-object. It requires a string `type` on `reportContent` blocks only; chat blocks need only be objects, as the plan says. The three coach enum checks in `EnumChecks` (see T-2) are still open; `BlockColumns.type` and `ChatTurn.role` now exist for them.
Manual checks pending: none
Suggested commit: "feat: add coach block codec and review shape validation"

## T-6: Coach slice: review, turn and block tables, migration step 3, CoachService switch — DONE
Date: 2026-12-29
Changed: `backend/src/db/entities.ts`, `backend/src/db/migrations/1766600000000-relational-phase1.ts`, `backend/src/coach/coach-store.ts`, `backend/src/coach/coach.service.ts`, `backend/src/db/json-import.ts`, `backend/test/coach.test.ts`, `backend/test/database.test.ts`, `backend/test/demos.test.ts`, `backend/test/json-import.test.ts`, `backend/test/relational.test.ts`, `docs/relational-data-model/plan.md` (T-6 checkbox)
Tests added: `[RDM-TS-9]` to `[RDM-TS-14]` in `relational.test.ts`; `[RDM-TS-7]` extended with the coach enums; `import: a chat file with a wrong value aborts and changes nothing [RDM-TS-21]` in `json-import.test.ts`; TS-71 compares the review with the fixture chat file; TS-94 checks `content_text` (TS-20 chat part)
Verification (the session ended during the first run of the second command; it was rerun):
- `node --test --test-name-pattern="RDM-TS-(7|9|1[0-4])]" -r ts-node/register/transpile-only test/relational.test.ts` → pass (7 tests, 0 fail)
- `node --test -r ts-node/register/transpile-only test/coach.test.ts test/database.test.ts test/json-import.test.ts` → pass (45 tests, 0 fail)
- `cd backend && npm test` → pass (372 tests, 0 fail)
- `cd backend && npm run build` → pass (exit 0)
- `grep -rn "CoachStateRow\|coach_states" src --include=*.ts | grep -v migrations` → no output
Done when: `coach_states` is gone after migrating → met (TS-13); a chat answer adds exactly two turn rows and leaves turn 0 → met (TS-10); today's blocks have `raw` null and an unknown block round-trips through `raw` → met (TS-9)
Deviations:
- minor: `readReview` reads with repository `findOneBy`/`find` inside the `REPEATABLE READ` transaction instead of explicit query builders.
- minor: `readReview` also rejects a turn 0 that has `content_text`.
- minor: the migration logs the names of dropped unknown keys of `state` and of chat turns (design, migration item 5), and keeps `coach_states.updated_at` as `coach_reviews.updated_at`.
- minor: the three coach enum checks in `EnumChecks` are still open (`db/enums.ts` is not in this task's files).
Notes for later tasks: **a multi-row insert through `tableQuery(runner)` must name the columns** (`.into(table, Object.keys(rows[0]))`). Without them TypeORM writes no column list and the values go in by table position. T-8 (`valve_matches`) is affected.
Open issue (not fixed, needs a decision): `appendTurns` inserts at `chat.length + 1` without checking that the review it read is still there. If the report is regenerated while a chat answer streams (for example from a second tab) and the old review had chat turns, the save leaves a gap and the review is then "damaged": it can't be shown or regenerated. Reproduced with a temporary test (`writeReview` without chat, then `appendTurns` at ordinal 3), file removed. Before this task the chat save overwrote the new report with the old one instead. Recommended fix: `appendTurns` throws when turn `firstOrdinal - 1` doesn't exist, so the answer ends with the "could not be saved" error.
Manual checks pending: none
Suggested commit: "feat: store coach reviews in review, turn and block tables"

## T-6 follow-up: chat save for a regenerated review — DONE
Date: 2026-12-29
Closes the open issue of the T-6 entry. The user approved the recommended fix, so this is not a plan deviation.
Changed: `backend/src/coach/coach-store.ts`, `backend/test/relational.test.ts`
Change: `appendTurns` with `firstOrdinal > 0` first reads turn `firstOrdinal - 1` in the caller's transaction and throws if it is gone. The read uses `FOR SHARE` (`pessimistic_read`), so a regeneration can't commit between the check and the insert. The user sees the existing "The answer could not be saved" message.
Tests added: `relational: a chat answer for a regenerated review is not saved [RDM-TS-12]`
Verification:
- new test before the fix → fail (the answer ended with `done`)
- `node --test --test-name-pattern="RDM-TS-(9|1[0-4])]" -r ts-node/register/transpile-only test/relational.test.ts` → pass (7 tests, 0 fail)
- `cd backend && npm test` → pass (373 tests, 0 fail)
- `cd backend && npm run build` → pass (exit 0)
Not covered (accepted by the user): an old review with no chat turns. There the chat answer for the old report is appended to the regenerated one, with no gap.
Deviations: none
Manual checks pending: none
Suggested commit: "fix: don't save a chat answer into a regenerated coach review"

## T-7: Steam mapping, pure part — DONE
Date: 2026-12-29
Changed: `backend/src/steam/steam-store.ts`, `backend/test/relational.test.ts`, `docs/relational-data-model/plan.md` (T-7 checkbox)
Tests added: `relational: a SteamState round-trips through the column mapping [RDM-TS-15]` → TS-15
Verification:
- `cd backend && node --test --test-name-pattern="RDM-TS-15]" -r ts-node/register/transpile-only test/relational.test.ts` → pass (1 test, 0 fail)
- `cd backend && npm run build` → pass (exit 0)
- `cd backend && npm test` → third run pass (374 tests, 0 fail). Runs 1 and 2 had 373 pass, 1 fail: `bootstrap ... server is unreachable [TS-89]`, a timing limit (`r.ms < 12000`; the second run took 12008 ms, the first 15909 ms). `test/bootstrap.test.ts` alone → pass (10720 ms).
- Temporary smoke test of `checkSteamState` (dropped keys, null `gameType`, 6 field paths) and of partial groups in `steamFromColumns` → pass, file removed afterwards
Done when: TS-15 passes → met; Steam behavior unchanged → met (`SteamStore.open`/`update` still use the `state` column, `encodeSteamRow` takes its secret columns from `steamRowValues`, Steam and Valve tests pass unchanged)
Deviations:
- minor: `checkSteamState` treats a `null` optional match field as absent. The GC decoder returns `null` for a protobuf field that was not sent (`globaloffensive/lib/proto-decode.js`), so `readGame` can store `gameType: null`. Rejecting it could fail a real upgrade.
- minor: `steamFromColumns` ignores a `refresh_token_enc` without `gc_connected_at`, as `SteamStore.open` does today. The plan asks only for the other direction.
Notes for T-8: the frozen copy of `checkSteamState` in the migration must also accept `null` optional match fields. The `ShapeError` field of a match is one path, `matches.<shareCode>.<field>`, so the migration has to split it (or throw `shapeError('valve_matches', shareCode, field)` itself, as step 1 does). `checkSteamState` accepts an absent `gc.refreshToken` and `fetch.authCode` and returns a new object without unknown keys. `valve_matches.steam_state_id` and both `updated_at` columns are not in `SteamColumns`/`ValveMatchColumns`. The `STEAM` constant is in `test/relational.test.ts`.
Flaky test: TS-89 is close to its 12 s limit when the whole suite runs in parallel on this machine.
Manual checks pending: none
Suggested commit: "feat: add Steam state column mapping and shape validation"

## T-8: Steam slice: typed `steam_state`, `valve_matches`, migration step 2, SteamStore switch, X-2 retired — DONE
Date: 2026-12-29
Changed: `backend/src/db/entities.ts`, `backend/src/db/migrations/1766600000000-relational-phase1.ts`, `backend/src/steam/steam-store.ts`, `backend/src/db/json-import.ts`, `backend/test/steam.test.ts`, `backend/test/valve.test.ts`, `backend/test/bootstrap.test.ts`, `backend/test/database.test.ts`, `backend/test/json-import.test.ts`, `backend/test/helpers/rows.ts`, `backend/test/relational.test.ts`, `docs/relational-data-model/plan.md` (T-8 checkbox)
Tests added: `[RDM-TS-16]`, `[RDM-TS-17]`, `[RDM-TS-18]`, two `[RDM-TS-19]` (the second: sparse state, null optional field, dropped key names) in `relational.test.ts`; `[RDM-TS-7]` extended with the Valve enums; `import: a Steam file with a wrong value aborts and changes nothing [RDM-TS-21]` in `json-import.test.ts`; TS-71 compares the fixture's matches through `SteamStore.open`; TS-94 checks `identity_name` (TS-20 identity part)
Verification:
- `node --test --test-name-pattern="RDM-TS-(7|1[6-9])]" -r ts-node/register/transpile-only test/relational.test.ts` → pass (6 tests, 0 fail)
- `node --test -r ts-node/register/transpile-only test/steam.test.ts test/valve.test.ts test/bootstrap.test.ts` → pass (181 tests, 0 fail). An earlier run had 1 fail: TS-89, the known timing limit (13071 ms > 12000).
- `cd backend && npm test` → pass (379 tests, 0 fail)
- `cd backend && npm run build` → pass
- `grep -rn "steam_state_no_plaintext\|encodeSteamRow" backend/src | grep -v migrations` → no output
- Temporary test of `undoLastMigration()` (`valve_matches` gone, the added `steam_state` columns gone) → pass, file removed
Done when: a status change of one match updates exactly one `valve_matches` row → met (TS-17); no `state` column and no plaintext secret column → met (TS-16, TS-19); all backend tests pass → met
Deviations:
- minor: `valve.test.ts` TS-23 ("the CHECK constraint blocks plaintext") is removed, because the constraint it tests is retired by this task (X-2). TS-16 checks that the table has only the schema.md columns and no plaintext.
- minor: in `valve.test.ts`, timestamps without milliseconds now have `.000Z` (they read back that way) and `connectedAt: 'x'` in stored states is a real date. The "older state without `listOwner`" cases set `list_owner` to null. TS-29's "`state` is not an object" case is now a partial identity group.
- minor: `writeSteamState` checks keys with `hasOwnProperty` (`Object.hasOwn` is not in the tsconfig `lib`).
Notes for later tasks: `readSteamState`/`writeSteamState` are exported by `steam-store.ts`; `insertSteam`/`readSteamRow` are in `test/helpers/rows.ts`. `SteamStore.update()` now writes only the matches that differ from the committed state, so a change made to the object from `get()` outside `update()` is no longer persisted by the next write. Timestamps are normalised to `toISOString()` form on the way through the database. The phase 1 `down()` does not restore `state` or its CHECK (as planned: not a data rollback).
Manual checks pending: none
Suggested commit: "feat: store Steam state and Valve matches in typed tables"

## T-9: json_import slice: counts as columns — DONE
Date: 2026-12-29
Changed: `backend/src/db/entities.ts`, `backend/src/db/migrations/1766600000000-relational-phase1.ts`, `backend/src/db/json-import.ts`, `backend/test/json-import.test.ts`, `backend/test/relational.test.ts`, `docs/relational-data-model/plan.md` (T-9 checkbox)
Tests added: `relational: phase 1 converts the import counts to columns [RDM-TS-21]` → TS-21 (counts part: conversion, and a bad count names `json_import`, row 1 and the field, old row unchanged). The `counts` assertions in `json-import.test.ts` now read the columns.
Verification:
- `cd backend && node --test -r ts-node/register/transpile-only test/json-import.test.ts` → pass (17 tests, 0 fail)
- `node --test --test-name-pattern="RDM-TS-21]" -r ts-node/register/transpile-only test/relational.test.ts` → pass (1 test, 0 fail)
- `cd backend && npm run build` → pass (exit 0)
- `cd backend && npm test` → run 1: 379 pass, 1 fail (TS-81, see below); run 2: 380 pass, 0 fail
Done when: `json_import` has no `jsonb` column → met (entities and migration agree, TS-4 of database.test passes); TS-71..TS-84 pass → met
Deviations:
- minor: the migration logs the names of unknown keys in `counts`, as the other steps do, and reports a `counts` that is not an object as field `counts`.
Flaky test (predates this feature, not fixed): TS-81 (concurrent starts) sometimes fails with `23505` (1 of 15 single runs). `runStartup` in `db/database.ts` calls `createSchema` before the advisory lock, and two concurrent `CREATE SCHEMA IF NOT EXISTS` can collide on `pg_namespace_nspname_index` (99 failures in 100 forced races in a temporary test, file removed). It can only happen when `DATABASE_SCHEMA` is not `public` and does not exist yet. Possible fix: take the lock first (X-1 works before the schema exists).
Manual checks pending: none
Suggested commit: "feat: store JSON import counts in columns"

## T-10: Phase 1 acceptance tests — DONE
Date: 2026-12-29
Changed: `backend/test/relational.test.ts`, `docs/relational-data-model/plan.md` (T-10 checkbox)
Tests added: `relational: a whole old-format database is upgraded in one start [RDM-TS-22]` → TS-22; `relational: phase 1 down() removes what phase 1 added [RDM-TS-23]` → TS-23
Verification:
- `cd backend && node --test --test-name-pattern="RDM-TS-2[23]]" -r ts-node/register/transpile-only test/relational.test.ts` → pass (2 tests, 0 fail)
- `cd backend && npm test` → pass (382 tests, 0 fail)
- `cd backend && npm run build` → pass
Done when: TS-22 and TS-23 pass → met; "the only `jsonb` column is `parsed_matches.data`" → not met as written, see Deviations. No `meta`, `state` or `counts` column is left (spec, "Phase 1" criterion) → met
Deviations:
- The plan's wording (T-10 "Done when" and the TS-22 bullet) is wrong: a migrated phase 1 schema has two `jsonb` columns, `parsed_matches.data` and `coach_content_blocks.raw`. The second is required by spec D-3, the design and T-5/T-6. TS-22 asserts exactly these two. The plan text is not edited.
- minor: the seeded `parsed_matches` row has no `geometry_id`, because there is no mesh in the test data folder and any id would queue demo A for a new parse.
- minor: the queued demo of TS-22 is queued again by the start (normal behavior), so the test accepts `queued` or `parsing` for it and keeps the parse from finishing.
Notes for later tasks: `FULL_MATCH` (plan, shared fixtures) is now in `test/relational.test.ts`, for T-13 and later. The tests found no gap in the migration.
Manual checks pending: none
Suggested commit: "test: cover the whole phase 1 upgrade and its down()"

## T-11: Phase 1 docs and live upgrade check — DONE (manual pending)
Date: 2026-12-29
Changed: `README.md`, `CLAUDE.md`, `docs/relational-data-model/schema.md` (one sentence), `docs/relational-data-model/dev-log.md`, `docs/relational-data-model/plan.md` (T-11 checkbox)
Tests added: none (TS-24 is manual)
Docs:
- README: new "Upgrading" subsection (dump before the new version is started, PowerShell commands with a Git Bash note, Docker variant, restore, disk size, fixing a row that fails conversion). The "Lost `STEAM_SECRET_KEY`" steps still named the removed `state` column; they now set `refresh_token_enc`, `auth_code_enc`, `gc_connected_at` and `gc_logon_id` to NULL.
- CLAUDE.md: phase 1 tables, codecs, X-2 retired, enums via `db/enums.ts`, frozen migrations.
- schema.md: no deviation from the implementation; only clarified that `raw` is the only `jsonb` column after phase 2.
Verification:
- `cd backend && npm test` → pass (382 tests, 0 fail)
- `cd backend && npm run build` → pass
- `cd frontend && npm run build` → pass, no warnings
- `cd frontend && npm run e2e` → run 1: 90 pass, 1 fail (`auth.spec.ts` TS-41 "a 401 brings the wall back without a reload"); that test alone: failed again; run 2 of the whole suite: 91 pass. `frontend/` has no change in this feature, so the test is flaky independently of it. Not fixed.
- `cd frontend && npm run e2e:typecheck` → pass
- The `node -e` line of the README reads an env file correctly from PowerShell, and an existing `DATABASE_URL` variable wins over the file (both checked with a dummy file). `pg_dump`, `pg_restore`, `dropdb` and the psql queries were not run.
Done when: README has the dump / restore / fix-a-row steps → met; CLAUDE.md lists the phase 1 tables → met; TS-24 recorded here → met as pending (not walked through)
Deviations:
- The plan asks for restore with `pg_restore --clean -d "$DATABASE_URL" <file>`. Over an upgraded database that does not work: `--clean` drops only objects in the dump, so the new tables with foreign keys on `demos` and `steam_state` block the drops. The README restores into a recreated empty database instead. This follows from how `pg_restore` works; it was not run.
- The plan's and design's wording "the only `jsonb` column after phase 1 is `parsed_matches.data`" (T-10 "Done when", TS-22) is wrong: `coach_content_blocks.raw` is also `jsonb` (spec D-3).
Manual checks pending: TS-24, on a scratch database (PowerShell, repo root). The normal app must be stopped, and your real database must not have been started with the new code.
1. `$url = node -e "process.loadEnvFile('backend/.env'); process.stdout.write(process.env.DATABASE_URL)"`, then `pg_dump -Fc -f "$HOME/cs2coach-before-relational.dump" "$url"`.
2. `createdb -h 127.0.0.1 -U postgres cs2coach_upgrade_check`, then `pg_restore -h 127.0.0.1 -U postgres -d cs2coach_upgrade_check "$HOME/cs2coach-before-relational.dump"`.
3. Use a copy of `data/`, so that nothing you click touches the real files: `Copy-Item -Recurse data "$HOME/cs2coach-check-data"`.
4. In the same window: `$env:DATABASE_URL = '<url of cs2coach_upgrade_check>'; $env:DATA_DIR = "$HOME/cs2coach-check-data"; npm run dev`. Variables set in the shell win over `backend/.env`.
5. Open http://localhost:4310. Expect: the Library has the same demos, statuses and scores; a match page with a review shows the same report and chat; the Valve page has the same matches and statuses; you are still signed in.
6. Stop it (Ctrl+C). `psql -h 127.0.0.1 -U postgres -d cs2coach_upgrade_check -c "\d demos"` shows typed columns and no `meta`.
7. `Remove-Item Env:DATABASE_URL, Env:DATA_DIR`, or close the window. Afterwards drop the scratch database and delete the data copy.
Suggested commit: "docs: describe the phase 1 tables and how to upgrade and restore"

## M1 exit check (final pass for phase 1) — COMPLETE (pending manual check TS-24)
Date: 2026-12-29
- T-1..T-10 are ticked; T-11 is implemented with TS-24 pending. `npm test`, both builds and the e2e typecheck pass; e2e: see the T-11 entry.
- TS-1..TS-19 and TS-21..TS-23 have tagged tests that pass; TS-20 is covered by assertions in `database.test.ts` TS-94. TS-38 has its baseline run only.
- `grep "\.query(" backend/src` → only the two X-1 lines in `db/database.ts`.
- `type: 'jsonb'` outside migrations → `parsed_matches.data` (until phase 2) and `coach_content_blocks.raw`.
- `git diff --stat main -- backend/src/types.ts frontend/src/app/types.ts` → empty. `MATCH_DATA_VERSION` is 4.
- Definition of Done in `plan.md`: no item ticked, because each one also covers phase 2 (M2, not approved) or needs TS-24.
- Not started: T-12 and later (M2).

## Code review (2026-12-29, round 1)

Files reviewed: `CLAUDE.md`, `README.md`, `backend/src/coach/{coach.service,coach-store}.ts`, `backend/src/db/{database,entities,errors,enums,json-import}.ts`, `backend/src/db/migrations/1766600000000-relational-phase1.ts`, `backend/src/demos/{demos.service,demo-codec}.ts`, `backend/src/steam/steam-store.ts`, `backend/test/{bootstrap,coach,database,demos,json-import,steam,valve,relational}.test.ts`, `backend/test/helpers/{old-schema,rows}.ts`, `backend/test/perf/storage-perf.test.ts`
Findings: 0 high, 1 medium, 5 low
- [medium] duplicate code: value checks and the absent/null row mapping are written twice (`backend/src/demos/demo-codec.ts:27`, `backend/src/steam/steam-store.ts:170`)
- [low] best practice: a changed or conflicting review is reported as "database is not reachable" (`backend/src/coach/coach.service.ts:162`)
- [low] best practice: `appendTurns` locks the turn but not the review, so a regeneration can deadlock with it (`backend/src/coach/coach-store.ts:200`)
- [low] readability: the JSON import throws away the failing field and the dropped key names, in three copied try/catch blocks (`backend/src/db/json-import.ts:124`)
- [low] readability: the `checkSteamState` comment still says it validates stored rows (`backend/src/steam/steam-store.ts:234`)
- [low] duplicate code: repeated setup in the new tests (`backend/test/relational.test.ts:205`)
Verdict: clear to commit

## M1 review fixes (code review round 1) — DONE
Date: 2026-12-29
The user approved these fixes, so they are not plan deviations.
Changed: `backend/src/db/checks.ts` (new), `backend/src/demos/demo-codec.ts`, `backend/src/steam/steam-store.ts`, `backend/src/coach/coach-store.ts`, `backend/src/coach/coach.service.ts`, `backend/src/db/json-import.ts`, `backend/src/db/database.ts`, `backend/test/relational.test.ts`
Fixed:
- [medium] duplicate code: the value checks, `isObject` and the absent/null row mapping are now in `db/checks.ts`. The migration keeps its frozen copies.
- [low] a changed review (`ReviewChangedError`) or a unique violation (23505, concurrent chat saves or report generations) now says "The answer could not be saved. The review changed, reload and try again." Other failures keep the "database is not reachable" text.
- [low] possible deadlock: `appendTurns` locks the review row (`FOR SHARE`) before it reads the previous turn, and throws if the review is gone. The lock on the turn row is no longer needed and was removed.
- TS-81 flaky test (approved separately): `runStartup` takes the advisory lock before it creates the schema.
Accepted, not fixed: JSON import diagnostics (failing field and dropped key names are lost), the stale `checkSteamState` comment, the repeated setup in `relational.test.ts`.
Tests added: none. The two `[RDM-TS-12]` tests now expect the new message.
Verification:
- `cd backend && npm test` → pass (382 tests, 0 fail)
- `cd backend && npm run build` → pass (exit 0)
- "import: concurrent starts import once (TS-81)" run 20 times → 20 pass
- Temporary test (append during a regeneration in both orders, two concurrent reports) → pass, file removed
Seen, not changed: tests that run the phase 1 migration print a `pg` deprecation warning ("client is already executing a query"), raised inside TypeORM's `getTable`.
Manual checks pending: TS-24 (unchanged, see T-11)
Suggested commit: "fix: share value checks, report review conflicts, lock the review before appending"

## Code review (2026-12-29, round 2)

Files reviewed: `backend/src/db/checks.ts`, `backend/src/demos/demo-codec.ts`, `backend/src/steam/steam-store.ts`, `backend/src/coach/{coach-store,coach.service}.ts`, `backend/src/db/{json-import,database}.ts`, `backend/test/relational.test.ts` (fix pass only)
Findings: none
Verdict: clear to commit

## T-11: TS-24 live upgrade check — DONE (user-reported)
Date: 2026-12-29
Changed: `docs/relational-data-model/dev-log.md`, `docs/relational-data-model/plan.md` (T-11 checkbox), `docs/relational-data-model/test-report.md`
Tests added: none
Verification (run by the user, not by an agent; no command output was seen):
- TS-24, live phase 1 upgrade on a scratch copy of their database → passed (reported for steps 1–5 of the T-11 list)
- `npm run dev` afterwards → the user reports that everything works
Not reported separately: the `\d demos` check (step 6) and the cleanup (step 7). The typed `demos` columns are also covered by TS-5 and the QA upgrade copy in `test-report.md`.
Done when: TS-24 recorded → met. T-11 is ticked and M1 (T-1..T-11) has no manual check pending. M2 (T-12 and later) is not approved and not started.
Deviations: none
Manual checks pending: none
Suggested commit: "docs: record the TS-24 live upgrade result"
