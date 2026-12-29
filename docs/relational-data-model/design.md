# Relational data model — Technical design

Status: Approved-ready (two non-blocking design questions, DQ-1 and DQ-2, default to their recommendation)
Spec: ./spec.md
Schema reference: ./schema.md (tables, columns, enums, example queries; FR-18)
Last updated: 2026-12-29

## Summary
Every `jsonb` document becomes typed columns and child tables, delivered in two TypeORM migrations. Phase 1 changes `demos`, `steam_state` and `json_import` in place: it adds typed columns, fills them in JS from the old `jsonb` through the query builder, sets NOT NULL, and drops the `jsonb` column. `coach_states` is replaced by `coach_reviews`, `coach_turns` and `coach_content_blocks`, and the Valve match map moves to a new `valve_matches` table. Phase 2 drops `parsed_matches` and recreates it with scalar columns plus ten child tables keyed by `(demo_id, ordinal)`. Existing demos are then re-parsed by the existing `load()` logic, because they no longer have a parsed row. Each aggregate gets one small codec/store module that maps the unchanged domain object (`DemoMeta`, `MatchData`, `CoachState`, `SteamState`) to rows and back, so the services and the API keep their contracts. No new dependencies, and no new raw SQL. X-2 is retired.

## Architecture

```mermaid
flowchart LR
  subgraph Services["Services (unchanged contracts, memory-first)"]
    DS[DemosService<br/>index + LRU 5]
    CS[CoachService]
    SS[SteamStore]
    JI[json-import.ts]
  end
  subgraph Codecs["Codecs / stores (new)"]
    DC[demos/demo-codec.ts<br/>toDemoRow / fromDemoRow]
    MS[db/match-store.ts<br/>saveMatch / loadMatch]
    CR[coach/coach-store.ts<br/>readReview / writeReview / appendTurns]
    SC[steam/steam-store.ts<br/>steamRowValues / writeSteamState / readSteamState]
  end
  subgraph PG["PostgreSQL (db.tx, repositories, query builder)"]
    T1[(demos)]
    T2[(parsed_matches + 10 child tables)]
    T3[(coach_reviews / coach_turns / coach_content_blocks)]
    T4[(steam_state / valve_matches)]
    T5[(json_import, settings)]
  end
  DS --> DC --> T1
  DS --> MS --> T2
  CS --> CR --> T3
  SS --> SC --> T4
  JI --> DC & MS & CR & SC
  JI --> T5
  Parser[parse-child.ts] -- MatchData --> DS
```

Where logic lives:
- **Parser**: unchanged. It still returns `MatchData`, and `MATCH_DATA_VERSION` stays 4 (FR-13).
- **`db/enums.ts` (new)**: the value arrays and `enumName`s for every fixed value set (FR-2). Entities import them. Migrations keep literal copies so they stay frozen.
- **`db/entities.ts`**: phase 1 entities and the transformers `sanitizeText`, `sanitizeJsonb` (kept only for `coach_content_blocks.raw`), `isoTimestamp` (new) and `bigintNumber` (new). `toJsonb` stays, used by `sanitizeJsonb`.
- **`db/match-entities.ts` (new)**: phase 2 entities (`ParsedMatchRow` reworked, `MatchPlayerRow`, `RoundRow`, `RoundPlayerRow`, `KillRow`, `KillSnapshotRow`, `HurtRow`, `BlindRow`, `UtilityEventRow`, `SightingRow`, `ShotRow`). `ALL_ENTITIES` lists both files.
- **`db/match-store.ts` (new)**:
  - `saveMatch(em, data)` deletes the `parsed_matches` row (the children go by cascade) and inserts the parent and then every child table in chunks, through `em.createQueryBuilder().insert().into(Entity).values(chunk).updateEntity(false)`.
  - `loadMatch(manager, id)` reads the parent plus one ordered query per child table (`getRawMany` with aliased columns, ordered by the key) and reassembles `MatchData`.
  - `readParsedIndex(manager)` returns `demo_id, version, rank_type, geometry_id` for `load()` (FR-9).
