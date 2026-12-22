# Real database (PostgreSQL) instead of JSON files — Technical design

Status: Approved-ready
Spec: ./spec.md
Last updated: 2026-12-22

## Summary
The backend gets a small database layer, `Database` (new, `backend/src/db/database.ts`), built on the **TypeORM 1.x** ORM with its PostgreSQL driver (`pg`), as the user decided (Q-4). This supersedes spec assumption A-7 ("plain `pg`, no ORM"), see Spec feedback 7. The layer owns one TypeORM `DataSource` configured with `DATABASE_SCHEMA`, and it provides a `tx()` helper with after-commit hooks, safe error messages and a jsonb sanitiser applied as a column transformer. Tables are TypeORM entities (new, `backend/src/db/entities.ts`). The schema is created by versioned TypeORM migration classes (new, `backend/src/db/migrations/`), which are imported as classes, so no asset files have to be copied. Nest builds the database through an async factory provider at bootstrap. That factory connects within the 7 s startup budget, takes a per-schema advisory lock on one dedicated connection, runs the pending migrations and the one-time JSON import on that same connection, and then releases the lock. The stores (`SteamStore`, `SettingsService`, `DemosService`) are built by async factories too, so each loads its in-memory copy before any dependent service (`ValveService`, `AuthService`, the guard) is created. Hot reads stay synchronous from memory. Writes become async and are serialized per store. Each logical change is one transaction, and memory changes only after the commit. The two Steam secrets are kept in their own ciphertext columns, encrypted with AES-256-GCM from `node:crypto`. The key comes from `STEAM_SECRET_KEY`, read at call time. Tests run against a real PostgreSQL, using one throwaway schema per test process inside `TEST_DATABASE_URL`. New dependencies are `typeorm` and `pg`. `@nestjs/typeorm` is deliberately not used (ADR-1b).

Raw SQL is used in exactly four places, X-1 to X-4, all listed under "Raw SQL (exceptions)" and approved by the user with Q-4. Every runtime read and write goes through TypeORM repositories. A parse result that can't be saved marks the demo `error`, and the user retries by uploading the file again (Q-1). There is no API, frontend or `types.ts` change.

## Architecture

### Where logic lives
| Piece | Location | Responsibility |
|---|---|---|
| Database layer | `backend/src/db/database.ts` (new) | Reads `DATABASE_URL`/`DATABASE_SCHEMA` when the factory runs (FR-2). Builds the TypeORM `DataSource` and retries `initialize()` within the startup budget (spec 5.2). Attaches the pool error listener. Provides `ds`, `repo(Entity)`, `tx(work, manager?)` (TypeORM `EntityManager.transaction` plus `afterCommit(cb)`), `close()` and `DbError` wrapping (FR-11). |
| Entities | `backend/src/db/entities.ts` (new) | `DemoRow`, `ParsedMatchRow`, `CoachStateRow`, `SettingsRow`, `SteamStateRow`, `JsonImportRow`, plus the `jsonb` transformer `sanitizeJsonb` (`toJsonb()`). These are persistence shapes only. The stores map them to the existing domain types. |
| Schema migrations | `backend/src/db/migrations/1766400000000-initial-schema.ts` (new), `backend/src/db/migrate.ts` (new) | Migration v1 is written with the TypeORM `QueryRunner` schema API (`createTable`, `Table`, `TableForeignKey`, `TableCheck`). `migrate.ts` runs TypeORM's `MigrationExecutor` on the locked startup connection, in `transaction = 'all'` mode, and refuses to start if the database has a migration the code doesn't know (FR-22). |
| JSON import | `backend/src/db/json-import.ts` (new) | One-time import of `index.json`, `parsed/*.json`, `reports/*.chat.json`, `settings.json` and `steam.json` in one TypeORM transaction on the locked startup connection. After the commit it moves the files to `legacy-json/`, and it retries the move on later starts (FR-12 to FR-16, FR-18b). Uses `readJson`/`UnreadableFileError` from `storage.ts`. |
| Secret crypto | `backend/src/steam/secret-crypto.ts` (new) | `secretKeyState()`, `encryptSecret(plain, field)`, `decryptSecret(ct, field)`, `SecretKeyError`. Reads `process.env.STEAM_SECRET_KEY` on every call (FR-17, FR-18). |
| File storage leftovers | `backend/src/storage.ts` | Keeps `DATA_DIR` and `DIRS` (without `parsed`), plus `readJson`, `retryLocked`, `UnreadableFileError` and `START_ATTEMPTS` for the importer. `writeJson` is **deleted** (FR-1 grep check). |
| Stores | `steam-store.ts`, `settings.service.ts`, `demos.service.ts`, `coach.service.ts` | Same public roles as today. Startup loads go through a static `open(db)`, and writes are async and run through `db.tx` with repositories from the transaction's `EntityManager`. |
| Callers made async | `auth.service.ts`, `valve.service.ts`, `qr-login.service.ts`, `demos.controller.ts`, `coach.controller.ts` | `await` every store write so FR-5 errors reach the request. Checks of the form "validate, then write" move inside the update function. |
| Bootstrap | `backend/src/app.module.ts`, `backend/src/main.ts` | Async factory providers. `NestFactory.create(..., { abortOnError: false })` inside a try/catch prints a `StartupError` message and exits with code 1. The `HOST` lines stay as they are (FR-24). |

### Startup order (FR-9)
```mermaid
flowchart TD
  A[main.ts: loadEnvFile, NestFactory.create] --> B[Database factory: read DATABASE_URL/SCHEMA, new DataSource + initialize, retry within 7 s]
  B --> L[startup QueryRunner: createSchema if needed, pg_advisory_lock per schema]
  L --> C[migrate: MigrationExecutor on the locked runner, transaction all]
  C --> D[importJson: one transaction on the locked runner, then move files]
  D --> U[pg_advisory_unlock, release runner]
  U --> E1[SteamStore.open: load row, decrypt secrets = FR-18a key check]
  U --> E2[SettingsService.open: load row]
  U --> E3[DemosService.open: load demos + parsed versions, re-queue]
  E1 --> F[QrLoginService, ValveService constructor resets interrupted downloads]
  E3 --> F
  E1 --> G[SteamAuthGuard, AuthService, CoachService, controllers]
  E2 --> G
  F --> G
  G --> H[app.listen on HOST:PORT]
```
A failure at B, L, C, D or E1 rejects `NestFactory.create`. `main.ts` then prints only `error.message` for a `StartupError`, `UnreadableFileError` or `SecretKeyError` (all of these are written to be safe), and calls `process.exit(1)`. For other errors it prints `name` and `code` only, with no `detail`, `query` or `parameters`.

### Request-time data flow
Upload, parse and analysis work as before. The differences are:
- `DemosService.match(id)`: LRU of 5 hit → return. Miss → `parsedRepo.findOne({ where: { demoId: id }, select: { demoId: true, data: true } })` → cache it.
- A finished parse sends its `MatchData` and the new `DemoMeta` to the **demo writer** (ADR-5), which writes both in one transaction (FR-4).
- Coach `report()`/`chat()` load the `CoachStateRow` and stream from Claude. The `save` callback, now async, upserts the row before `done` is sent. The `.md` copy is still written to `data/reports/` (spec Q-4).
- Steam: `store.get()` comes from memory (the guard stays sync, FR-7). `store.update(fn)` is queued on the store's chain, runs one transaction, and swaps memory after the commit (FR-5, FR-6).

## Data model

