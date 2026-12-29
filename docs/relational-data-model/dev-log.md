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

## T-12: Complete `MatchData` in test fakes (pre-phase 2, current storage) — DONE
Date: 2026-12-29
M1 is merged (PR #3) and the user approved M2. Branch: `feature/relational-data-model-phase2`.
Changed: `backend/test/demos.test.ts`, `backend/test/database.test.ts`
Tests added: none. `parsed()` in `demos.test.ts` and `OneShotParser` in `database.test.ts` (TS-94) now build on `match([])`. TS-64 now builds its bulk from 25000 `shot()` and 25000 `sighting()` objects (it used incomplete `kills`).
Verification:
- `cd backend && node --test -r ts-node/register/transpile-only test/demos.test.ts test/database.test.ts` → pass (67 tests, 0 fail; TS-64 took 858 ms)
- `cd backend && npm test` → pass (382 tests, 0 fail)
- `cd backend && npm run build` → pass (exit 0)
- `grep -n "rounds: \[{ number: 1, scoreA" backend/test/*.ts` → no output
Done when: grep has no output → met; all tests pass → met.
Deviations: none. `helpers/match-builders.ts` is listed in Files but needed no change.
Manual checks pending: none
Suggested commit: "test: build complete MatchData in storage test fakes"

## T-13: MatchData row mapping (pure) — DONE
Date: 2026-12-29
Changed: `backend/src/db/match-store.ts` (new), `backend/test/relational.test.ts`
Tests added: `relational: a MatchData round-trips through the row mapping [RDM-TS-25]` → TS-25
Exports for T-14: `matchToRows`, `rowsToMatch`, `chunkSize`, `MatchRows` and the row interfaces `ParsedColumns`, `MatchPlayerColumns`, `RoundColumns`, `RoundPlayerColumns`, `KillColumns`, `KillSnapshotColumns`, `HurtColumns`, `BlindColumns`, `UtilityColumns`, `SightingColumns`, `ShotColumns` (`savedAt` is not part of `ParsedColumns`).
Verification:
- `cd backend && node --test --test-name-pattern="RDM-TS-25]" -r ts-node/register/transpile-only test/relational.test.ts` → pass (1 test)
- `cd backend && npm test` → pass (383 tests, 0 fail), five times in a row after the final edit. One earlier run had one failed assertion (`expected: true, actual: false`); at that moment `relational.test.ts` was unchanged from HEAD and nothing imported `match-store.ts`. The test name was not captured and it did not recur.
- `cd backend && npm run build` → pass (exit 0)
- `prettier --config frontend/.prettierrc` on the two files → no difference (the backend has no config of its own, so pass `--config`)
- `grep -rn "match-store" backend/src` → no output
Done when: TS-25 passes → met; nothing in `backend/src` imports `match-store.ts` → met (only its test does).
Deviations: minor: the match builders create keys in another order than `types.ts` (for example `rankType` before `demoId`), and TS-25 compares `JSON.stringify`, so `FULL_MATCH` in `relational.test.ts` is now reordered by a test helper `inTypeOrder` (same values; TS-22 still passes). `PlayerSnapshot` is built in the parser's order (`x`, `y`, `z` between `health` and `yaw`).
Manual checks pending: none
Suggested commit: "feat(db): map MatchData to and from parsed-match rows"

## T-14: Phase 2 switch: match tables, migration, saveMatch/loadMatch, DemosService and import — DONE
Date: 2026-12-29
Changed: `backend/src/db/match-entities.ts` (new), `backend/src/db/migrations/1766700000000-relational-phase2.ts` (new), `backend/src/db/match-store.ts`, `backend/src/db/entities.ts`, `backend/src/db/database.ts`, `backend/src/db/json-import.ts`, `backend/src/demos/demos.service.ts`, `backend/test/{database,demos,json-import,relational}.test.ts`
Tests added: `[RDM-TS-26]`, `[RDM-TS-27]`, `[RDM-TS-29]` in `relational.test.ts`; TS-28 is the rewritten `[TS-53] [RDM-TS-28]` in `demos.test.ts`; TS-30 is the existing database TS-4; the TS-20 player-name part is in database TS-94.
Verification:
- `node --test --test-name-pattern="RDM-TS-(2[6-9]|30)]" ... test/relational.test.ts` → pass (3 tests)
- `node --test ... test/demos.test.ts test/database.test.ts test/json-import.test.ts test/relational.test.ts` → pass (112 tests, 0 fail)
- `cd backend && npm test` → pass (386 tests, 0 fail); no intermittent failure in these runs
- `cd backend && npm run build` → pass (exit 0)
- `grep -rn "\.data\b" backend/src/demos/demos.service.ts` → no output; `grep -rn "\.query(" backend/src` → only the two X-1 lines in `database.ts`
- The backend was not started and the migration ran only in test schemas.
Done when: `MatchData` round-trips through the database (TS-26) → met; `load()` reads no event rows (TS-28) → met; all backend tests pass → met.
Deviations: minor:
- `entities.ts` and `match-entities.ts` would import each other, so `entities.ts` now exports `CORE_ENTITIES` and `database.ts` builds `ALL_ENTITIES = [...CORE_ENTITIES, ...MATCH_ENTITIES]`. `ParsedMatchRow` is imported from `match-entities.ts`.
- `round_players` and `kill_snapshots` have two cascading FKs: to their parent row and to `parsed_matches` (schema.md §4: every child table has that FK; the ER diagram shows only the parent).
- Test changes the plan didn't name: TS-23 undoes two migrations; TS-22 expects demo A to be parsed again after phase 2 and only `coach_content_blocks.raw` as `jsonb`; TS-60 lost its "damaged jsonb" case (that shape check is gone); the fixture's version 2 parsed files are now skipped as old, and the JSON import tests that need a stored match upgrade a temp copy.
Note: test output shows a `pg` DeprecationWarning (`client.query()` while busy). Its trace starts in TypeORM's `getTable` inside the phase 1 migration, not in the new code.
Manual checks pending: none (TS-39 is T-18)
Suggested commit: "feat(db): store parsed matches in tables (phase 2)"

## T-15: Missing `.dem` check and the phase 2 re-parse — DONE
Date: 2026-12-29
Changed: `backend/src/demos/demos.service.ts`, `backend/test/{demos,relational,json-import}.test.ts`, `backend/test/helpers/rows.ts`
Tests added: `[RDM-TS-31]` → TS-31, `[RDM-TS-32]` → TS-32 (both in `relational.test.ts`)
Verification:
- `cd backend && node --test --test-name-pattern="RDM-TS-3[12]]" -r ts-node/register/transpile-only test/relational.test.ts` → pass (2 tests)
- `cd backend && node --test -r ts-node/register/transpile-only test/demos.test.ts` → pass (47 tests, 0 fail)
- `cd backend && npm test` → first run 387 pass, 1 fail (TS-74, caused by this change, see Deviations); after the test setup fix pass (388 tests, 0 fail) twice. No intermittent failure.
- `cd backend && npm run build` → pass (exit 0)
- `grep -n "MATCH_DATA_VERSION = 4" backend/src/parser/constants.ts` → line 1
- The backend was not started; migrations ran only in test schemas.
Done when: TS-31 and TS-32 pass → met; `MATCH_DATA_VERSION` is still 4 → met.
Deviations: minor:
- `json-import.test.ts` is not in the task's Files: TS-74 expects demo B to be parsed, so it now calls `touchDem(B)` first. Setup only; no assertion changed.
- `helpers/rows.ts` is named in step 2 but not in Files; `touchDem(id)` was added there.
- TS-22 and TS-29 in `relational.test.ts` also create the `.dem` of the demos they expect to be queued.
- TS-32 asserts `queued` or `parsing` for demo A (and also `error` for B) right after the start, not `queued` only: the queue can start the first demo before `open()` returns. `match(A)` is asserted as 404 "Demo is queued|parsing", as TS-82 and TS-129 do.
Manual checks pending: none (TS-39 is T-18)
Suggested commit: "feat(demos): end a queued demo without its .dem file as error"

## T-16: Phase 2 integrity tests — DONE
Date: 2026-12-29
Changed: `backend/test/relational.test.ts`
Tests added: `[RDM-TS-33]` → TS-33, `[RDM-TS-34]` → TS-34, `[RDM-TS-35]` → TS-35, `[RDM-TS-36]` → TS-36, `[RDM-TS-37]` → TS-37
Verification:
- `cd backend && node --test --test-name-pattern="RDM-TS-3[3-7]]" -r ts-node/register/transpile-only test/relational.test.ts` → pass (5 tests, 0 fail)
- `cd backend && npm test` → pass (393 tests, 0 fail), twice. No intermittent failure.
- `cd backend && npm run build` → pass (exit 0)
- `prettier --config frontend/.prettierrc --end-of-line crlf --check backend/test/relational.test.ts` → pass
- The backend was not started; migrations ran only in test schemas.
Done when: all five pass → met; TS-36 finds exactly one `json`/`jsonb` column, `coach_content_blocks.raw` → met.
Deviations: minor:
- TS-34 is a new test in `relational.test.ts` (the task lists only that file) that follows demos TS-59; TS-59 itself is unchanged.
- TS-35 does not store a Valve match for the removed demo: `valve_matches.demo_id` has no FK by design (A-4) and would keep it.
- The tests revealed no defect, so no source file changed.
Manual checks pending: none
Suggested commit: "test: cover parsed-match integrity and the phase 2 schema"

## T-17: FR-16 measurement, conditional X-5 fallback — DONE
Date: 2026-12-29
Changed: `docs/relational-data-model/dev-log.md`, `docs/relational-data-model/plan.md` (T-17 checkbox). No source or test file.
Tests added: none. TS-38 (`[RDM-TS-38]`, written in T-1) was run unchanged.

FR-16, same demo as the baseline (`b613b969282fd665.dem`, de_anubis, 24 rounds, same counts and `geometryId`), against `TEST_DATABASE_URL`:

| Figure | Before | After (repeat run) | Limit | Result |
|---|---|---|---|---|
| Save, median of 20 (max) | 47 ms (69 ms) | 259 ms (288 ms); 261 ms | 2000 ms | within |
| Load on an LRU miss, median of 5 | 10 ms | 21 ms; 22 ms | 500 ms | within |
| Insights over 20 demos, median of 3 | 267 ms | 410 ms; 429 ms | 534 ms | within |

X-5 was not needed and was not added.

30 rounds (named by FR-16): no demo in `data/demos/` reaches it. There are now 10 demos and the longest have 24 rounds. A run over the whole folder picked `57f3e8bff525f2ff.dem` (de_nuke, 24 rounds) and gave save 245 ms, load 16 ms, insights 409 ms. Its insights figure has no baseline of its own.

Verification:
- `PERF_DEMO=".../data/demos/b613b969282fd665.dem" PERF_OUT="$HOME/cs2-coach-perf/after" node --test -r ts-node/register/transpile-only test/perf/storage-perf.test.ts` → pass, including the round-trip assertion (`PERF save_ms=259 load_ms=21 insights_ms=410 rounds=24`)
- `diff -r "$HOME/cs2-coach-perf/before" "$HOME/cs2-coach-perf/after" -x timings.json` → no output (exit 0); the same for the repeat run
- `cd backend && npm test` → 393 tests; several full runs passed (393 pass, 0 fail), some failed 1 test (below)
- `cd backend && npm run build` → pass (exit 0)
- `grep -rn "X-5" backend/src` → no match; `grep -rn "\.query(" backend/src` → only the two X-1 lines in `db/database.ts`
- File list, sizes and modification times of `data/` before and after the runs → identical
Intermittent failure: `bootstrap: the process refuses to start when the server is unreachable [TS-89]` failed with "took 12175 ms" (limit `r.ms < 12000`), the known timing limit noted earlier in this log. An earlier run of this task also had one failed assertion (`actual: false, expected: true`) whose test name was cut off in the output. Of the six-run loop that followed, runs 1 and 2 passed and run 3 failed on TS-89, which ended the loop.
Done when: before/after figures logged, each within its limit → met; output diff empty → met; `X-5` absent because step 2 was not needed → met.
Deviations: minor: `PERF_DEMO` was the baseline demo file instead of the `data/demos/` folder, because 5 demos were added to the folder after the baseline and the folder form could pick another one. The two extra output folders (repeat run, folder run) were removed; `before/` and `after/` remain under `$HOME/cs2-coach-perf/`.
Manual checks pending: none
Suggested commit: "docs: record the FR-16 measurement after phase 2"

## T-18: Phase 2 docs and live upgrade walkthrough — DONE (manual pending)
Date: 2026-12-29
Changed: `CLAUDE.md`, `README.md`, `docs/relational-data-model/schema.md` (status line only), `docs/relational-data-model/dev-log.md`, `docs/relational-data-model/plan.md` (T-18 checkbox)
Tests added: none (TS-39 and TS-40 are manual)
Verification:
- `cd backend && npm test` → pass (393 tests, 0 fail)
- `cd backend && npm run build` → pass
- `cd frontend && npm run build` → pass; `npm run e2e` → pass (91 passed); `npm run e2e:typecheck` → pass
- Not TS-40: the 8 queries of `schema.md` were run with psql 18 (`ON_ERROR_STOP=1`) on a throwaway schema in `TEST_DATABASE_URL` with a synthetic match → all ran without error. Row contents were not checked (the made-up player ids match nothing).
- The URL rewrite, the query extraction and the psql `-v` quoting used in the steps below were checked in Windows PowerShell (test database only).
- `data/`, port 3100 and the `DATABASE_URL` database were not touched; the app was not started.
Done when: every DoD item ticked → not met: TS-39 and TS-40 are pending, and the DoD is checked in the final pass.
Deviations: minor: README also says that each upgrade needs its own dump file, and its "Layout" line now names the child tables.
Manual checks pending: TS-39 and TS-40 (PowerShell, one window, repo root). They need your real demos, so no agent ran them.

Setup. Stop the normal app first (Ctrl+C), and keep it stopped until you finish.
```powershell
cd c:\Users\pthoang\Desktop\Personal\cs2-coach
$pg = "C:\Program Files\PostgreSQL\18\bin"
$real = node -e "process.loadEnvFile('backend/.env'); process.stdout.write(process.env.DATABASE_URL)"
$scratch = $real -replace '/[^/?]+(\?.*)?$', '/cs2coach_upgrade_check$1'
```
1. Check that the real database is not on phase 2 yet: `& "$pg\psql.exe" -d "$real" -c "SELECT name FROM schema_migrations ORDER BY id"`. `RelationalPhase21766700000000` must not be listed. If it is, stop and report it (the app was run on this branch). With a `DATABASE_SCHEMA` other than `public`, write `<schema>.schema_migrations`.
2. Take a fresh dump: `& "$pg\pg_dump.exe" -Fc -f "$HOME\cs2coach-before-phase2.dump" "$real"`
3. Restore it into a scratch database:
```powershell
& "$pg\dropdb.exe" --if-exists -h 127.0.0.1 -U postgres cs2coach_upgrade_check
& "$pg\createdb.exe" -h 127.0.0.1 -U postgres cs2coach_upgrade_check
& "$pg\pg_restore.exe" -h 127.0.0.1 -U postgres -d cs2coach_upgrade_check "$HOME\cs2coach-before-phase2.dump"
```
4. Copy the data (without `legacy-json`), then delete one `.dem` **in the copy** to see the missing-file error. Pick a demo without a review and note its id.
```powershell
$copy = "$HOME\cs2coach-check-data-m2"
New-Item -ItemType Directory $copy
foreach ($d in 'demos','reports','maps') { if (Test-Path "data\$d") { Copy-Item -Recurse "data\$d" "$copy\$d" } }
Get-ChildItem "$copy\demos"
Remove-Item "$copy\demos\<id>.dem"
```
5. Screenshots from the old version (`main`), in a separate folder so that your working tree is not touched:
```powershell
git worktree add "$HOME\cs2coach-main" main
Copy-Item backend\.env "$HOME\cs2coach-main\backend\.env"
cd "$HOME\cs2coach-main"; npm install; npm run setup
$env:DATABASE_URL = $scratch; $env:DATA_DIR = $copy; npm run dev
```
   At http://localhost:4310 take screenshots of the Library, one match with a review (Deaths, Aim, AI coach), Insights and Valve matches. Stop it (Ctrl+C).
6. Start the new version in the same window (the two variables stay set): `cd c:\Users\pthoang\Desktop\Personal\cs2-coach; npm run dev`. Expect no "Could not convert" error and the server on 3100. Do not check for new Valve matches during this walkthrough.
7. http://localhost:4310: you are still signed in and the Library lists the same demos.
8. The ready demos show queued/parsing and become ready one at a time. The demo whose `.dem` you deleted shows the error "The demo file is missing (data/demos/<id>.dem). Upload it again."
9. While a demo is still queued, open it: the page says it is queued and does not crash.
10. After the queue finishes, open the match from the screenshots: same deaths and tags, same six aim stats, same report and chat.
11. Send one chat message (needs `ANTHROPIC_API_KEY`): the answer streams and is still there after a reload.
12. Drag the original `data\demos\<id>.dem` of the deleted demo into the scratch app and wait until it is ready (its file name and upload date change). Then Insights shows the same totals as the screenshot, and Valve matches the same matches and statuses.
13. Stop it (Ctrl+C). TS-40, in psql:
```powershell
$md = Get-Content -Raw docs/relational-data-model/schema.md
$f = "$copy\queries.sql"
[regex]::Matches($md, '(?s)```sql\r?\n(.*?)```') | ForEach-Object { $_.Groups[1].Value } | Set-Content -Encoding ascii $f
$demo = & "$pg\psql.exe" -d "$scratch" -tAc "SELECT demo_id FROM coach_reviews LIMIT 1"
$me = & "$pg\psql.exe" -d "$scratch" -tAc "SELECT identity_steam_id FROM steam_state"
$env:PGCLIENTENCODING = 'UTF8'
& "$pg\psql.exe" -d "$scratch" -P pager=off -a -v ON_ERROR_STOP=1 -v "demo='$demo'" -v "me='$me'" -f $f
```
   Expect no error. Query 1 lists your kills in round order (if you are in that demo), queries 6 and 7 return 0 rows.
14. Clean up. Keep the dump.
```powershell
Remove-Item Env:DATABASE_URL, Env:DATA_DIR, Env:PGCLIENTENCODING
& "$pg\dropdb.exe" -h 127.0.0.1 -U postgres cs2coach_upgrade_check
git worktree remove --force "$HOME\cs2coach-main"
Remove-Item -Recurse -Force $copy
```
Upgrading the real database (starting this branch with the normal `backend/.env`) is your decision, after the walkthrough.
Suggested commit: "docs: describe the parsed-match tables and the phase 2 upgrade"

## M2 exit check and final pass (phase 2) — FEATURE COMPLETE (pending manual checks)
Date: 2026-12-29
T-12..T-17 are ticked. T-18 is implemented with TS-39 and TS-40 pending (steps in the T-18 entry). No source or test file changed in this run.

Changed in this run: `docs/relational-data-model/plan.md` (Definition of Done ticks), `docs/relational-data-model/dev-log.md`.

All files M2 changed (`git status` against `main`, nothing committed):
- `CLAUDE.md`
- `README.md`
- `backend/src/db/database.ts`
- `backend/src/db/entities.ts`
- `backend/src/db/json-import.ts`
- `backend/src/db/match-entities.ts` (new)
- `backend/src/db/match-store.ts` (new)
- `backend/src/db/migrations/1766700000000-relational-phase2.ts` (new)
- `backend/src/demos/demos.service.ts`
- `backend/test/database.test.ts`
- `backend/test/demos.test.ts`
- `backend/test/helpers/rows.ts`
- `backend/test/json-import.test.ts`
- `backend/test/relational.test.ts`
- `docs/relational-data-model/dev-log.md`
- `docs/relational-data-model/plan.md`
- `docs/relational-data-model/schema.md`

Verification (Full feature):
- `cd backend && npm test` → 6 full runs, 393 tests each. Run 6: 393 pass, 0 fail. Runs 1-5 failed on timing limits only (see Intermittent failures).
- `cd backend && node --test -r ts-node/register/transpile-only test/bootstrap.test.ts` → pass (4 tests; TS-88 2752 ms, TS-89 10043 ms)
- `cd backend && npm run build` → pass (exit 0)
- TS-38 perf command, with `PERF_DEMO` set to the baseline file `b613b969282fd665.dem` instead of the folder (as in T-17, because the folder form can pick a demo with no baseline) → pass (`PERF save_ms=270 load_ms=18 insights_ms=422 rounds=24`; limits 2000, 500 and 534)
- `diff -r "$HOME/cs2-coach-perf/before" "$HOME/cs2-coach-perf/after" -x timings.json` → no output (exit 0)
- `cd frontend && npm run build` → pass, no warning in the output
- `cd frontend && npm run e2e` → 91 passed; `npm run e2e:typecheck` → pass
- `grep -rn "\.query(" backend/src` → only the two X-1 lines in `db/database.ts`
- `grep -rn "type: 'jsonb'" backend/src` (without migrations) → only `coach_content_blocks.raw`; `grep -rn "X-5" backend/src` → no match
- `git diff --stat main -- backend/src/types.ts frontend/src/app/types.ts` → empty; `MATCH_DATA_VERSION = 4`
- Temporary script in the scratchpad compared a migrated test schema with `schema.md`: 20 tables, 199 columns, 11 enums. The only table not described is TypeORM's `schema_migrations`.
- T-12 and T-14 "Done when" greps → no output
- File list, sizes and modification times of `data/` before and after → identical. Nothing was started on port 3100, the app was not started, and no migration ran against `DATABASE_URL`.

Intermittent failures (timing limits in `backend/test/bootstrap.test.ts`, when the whole suite runs in parallel):
- `bootstrap: the process refuses to start when the server is unreachable [TS-89]` (limit 12000 ms) failed in runs 1-5: 12422, 17204, 13180, 13133 and 12761 ms.
- `bootstrap: the process refuses to start without DATABASE_URL [TS-88]` (limit 10000 ms) failed in run 2 only: 13456 ms.
- The unnamed failed assertion noted under T-13 and T-17 did not appear in these 6 runs.

Definition of Done: 10 items ticked, 4 open:
- "Every task's Done when is met ...": TS-39 and TS-40 are pending.
- "npm test and npm run build pass ...": builds and e2e pass, but `npm test` was green in only 1 of 6 full runs (TS-89, TS-88 above), so it is not ticked. TS-89 already failed this way during M1.
- "`MATCH_DATA_VERSION` is still 4 ... (TS-32, TS-39)": TS-32 passes, TS-39 is pending.
- "Every spec acceptance criterion is checked": the FR-16 criterion asks for a real 30-round demo, and the longest demo available has 24 rounds. The live side of the phase 2 criterion waits for TS-39.

Done when (M2 exit check): T-12..T-17 → met; T-18 → not met until TS-39 and TS-40 are done.
Deviations: minor: `PERF_DEMO` as above.
Manual checks pending: TS-39, TS-40 (T-18 entry)
Suggested commit: "feat(db): store parsed matches in relational tables (phase 2)"

## Code review (2026-12-29, round 3)

Scope: M2 (phase 2), uncommitted on `feature/relational-data-model-phase2`.
Files reviewed: `CLAUDE.md`, `README.md`, `backend/src/db/{database,entities,json-import,match-entities,match-store}.ts`, `backend/src/db/migrations/1766700000000-relational-phase2.ts`, `backend/src/demos/demos.service.ts`, `backend/test/{database,demos,json-import,relational}.test.ts`, `backend/test/helpers/rows.ts`
Findings: 0 high, 1 medium, 3 low
- [medium] best practice: the import treats every `saveMatch` failure as a damaged file and discards the error (`backend/src/db/json-import.ts:152`)
- [low] duplicate code: `relational.test.ts` repeats the fake parser service and the import start helper of other test files (`backend/test/relational.test.ts`, `FakeParserService` and `imported`)
- [low] readability: `DemosService` has three copies of the "demo ends as error" block (`backend/src/demos/demos.service.ts:225`)
- [low] readability: `CLAUDE.md` says `MatchData` holds `smokes`, which it does not; older text in a rewritten paragraph (`CLAUDE.md`, Parsing bullet)
Verdict: fixes needed (the medium one; the low ones are optional)

## M2 review fixes (code review round 3) — DONE
Date: 2026-12-29
The user approved these changes, so they are not plan deviations.
Changed: `backend/src/db/json-import.ts`, `backend/test/json-import.test.ts`, `backend/test/bootstrap.test.ts`, `docs/relational-data-model/plan.md` (one Definition of Done tick), `docs/relational-data-model/dev-log.md`.
- Medium finding: a failed parsed-match save in the import is skipped only for bad data (SQLSTATE 22xxx/23xxx, or an error without a code that is not a TypeORM database error). Any other database error is rethrown, so the import rolls back, the start fails and the next start retries it. The skip line logs the SQLSTATE when there is one, never the message. A failure without a code outside the database (including a code bug such as a `TypeError`) still counts as a bad shape and is skipped.
- TS-88 and TS-89 time limits in `bootstrap.test.ts` raised to 30 s (user decision: flaky under the full parallel suite).
- The three low findings were not changed.
Tests added: `import: a database failure while saving a parsed match aborts and is retried`, `import: a parsed file with bad data is skipped, only the error code is logged`
Verification:
- `cd backend && node --test -r ts-node/register/transpile-only test/json-import.test.ts` → pass (19 tests, 0 fail)
- `cd backend && npm test`, 3 full runs → 395 pass, 0 fail in each (TS-88 3956 to 5860 ms, TS-89 11263 to 12116 ms)
- `cd backend && npm run build` → pass
- Frontend not touched, so its checks from the M2 final pass still stand.

User decision on the FR-16 30-round criterion: no 30-round demo exists yet. The 24-round measurement is accepted for now. Measure again when a longer demo exists, with the perf test `backend/test/perf/storage-perf.test.ts` (`PERF_DEMO` set to that demo).

Definition of Done: the "`npm test` and `npm run build` pass" item is now ticked. Still open: "Every task's Done when is met" (TS-39, TS-40), "`MATCH_DATA_VERSION` ..." (TS-39), "Every spec acceptance criterion is checked" (live side of phase 2, TS-39).
Deviations: none
Manual checks pending: TS-39, TS-40 (T-18 entry)
Suggested commit: "feat(db): store parsed matches in relational tables (phase 2)"

## Code review (2026-12-29, round 4)

Scope: re-review of the round 3 review fixes only.
Files reviewed: `backend/src/db/json-import.ts`, `backend/test/json-import.test.ts`, `backend/test/bootstrap.test.ts`
Findings: 0 high, 0 medium, 3 low
- [low] best practice: an error without a code that is not a `TypeORMError`, including a code bug, is still logged as a damaged file and skipped, with nothing in the log that tells the two apart (`backend/src/db/json-import.ts:162`)
- [low] duplicate code: the `edit` helper repeats the read, change and write of `makeCurrent` (`backend/test/json-import.test.ts:313`, `:72`)
- [low] readability: the new 30 s limits equal the `spawnSync` timeout in `runMain`, so the upper bound asserts add nothing and the value is written three times (`backend/test/bootstrap.test.ts:112`, `:125`)
The round 3 medium finding is fixed for database failures. The three round 3 low findings were accepted by the user.
Verdict: clear to commit

## T-18: TS-39 and TS-40 live upgrade walkthrough — DONE (user-reported)
Date: 2026-12-29
Changed: `docs/relational-data-model/dev-log.md`, `docs/relational-data-model/plan.md` (T-18 checkbox and Definition of Done ticks), `docs/relational-data-model/test-report.md`
Tests added: none
Verification (walkthrough led by the orchestrator session: the user ran the setup, backup, restore, data copy and both app starts, the orchestrator captured screenshots and API answers. This record comes from its report; the recording agent ran none of it):
- Before the dump, the real database had no `RelationalPhase2` migration.
- TS-39 → passed. The old version (`main`) and the new version ran on the scratch database and the data copy, with one `.dem` (`f76022830c1ae451`, no review) deleted from the copy. No conversion error; signed in; 10 demos listed; the page of a queued demo said "This demo is queued."; 9 demos re-parsed to `ready`; the deleted one ended `error` with the exact missing-file message.
- 37 API answers identical between old and new (ignoring key order and `parseMs`): meta, deaths, aim and coach for the 9 re-parsed demos, plus Valve status. The match summary (digest) of `b613b969282fd665` is identical between the old code on the old data and the new code.
- Chat (step 11): the answer streamed and was saved on `79dad0f3c3c597a9`.
- Re-upload (step 12): 10 demos `ready`, 135 deaths as before; deaths and aim of `f76022830c1ae451` identical; only the file name, the upload date and the order of tied places differ.
- TS-40 → passed: all 8 `schema.md` queries ran without error on the scratch database; queries 6 and 7 returned 0 rows.
Not reported separately: the query 1 round order, and the cleanup (step 14).
Seen during the walkthrough, pre-existing and not caused by phase 2 (no coach, analysis, parser or frontend code on this branch differs from `main`). Not filed as feature bugs; suggested follow-up tasks:
- (a) Chat on the 2026-12-22 review of `b613b969282fd665` fails with a Claude API 400 (a thinking block signature is bound to a different system prompt).
- (b) Leaving the Coach tab during a chat answer loses the loading state, and a second send then fails to save with SQLSTATE 23505.
Done when: every DoD item ticked → met. The spec criterion on a real 30-round demo counts as checked on the user's earlier decision to accept the 24-round measurement for now (M2 review fixes entry); measure again when a longer demo exists. T-18 is ticked and M2 (T-12..T-18) has no manual check pending.
Deviations: none
Manual checks pending: none
Suggested commit: "docs: record the TS-39 and TS-40 live upgrade results"