- **`demos/demo-codec.ts` (new)**: `toDemoRow(meta)` writes **every** column, with an absent field written as `null` so `delete m.error` clears the column. `fromDemoRow(row)` leaves out the keys whose columns are null (FR-6).
- **`coach/coach-store.ts` (new)**: `CoachState`, `ChatTurn` and `StoredBlock` move here from `coach.service.ts`. It also holds `encodeBlock`/`decodeBlock` (ADR-6), `readReview(manager, id)` (validates and throws `UnreadableRowError('review')`), `writeReview(em, id, state)` (delete the review row, which cascades, then insert) and `appendTurns(em, id, firstOrdinal, turns)`.
- **`steam/steam-store.ts`**:
  - `encodeSteamRow` becomes `steamRowValues(next, current)`. It returns the column values with ciphertext only for a changed secret, as today.
  - `writeSteamState(em, next, current)` (new) updates or inserts the row and applies the `valve_matches` diff (ADR-8).
  - `readSteamState(manager)` (new) returns the state or null, validates group consistency and decrypts.
  - `SteamStore.open/update` call these. `update()` stays one `db.tx` (FR-10).
- **`demos/demos.service.ts`**: `load()` uses `fromDemoRow` and `readParsedIndex`. `flush()` upserts `toDemoRow(meta)`. `saveResult()` upserts the demo row and calls `saveMatch` in the same `db.tx` (FR-8). `match()` calls `loadMatch` in a read-only `REPEATABLE READ` transaction (ADR-3). `parse()` checks for a missing `.dem` before it spawns the child (edge case, FR-13).
- **`coach/coach.service.ts`**: `state()` calls `readReview`. `report()` calls `writeReview`. `chat()` calls `appendTurns` with the ordinals `chat.length + 1` and `+ 2`, so it inserts instead of rewriting.
- **`db/json-import.ts`**: writes through the same codecs. Each `parsed/*.json` goes through `saveMatch` inside a nested `t.em.transaction` (a TypeORM savepoint), so one bad file is skipped without failing the import (FR-15).
- **Migrations (new)**: `1766600000000-relational-phase1.ts` and `1766700000000-relational-phase2.ts`, registered in `newDataSource()` in `db/database.ts`. They run under the existing advisory lock (X-1) in `migrate.ts`. `migrationsTransactionMode: 'all'` puts all pending migrations in one transaction, so a failure rolls back both (spec "If a migration fails").

Data flow is unchanged: upload → `DemosService` → `parseDemo` (child) → `saveMatch` (now about 12 tables) → `match()` → `loadMatch` → analysis in JS → API.

## Data model

**Domain types**: no change to `backend/src/types.ts`, `frontend/src/app/types.ts`, `DemoMeta`, `SteamState`, `StoredValveMatch` or `CoachState` (A-1). `MATCH_DATA_VERSION` is **not** bumped (FR-13).

The full table, column and enum reference is in [schema.md](./schema.md). Key rules:

- **Enums (FR-2, D-6)**: `demo_status`, `demo_source`, `valve_match_status`, `valve_mode`, `side`, `team`, `hit_group`, `utility_type`, `coach_role`, `coach_turn_kind`, `coach_block_type`. They are TypeORM `type: 'enum'` columns with `enumName`. `side` and `team` are shared by several tables. TypeORM's `createTable`/`addColumn` skip a type that already exists (`hasEnumType` in `PostgresQueryRunner`), and `dropTable` doesn't drop types, so `down()` leaves them behind (harmless: a new `up()` reuses them).
- **Number domains (FR-4)**:
  - `integer` for ticks, rounds and every value the parser rounds or the game sends as an int: `x/y/z`, snapshot `yaw`, `distance`, speeds, `health`, equip value, `balance`, `damage`, scores, `walkable`, `bounds`, `tick_rate`, `rank_type`.
  - `double precision` for the fractional values (`victim_flash_duration`, blind `duration`, and shot/sighting `pitch`/`yaw` in 0.1°). PostgreSQL 12 and later print float8 in the shortest form that reads back exactly, and the README requires 14 or newer, so the values round-trip bit for bit.
  - `bigint` with a `bigintNumber` transformer (node-pg returns int8 as a string) for `demos.size` (the upload limit is 2 GiB, one byte more than int4 holds, `demos.controller.ts`) and `steam_state.gc_logon_id` (`crypto.randomInt(1, 2 ** 32)` in `qr-login.service.ts`).
  - No `real` anywhere.