### Types
No change to `backend/src/types.ts` or `frontend/src/app/types.ts`. `MatchData` is unchanged, so **`MATCH_DATA_VERSION` is not bumped** (it stays `2`). The backend-internal types (`DemoMeta`, `SteamState`, `CoachState`, `Settings`) keep their shapes. New internal types: the entity classes, `Tx` (`{ em: EntityManager; afterCommit(cb) }`), `DbError`, `UnreadableRowError`, `SecretKeyError` and `StartupError`, all in the new files above.

### Entities (`backend/src/db/entities.ts`, new)
Every column declares its `type` and `name` explicitly. ts-node runs with `--transpile-only`, so TypeORM must not rely on `design:type` metadata for anything other than plain strings and numbers. Relations use lazy `() => Entity` references to avoid import cycles.

| Entity → table | Columns | Notes |
|---|---|---|
| `DemoRow` → `demos` | `id` text PK (first 16 hex of SHA-1, FR-20), `meta` jsonb (`DemoMeta` as stored today), `updated_at` timestamptz (`@UpdateDateColumn`) | Parent of the two tables below. |
| `ParsedMatchRow` → `parsed_matches` | `demo_id` text PK, `version` integer (FR-19), `rank_type` integer nullable (FR-19), `data` jsonb (whole `MatchData`, spec Q-2), `saved_at` timestamptz | `@OneToOne(() => DemoRow, { onDelete: 'CASCADE' })` + `@JoinColumn({ name: 'demo_id' })`. |
| `CoachStateRow` → `coach_states` | `demo_id` text PK, `state` jsonb (`CoachState` incl. the full `reportContent` with thinking blocks, FR-16), `updated_at` | Same cascading one-to-one to `DemoRow`. |
| `SettingsRow` → `settings` | `id` smallint PK (always 1), `steam_id` text nullable, `name` text nullable, `updated_at` | `@Check('id = 1')`. |
| `SteamStateRow` → `steam_state` | `id` smallint PK (always 1), `state` jsonb (`SteamState` without `gc.refreshToken` and `fetch.authCode`), `refresh_token_enc` text nullable, `auth_code_enc` text nullable, `updated_at` | `@Check('id = 1')` and `steam_state_no_plaintext` (below). Ciphertext format `'v1:' + base64(iv‖tag‖ciphertext)`. |
| `JsonImportRow` → `json_import` | `id` smallint PK (always 1), `imported_at` timestamptz, `counts` jsonb (`{demos, parsed, reviews, steam, settings, skipped}`), `files_moved_at` timestamptz nullable (null until the move to `legacy-json/` succeeded, FR-13) | |
| (TypeORM) → `schema_migrations` | `id`, `timestamp`, `name` | TypeORM's own bookkeeping table, renamed with `migrationsTableName: 'schema_migrations'`. |

jsonb columns are declared like this (sketch, not final code):
```ts
@Column({ name: 'meta', type: 'jsonb', transformer: sanitizeJsonb })
meta: DemoMeta;
```

Notes:
- **jsonb handling in TypeORM.** TypeORM's PostgreSQL driver serialises `json`/`jsonb` column values with `JSON.stringify` before handing them to `pg`. That removes the old design's `$n::jsonb` concern, where `pg` would turn top-level JS arrays into Postgres arrays. TypeORM does **not** deal with the jsonb character limits: PostgreSQL rejects `\u0000` and lone surrogates in jsonb. That is why every jsonb column has the `sanitizeJsonb` transformer. Its `to()` walks the value and applies `String.prototype.toWellFormed()` and replaces U+0000 with U+FFFD in every string (keys included). Its `from()` is the identity. Transformers run for repository `save`/`insert`/`update`/`upsert` and for query-builder inserts and updates with entity columns. The rule is therefore "jsonb is written only through repositories or entity-typed query builders, never through `query()`", and a test writes `\u0000` and a lone surrogate through each write path (demo meta, parsed match, coach state, steam state, import).
- **Cascade deletes.** The `ON DELETE CASCADE` foreign keys make `em.getRepository(DemoRow).delete({ id })` one `DELETE` statement that also removes the parsed match and the coach state. It is atomic (FR-4) and makes orphan rows impossible (A-4). The cascade lives in the database (migration), not in TypeORM's entity cascades, so it holds for every delete path.
- **`steam_state_no_plaintext`** CHECK: `state #>> '{gc,refreshToken}' IS NULL AND state #>> '{fetch,authCode}' IS NULL`. It enforces FR-17 in the database itself, so even a coding mistake can't store a plaintext secret in `state`. The expression is SQL text inside the TypeORM `@Check`/`TableCheck` (raw SQL exception X-2).
- When the row is loaded and `state.gc` is non-null, `refresh_token_enc` must be present. If it isn't, that is an `UnreadableRowError` (damaged), never a silent `gc = null` (FR-10).
- **Size:** a `MatchData` is several MB of JSON. In jsonb, with TOAST compression, it takes about the same space as the file or less. Total size is roughly today's `data/parsed/` folder.
- **Files that stay on disk:** `data/demos/*.dem`, `data/tmp/`, `data/reports/*.md`, and `data/legacy-json/` (new, created by the import).

