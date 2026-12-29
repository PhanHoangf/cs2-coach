# Relational data model (replace jsonb documents with tables and columns)

Status: Ready
Last updated: 2026-12-29

## Request
"current DB store whole json string and I dont think it is a good idea to store data. we need to design a DB architecture and base on it to refactor how we store our data cause json string is hard to manual validate and trace"

## Problem and goal
The `real-database-backend` feature moved storage to PostgreSQL but kept each record as one `jsonb` document (its ADR-3, option A): `demos.meta`, `parsed_matches.data` (the whole `MatchData`, several MB), `coach_states.state`, `steam_state.state` and `json_import.counts`. In a SQL client you can't easily see, filter, constrain or follow these values (for example "which kills in demo X had the victim flashed", "which Valve matches are `failed`", "which turn of a review chat is broken"). PostgreSQL also can't enforce types, required fields, allowed values or references inside them.

Goal: a documented relational schema where every stored field is a typed column with constraints and foreign keys. A developer can then check and trace the data with plain SQL, and the app behaves exactly as before.

Success: after the migration, no app data lives in `jsonb`. The only exception is the nullable fallback column for unmodeled coach content block types (D-3), which stays empty in practice. Every API response is the same as before for the same demos, and all existing backend and e2e tests pass.

## Scope
In scope:
- A new schema design (tables, columns, types, keys, foreign keys, constraints, indexes) for all five stores that use `jsonb` today (D-1), with `MatchData` split as in D-2 and coach content as in D-3.
- Delivery in two phases (D-1), each with its own TypeORM migration:
  - Phase 1: `demos.meta`, `steam_state.state`, `coach_states.state`, `json_import.counts` become tables and columns. Existing data is converted in the migration (D-4).
  - Phase 2: `parsed_matches.data` becomes `parsed_matches` columns plus player, round and event tables. Existing parsed data is not converted: every demo is re-parsed from its `.dem` file (D-4).
- Each phase's migration drops the `jsonb` columns or tables it replaces (D-5).
- Refactoring the persistence code so services read and write the new tables, while keeping the same domain objects (`DemoMeta`, `MatchData`, `CoachState`, `SteamState`) in memory.
- Updating `json-import.ts` so a first start with old JSON files still works against the new schema.
- A schema reference document (`docs/relational-data-model/schema.md`, written during design), with example queries for manual checking. No SQL views (D-7).
- Updating the storage and TypeORM sections of `CLAUDE.md` and `README.md`, including the `pg_dump` backup step before upgrading.

Out of scope:
- Any API, `backend/src/types.ts`, `frontend/src/app/types.ts` or frontend change.
- Moving the analysis (`analyzeDeaths`, `playerStats`, `matchAim`, insights) into SQL. It keeps running in JS on the assembled `MatchData`.
- Changing parser output or heuristics.
- Files under `data/` (`demos/`, `reports/`, `maps/`, `legacy-json/`) stay where they are.
- SQL views for inspection (D-7).
- Multi-user support or a remote database.

## User-facing behavior
- Normal use: nothing changes. Library, match pages, Deaths, Aim, Insights, the coach and the Valve page show the same data.
- Before upgrading: the README tells the user to take a `pg_dump` backup (A-7, A-8).
- First start after phase 1: the backend runs the migration before it serves requests (advisory lock, `migrate.ts`). Nothing visible changes.
- First start after phase 2: the migration removes the stored parsed data. The library then shows the existing demos as `queued`/`parsing` until each one is re-parsed, one at a time through the existing queue. Their coach reviews, Valve matches, settings and sign-in stay. While a demo is not yet re-parsed, its match page and coach endpoints answer as for any demo that isn't ready (today: 404 "Demo is queued"/"Demo is parsing"), and Insights covers only the demos that are ready so far.
- If a demo's `.dem` file is missing when it is re-parsed, it becomes `error` with a clear message, like other parse failures.
- If a migration fails: the backend doesn't start, logs which step failed, and leaves the old data unchanged (the migration runs in one transaction). Starting again retries it.
- Developer: can open the database in psql or pgAdmin and query demos, players, rounds, kills, Valve matches and chat turns as ordinary rows. `schema.md` shows how.