- **Timestamps**: `timestamptz` with the `isoTimestamp` transformer, which takes an ISO string in and returns `Date.toISOString()` out (ADR-7). Every app value comes from `toISOString()`, so it round-trips exactly.
- **Arrays (A-2)**: `demos.team_a/team_b text[]`, `kills.victim_grenades text[] NOT NULL`, `valve_matches.rank_types integer[]`, and `parsed_matches.walkable integer[] NOT NULL`, flattened as `[x0, y0, x1, y1, ...]` (`'{}'` when empty). For optional arrays NULL means absent and `'{}'` means empty.
- **Keys (ADR-4)**:
  - Ordered child tables use `(demo_id, ordinal)`, or `(demo_id, parent_ordinal, ordinal)` for `round_players`, `kill_snapshots` and `coach_content_blocks`.
  - The foreign keys to the parent are composite with `ON DELETE CASCADE`: `parsed_matches` → `demos`, children → `parsed_matches`, grandchildren → their parent row, and coach rows → `coach_reviews` → `demos` (FR-1, FR-3).
  - The PK prefix doubles as the FK index.
  - `match_players` is also `UNIQUE (demo_id, steam_id)`.
  - Event steamIds (`attacker`, `victim` and so on) and `round` numbers are plain columns, not FKs (spec edge case, ADR-4).
- **Coach (ADR-5, ADR-6)**:
  - `coach_turns.ordinal` 0 is the report content (`kind = 'report'`, `role = 'assistant'`), and `chat[i]` is ordinal `i + 1` (`kind = 'chat'`).
  - `content_text` is non-null exactly when the turn's content is a string (user messages). Otherwise the content is the ordered blocks.
  - Blocks: `type` is one of `text|thinking|redacted_thinking|other`. Typed columns hold the modeled fields: `text`, `citations_null`, `thinking`, `signature` and `data`. `raw jsonb` is used only for `other`.
- **Steam**:
  - The nested groups become prefixed nullable columns: `identity_*`, `gc_*`, `latest_share_code`, `last_check_at`, `last_error` and `list_owner`, plus the existing `refresh_token_enc`/`auth_code_enc`.
  - A group is present when its key column is non-null (`identity_steam_id`, `gc_connected_at`). A group that is only partly set, or `gc` without `refresh_token_enc`, makes `readSteamState` throw `UnreadableRowError('Steam state')`, as `SteamStore.open` does today.
  - No plaintext column exists (FR-10).
- **Kept as is**: `settings` (A-5) and the `updated_at`/`saved_at` columns. New tracing column: `coach_turns.created_at` (not part of the domain, never read back).
- **Storage files**: unchanged (`data/demos`, `reports`, `maps`, `legacy-json`).
- **Cache size**: about 40–60k rows for a 30-round demo (shots and sightings are most of them). With row headers, the repeated `demo_id` and the PK indexes, expect roughly 5–10 MB per demo against roughly 2–3 MB of TOAST-compressed `jsonb` today. That is the 2–4x the spec expects, and the README will mention it.

### Migration phase 1 (`1766600000000-relational-phase1.ts`)
All steps use the `QueryRunner` schema API and the query builder on `runner.manager` with table names, not entity classes, so the migration stays frozen.
1. `demos`:
   - Add the typed columns, all nullable.
   - Read `id, meta` with `createQueryBuilder().select(...).from('demos', 'd').getRawMany()`.
   - Validate and map each row in JS (a literal copy of the codec), then `update('demos').set({...}).where('id = :id')`.
   - `changeColumn` to NOT NULL for `file_name`, `size`, `uploaded_at` and `status`.
   - Drop `meta`.