### Migrations (FR-22)
- `DataSource` options: `synchronize: false`, `migrationsRun: false`, `migrations: [InitialSchema1766400000000]` (class references, not globs, so the code works from `src/` under ts-node and from `dist/`), `migrationsTableName: 'schema_migrations'`, `migrationsTransactionMode: 'all'`.
- Migration v1 is written by hand with the `QueryRunner` schema API (`createTable(new Table({...}), true)`, foreign keys with `onDelete: 'CASCADE'`, `TableCheck`). Defaults use `'now()'`. Its `down()` drops the tables in reverse order (used by no runtime path, kept for TypeORM's contract).
- Later migrations can be generated with `typeorm migration:generate` from the entities against a scratch database, then reviewed and committed. That needs a small `backend/src/db/data-source.ts` (new) for the CLI, created when the first schema change after this feature arrives, not now.
- `migrate(db, runner)` in `backend/src/db/migrate.ts` (new): `const exec = new MigrationExecutor(db.ds, runner)`, `exec.transaction = 'all'`. It compares `exec.getExecutedMigrations()` with `db.ds.migrations`. A name in the database that the code doesn't know → `StartupError('The database schema is newer than this version of the app ...')`. Then `exec.executePendingMigrations()` applies the missing ones in one transaction.
- **Locking.** TypeORM has no migration lock of its own (several write-ups confirm the community adds a Postgres advisory lock around `runMigrations`). The design takes a session-level `pg_advisory_lock(hashtext(<schema> || ':cs2coach-startup'))` on the dedicated startup `QueryRunner` and runs both the migrations and the JSON import **on that same runner**. If the connection drops, the lock is gone, but so is every statement on that connection, so nothing can continue without the lock. The lock key includes the schema, so parallel test processes on different schemas don't block each other (FR-15). `pg_advisory_unlock` and `runner.release()` run in `finally`.

### Raw SQL (exceptions)
These are the only places that use SQL text, each with the reason TypeORM can't express it:

| # | Where | SQL | Why not the ORM |
|---|---|---|---|
| X-1 | `db/database.ts` startup | `SELECT pg_advisory_lock(hashtext($1))` / `SELECT pg_advisory_unlock(hashtext($1))` on the startup `QueryRunner` | TypeORM offers row locks (`pessimistic_write` and so on) but no API for PostgreSQL advisory locks. |
| X-2 | Migration v1 and `SteamStateRow` | The CHECK expression `state #>> '{gc,refreshToken}' IS NULL AND state #>> '{fetch,authCode}' IS NULL` | TypeORM's `@Check`/`TableCheck` take the constraint expression as SQL text by design. The ORM has no typed builder for jsonb path operators. |
| X-3 | `test/helpers/temp-database.ts` (test only) | `SELECT nspname FROM pg_namespace WHERE nspname LIKE 'cs2coach_test\_%'` | TypeORM can create and drop schemas (`QueryRunner.createSchema`/`dropSchema`) but can't list them. The catalog query finds leftover test schemas older than one hour. |
| X-4 | `test/database.test.ts` (test only) | `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE ...` | No ORM equivalent. Used to simulate a PostgreSQL restart and check that the pool reconnects and the error listener keeps the backend alive. |

Everything else uses the ORM, including schema creation and dropping (`QueryRunner.createSchema(name, true)` / `dropSchema(name, true, true)`), the test reset (`createQueryBuilder().delete().from(Entity).execute()`, child tables cascade from `demos`), and raw-row assertions in tests (`repo.findOneBy({ id: 1 })` returns the stored columns as they are, ciphertext included).

### Queries the backend needs
None of them needs raw SQL. There are no joins, aggregates or jsonb path queries at runtime. Insights keep aggregating over `MatchData` in JS.

| Need | Used by | TypeORM form |
|---|---|---|
| Load all demo metas | `DemosService.open` | `repo(DemoRow).find()` |
| Load `version` and `rank_type` of every parsed match **without** `data` (FR-19) | `DemosService.open` | `repo(ParsedMatchRow).find({ select: { demoId: true, version: true, rankType: true } })` |
| One row by primary key | `match()`, `CoachService.state()`, `SteamStore.open`, `SettingsService.open` | `findOne`/`findOneBy` |
| Insert or update by primary key | demo writer, coach save, settings | `upsert(row, ['id'])` / `upsert(row, ['demoId'])` inside `db.tx` |
| Update only some columns (unchanged ciphertext must not be rewritten) | `SteamStore` write | `update({ id: 1 }, changes)` when the row exists, `insert` for the first write (ADR-7) |
| Delete a demo with its parsed match and coach state | demo writer | `delete({ id })` + database cascade |
| "Does any app table hold data?" | JSON import (FR-14) | `exists()` on four repositories |
| Delete everything (tests) | `resetDb()` | delete query builder without `where` |
| Migration bookkeeping | `migrate.ts` | `MigrationExecutor` |

### Steam secret format (FR-17)
- Key: `Buffer.from(process.env.STEAM_SECRET_KEY.trim(), 'base64')`, accepted only if the trimmed value matches `^[A-Za-z0-9+/]{43}=$`. That is exactly standard base64 of 32 bytes, so garbage that Node's lenient decoder would accept is rejected (A-12). Anything else counts as `malformed`, and an empty value counts as `missing`.
- Encrypt: `iv = randomBytes(12)`, `aes-256-gcm`, AAD = the field name (`'gc.refreshToken'` or `'fetch.authCode'`). The AAD stops someone swapping the two columns. Output: `'v1:' + base64(iv ‖ tag(16) ‖ ciphertext)`.
- Decrypt: a wrong prefix or length, or an auth-tag failure, throws `SecretKeyError('...STEAM_SECRET_KEY...')`. The message never contains the key or the ciphertext.
- **When each happens:** decrypt runs only in `SteamStore.open()`, which is where the FR-18a startup check happens. In memory, `SteamState` holds the plaintext as today, so `redact()` and `gc-session` stay unchanged. Encrypt runs in `SteamStore`'s write path, and **only for a secret whose value differs from the current in-memory value and is non-empty**. If the value is unchanged, the property is left out of the `update()` call, so TypeORM leaves the column out of the `UPDATE` and the stored ciphertext is never rewritten. A value cleared to null sets the column to null and needs no key (FR-18c).

## API
No endpoint, shape or status code changes for existing data (FR-3), and no new route (FR-24). The table lists only the new error paths that FR-18c and the database bring to existing endpoints.

| Endpoint | New error case | Status / shape |
|---|---|---|
| `PUT /api/valve/config` | `STEAM_SECRET_KEY` missing or malformed. Checked before Steam is called, next to the existing `STEAM_API_KEY` check in `ValveService.saveConfig`. | 400 `"Add a valid STEAM_SECRET_KEY to backend/.env and restart the backend (see README.md)"` |
| `POST /api/valve/connect` | Same check at the start of `QrLoginService.start()`, so the user isn't asked to scan for nothing. | 400, same message |
| QR approval (background) | The key became invalid between start and approval. | Flow state `failed`, error text names `STEAM_SECRET_KEY` |
| Any Steam write (sign-in return, `POST /api/auth/logout`, valve config) | Database unreachable | 500 with a safe message (`DbError`), store and memory unchanged, the same behaviour as a locked `steam.json` today |
| `POST /api/demos/:id/coach/report`, `/chat` | Save failed | SSE `{type:'error', message:'The answer could not be saved. The database is not reachable. Try again.'}` |

The other existing errors stay the same: 400 "Pick your player first", 404 "Demo not found" or "Demo is <status>", and 404 "Parsed data missing" (now meaning there is no `parsed_matches` row).

## Frontend
None. e2e tests fake every `/api` call and need no change (an acceptance criterion). A demo whose parse result couldn't be saved shows the existing "Parse failed" state with its message (`frontend/src/app/pages/library/library.component.html`), and the user re-uploads the file to retry (Q-1). A "Retry" button for failed demos was considered and left for a possible follow-up feature, since it needs a new route and UI work that the spec excludes.

## Coach / digest impact
None. `buildDigest` gets the same `MatchData`. `reportContent` round-trips through jsonb with every key and value intact. Key order is not significant (A-8), and thinking signatures are checked over content, not over JSON key order.

## Store designs

### Database (`db/database.ts`, new)
- `openDatabase(): Promise<Database>` reads `DATABASE_URL` (if missing → `StartupError('DATABASE_URL is not set. Add it to backend/.env, see README.md "Database".')`) and `DATABASE_SCHEMA` (default `public`, must match `^[a-z_][a-z0-9_]{0,62}$`, otherwise `StartupError`).
- `DataSource` options: `type: 'postgres'`, `url`, `schema`, `entities: [...]` (class references), the migration options above, `poolSize: 5`, `connectTimeoutMS` (per attempt, capped by the remaining budget, at most 5000), `logging: false` plus a custom `logger` that discards everything, and `extra: { options: '-c search_path=<schema>', query_timeout: 30000, keepAlive: true, allowExitOnIdle: true }`. `allowExitOnIdle` lets test processes and spawned child scripts exit without an explicit `close()`.
- **Logging is off on purpose.** TypeORM's `QueryFailedError` and its query logger carry the SQL `query` and its `parameters`, which contain stored content and ciphertexts. With `logging: false` and the silent logger, TypeORM never prints them. `DbError` keeps only the SQLSTATE (from `QueryFailedError.driverError.code`) and a caller-given context (FR-11). A test checks that a failed write prints no parameter value.
- **Startup connect (7 s budget):** a new `DataSource` and `initialize()` per attempt. If an attempt fails, `destroy()` it when it initialized and ignore errors, wait 250 ms, and try again until `CONNECT_BUDGET_MS = 7000` (inside the spec's 5 to 9 s). A fresh instance per attempt avoids relying on TypeORM's behaviour after a failed `initialize()`. On failure: `StartupError('Could not connect to PostgreSQL at <host>:<port>, database <db> (<reason>). Check DATABASE_URL in backend/.env.')`. Host, port and database come from `new URL(connectionString)`. `<reason>` maps `ECONNREFUSED`, `ENOTFOUND`, `28P01` (login refused), `3D000` (no such database) or the bare code. The password is never printed.
- **Pool error listener (required):** after `initialize()`, `(ds.driver as PostgresDriver).master.on('error', e => console.error('PostgreSQL connection error (' + code + ')'))`, logging the code only. Without a listener, a dropped idle connection (PostgreSQL restart) would emit an unhandled `'error'` and crash the backend. TypeORM's driver registers its own listener that writes through its logger, which is silent here. The design adds ours regardless, so the behaviour doesn't depend on TypeORM internals. A test with `pg_terminate_backend` (X-4) covers it.
- Startup work on a dedicated runner: `runner = ds.createQueryRunner()`. For a non-`public` schema, `runner.createSchema(schema, true)`. Then advisory lock (X-1), `migrate(db, runner)`, `importJson(db, runner)`, and unlock plus release in `finally`.
- `tx(work, manager = ds.manager)`: `manager.transaction(async em => work({ em, afterCommit }))`, then, after the transaction promise resolves (that is, after the commit), run the `afterCommit` callbacks in order. On error TypeORM rolls back. Errors are rethrown as `DbError` (`QueryFailedError` or driver errors) or unchanged (application errors such as `ConflictException` or `SecretKeyError` thrown inside `work`). `importJson` passes `runner.manager`, so its transaction runs on the locked connection. **Every write in the app goes through `tx()`**, single upserts included. That keeps one error-mapping point and gives tests one place to inject failures.
- `DbError.message = 'Database error (<sqlstate or code>) while <what>'`. It never includes the pg `detail`, `where`, the query, its parameters or the connection string (FR-11).

### SteamStore (FR-4 to FR-7, FR-17, FR-18)
- `static async open(db)` loads the row with `repo(SteamStateRow).findOneBy({ id: 1 })` (missing → `emptyState()`, `rowExists = false`) and decrypts the present ciphertexts. A `SecretKeyError` here aborts the start (FR-18a) and nothing is written. A row that doesn't fit `SteamState` → `UnreadableRowError('Steam state')`.
- `get()` stays sync. `redact()` is unchanged.
- `update(fn, also?)`: `fn` gets a structured clone of the **latest committed** state and either mutates it or returns a replacement state. `also(t)` lets a caller write other tables in the same transaction (settings). All calls are chained (`this.chain = this.chain.then(run, run)`), so overlapping updates apply in order (FR-6). If `fn` throws (for example a `ConflictException` from a check inside it), that call rejects and nothing is written.
- `clear(identity, also?)` = `update(() => ({ ...emptyState(), identity }), also)`.
- The write builds `state` without the two secrets and works out the ciphertext properties as described above. If the row exists it calls `t.em.getRepository(SteamStateRow).update({ id: 1 }, changes)`, and otherwise `insert({ id: 1, ... })`. It registers `afterCommit(() => { this.state = next; this.rowExists = true })` (FR-5). `update()` with explicit properties is used instead of `upsert()` because it is guaranteed to touch only the given columns.

### SettingsService (FR-7)
- `static async open(db)` loads the row into `this.current`. `get()` is sync from memory.
- `write(t: Tx, s)` upserts (`t.em.getRepository(SettingsRow).upsert({ id: 1, steamId, name }, ['id'])`) inside the caller's transaction and sets memory in `afterCommit`. `set(s)` = `db.tx(t => this.write(t, s))`.
- `AuthService.withPlayer` becomes `this.store.update(fn, t => this.settings.write(t, player))`. The manual rollback goes away (FR-4).

### DemosService (FR-8, FR-19, FR-20, delete-while-parse edge case)
- `static async open(db)` loads `demos` into `index` and the `parsed_matches` projection (no `data`) into a map. It then runs today's constructor logic on that map: a non-ready or non-error status → enqueue; ready with no row or `version !== MATCH_DATA_VERSION` → enqueue; a `rank_type` mismatch → fix in memory and mark dirty. No `MatchData` is loaded at startup (FR-19).
- **Demo writer** (ADR-5). Two sets, `dirty` and `purge`, are flushed by one serialized writer:
  - `markDirty(id)` replaces `save()`. `remove(id)` deletes the files and memory synchronously as today, then adds `id` to both `purge` and `dirty`.
  - The writer handles each id in its own `db.tx`. If `purge` has the id, it runs `delete({ id })` on `DemoRow` (the cascade removes the parsed and coach rows). Then, if `index[id]` exists, it upserts the current meta. If neither applies, there is nothing to do. On success the id is cleared from the sets, unless it was marked again meanwhile. On failure it logs a safe message and retries in 1 s (`saveTimer`, `unref`). The request never fails.
  - Because the writer always writes the **current** in-memory value and runs one write at a time, an older write can never overwrite a newer one.
- `parse(id)` result: after the child returns, the result is queued on the **same writer** as one job. Inside the job, right before writing, it checks `this.index[id] === m` and drops the result if the demo was deleted or re-uploaded. Then, in one transaction: purge if pending, upsert the ready meta, upsert the `ParsedMatchRow` (`version`, `rankType`, `data`). Memory (`Object.assign(m, …)`) and `cache.delete(id)` run in `afterCommit`. A `remove()` during this job is queued behind it, so the delete wins.
  - If the result transaction fails: the demo is marked `error` ("Could not save the parsed match: <safe message>"), and that meta goes through the normal retry path. This matches today's `writeJson` failure (ADR-9, decided with Q-1). The user retries by uploading the same file again: `DemosService.add()` already re-queues a demo in `error` when its `.dem` file is still there (`if (this.index[id].status === 'error') this.enqueue(id)`). The library already shows "Parse failed" with the message. No retry route and no button.
- `match(id)`: now `async`, LRU unchanged (A-6). No row → 404 "Parsed data missing". A row whose `data` is not an object → `UnreadableRowError`, never treated as a stale default.
- Test hook: `whenWritten(): Promise<void>` resolves once the writer is idle. It replaces the tests' reads of `index.json`.

### CoachService
- `state(id)` and `view(id)` become async: `repo(CoachStateRow).findOneBy({ demoId: id })`. No row → null. A shape mismatch → `UnreadableRowError` (the `report()` pre-check keeps its "never replace an unreadable review" rule).
- The `save` callback in `run()` becomes `(content) => Promise<void>` and is awaited before `sink.done`. It upserts by `demoId` inside `db.tx`. If the demo was deleted during the stream, the foreign key rejects the insert (SQLSTATE 23503) and the user sees the save error. That is better than today's orphan file.
- `file()` goes away. The `.md` write is unchanged.

### ValveService / QrLoginService / AuthService conversions (R-2)
- `status()`, `startCheck()` and `requestDownload()` become `async` (controllers `await`). `skipDeleted()` awaits its update so the polled status keeps showing `skipped` right away.
- `requestDownload`: the `available`/`failed` check moves **inside** the update function (it throws `ConflictException`/`NotFoundException`), so two concurrent requests can't both queue the same match.
- `saveWithRetry`: `await this.store.update(fn)` inside the existing loop. The `startCheck` failure handler uses `.catch` on the promise in place of `try/catch`.
- `QrLoginService.approve` becomes `async`. It is called as `void this.approve(...)`, never rejects, and sets `failed` with the `SecretKeyError` message when that is the cause.
- `AuthService.handleReturn`: the "previous account" decision moves inside the update function, so it runs on the latest committed state (it replaces today's "read after the last await"). It returns a replacement (switch) or mutates (same account). `valve.reset()` and `qr.cancel()` run only after a committed switch or sign-out. `nameFromDemos` awaits `demos.match`.

### JSON import (FR-12 to FR-16, FR-18b)
Runs inside the Database bootstrap, on the locked startup runner, before any store loads:
1. Find the legacy files in `DATA_DIR`: `index.json`, `settings.json`, `steam.json`, `parsed/*.json`, `reports/*.chat.json`, plus any `*.json.tmp` at those places.
2. Decide (reads through `runner.manager`):
   - A `JsonImportRow` exists. If `filesMovedAt` is null and files are present → retry the move only (FR-13). If `filesMovedAt` is set and files are present → warn and leave them (FR-14).
   - No row, but `demos`, `steam_state`, `settings` or `coach_states` has data (`exists()`) and files are present → warn ("…already holds data; JSON files left in place") and don't import (FR-14).
   - No row, no data, files present → import. Nothing present → no-op.
3. Import, all in one `db.tx(work, runner.manager)`:
   - Read with `readJson(file, fallback, START_ATTEMPTS)` (lock retry budget). Any `UnreadableFileError` for index, settings, steam or chat aborts the import. A damaged `parsed/<id>.json` is skipped and counted (A-9).
   - If `steam.json` has a non-empty `gc.refreshToken` or `fetch.authCode` and `secretKeyState() !== 'ok'` → throw `SecretKeyError` **before any insert** (FR-18b).
   - Insert the demos, the parsed matches whose index entry exists (orphans skipped and logged, A-4), the coach states whose index entry exists (orphans likewise), settings, and steam state (through the same `SteamStore` row encoder, so the encryption path is shared). Then insert the `JsonImportRow` with counts. Large parsed matches are inserted one per `insert()` call so a single statement never carries all of them.
4. After the commit: move each found file to `legacy-json/<same relative path>` with `fs.renameSync` (`mkdirSync recursive` first). If the target exists, add a `.<timestamp>` suffix: files are never overwritten or deleted. Remove `parsed/` if it is left empty. On full success, `update({ id: 1 }, { filesMovedAt: new Date() })`. Any move error → `console.warn` and continue starting (FR-13).
5. Log the one summary line from spec 5.3.

On abort: rollback, nothing moved, and the `StartupError`/`UnreadableFileError`/`SecretKeyError` message is printed by `main.ts`.

## Decisions (ADRs)

### ADR-1: Database access layer: ORM (decided, Q-4)
- Context: the user asked for an ORM instead of hand-written `pg` SQL, with raw SQL only where the ORM can't express a query. The backend is CommonJS (`tsconfig.json`: `module: commonjs`, `moduleResolution: node`, `experimentalDecorators` and `emitDecoratorMetadata` on), NestJS 10, Node 22, runs on Windows through ts-node `--transpile-only`, and builds with plain `tsc` (no asset copying). The workload is about 6 tables, documents read and written whole, no joins or aggregates (see "Queries the backend needs"). Hard requirements carried over: all-or-nothing import in one transaction, a per-schema advisory lock, after-commit hooks, jsonb with sanitising, a 7 s connect budget, a pool error listener, and one throwaway schema per test process.
- Options, checked on 2026-12-22:
  - **A) TypeORM 1.x** (latest 1.1.4, MIT). 1.0 shipped in May 2026 after a long 0.3 period. Engines `^20.19 || ^22.13 || >=24.11`. CommonJS `main` with an ESM build next to it, so `require` works directly. `pg ^8.5.1` is its (optional) peer driver. jsonb: first-class column type, serialised with `JSON.stringify`, which fixes the array pitfall. `\u0000` is not handled, so a column transformer is needed. Transactions: `EntityManager.transaction`. There are global `afterTransactionCommit` subscriber events, but no per-transaction callback, so a 15-line `tx()` wrapper adds that. Advisory locks: no API (X-1). Migrations: TS classes imported by reference, `MigrationExecutor` can run on a given `QueryRunner` (lets the lock, migrations and import share one connection), `'all'` transaction mode. No built-in migration lock (the advisory lock covers it). Cascade: `onDelete: 'CASCADE'` on the relation or `TableForeignKey`. Test schema: the `schema` option plus `QueryRunner.createSchema`/`dropSchema`. Nest: `@nestjs/typeorm` 12.0.3 lists `@nestjs/common ^10 || ^11 || ^12` and `typeorm ^0.3.0 || ^1.0.0-dev` as peers.
  - **B) Drizzle ORM** (stable 0.45.x, 1.0 still at release candidates, Apache-2.0). Ships CommonJS too, and is light and SQL-like. jsonb via `jsonb().$type<T>()` works with node-postgres (the known double-encoding bug was in the postgres.js driver and fixed in 0.33). `\u0000` is not handled. `db.transaction(tx => ...)` has no after-commit hook. Advisory locks through the `sql` template (raw). Migrations: drizzle-kit writes `.sql` files that `migrate()` reads from a folder at runtime. That brings back the asset-copy problem for `dist/`, and it keeps its own journal table and has no lock. Cascade: `references(() => demos.id, { onDelete: 'cascade' })`. The 1.0 RCs keep breaking APIs (removed RQB v1, changed casing and timestamp handling), so adopting 0.45 now means a second migration soon.
  - **C) Prisma 7** (Apache-2.0). Needs a schema file, a `prisma generate` step and, since v7, a driver adapter (`@prisma/adapter-pg` with `pg`). The generated client is ESM-first. CommonJS needs `moduleFormat = "cjs"`, and NestJS users report ESM/adapter runtime errors. `Json` fields work, `\u0000` is not handled. Interactive `$transaction` has no after-commit hook. Advisory locks via `$queryRaw`. Migrations run through the `prisma migrate deploy` CLI (it has its own lock), not inside the app's startup flow, so every test process would have to spawn the CLI for its schema. Cascade: `onDelete: Cascade`.
  - **D) MikroORM 7** (MIT). Native ESM. It can be used from CommonJS only through `require(esm)`, and it requires Node 22.17+, TypeScript 5.8+ and `moduleResolution` `node20`/`nodenext`/`bundler`, which means changing this project's `moduleResolution: node`. JSON type, `em.transactional()`, migrations through `@mikro-orm/migrations` (programmatic, fine), advisory locks via raw `execute`, cascade supported. Its unit-of-work and identity-map model works against this design's memory-first stores: each write would need a forked `EntityManager`, and the identity map would duplicate the in-memory copies.