## Functional requirements
FR-1 Every table the migrations create has an explicit type on every column, `NOT NULL` wherever the domain field is required, a primary key, and a foreign key wherever a row belongs to another row (for example, event rows to their parsed match, snapshot rows to their kill, chat turns to their review, content blocks to their turn, Valve matches to the Steam state row).
FR-2 Fields with a fixed set of values (`DemoMeta.status`, `source`, `StoredValveMatch.status`, `mode`, `Side`, `team` 'A'/'B', `HitGroup`, `UtilityType`, chat `role`, content block `type`) are PostgreSQL enum types, declared as TypeORM `type: 'enum'` columns with a named `enumName` (D-6). A row with a value outside the set fails to insert.
FR-3 Deleting a demo removes all its rows in every table (parsed match, players, rounds, events, coach review, chat turns, content blocks) in one transaction through `ON DELETE CASCADE` foreign keys, as `DemosService.remove` does today with `parsed_matches` and `coach_states`.
FR-4 Round trip: for any `MatchData` the parser produces, writing it and reading it back gives a value that is `deepStrictEqual` to the original, including the order of every array (`players`, `rounds`, `rounds[].players`, `kills`, `kills[].snapshot`, `kills[].victimGrenades`, `hurts`, `blinds`, `sightings`, `shots`, `utility`, `walkable`), `null` versus missing fields, and number precision (no float rounding on `x/y/z`, `yaw`, `distance` and the like). Every ordered child table has an integer ordinal column that is part of its key.
FR-5 `MatchData` storage layout (D-2): players, rounds, round player states, kills, kill snapshots, hurts, blinds, utility events, sightings and shots are tables. `walkable` is one `integer[]` column on `parsed_matches` (flattened `[x0, y0, x1, y1, ...]`, or another integer-array layout the design picks that keeps FR-4), and `bounds` is four columns on `parsed_matches`.
FR-6 The same round-trip rule (FR-4) holds for `DemoMeta` (optional fields stay absent, not `null`), `SteamState` (including `matches` keyed by share code, `rankTypes` order and `listOwner`) and `CoachState`. For the coach, `reportContent` and the assistant `content` of each chat turn must replay to the Anthropic API unchanged, thinking blocks and signatures included.
FR-7 Coach content layout (D-3): each content block is one row (turn, ordinal, `type` enum, and nullable typed columns for the fields of the modeled block types, at least `text`, `thinking` with `signature`, and `redacted_thinking` with `data`). A block type the code doesn't model is stored with its complete original object in a nullable `jsonb` column `raw` and its other columns empty, and is replayed from `raw` unchanged. A test asserts that the block types the coach produces today never use `raw`.
FR-8 A parsed match is saved in one transaction together with the demo's `ready` metadata, as `DemosService.saveResult` does today. A failed save still marks the demo `error`, and no partial event rows are left behind.
FR-9 `DemosService.load()` at startup still reads no event data (today's FR-19 of real-database-backend). It reads the demo rows plus each parsed match's `version`, `rank_type` and `geometry_id`.
FR-10 `SteamStore.update()` stays one transaction per update. The Valve GC refresh token and auth code stay encrypted with `STEAM_SECRET_KEY` (`steam/secret-crypto.ts`) in their own columns. No plaintext secret column exists.
FR-11 `SettingsService` and `SteamStore` stay memory-first (write, commit, then publish), and the demo writer stays the single serialized write path for demo rows.
FR-12 The phase 1 migration converts every existing demo row, coach state, Steam state and import record into the new tables without user action. After it, the counts match: the same demos, coach reviews (report and every chat turn), Valve matches, settings and sign-in state.
FR-13 The phase 2 migration drops the stored parsed data and does not convert it. On the next `load()`, every `ready` demo has no parsed row and is re-queued (existing behavior at `demos.service.ts` line ~112). After the re-parse queue finishes, every demo that was `ready` before is `ready` again or `error` (for example a missing `.dem` file). `MATCH_DATA_VERSION` is not bumped.
FR-14 Each phase's migration drops the old `jsonb` columns or tables it replaced, in the same transaction (D-5). `down()` drops the new tables only (A-7).
FR-15 `json-import.ts` still imports old `data/*.json` files on a first start, into the new tables. Imported `parsed/*.json` match data is written through the same match writer as a fresh parse (so it lands in the phase 2 tables).
FR-16 Performance, measured on the local PostgreSQL with a 30-round competitive demo: saving a parsed match takes at most 2 s, and loading one `MatchData` from the database (LRU cache miss) takes at most 500 ms. `GET /api/insights` over 20 ready demos takes at most twice as long as before the change.
FR-17 Runtime reads and writes stay on TypeORM repositories or the query builder (CLAUDE.md "TypeORM rules"). Enums use TypeORM enum columns, not CHECK constraints. Any new raw SQL is listed as a new X-n exception in the design, with a reason.
FR-18 `schema.md` documents every table, column and enum type (meaning and source field in the domain type) and gives at least 5 example queries for manual checks: kills of a player in a demo, deaths with the victim flashed, Valve matches by status, a review's chat turns and blocks in order, and demos stuck in `parsing`. It also gives one query that lists content blocks with a non-null `raw`.

## Technical analysis
- Affected areas:
  - `backend/src/db/entities.ts`: `DemoRow.meta`, `ParsedMatchRow.data`, `CoachStateRow.state`, `SteamStateRow.state`, `JsonImportRow.counts` (all `jsonb` with `sanitizeJsonb`). New entities replace them. `toJsonb`/`sanitizeJsonb` become `sanitizeText` on each text column (still needed: PostgreSQL `text` rejects U+0000 too); `sanitizeJsonb` stays only for the coach `raw` column.
  - `backend/src/db/migrations/`: two new migrations after `1766500000000-parsed-geometry-id.ts`, one per phase.
  - `backend/src/demos/demos.service.ts`: `load()`, `match()`, `saveResult()`, `flush()` (the demo writer upserts `{ id, meta }`).
  - `backend/src/coach/coach.service.ts`: `state()` (shape check that throws `UnreadableRowError`), `upsert()`. Chat append becomes an insert of new turns and blocks instead of rewriting the whole state.
  - `backend/src/steam/steam-store.ts`: `encodeSteamRow`, the load at line ~106 and the update at line ~144. `matches: Record<string, StoredValveMatch>` becomes a `valve_matches` table keyed by share code.
  - `backend/src/db/json-import.ts`: inserts into `DemoRow`, `ParsedMatchRow`, `CoachStateRow`, `SteamStateRow`, `JsonImportRow`.
  - Tests: `backend/test/database.test.ts`, `demos.test.ts`, `coach.test.ts`, `steam.test.ts`, `valve.test.ts`, `json-import.test.ts`, `bootstrap.test.ts` and `test/helpers/temp-database.ts` (`resetDb()` entity list) access the entities and `.meta`/`.data`/`.state` directly and need rewriting.
- Candidate tables (the design decides the final names and shape):
  - Phase 1:
    - `demos`: the `DemoMeta` fields as columns. `teamA`/`teamB` as `text[]` columns (A-2), because a queued demo has no players yet.
    - `coach_reviews` (demo, steamId, report fields) plus `coach_turns` (ordinal, role, visible text) plus `coach_content_blocks` (D-3, FR-7). `reportContent` is stored as blocks of the review (a turn with a marker, or a separate owner column; the design decides).
    - `steam_state` (identity, GC, fetch and check fields as columns, ciphertext columns kept) plus `valve_matches` (`StoredValveMatch`, `rank_types` as `integer[]` (A-2)).
    - `json_import`: `counts` as six integer columns.
  - Phase 2:
    - `parsed_matches`: `version`, `map`, `rank_type`, `tick_rate`, `geometry_id`, the four `bounds` values, `walkable` as `integer[]`.
    - `match_players` (`PlayerInfo`), `rounds` (`Round`), `round_players` (`PlayerRoundState`), `kills` (`Kill` with an ordinal key, `victim_grenades` as `text[]` (A-2)), `kill_snapshots` (`PlayerSnapshot`), `hurts`, `blinds`, `utility_events`, `sightings`, `shots`.
- Data model changes: no change to the domain types. `MATCH_DATA_VERSION` (`backend/src/parser/constants.ts`, currently 4) is not bumped, because the `MatchData` shape is unchanged and the re-parse is triggered by the missing parsed rows (FR-13).
- Raw SQL: the `steam_state_no_plaintext` CHECK (X-2) is a `jsonb` path expression and goes away with `steam_state.state` in phase 1; the design replaces or retires X-2. No new raw SQL is expected for enums (D-6) or views (D-7). The phase 1 data conversion should read old rows and insert through the query builder (the stores are small); if the design needs raw SQL there, it is a new X-n exception.
- API changes: none.
- Frontend changes: none. The e2e tests fake every API call, so they are unaffected.
- Coach/digest impact: none for `buildDigest` (it gets the same `MatchData`). Coach persistence changes as in FR-7.

## Edge cases
- A demo that is `queued`, `parsing` or `error` has a `demos` row and no parsed rows. It must load and display as today.
- After phase 2, a demo whose `.dem` file is missing (deleted by hand) can't be re-parsed: it becomes `error` with a clear message (FR-13).
- After phase 2, a demo that was `error` before stays `error` and is not re-parsed (today's `load()` behavior).
- A coach review on a demo that is waiting for its phase 2 re-parse: the stored review and chat survive. Opening it or chatting fails like any not-ready demo until the re-parse finishes. The re-parse must not delete the coach rows (only parsed-match rows are replaced).
- Very long matches (overtime, 40+ rounds): tens of thousands of `shots`/`sightings` rows per demo. Inserts must be chunked to stay under PostgreSQL's 65,535 bind parameters per statement.
- A map without mesh data (`geometryId` null): zero sightings rows, and that must not be confused with "not parsed" (the `parsed_matches` row exists).
- Empty arrays (`walkable` empty, no blinds, no utility) round-trip as empty arrays, not `null`.
- `Kill.attacker` null (world, bomb, fall), `assister` null, `attackerSide`/`attackerSpeed`/`attackerEquipValue`/`attackerHealth` null: these stay nullable columns. They are not foreign keys to `match_players`, because world kills and bots may have ids that aren't in `players`.
- Player names and chat text with U+0000 or lone surrogates: still cleaned on write (`sanitizeText`).
- A content block type the code doesn't model (a new API block type): stored in `raw` and replayed unchanged (FR-7).
- `valve_matches.demo_id` points to a demo that has since been deleted: today the match stays `added` with a dangling `demoId`. See A-4.
- A Steam account switch (`AuthService.clearAccount()`) and sign-out (`signedOut()`, `listOwner`) must keep their current behavior on the split tables.
- A coach review whose stored content can't be read must still return the existing "unreadable" error and must not be overwritten by a new report (`report()` calls `state()` first).
- Phase 1 conversion of a stored `jsonb` value that doesn't match the expected shape (for example a coach state that today throws `UnreadableRowError`): the design decides between failing the migration and keeping the row marked unreadable; it must not silently drop data.
- Concurrent startup of two backends: the migration stays under the advisory lock (X-1).

## Risks and unknowns
- **Load and save cost of `MatchData`.** One document read becomes about 12 queries plus reassembly, and one insert becomes many thousands of rows. Insights loads every ready demo (`demos.controller.ts` `insights()`, with an LRU cache of only 5). FR-16 sets the limits. The design should measure them on a real demo early.
- **Re-parse time after phase 2.** The whole library is re-parsed once, one demo at a time (a few seconds to a minute per demo). With a large library, Insights and match pages are incomplete for a while.
- **Exact replay of Anthropic content blocks.** Thinking signatures must be byte-identical. The `raw` fallback (FR-7) covers unknown block types, but a modeled type that gains a new field would lose it. The design should decide whether a modeled block with unexpected extra keys also goes to `raw`.
- **Float precision.** `real` (float4) would round positions and angles and break FR-4. Use `double precision`, or integer columns where the parser already rounds (for example `pitch`/`yaw` in 0.1°).
- **Enum changes need migrations** (D-6). A new demo status or block type means an `ALTER TYPE` migration; TypeORM generates it, but it must not be forgotten.
- **Test rewrite size.** Many backend tests read `.meta`, `.data` and `.state` directly. That is a large but mechanical change.
- **Disk size.** Rows take more space than TOAST-compressed `jsonb`, possibly 2 to 4 times. This is acceptable for a local app, but it should be mentioned in the README.

## Assumptions
A-1 The domain types (`DemoMeta`, `MatchData`, `CoachState`, `SteamState`, `StoredValveMatch`) and all API responses stay unchanged. The refactor is persistence only. (Default chosen because the request is about how data is stored, not what the app shows.)
A-2 PostgreSQL native arrays (`text[]`, `integer[]`) count as "not JSON" and are used for short scalar lists inside one record: `Kill.victimGrenades`, `StoredValveMatch.rankTypes`, `DemoMeta.teamA`/`teamB`, and `walkable` (D-2). (Default chosen because they are typed and readable in psql, and a child table for 0 to 4 grenade names adds joins with no gain.)
A-3 The in-memory structures (the `DemosService` index, the LRU of 5 `MatchData`, the `SteamStore`/`SettingsService` memory-first state) stay as they are. Only the database layout changes.
A-4 `valve_matches.demo_id` gets no foreign key to `demos`, so a dangling id keeps today's behavior. (Default chosen because a cascade or SET NULL would change what the Valve page shows after a delete.)
A-5 Settings (`settings` table) is already relational and stays as it is.
A-6 Analysis keeps running in JS. Indexes are added only for primary keys, foreign keys and the lookups the services do (by `demo_id`, by `share_code`), not for ad-hoc analytics.
A-7 No down-migration that converts back to `jsonb` is needed. `down()` drops the new tables. Rollback is via a database backup (`pg_dump`), which the README tells the user to take before upgrading.
A-8 The app does not run `pg_dump` itself; the backup before each phase's upgrade is a manual, documented step. (Default chosen because `pg_dump` may not be on the PATH and the app shouldn't depend on PostgreSQL client tools. If the user wants an automatic backup, that is a small addition to the design.)
A-9 Phase 1 and phase 2 can ship as separate releases; phase 1 does not depend on phase 2. (Default chosen because that is the point of splitting, per D-1.)

## Open questions
None.

## Decisions
D-1 (Q-1) All five `jsonb` stores become tables, in two phases. Phase 1: demos, Steam, coach, json_import. Phase 2: `MatchData`.
D-2 (Q-2, option b) Players, rounds and events are tables. `walkable` stays one integer-array column on `parsed_matches`, and `bounds` is four columns.
D-3 (Q-3, option c) Coach content blocks are relational rows with typed columns, plus a nullable `jsonb` `raw` column used only for block types we don't model.
D-4 (Q-4, option b) Demos, Steam, coach and the import record are converted in the migration. Parsed matches are not converted: every demo is re-parsed from its `.dem` file.
D-5 (Q-5, option a) The old `jsonb` columns and tables are dropped in the same migration that replaces them, after a `pg_dump` backup (A-7, A-8).
D-6 (Q-6, option a) Fixed value sets are PostgreSQL enum types via TypeORM `type: 'enum'` columns.
D-7 (Q-7, option a) No SQL views. Example queries go in `schema.md`.

## Acceptance criteria
- [ ] After both phases, `information_schema.columns` shows exactly one `jsonb`/`json` column in the app schema: the coach content block `raw` column (D-3).
- [ ] Every new table has a primary key, explicit column types, `NOT NULL` on required fields, and foreign keys with `ON DELETE CASCADE` to its parent where it belongs to a demo.
- [ ] Every fixed value set in FR-2 is a PostgreSQL enum type (visible in `pg_type`), and inserting a value outside it fails.
- [ ] A round-trip test writes and reads a synthetic `MatchData` covering every field, with `null` attackers, an empty `sightings` array, an empty and a non-empty `walkable`, and many snapshots, and gets a `deepStrictEqual` result. The same kind of test exists for `DemoMeta` with optional fields missing, `SteamState` with several matches, and `CoachState` with text, thinking (with signature) and redacted thinking blocks.
- [ ] A test stores a content block of an unknown type, reads it back unchanged from `raw`, and a second test confirms the block types the coach produces today leave `raw` null.
- [ ] Deleting a demo leaves zero rows referencing its id in any table.
- [ ] A failed parsed-match save (via `failWrites()`) leaves no event rows and marks the demo `error`.
- [ ] Phase 1: migrating a database filled in the current format keeps the same demos, reviews (report and all turns, content blocks replaying identically), Valve matches, settings and sign-in, and leaves no `meta`/`state`/`counts` `jsonb` column.
- [ ] Phase 2: after the migration, `parsed_matches.data` is gone, every previously `ready` demo is re-queued without a `MATCH_DATA_VERSION` bump, and after the queue finishes each one is `ready` or `error`. A demo with a missing `.dem` file ends `error` with a clear message. Coach reviews of re-parsed demos still exist.
- [ ] `json-import.ts` imports a sample old `data/` folder into the new tables (the existing `json-import.test.ts` cases pass after their rewrite).
- [ ] The FR-16 timings are measured on a real 30-round demo and recorded in the dev log.
- [ ] `npm test` and `npm run build` in `backend/`, and `npm run e2e` in `frontend/`, pass after each phase.
- [ ] `docs/relational-data-model/schema.md` exists with every table, column and enum type and the example queries (FR-18). `CLAUDE.md` and `README.md` describe the new storage layout and the `pg_dump` step.