2. `steam_state`:
   - Add columns.
   - Map the single row.
   - Insert one `valve_matches` row per entry of `state.matches`, chunked.
   - Drop the `steam_state_no_plaintext` check (`dropCheckConstraint`), then drop `state`.
3. Create `coach_reviews`, `coach_turns` and `coach_content_blocks`. Convert each `coach_states` row (blocks through the frozen copy of `encodeBlock`), then drop `coach_states`.
4. `json_import`: add six `integer NOT NULL DEFAULT 0` columns, copy from `counts`, then drop `counts`.
5. A value that doesn't match the expected shape fails the migration with a `StartupError` that names the table, the id and the field, never the value (DQ-1). Unknown extra keys in `meta` or `state` are dropped, and their key **names** are logged as a warning.
6. `down()` drops the four new tables and the added columns. It is not a data rollback: restore the `pg_dump` (A-7).

### Migration phase 2 (`1766700000000-relational-phase2.ts`)
1. `dropTable('parsed_matches')`. That is the only data dropped, by design (D-4, FR-13).
2. Create the new `parsed_matches` and the ten child tables with their composite FKs.
3. `down()` drops the eleven tables (A-7).

After phase 2, `load()` finds `ready` demos with no parsed row and re-queues them (`demos.service.ts` lines 109–116). A missing `.dem` ends as `error` with "The demo file is missing (data/demos/<id>.dem). Upload it again." `error` demos stay `error`.

## API
No change. Every endpoint, request and response stays as it is (out of scope). The existing error cases stay too: 404 "Demo is queued"/"Demo is parsing" while a demo waits for its re-parse, 404 "Parsed data missing", and the review's "unreadable" error from `UnreadableRowError`.

## Frontend
No change. The e2e tests fake every API call and are unaffected.

## Coach / digest impact
`buildDigest` and its token cost: none, because it gets the same `MatchData`. Coach persistence changes as described: one insert of two turns per chat answer instead of a rewrite of the whole state. Replay builds the same `messages` array from `readReview`, with thinking signatures byte-identical (FR-6, FR-7). One small behavior change: two chat answers that are saved at the same time for the same demo now conflict on `(demo_id, ordinal)`, and the second gets "The answer could not be saved". Today the second one silently overwrote the first.

## Decisions (ADRs)

### ADR-1: How phase 1 restructures the existing tables
- Context: `parsed_matches` and `coach_states` have FKs to `demos`. The conversion must run in one transaction, without raw SQL (FR-17), and without losing data (FR-12).
- Options: A) alter `demos`, `steam_state` and `json_import` in place (add columns, fill them in JS, set NOT NULL, drop the jsonb column), and create new coach and Valve tables / B) create `*_v2` tables, copy, drop the old ones, rename, and recreate every FK / C) fill the columns with SQL `UPDATE demos SET file_name = meta->>'fileName' ...` (raw SQL, a new X-n).
- Decision: **A**.
- Consequences: table names and the FKs from `parsed_matches`/`coach_states` stay valid, and the stores are small (hundreds of rows), so the per-row updates in JS are fast. Validation happens in JS with clear messages (DQ-1). B adds FK churn for no gain. C is faster but is raw SQL with jsonb operators, which is exactly what the feature removes, and it can't give the per-field validation.

### ADR-2: Bulk write of a parsed match
- Context: a 30-round demo is about 40–60k rows. FR-16 allows 2 s. PostgreSQL allows 65,535 bind parameters per statement.
- Options: A) TypeORM `InsertQueryBuilder` with `updateEntity(false)` (no RETURNING, no entity merge), in chunks of `min(1000, floor(60000 / columns))` rows / B) one `INSERT ... SELECT * FROM unnest($1::int[], $2::text[], ...)` per table (raw SQL, new X-5) / C) `COPY FROM STDIN` through `pg-copy-streams` (new dependency) / D) the repository `save()` with cascades on entity relations.
- Decision: **A**, measured on a real demo in the first phase 2 step. If it misses 2 s, use B, pending DQ-2.
- Consequences: A stays within the TypeORM rules, and the transformers (`sanitizeText`) still apply. Its cost is TypeORM's per-value SQL building, which is the reason for the early measurement. B is the fastest pure-`pg` option but needs a new raw SQL exception. C adds a dependency and stream handling inside `db.tx`. D does a SELECT per entity before it inserts and is far too slow for 50k rows.