- Decision: **A, TypeORM 1.x** with the `pg` driver, confirmed by the user (Q-4). Raw SQL only for X-1 to X-4. This supersedes spec assumption A-7 (Spec feedback 7).
- Why A: it is the only candidate that is stable at 1.x, works under CommonJS + ts-node `--transpile-only` with no build or module changes, and runs migrations from imported classes inside the app's own startup flow on a connection we control, so the advisory lock, the migrations and the import share one connection. It covers every query the backend needs without SQL (raw SQL is limited to X-1 to X-4), it is the ORM the NestJS docs centre on, and the project already has decorator metadata enabled.
- Trade-offs accepted: a larger install than `pg` alone, and decorator-based entities. With `--transpile-only`, every column needs an explicit `type` (rule above). `QueryFailedError` carries query parameters, so logging must stay off and errors must be mapped (done in `DbError`). TypeORM had a long slow-maintenance period before 1.0, which is a risk if maintenance slows again. Upsert and transformer behaviour must be covered by tests rather than assumed (the ciphertext byte-for-byte test and the `\u0000` test do that).
- Rejected: B, because 1.0 isn't stable yet, its runtime SQL-folder migrations break from `dist/` and have no lock, and its query-builder style gives little over the old plain-SQL design for whole-document access. C, because of the code generation step, the ESM-first client under a CommonJS Nest app, and CLI-only migrations that can't run inside the locked startup transaction and are slow per test schema. D, because it forces `moduleResolution` and Node minimum changes, depends on `require(esm)` under ts-node, and its unit-of-work model fights the memory-first stores.