### ADR-3: Reading a parsed match back
- Context: FR-16 allows 500 ms on an LRU miss. Insights loads every ready demo, of which only 5 are cached.
- Options: A) one query per table through the query builder `getRawMany()` with explicit aliases and `ORDER BY` key, inside a read-only `REPEATABLE READ` transaction (`ds.manager.transaction('REPEATABLE READ', ...)`), with the assembly done in JS / B) repository `find` with `relations` (joins) / C) A's queries run in parallel on the pool, without a transaction.
- Decision: **A**.
- Consequences: about 12 queries on one connection give a consistent snapshot, and raw rows skip TypeORM's entity hydration (the match tables need no read transformer: int, float8, bool, text, enums and arrays all arrive typed from node-pg). B builds a cartesian join (kills × snapshots × ...) and hydrates entities, which is slow. C saves little, because the JS side is single-threaded anyway, and it gives up the snapshot. The status gate in `match()` already prevents reading during a rewrite, so the snapshot is defence in depth.

### ADR-4: Keys for child rows
- Context: FR-4 needs order kept, and FR-3 needs cascades. The spec edge case says event steamIds are not FKs.
- Options: A) composite natural keys `(demo_id, ordinal)` and `(demo_id, parent_ordinal, ordinal)` with composite FKs / B) surrogate `serial` ids plus an `ordinal` column and a single-column FK / C) A plus FKs from events to `rounds (demo_id, number)` and to `match_players`.
- Decision: **A**.
- Consequences: rows are readable in psql (`WHERE demo_id = '...' ORDER BY ordinal`). The PK prefix serves the cascade deletes and the per-demo reads, so no extra indexes are needed (A-6), and inserts need no RETURNING. Rounds keep their `number` as a column, so a synthetic match with any round numbers still round-trips. B adds sequences and a lookup from parent id to child for every insert. C would make a save fail on world kills, bots, or an event in a round the skeleton doesn't contain, so a valid parse could become `error`.

### ADR-5: Where the report content lives
- Context: `CoachState.reportContent` is blocks without a chat turn. FR-1 needs blocks to have an FK to their turn.
- Options: A) the report is turn ordinal 0 with `kind = 'report'` / B) blocks get a nullable `turn_ordinal` (null means report), which can't be in a PK / C) a separate `coach_report_blocks` table.
- Decision: **A**.
- Consequences: one block table and one FK path. Replay order equals ordinal order (report, then chat 1..n). `readReview` checks that turn 0 exists with `kind = 'report'` and that the chat ordinals are 1..n, contiguous. B breaks the PK rule, and C duplicates the block columns and the codec.

### ADR-6: Which blocks go into typed columns
- Context: thinking signatures must replay byte-identically (FR-6). The spec risk asks what happens to a modeled type that gains a field. The SDK's `BetaTextBlock` always carries `citations: Array | null` (`node_modules/@anthropic-ai/sdk/resources/beta/messages/messages.d.ts`), so real text blocks arrive as `{type, text, citations: null}`.
- Options: A) exact key-set match: `text` = `{type, text}` or `{type, text, citations: null}` (recorded in `citations_null`), `thinking` = `{type, thinking, signature}`, and `redacted_thinking` = `{type, data}`, all values strings. Anything else, including a modeled type with an extra or non-null field, goes to `type = 'other'` with the whole object in `raw` / B) model by `type` only and drop unknown fields / C) model by `type` and keep the unknown fields in `raw` next to the typed columns.
- Decision: **A**.
- Consequences: storage is lossless by construction, and the FR-7 test can assert that the shapes the coach produces today never reach `raw`. The schema.md query on `raw IS NOT NULL` shows when the API starts sending something new. B silently loses data. C splits one block across two representations. The cost is the `citations_null` boolean, which exists only to keep `{citations: null}` distinct from an absent key.

### ADR-7: Timestamp columns
- Context: `uploadedAt`, `playedAt`, `foundAt`, `signedInAt`, `connectedAt` and `lastCheckAt` are ISO strings in memory. The goal is SQL that can filter and check them.
- Options: A) `timestamptz` with an ISO transformer (`new Date(s)` in, `toISOString()` out) / B) `text` holding the ISO string.
- Decision: **A**.
- Consequences: real date filters ("stuck in parsing for 10 minutes", "matches found this week") work, and an invalid date fails the insert. Every value the app writes comes from `toISOString()` (`demos.service.ts` line 154, `auth.service.ts`, `qr-login.service.ts`, `valve.service.ts`), so they round-trip exactly. A hand-edited non-canonical string from an old `steam.json` or `index.json` (for example without milliseconds) would come back normalised, which changes no behavior, because sorting uses `localeCompare` on ISO strings of the same format. B keeps any string but gives up typing.

### ADR-8: Writing `valve_matches` on each `SteamStore.update()`
- Context: `update(fn)` replaces the whole state object and must stay one transaction (FR-10). It runs on every status change during a match check or download.
- Options: A) diff `next.matches` against the committed `this.state.matches`: delete the removed share codes, and upsert the new ones and the ones `util.isDeepStrictEqual` reports as changed / B) delete every match row and insert them all again on each update.
- Decision: **A**.
- Consequences: a status change writes one row, and `clear()`/`signedOut()` still work (an empty `matches` deletes everything). It needs the committed state as the baseline, which `update()` already passes as `current` for the secrets. B is simpler but rewrites hundreds of rows per update and makes `updated_at` useless for tracing. Key order of `matches` is not stored (today's `jsonb` doesn't keep it either). Reads are ordered by `share_code`.

### ADR-9: Mapping layer
- Context: the services work on whole domain objects (A-3), and the tables are now about 20.
- Options: A) explicit codec/store functions per aggregate (row ↔ domain), with flat entities that have no TypeORM relations except the FK `@ManyToOne`/`@OneToOne` used for the constraint metadata / B) TypeORM entity graphs with `relations` and `cascade: true`, where the domain object is built from the entity tree.
- Decision: **A**.
- Consequences: absent versus `null`, the walkable flattening, ordinal assignment and block encoding all live in one testable function per aggregate, and the round-trip tests target exactly those functions. B ties the domain shape to the ORM, can't express "absent field", and its cascade save is the slow path rejected in ADR-2.

## Frameworks and libraries
No new dependencies. Everything uses the installed `typeorm` ^1.1.4 and `pg` ^8.23.1 (`backend/package.json`):
- enum columns with `enumName`, and the shared-type handling checked in `node_modules/typeorm/driver/postgres/PostgresQueryRunner.js` (`createTable` skips an existing enum type, `dropTable` leaves types);
- `array: true` columns;
- `InsertQueryBuilder.updateEntity(false)`;
- nested `em.transaction` as a savepoint;
- `transaction('REPEATABLE READ', ...)`.

`node:util` `isDeepStrictEqual` does the Valve diff. Considered and not chosen: `pg-copy-streams` (ADR-2 C), kept only as a fallback behind DQ-2.