### ADR-1b: Use TypeORM directly, without `@nestjs/typeorm`
- Context: `@nestjs/typeorm` gives `TypeOrmModule.forRoot[Async]` and `@InjectRepository`. Its `forRoot` retries the connection 9 times every 3 s by default and logs each failure with the error stack, and it creates the `DataSource` before our code can take the lock and run the import.
- Options: A) a plain `Database` async factory provider that owns the `DataSource` / B) `TypeOrmModule.forRootAsync` with `dataSourceFactory`, `retryAttempts: 0`, and a separate provider for migrations and import.
- Decision: **A**, confirmed by the user (Q-4).
- Consequences: one dependency less. The 7 s budget, the safe startup message, the lock, migrations and import stay in one place, in a guaranteed order before any store loads. The stores take `Database` and call `db.repo(Entity)` / `t.em.getRepository(Entity)` in place of injected repositories, which also matches their `open(db)` factories and makes tests build stores without a Nest module. B was rejected: it costs an extra package and needs care so that Nest's retry logger doesn't print error details.

### ADR-2: Schema migration tooling
- Context: FR-22 asks for versioned migrations, run at startup inside a transaction. `npm run build` (tsc) doesn't copy non-TS assets. The ORM (ADR-1) brings its own migration system.
- Options: A) TypeORM migration classes, imported by reference, run with `MigrationExecutor` on the locked startup runner / B) TypeORM's `dataSource.runMigrations()` with an advisory lock on a separate connection / C) keep the earlier in-house runner with SQL strings.
- Decision: **A**.
- Consequences: no asset copying, no CLI at runtime, and the lock, the migrations and the import share one connection, so a lost connection can't leave a migration running without the lock. v1 uses the QueryRunner schema API, so it contains no hand-written DDL apart from the CHECK expression (X-2). B would work, but two connections mean the lock and the work can come apart. C contradicts the user's ORM decision. Cost: `MigrationExecutor` is a TypeORM class that is less prominent in its docs than `runMigrations`. Upgrades of TypeORM must recheck it (noted in Risks).