## Implementation outline
**Phase 1**
1. Measure the baseline before any change: save, LRU-miss load and `GET /api/insights` over 20 demos, on the current code, recorded in the dev log (FR-16 "before"). Touches `backend/src/demos/demos.service.ts` (temporary timing only).
2. Enums and transformers: `backend/src/db/enums.ts` (new), `isoTimestamp`/`bigintNumber` in `backend/src/db/entities.ts`.
3. Phase 1 entities (`DemoRow` with typed columns, `CoachReviewRow`, `CoachTurnRow`, `CoachBlockRow`, `SteamStateRow` with typed columns, `ValveMatchRow`, `JsonImportRow` with typed columns): `backend/src/db/entities.ts`.
4. Phase 1 migration with the conversion and validation, registered in `newDataSource`: `backend/src/db/migrations/1766600000000-relational-phase1.ts` (new), `backend/src/db/database.ts`.
5. Demo codec and the `DemosService` switch (`load`, `flush`, `saveResult` demo part): `backend/src/demos/demo-codec.ts` (new), `backend/src/demos/demos.service.ts`.
6. Coach store and the `CoachService` switch (`state`, `report`, `chat` append): `backend/src/coach/coach-store.ts` (new), `backend/src/coach/coach.service.ts`.
7. Steam split (`steamRowValues`, `writeSteamState`, `readSteamState`, the `valve_matches` diff), X-2 retired: `backend/src/steam/steam-store.ts`.
8. JSON import of demos, reviews, Steam and counts through the codecs: `backend/src/db/json-import.ts`.
9. Phase 1 tests:
   - round trips (DemoMeta with absent fields, SteamState with several matches, CoachState with text, thinking and redacted thinking blocks, plus an unknown block in `raw`);
   - out-of-enum inserts rejected;
   - a migration test that seeds an old-format schema (a DataSource with only the first two migrations plus `jsonb` rows), then opens the full app and compares;
   - the rewrites of `database`, `demos`, `coach`, `steam`, `valve`, `json-import` and `bootstrap`.

   Files: `backend/test/*.test.ts`.
10. Phase 1 docs: `docs/relational-data-model/schema.md` (adjust if needed), plus `CLAUDE.md` and `README.md` (storage layout, X-2 retired, the `pg_dump` step, the disk size note).

**Phase 2**

11. Phase 2 entities and migration: `backend/src/db/match-entities.ts` (new), `backend/src/db/migrations/1766700000000-relational-phase2.ts` (new), `backend/src/db/database.ts`.
12. `saveMatch`/`loadMatch`/`readParsedIndex` with chunked inserts, then measure them against FR-16 on a real 30-round demo at once (ADR-2, DQ-2): `backend/src/db/match-store.ts` (new).
13. `DemosService` switch (`load` parsed index, `saveResult` with `saveMatch` in the same tx, `match` with `loadMatch`, the missing-`.dem` check in `parse`): `backend/src/demos/demos.service.ts`.
14. JSON import of `parsed/*.json` through `saveMatch` in a savepoint. A file whose `version !== MATCH_DATA_VERSION` is skipped and re-parsed: `backend/src/db/json-import.ts`.
15. Phase 2 tests: the `MatchData` round trip, cascade delete leaving zero rows, a failed save in the middle of a transaction leaving no rows, re-queue after the migration, a missing `.dem` ending `error`, and coach rows surviving a re-parse. Files: `backend/test/*.test.ts`.
16. Measure FR-16 (save, load, insights) against the baseline and update the docs: dev log, `CLAUDE.md`, `README.md`, `schema.md`.

## Risks and mitigations
- **Save or load time (FR-16)**: measured in step 12, before the services are switched. The fallback is DQ-2 (unnest, X-5). For loads, `getRawMany` already skips hydration. If Insights misses 2x, profile the assembly first.
- **A parser value outside the column domain** (for example a non-integer `health`, or a missing `round`): the insert fails, and the demo becomes `error` with "Could not save the parsed match", so it is visible rather than stored wrong. The round trip on a real demo in step 12 catches this early.
- **Enum types shared across tables**: verified in the installed TypeORM source (createTable checks `hasEnumType`). `dropColumn` of an enum column does try to drop its type, so no migration drops a column of a shared enum. After `down()`, the types stay behind, which is harmless and documented.
- **`-0` and `undefined`-valued keys**: integer columns store `-0` as `0`, and an `undefined`-valued key comes back absent. Today's jsonb (`JSON.stringify`) does the same, so behavior is unchanged. The round-trip tests must not use them (Spec feedback 1).
- **Thinking text with U+0000 or a lone surrogate**: `sanitizeText` changes it, as today's `toJsonb` does, so the signature would no longer match. The behavior is unchanged, and the model doesn't emit these characters in practice.
- **Re-parse backlog after phase 2**: the existing queue handles it, and the README says that Insights fills up gradually.
- **Damaged old rows in phase 1**: the migration fails with the table and id and leaves the data unchanged (DQ-1). The README explains how to fix or delete the row.
- **Mechanical test rewrite**: large. The codecs get direct unit round-trip tests, so the service tests mostly swap `.meta`/`.state` access for codec calls.
- **TypeORM upgrades**: also recheck `updateEntity(false)`, savepoint nesting and the enum-type handling. Add these to the CLAUDE.md "TypeORM rules" note.

## Raw SQL (exceptions)
- X-1 (advisory lock), X-3 and X-4 (test only): unchanged.
- **X-2 retired.** The `steam_state_no_plaintext` CHECK is dropped in phase 1 together with `state`. Its guarantee now comes from the schema itself: no plaintext secret column exists, only `refresh_token_enc` and `auth_code_enc` (FR-10).
- The single-row `id = 1` checks stay as they are.
- No new raw SQL. X-5 exists only if DQ-2 is answered (a).

## Spec feedback
1. FR-4 asks for `deepStrictEqual`, which tells `-0` apart from `0` and an `undefined`-valued key apart from a missing key. Neither survives today's `jsonb` or integer columns. The round-trip tests should build data without `-0` and without `undefined`-valued keys, which is what the parser produces after JSON today.
2. `failWrites()` rejects at the start of `db.tx`, so it can't show that a failure in the middle of a transaction leaves no partial event rows (FR-8 acceptance). That test needs a failure after some inserts, for example an out-of-enum `hitgroup` in the last `hurts` row, or a mocked `saveMatch` that throws after the `shots` chunks.
3. FR-16's "twice as long as before" needs a baseline measured on the current code before phase 2 lands (outline step 1).
4. FR-6 mentions keeping the order of `matches` keyed by share code. Today's `jsonb` doesn't keep object key order either, so the design keeps the key set and reads ordered by `share_code` (ADR-8). `rankTypes` order is kept (it is an array column).
5. FR-15: a `parsed/*.json` whose version differs from `MATCH_DATA_VERSION` (an older shape) is skipped and re-parsed instead of written, and `counts.parsed` counts only the written ones. The outcome is the same as today, where `load()` re-queues it anyway.
6. The behavior change in concurrent chat saves (Coach section) is not in the spec. It is an improvement (no lost turn), but the spec says "behaves exactly as before".
7. A text block from the API carries `citations: null`. The spec's minimum column list for FR-7 doesn't cover it. The design adds `citations_null` so those blocks don't land in `raw` (ADR-6).

## Design questions
DQ-1 [non-blocking] If the phase 1 migration finds a stored value with the wrong shape (for example a coach state that today throws `UnreadableRowError`, or a demo with an unknown `status`), what should it do? (options: a) fail the migration with a message naming the table, row id and field, leave all data unchanged, and let the user fix or delete the row in psql using the README steps / b) skip the row, write its JSON to `data/legacy-json/unconverted/<table>-<id>.json`, and go on. Recommended: a, because nothing is lost, the transaction guarantees the old data stays, such rows are practically never written by the app, and b adds file writes inside a migration whose rollback can't undo them.)

DQ-2 [non-blocking] If the measured save of a 30-round demo through the TypeORM query builder misses FR-16's 2 s, what should we do? (options: a) allow a new raw SQL exception X-5: one `INSERT ... SELECT FROM unnest(...)` statement per large event table (`shots`, `sightings`, `kill_snapshots`, `hurts`) in `db/match-store.ts` / b) relax FR-16 to the measured time / c) add `pg-copy-streams` for `COPY`. Recommended: a, because it is the fastest option without a new dependency, it stays inside one file and `db.tx`, and it only applies if the measurement fails.)