### ADR-3: Store layout: jsonb documents vs normalized columns
- Context: the services work on whole objects (`DemoMeta`, `MatchData`, `CoachState`, `SteamState`), and the spec excludes splitting `MatchData` (out of scope).
- Options: A) one jsonb document per record, with columns only where SQL needs them (ids, `version`, `rank_type`, secret ciphertexts, settings) / B) fully normalized entities (`DemoMeta`'s 17 fields, a `ValveMatch` entity, and so on) / C) `json` (text) in place of `jsonb`.
- Decision: **A, with jsonb** (A-8) and the `sanitizeJsonb` transformer.
- Consequences: the mapping stays minimal and new optional `DemoMeta` fields need no migration. `SteamState` is one row rewritten per update. That is fine for a few hundred matches, and it keeps `update(fn)` = one statement = one transaction. The jsonb limits (no `\u0000`, no lone surrogates) are handled by sanitising strings on write. This changes data only in those pathological characters. An ORM makes B tempting, but B would turn every `SteamState` change into multi-row diffs and break the "whole object" contract the services rely on. C would avoid sanitising but gives up the A-8 validation and queryability.

### ADR-4: Startup ordering
- Context: today, loads happen in field initializers and constructors. FR-9 requires store, key check and migration before requests and before `ValveService`'s constructor.
- Options: A) async factory providers (`useFactory: (db) => SteamStore.open(db)`) / B) `onModuleInit` hooks on each service / C) open the database in `main.ts` before Nest and pass the instance in.
- Decision: **A**.
- Consequences: Nest awaits async factories and resolves them in dependency order, so `ValveService`'s constructor always receives a loaded store. The order follows from the DI graph and needs no reasoning about hook order. With B, the order of hooks across providers isn't guaranteed to follow dependencies, and the constructor of `ValveService` would still run before the load. C would work but bypasses DI and needs special wiring in tests. Tests use the same `open(db)` functions in place of `new X()`.

### ADR-5: DemosService write model
- Context: FR-8 requires that memory counts, that writes retry every second, that writes are per row, and that an older write never overwrites a newer one. FR-4 requires one transaction for a parse result and for a delete. A delete must beat a racing parse.
- Options: A) a dirty/purge id set flushed by one serialized writer that always writes the current memory value / B) an append-only operation queue (each change becomes an op, replayed in order) / C) await every write in the request path.
- Decision: **A**.
- Consequences: changes coalesce (a burst of status changes produces one write) and ordering is correct by construction. A parse result rides the same writer, so delete/re-upload races resolve by order. B stores stale intermediate states and needs compaction. C breaks the "memory counts, request never fails" contract. Cost: until a delete is flushed, its rows still exist. Nothing can read them, because memory says the demo is gone and a re-upload purges first.

### ADR-6: SteamStore concurrency and cross-store transactions
- Context: FR-5, FR-6 and FR-4 (sign-in and sign-out write settings and steam together).
- Options: A) an in-process promise chain plus `tx()` with `afterCommit`, with `also(t)` for the settings write / B) `SELECT ... FOR UPDATE` row locking (TypeORM `lock: { mode: 'pessimistic_write' }`) with re-reads inside each transaction / C) merge settings into the `steam_state` row.
- Decision: **A**.
- Consequences: simple and testable, and it matches the single-backend model (two backends on one database are unsupported and only documented, Q-2). B would only matter for several processes. C would blur two stores the spec keeps separate. Memory changes only in `afterCommit`, which keeps "store first, memory second".

### ADR-7: Secret encryption placement
- Context: FR-17 and FR-18. The key must stay outside the database and outside `data/`.
- Options: A) separate ciphertext columns with AES-256-GCM from `node:crypto` and the field name as AAD / B) encrypt the whole `SteamState` JSON / C) pgcrypto `pgp_sym_encrypt` in SQL / D) a TypeORM column transformer that encrypts on write.
- Decision: **A**, with encryption done explicitly in `SteamStore`'s write path, not in a transformer.
- Consequences: only the two secrets are opaque, so the match list stays inspectable with database tools. The CHECK constraint guarantees no plaintext in `state`. Unchanged secrets are never re-encrypted, so a runtime key change can't overwrite valid ciphertext. C sends the key to the database server in every query (it could show up in server logs or `pg_stat_activity`). B makes all Steam state unreadable without the key, including the match list. D would look neat but runs on every save, so it re-encrypts unchanged secrets (breaking FR-18 and the byte-for-byte check), and it would decrypt on every read, hiding the FR-18a startup check inside the ORM.

### ADR-8: Test isolation and write-failure injection
- Context: FR-23. `node --test` runs files in parallel processes. Tests need a way to make writes fail on demand, as `lockFile` does today.
- Options: A) a real PostgreSQL with one schema per process (TypeORM `schema` option + `search_path`), and failures injected by mocking `Database.tx` with `t.mock.method` / B) `pg-mem` (an in-memory emulation, which has a TypeORM adapter) / C) Testcontainers.
- Decision: **A**.
- Consequences: tests use the real SQL, jsonb rules and constraints. B differs in jsonb and constraint behaviour. C needs Docker and is slow on Windows. Because every write goes through `tx()`, one helper, `test/helpers/fail-writes.ts` (new), mirrors `lockFile` (`failWrites(t, db, times)`). One real connection-loss test uses `pg_terminate_backend` (X-4) to check that the pool reconnects.

### ADR-9: A parse result that can't be saved (decided, Q-1)
- Context: in the spec, a failed metadata write is retried, but a failed parse-result write isn't specified. A retry button would need an API route and frontend changes, which the spec excludes (Out of scope, FR-24 "no new route").
- Options: A) mark the demo `error` with a safe message, as today's `writeJson` failure does. Retry by uploading the file again (`add()` already re-queues `error` demos) / B) A plus a "Retry" button and a `POST /api/demos/:id/retry` route / C) keep the `MatchData` in memory and retry the transaction every second.
- Decision: **A**, chosen by the user (Q-1). Message: "Could not save the parsed match: <safe message>".
- Consequences: behaves like today, no API, frontend or type change, and the spec stays as it is. The user must re-upload the `.dem` file to retry, which works only while `data/demos/<id>.dem` still exists (it does unless the user deleted the demo). B can come later as its own small feature and would help with every parse failure. C was rejected because it could keep several MB per demo in memory for as long as the database is down.

## Frameworks and libraries
| Need | Choice | Why | Alternatives considered |
|---|---|---|---|
| ORM (decided, Q-4) | `typeorm` ^1.1 (1.1.4 at check time, MIT) | Stable 1.x, CommonJS entry point, Node `^22.13` supported, jsonb and transactions, migration classes without asset files, `MigrationExecutor` on a given connection (ADR-1, ADR-2) | Drizzle 0.45 / 1.0 RC, Prisma 7, MikroORM 7 (ADR-1) |
| PostgreSQL driver | `pg` ^8 (TypeORM's peer, `^8.5.1`) | Required by TypeORM's postgres driver, CommonJS, MIT | (none, the driver comes with the ORM choice) |
| Nest integration | None (`@nestjs/typeorm` not added) | Full control of connect budget, lock, migrations, import and error output (ADR-1b) | `@nestjs/typeorm` 12.0.3 (peers allow Nest 10 and TypeORM 1.x) |
| Schema migrations | TypeORM migrations + `MigrationExecutor` | Comes with the ORM, runs in the locked startup flow | in-house SQL runner, `node-pg-migrate` (ADR-2) |
| Encryption | `node:crypto` AES-256-GCM | Built in, as the spec requires | pgcrypto, ORM transformer (ADR-7) |
| Tests | `node:test` + a real PostgreSQL | Existing runner | pg-mem, Testcontainers (ADR-8) |

`@types/pg` is no longer needed. The only place that touches the raw pool (the error listener) goes through TypeORM's driver object.

TypeORM 1.0 itself targets ES2023 and needs Node 20 or newer, and this project's `tsconfig` target (`ES2021`) doesn't need to change for that. The local Node version must be 22.13 or newer (check `node -v` before installing).

Minimum server: PostgreSQL 14 or newer. Nothing in the design needs newer features. The README `docker run` example uses `postgres:17` bound to `127.0.0.1` only.

## Test strategy
- **`test/helpers/temp-database.ts` (new)**, imported right after `temp-data-dir.ts`:
  - Gets `TEST_DATABASE_URL` from `process.env`, or else from `backend/.env` through `util.parseEnv`, copying only that key into the process and no other key from the file (decided, Q-3). If it is still unset → throws `"TEST_DATABASE_URL is not set (see README.md, Tests)"` (A-10).
  - Compares host, port and database name with `DATABASE_URL` (process env or `.env`). If they are equal → refuses to run.
  - Sets `process.env.DATABASE_URL = TEST_DATABASE_URL`, `DATABASE_SCHEMA = cs2coach_test_<unixSeconds>_<pid>_<rand6>` and a fixed test `STEAM_SECRET_KEY`.
  - At start, drops leftover `cs2coach_test_*` schemas whose embedded timestamp is more than an hour old (list via X-3, drop via `QueryRunner.dropSchema(name, true, true)`; see Spec feedback 1).
  - Exports `testDb()` (lazily `openDatabase()`, which creates the schema and migrates), `resetDb()` (delete query builder on `demos`, `settings`, `steam_state` and `json_import`, children cascade), `freshSchemaEnv()` for spawned child backends (the BUG-1 test), and an `after` hook that closes the `DataSource` and drops the schema with cascade.
- **`test/helpers/fail-writes.ts` (new)** makes the next N calls to `db.tx` reject with a `DbError`. This replaces `lockFile(t, 'steam.json')` / `'index.json'` in the FR-5 and FR-8 tests. `lock-file.ts` stays for the importer's locked-file case.
- **Rewrites:** in `steam.test.ts`, `valve.test.ts`, `demos.test.ts`, `coach.test.ts` and `storage.test.ts`, use `await X.open(db)` in place of `new X()`. A "restart" becomes a new `open(db)`. The "steam.json unchanged" checks become raw-row comparisons through `repo(SteamStateRow).findOneBy({ id: 1 })`. The BUG-1 child seeds `index.json` and lets the import run, then asserts through the repositories.
- **New suites:** `test/database.test.ts` (connect budget and messages, no password in output, `search_path` and `schema`, migrations once and under concurrency, unknown migration refused, `DbError` hides detail and parameters, pool error listener survives `pg_terminate_backend`), `test/json-import.test.ts` (every spec migration case), `test/secret-crypto.test.ts` (round trip, fresh IV, AAD swap fails, malformed keys, key read at call time), plus store cases in the existing files (serialized updates, rollback, raw row has no plaintext, the FR-18 a/b/c cases with byte-for-byte ciphertext comparison, remove cascade, delete during the parse-result write, `\u0000` and lone surrogate through every jsonb write path).
- `analyzer.test.ts` and the e2e tests are unchanged.
- Q-1 case in `demos.test.ts`: make the parse-result transaction fail with `failWrites`, check the demo is `error` with the "Could not save the parsed match" message and no `parsed_matches` row, then re-upload the same file and check it is re-queued and ends `ready`.

## Implementation outline
1. Add `typeorm` and `pg`. Write the database layer, entities, jsonb transformer and error types: `backend/package.json`, `backend/src/db/database.ts` (new), `backend/src/db/entities.ts` (new).
2. Write migration v1 and the migration runner with the startup lock: `backend/src/db/migrations/1766400000000-initial-schema.ts` (new), `backend/src/db/migrate.ts` (new).
3. Write the secret crypto helper: `backend/src/steam/secret-crypto.ts` (new).
4. Write the test helpers before the store work: `backend/test/helpers/temp-database.ts` (new), `backend/test/helpers/fail-writes.ts` (new).
5. Move `SettingsService` to `open(db)`, a memory copy, and `write(t)`: `backend/src/settings/settings.service.ts`.
6. `SteamStore`: `open(db)`, serialized `update(fn, also)`/`clear`, row codec with encryption and column-selective `update`: `backend/src/steam/steam-store.ts`.
7. Make the Steam callers async (`withPlayer` via `also`, checks inside update functions, key prechecks): `auth.service.ts`, `valve.service.ts`, `valve.controller.ts`, `qr-login.service.ts`, `auth.controller.ts`.
8. `DemosService`: `open(db)`, the demo writer (dirty/purge), async `match`, the parse-result transaction: `backend/src/demos/demos.service.ts`, `demos.controller.ts`.
9. `CoachService` with `CoachStateRow` and an async save; make the controller async: `backend/src/coach/coach.service.ts`, `coach.controller.ts`.
10. Write the JSON import. Trim `storage.ts` (delete `writeJson`, drop `DIRS.parsed`): `backend/src/db/json-import.ts` (new), `backend/src/storage.ts`.
11. Bootstrap: factory providers, `abortOnError: false`, and printing of safe startup errors: `backend/src/app.module.ts`, `backend/src/main.ts` (`HOST` lines untouched).
12. Rewrite and add backend tests: `backend/test/*.test.ts`.
13. Docs: `README.md` (PostgreSQL install or `docker run` bound to 127.0.0.1, the two databases, `.env` keys, key generation command, key-loss recovery, `legacy-json/` privacy warning, the unsupported two-backends note, "re-upload a demo whose parse failed to retry", the `data/` description, Node 22.13+) and `CLAUDE.md` (storage section, env list, test approach, TypeORM rules: explicit column types, writes only through `db.tx` and repositories, logging off, raw SQL only for X-1 to X-4).

## Risks and mitigations
- **R-2 async interleavings.** Mitigation: the serialized store chains, checks inside update functions, and the demo writer. The planner should list every former sync read-then-write site (`requestDownload`, `skipDeleted`, `handleReturn`, `saveConfig`'s `checking` check) with a test for each.
- **Unhandled pool `'error'` crashes the backend.** Mitigation: our own listener on TypeORM's pool, tested with `pg_terminate_backend`.
- **TypeORM leaks query parameters through errors or logs** (stored content, ciphertext). Mitigation: `logging: false`, a silent custom logger, `DbError` built from the SQLSTATE only, and `main.ts` never prints a raw error. A test fails a write that carries a marker value and checks the output.
- **TypeORM behaviour assumed by the design** (jsonb `JSON.stringify`, transformers on every write path, `update()` touching only given columns, `MigrationExecutor` on a given runner, the pool reachable as `driver.master`). Mitigation: each is covered by a test (jsonb array round trip, `\u0000` per write path, ciphertext byte-for-byte, concurrent startup, `pg_terminate_backend`). Recheck after any TypeORM upgrade, as CLAUDE.md already asks for `steam-user`.
- **Decorators under `--transpile-only`.** Column types inferred from `design:type` can come out as `Object`. Mitigation: explicit `type` on every column, and `npm run build` (tsc) plus the test suite run against a real database.
- **jsonb rejects `\u0000` and lone surrogates** (possible in player names or chat text). Mitigation: the `sanitizeJsonb` transformer on every jsonb column and the "no jsonb through `query()`" rule.
- **Hanging queries on a dead connection.** Mitigation: `query_timeout: 30000`, `connectTimeoutMS`, `keepAlive`.
- **Leaking secrets through errors (R-6, FR-11).** Mitigation: `DbError` keeps only the SQLSTATE and a caller-given context. Startup messages are built from parsed URL parts. A test greps the output for the password, the key and a secret value.
- **Mixed-key ciphertexts after a runtime key change** (one secret rewritten under the new key, the other still under the old one). The next start then refuses per FR-18a. This is acceptable and in line with the spec's edge case. README recovery covers it (R-5).
- **Test setup cost (R-1).** Mitigation: the helper fails with one clear message. README gives a single `docker run` plus `CREATE DATABASE cs2coach_test`.
- **Node version.** TypeORM 1.x needs Node 22.13 or newer on the 22 line. Mitigation: README states it, and the planner adds a `node -v` check to the first task.
- **Large `insights` request** loads every ready match whose data isn't in the LRU from the database. That costs about what reading the files costs today. Not optimized (no new requirement).
- **Concurrent chats on one demo can lose a turn.** This exists today with the files too and is not made worse. Out of scope.

## Spec feedback
1. Test schema name: Technical analysis suggests `cs2coach_test_<pid>_<random>`, but PostgreSQL keeps no creation time for a schema, so the "drop leftovers older than one hour" rule can't be applied to that name. The design embeds the creation time: `cs2coach_test_<unixSeconds>_<pid>_<rand>`.
2. FR-18c doesn't say which status code the refused new-secret write returns. The design uses a 400 precheck on `PUT /api/valve/config` and `POST /api/valve/connect`, plus the `failed` flow state on approval.
3. FR-4 says `remove(id)` is one transaction, and FR-8 says demo writes never fail the request. The design honours both: the delete is a single cascading statement, but it runs through the background writer with retry. So the rows disappear right after the request, not before the response. The acceptance criterion "removes … all its database rows" should be checked after `whenWritten()`.
4. The spec doesn't cover a parse result that can't be saved. Resolved within the spec by Q-1 (ADR-9): the demo is marked `error` and the user retries by re-uploading. The spec needs no change for this, but an optional Edge cases line would document it (see "Suggested spec wording changes", S-4).
5. The spec doesn't mention jsonb's character limits (`\u0000`, lone surrogates). They are handled by ADR-3 and the sanitiser.
6. `ValveService.status()`, `startCheck()` and `requestDownload()` become async internally. This isn't listed in the Technical analysis but follows from R-2. The API is unchanged.
7. **A-7 is superseded.** The spec's A-7 ("plain `pg` with hand-written SQL and SQL migration files, no ORM") and the Technical analysis line "new dependency `pg` and dev dependency `@types/pg`" are superseded by the user's ORM decision (ADR-1, ADR-1b, Q-4). The dependencies become `typeorm` + `pg` (no `@types/pg`, no `@nestjs/typeorm`), migrations are TypeORM classes, and raw SQL is limited to X-1 to X-4. Until the spec is updated, this design is the reference for the planner on this point.

### Suggested spec wording changes (not applied, the user decides)
The spec is still correct apart from these lines. None of them blocks the design.

- **S-1 (A-7, Assumptions, required for consistency).** Replace
  `A-7 Driver: plain \`pg\` (node-postgres) with hand-written SQL and SQL migration files, no ORM (smallest change, keeps the existing service structure; an ORM can be chosen by the architect if there is a reason).`
  with
  `A-7 Data access: TypeORM 1.x with the \`pg\` driver, created by the backend's own Database provider (no \`@nestjs/typeorm\`). Schema migrations are TypeORM migration classes. Raw SQL is used only where the ORM has no equivalent (advisory lock, the jsonb CHECK expression, and two test-only catalog queries), as listed in design.md. Superseded the earlier "plain \`pg\`, no ORM" assumption by user decision.`
- **S-2 (Technical analysis, Affected areas, required for consistency).** Replace
  `` `backend/package.json`: new dependency `pg` and dev dependency `@types/pg` (A-7). ``
  with
  `` `backend/package.json`: new dependencies `typeorm` and `pg` (A-7). ``
- **S-3 (Technical analysis, Tests, optional).** Replace
  `` creates schema `cs2coach_test_<pid>_<random>` ``
  with
  `` creates schema `cs2coach_test_<unixSeconds>_<pid>_<random>` (the creation time is in the name, because PostgreSQL stores no schema creation time) `` (Spec feedback 1). In the same bullet, after "reads `TEST_DATABASE_URL`", add "(from the shell, or else from `backend/.env`, copying only that key)" to record Q-3.
- **S-4 (Edge cases, optional).** Add the line
  `- Saving a finished parse fails (database unreachable): the demo is marked failed with a message, nothing half-written is stored, and the user retries by uploading the same file again. No retry button or route is added.`
- **S-5 (Edge cases, optional).** In "Two backends on the same database ...", after "Not supported, documented in README.md." add "No runtime lock prevents it." to record Q-2.

## Design questions
None open. All blocking questions are answered.

Decided:
- Q-1: a parse result that can't be saved marks the demo `error` ("Could not save the parsed match: <safe message>"). The user retries by re-uploading the file. No retry route, button, frontend, API or spec change (ADR-9).
- Q-2: a second app backend on the same database and schema is **documented as unsupported only** (README). No runtime lock (ADR-6).
- Q-3: the test helper reads `TEST_DATABASE_URL` from `backend/.env` through `util.parseEnv` when the shell doesn't set it, and copies only that key (Test strategy).
- Q-4: TypeORM 1.x with the `pg` driver, created by our own `Database` provider, without `@nestjs/typeorm`. Raw SQL only for X-1 to X-4 (ADR-1, ADR-1b). Supersedes spec A-7 (Spec feedback 7, S-1, S-2).
