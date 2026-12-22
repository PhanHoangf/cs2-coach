# Real database (PostgreSQL) instead of JSON files — Implementation plan

Status: Ready to implement
Spec: ./spec.md · Design: ./design.md
Last updated: 2026-12-22
Base commit (for diff checks): `4a836cf`

## Overview
This plan has 17 tasks in six milestones. It moves the five JSON stores in `data/` into PostgreSQL through TypeORM 1.x with the `pg` driver and the backend's own `Database` provider (no `@nestjs/typeorm`). It also encrypts the two Steam secrets, imports the old JSON files once on first start, and moves the tests to one throwaway schema per test process. The order follows the design's implementation outline 1 to 13. One extra task comes first (T-1), which captures today's API answers as a baseline so FR-3 ("same shapes and status codes") can be checked by a diff.

- **Size:** 3 S + 9 M + 5 L, about 34 to 45 engineer-hours. Per milestone: M0 1 M (~2 h), M1 1 S + 3 M (~7 h), M2 1 S + 3 M + 4 L (~23 h), M3 1 L + 1 M (~6 h), M4 1 M (~2 h), M5 1 S (~1 h).
- **Critical path (almost linear):** T-1 → T-2 → T-3 → T-5 → T-6 → T-7 → T-8 → T-9 → T-10 → T-11 → T-11b → T-12 → T-13 → T-14 → T-15 → T-16. T-4 depends on no other task and can be done at any point before T-7.
- **T-11b** (added 2026-12-22 at the user's request) is a NestJS refactor that keeps behavior the same: feature modules, one config module, DTOs with a global `ValidationPipe`, and a global exception filter. It changes no test expectation of T-12..T-16. T-14 now puts its factory providers into the T-11b modules, and that is the only change to a later task.
- **One task per fresh agent.** Read the Conventions below, the task, and the scenarios it names. Read the design only where the task points to it.
- **The app does not start between T-6 and T-14.** The stores change before the bootstrap wiring (design order). Don't run `npm run dev` in that range. `npm run build` must pass after **every** task. Each task lists the test files that must pass and the ones that are known to be red until a later task.
- **`MATCH_DATA_VERSION` stays `2`.** The `MatchData` shape doesn't change, and neither do `backend/src/types.ts` and `frontend/src/app/types.ts`.

### Prerequisite (user action, before T-5)
P-1: A PostgreSQL 14+ server is running on the user's machine, with two databases (for example `cs2coach` and `cs2coach_test`). `TEST_DATABASE_URL=postgres://...cs2coach_test` is in `backend/.env` or the shell. `DATABASE_URL` and `STEAM_SECRET_KEY` are needed only for the user's own manual walkthrough. README text for this arrives in T-16. Until then, use this command:
```
docker run -d --name cs2coach-pg -p 127.0.0.1:5432:5432 -e POSTGRES_PASSWORD=<pw> -v cs2coach-pg:/var/lib/postgresql/data postgres:17
docker exec cs2coach-pg createdb -U postgres cs2coach
docker exec cs2coach-pg createdb -U postgres cs2coach_test
```
Agents never write `backend/.env`. If `TEST_DATABASE_URL` is missing when T-5 starts, the agent stops and reports it. T-1 to T-4 don't need a database.

### Conventions
- **Safety:** `data/` and port 3100 are never used by tests or agent checks. Live checks use a throwaway `DATA_DIR`, `PORT=3187` and a throwaway schema inside `TEST_DATABASE_URL`. The user's `DATABASE_URL` is never used by an agent.
- **`backend/.env` holds the user's real `DATABASE_URL`.** `main.ts` loads `backend/.env` for every key the process environment doesn't already have. So every spawned backend or child script (tests and live checks) must set `DATABASE_URL`, `DATABASE_SCHEMA`, `STEAM_SECRET_KEY`, `DATA_DIR` and `PORT` explicitly, using an empty value where "missing" is wanted. Node's `loadEnvFile` never overrides a variable that is already set, even when it is empty.
- **Live setup** for agent checks with a running backend (Git Bash, repo root). From T-14 on:
  ```
  export TEST_DATABASE_URL="${TEST_DATABASE_URL:-$(cd backend && node -e "process.stdout.write(require('util').parseEnv(require('fs').readFileSync('.env','utf8')).TEST_DATABASE_URL||'')")}"
  D=$(cygpath -m "$(mktemp -d)"); cp -r backend/test/fixtures/legacy-data/. "$D/"
  S="cs2coach_test_$(date +%s)_0_live"
  K=$(node -e "process.stdout.write(require('crypto').randomBytes(32).toString('base64'))")
  (cd backend && DATA_DIR="$D" PORT=3187 STEAM_API_KEY= DATABASE_URL="$TEST_DATABASE_URL" DATABASE_SCHEMA="$S" STEAM_SECRET_KEY="$K" npm run dev)
  ```
  Never echo `$TEST_DATABASE_URL` or `$K`. The schema name fits the test helper's pattern, so the next `npm test` drops it once it is more than an hour old. Delete `$D` afterwards.
- curl uses Git Bash syntax with `H='Host: 127.0.0.1:3187'` and `B=http://127.0.0.1:3187/api`. In PowerShell use `curl.exe`.
- **Test names** contain their scenario ID in brackets, for example `test('store: a failed update changes nothing [TS-24]', ...)`. To run one: `cd backend && node --test --test-name-pattern="\[TS-24\]" -r ts-node/register/transpile-only test/valve.test.ts`. Existing test names keep their prefix (`store:`, `auth:`, `valve lock:` ...) and get the ID appended when they are rewritten for a scenario.
- **Test file header:** `import './helpers/temp-data-dir';` first, then `import './helpers/temp-database';` (from T-5) in every file that touches the database. `analyzer.test.ts` and `secret-crypto.test.ts` don't need the database.
- Synthetic IDs: `ME = '76561198000000001'`, `OTHER = '76561198000000002'`, share code `CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2xK` (the `SHARE_CODE`/`CODE` constants in the tests), auth code `ABCD-EFGHJ-KLMN`.
- **TypeORM rules (design):** every `@Column` has an explicit `name` and `type`. Every write goes through `db.tx()` with repositories from `t.em`. jsonb is never written through `query()`. `logging: false` plus the silent logger. Raw SQL appears only at X-1 to X-4.
- **Error classes live in `backend/src/db/errors.ts` (new)** (`StartupError`, `DbError`, `UnreadableRowError`, `toDbError`), and `database.ts` re-exports them. Stores import `Database` with `import type`. That avoids the import cycle database.ts → json-import.ts → steam-store.ts → database.ts (Upstream feedback 3).

## Milestones
- **M0 Baseline (T-1)** [1 M]: fixture data and today's API answers saved. Nothing in the app changes.
- **M1 Database foundation (T-2..T-5)** [1 S + 3 M]: TypeORM layer, migration v1, startup lock, secret crypto, test helpers. `test/database.test.ts` and `test/secret-crypto.test.ts` pass against a real PostgreSQL.
- **M2 Stores (T-6..T-11, T-11b, T-12)** [1 S + 3 M + 4 L]: Settings, Steam, auth, QR, Valve, demos and coach on the database. T-11b, between T-11 and T-12, splits the backend into feature modules (settings, demos, steam, coach) and adds config, DTO validation and the exception filter without changing behavior. All test files except the BUG-1 child test and the storage startup cases are green.
- **M3 Import and bootstrap (T-13..T-14)** [1 L + 1 M]: one-time JSON import, safe startup errors, app starts again. Live import on fixture data and the FR-3 baseline diff pass.
- **M4 Test sweep (T-15)** [1 M]: cross-cutting tests (jsonb characters on every write path, leak test, no JSON written), static checks, full suite green.
- **M5 Docs (T-16)** [1 S]: README.md and CLAUDE.md.

## Tasks

### T-1: Fixture data and API baseline (before any code change)  [M]
- Refs: FR-3, FR-12, FR-16 (fixture reused by import tests and live checks)
- Depends on: none. **Must run on the unchanged code (base commit `4a836cf`).**
- Files: `backend/test/fixtures/legacy-data/index.json`, `.../parsed/aaaaaaaaaaaaaaa1.json`, `.../parsed/bbbbbbbbbbbbbbb2.json`, `.../reports/aaaaaaaaaaaaaaa1.chat.json`, `.../reports/aaaaaaaaaaaaaaa1.md`, `.../settings.json`, `.../steam.json` (all new); `backend/test/fixtures/capture-api.mjs` (new); `backend/test/fixtures/api-baseline/*.json` (new)
- Steps:
  1. `index.json` has three demos. `aaaaaaaaaaaaaaa1` is `ready`, `source: 'valve'`, with `shareCode` = the test share code, `playedAt`, `rankType: 11`, map, rounds, scores and `teamA`/`teamB`. `bbbbbbbbbbbbbbb2` is `ready`, an upload, with no `rankType`. `ccccccccccccccc3` is `error`, with `error: 'This demo crashed the parser. The file is probably damaged or not supported.'`. Every `uploadedAt` is a fixed ISO date. Don't add a `queued` demo: it would be re-parsed at start, and the baseline would no longer be deterministic.
  2. `parsed/<id>.json` for both ready demos: valid `MatchData` (shape in `backend/src/types.ts`) with `version: 2`. Each has 10 players including ME (name `Me`) and a name with non-ASCII characters (`Zoë 🙂`), 2 or more rounds, and 4 or more kills with snapshots, so that `analyzeDeaths` gives ME at least two tagged deaths. Keep each file under 50 KB. Write them by hand or with a throwaway script (not committed). `aaaaaaaaaaaaaaa1` has `rankType: 11`.
  3. `reports/aaaaaaaaaaaaaaa1.chat.json` holds a `CoachState`: `steamId: ME`, `report: '## Summary\n...'`, and `reportContent: [{type:'thinking', thinking:'...', signature:'sig-fixture-1'}, {type:'text', text:<report>}]`, plus `chat` with one user and one assistant turn (the assistant content as blocks, thinking included). `reports/aaaaaaaaaaaaaaa1.md` holds the report text.
  4. `settings.json` is `{"steamId": ME, "name": "Me"}`. `steam.json` has identity ME, `gc: {refreshToken: 'fixture-refresh-token-123', connectedAt, logonId: 7}`, `fetch: {authCode: 'ABCD-EFGHJ-KLMN', latestShareCode: <test share code>}`, a fixed `lastCheckAt`, `lastError: null` and `listOwner: null`. Its `matches` has two entries: the test share code as `added` with `demoId: 'aaaaaaaaaaaaaaa1'` and `demoUrl: 'http://replay.example/730/1_2.dem.bz2'`, and a second valid share code (any `CSGO-...` that `decodeShareCode` accepts, from `valve.test.ts`) as `available` with a `demoUrl`.
  5. `capture-api.mjs <baseUrl> <outDir>`: GETs each route below with header `Host: 127.0.0.1:3187` and writes `<outDir>/<name>.json` = `{ "status": <code>, "body": <parsed JSON> }`, pretty-printed with sorted keys. Routes: `auth/status`, `settings`, `demos`, `demos/aaaaaaaaaaaaaaa1`, `demos/aaaaaaaaaaaaaaa1/deaths`, `demos/bbbbbbbbbbbbbbb2/deaths?steamId=76561198000000001`, `insights`, `demos/aaaaaaaaaaaaaaa1/coach`, `demos/bbbbbbbbbbbbbbb2/coach`, `valve/status`, `demos/0000000000000000` (404).
  6. Start the **current** backend on a copy of the fixture: `D=$(cygpath -m "$(mktemp -d)"); cp -r backend/test/fixtures/legacy-data/. "$D/"; (cd backend && DATA_DIR="$D" PORT=3187 STEAM_API_KEY= npm run dev)`. Then run `node backend/test/fixtures/capture-api.mjs http://127.0.0.1:3187/api backend/test/fixtures/api-baseline`. Stop the backend and delete `$D`.
- Tests: none new (the baseline is used by TS-92 in T-14).
- Verify: `ls backend/test/fixtures/api-baseline | wc -l` → 11. `node -e "const b=require('./backend/test/fixtures/api-baseline/demos.json');console.log(b.status,b.body.map(d=>d.status).join())"` → `200 ready,ready,error` (in `byPlayedAtDesc` order). `git status data/` → no change.
- Done when: the fixture folder and 11 baseline files exist. All baseline statuses are 200, except `demos/0000000000000000` (404). `deaths` for A lists at least two deaths with tags.
- [x] Done

### T-2: Dependencies, database layer, entities, error types  [M]
- Refs: FR-2, FR-10, FR-11, ADR-1, ADR-1b, ADR-3, design "Database (db/database.ts)", "Entities"
- Depends on: T-1
- Files: `backend/package.json`, `backend/package-lock.json`, `backend/src/db/errors.ts` (new), `backend/src/db/entities.ts` (new), `backend/src/db/database.ts` (new), `backend/test/database.test.ts` (new)
- Steps:
  1. `node -v` must be 22.13.0 or newer. If it isn't, stop and report.
  2. `cd backend && npm install typeorm@^1.1 pg@^8`. Don't add `@nestjs/typeorm` or `@types/pg`. Check that `node -e "require('typeorm')"` works in `backend/`.
  3. `errors.ts`:
     - `StartupError` (message is safe by construction).
     - `DbError(code, what)` with message `Database error (<code>) while <what>`.
     - `UnreadableRowError(what)` with message `Could not read the stored <what>. The database row is damaged.` plus a recovery hint in the style of `UnreadableFileError`.
     - `toDbError(e, what)`: reads the code from `QueryFailedError.driverError.code` or `e.code`, falls back to `'unknown'`, and never copies `message`, `detail`, `query` or `parameters`.
     - `isDbFailure(e)`: true for `TypeORMError` subclasses and for errors whose `code` matches `/^[0-9A-Z]{5}$/` (SQLSTATE) or `/^E[A-Z]+$/` (network).
  4. `entities.ts`: `DemoRow`, `ParsedMatchRow`, `CoachStateRow`, `SettingsRow`, `SteamStateRow` and `JsonImportRow`, with tables and columns exactly as in the design table.
     - Every column has an explicit `name` and `type`.
     - Every jsonb column uses `transformer: sanitizeJsonb`.
     - `ParsedMatchRow` and `CoachStateRow` use `@PrimaryColumn({ name: 'demo_id', type: 'text' }) demoId` plus `@OneToOne(() => DemoRow, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'demo_id' })`.
     - The singletons have `@Check('<table>_single_row', 'id = 1')`. `SteamStateRow` also has `@Check('steam_state_no_plaintext', "state #>> '{gc,refreshToken}' IS NULL AND state #>> '{fetch,authCode}' IS NULL")` (X-2).
     - `updated_at` columns use `@UpdateDateColumn({ type: 'timestamptz' })`.
     - `toJsonb(v)` returns a deep copy in which every string and object key is replaced by `s.toWellFormed().replace(/\u0000/g, '\uFFFD')`. Numbers, booleans and null stay. The input is never mutated. `sanitizeJsonb = { to: toJsonb, from: (v) => v }`.
     - Also add `sanitizeText` (the same string rule, null stays null) on `SettingsRow.name`, because PostgreSQL `text` rejects U+0000 too (Upstream feedback 2).
     - Export `ALL_ENTITIES`.
  5. `database.ts`:
     - `class Database { ds; repo(E); tx(work, manager = ds.manager); close(); onApplicationShutdown() }`.
     - `tx` runs `manager.transaction(em => work({ em, afterCommit }))` and then the afterCommit callbacks in order. On error it rethrows `toDbError(e, 'saving')` when `isDbFailure(e)`, and otherwise the error unchanged (HttpException, SecretKeyError and so on).
     - `openDatabase()` reads `DATABASE_URL` and `DATABASE_SCHEMA` inside the function. An empty `DATABASE_URL` → `StartupError('DATABASE_URL is not set. Add it to backend/.env, see README.md "Database".')`. A schema that doesn't match `^[a-z_][a-z0-9_]{0,62}$` → `StartupError` naming `DATABASE_SCHEMA`.
     - Export `schemaFromEnv()`, so the `public` default can be tested without connecting.
     - Connect within the budget: `CONNECT_BUDGET_MS = 7000`, a fresh `DataSource` per attempt, a 250 ms pause between attempts, and `connectTimeoutMS = min(5000, remaining)`.
     - `DataSource` options as in the design, plus `extra.application_name = <schema>` (Upstream feedback 1). Set `migrations: []` for now (T-3 fills it), `migrationsTableName: 'schema_migrations'` and `migrationsTransactionMode: 'all'`.
     - The failure message is built from `new URL(url)`: `Could not connect to PostgreSQL at <host>:<port>, database <db> (<reason>). Check DATABASE_URL in backend/.env.` Reasons: `ECONNREFUSED` → `connection refused`, `ENOTFOUND` → `host not found`, `28P01`/`28000` → `login refused`, `3D000` → `no such database`, anything else → the bare code.
     - After `initialize()`, add the pool listener `(ds.driver as PostgresDriver).master.on('error', e => console.error(\`PostgreSQL connection error (${e?.code ?? 'unknown'})\`))`.
     - A startup step `runStartup(db)` that, for now, only runs `runner.createSchema(schema, true)` for a non-`public` schema on a dedicated `QueryRunner` and releases it in `finally`.
  6. `test/database.test.ts`: pure and no-server cases only for now (no helper import yet).
- Tests: TS-1, TS-2 (connection-refused part), TS-3, TS-11 (pure part)
- Verify: `cd backend && npm run build` and `cd backend && node --test -r ts-node/register/transpile-only test/database.test.ts`
- Done when: the build passes. TS-1, TS-2 (refused), TS-3 and TS-11 (pure) pass. The only new dependencies in `backend/package.json` are `typeorm` and `pg`.
- [x] Done

### T-3: Migration v1, migration runner, startup advisory lock  [M]
- Refs: FR-9, FR-15, FR-22, ADR-2, X-1, X-2, design "Migrations"
- Depends on: T-2
- Files: `backend/src/db/migrations/1766400000000-initial-schema.ts` (new), `backend/src/db/migrate.ts` (new), `backend/src/db/database.ts`
- Steps:
  1. `InitialSchema1766400000000 implements MigrationInterface` (`name = 'InitialSchema1766400000000'`). `up()` uses only the QueryRunner schema API (`createTable(new Table({...}), true)`, `TableForeignKey` with `onDelete: 'CASCADE'`, `TableCheck`). Defaults are `'now()'`. It creates:
     - `demos(id text PK, meta jsonb NOT NULL, updated_at timestamptz DEFAULT now())`
     - `parsed_matches(demo_id text PK → demos.id CASCADE, version integer NOT NULL, rank_type integer NULL, data jsonb NOT NULL, saved_at timestamptz DEFAULT now())`
     - `coach_states(demo_id text PK → demos.id CASCADE, state jsonb NOT NULL, updated_at)`
     - `settings(id smallint PK, steam_id text NULL, name text NULL, updated_at, CHECK id = 1)`
     - `steam_state(id smallint PK, state jsonb NOT NULL, refresh_token_enc text NULL, auth_code_enc text NULL, updated_at, CHECK id = 1, CHECK steam_state_no_plaintext)`
     - `json_import(id smallint PK CHECK id = 1, imported_at timestamptz NOT NULL, counts jsonb NOT NULL, files_moved_at timestamptz NULL)`

     Check names are the same as in the entities. Foreign key names: leave them to TypeORM's naming strategy, or copy them from the schema-builder log (step 4). `down()` drops the tables in reverse order.
  2. `migrate.ts`: `migrate(db, runner)` per design. `new MigrationExecutor(db.ds, runner)`, `transaction = 'all'`. Any executed migration name that `db.ds.migrations` doesn't know → `StartupError('The database schema is newer than this version of the app. Update the app or use another database (DATABASE_URL / DATABASE_SCHEMA).')`. Then `executePendingMigrations()`.
  3. `database.ts`: `migrations: [InitialSchema1766400000000]` (a class reference, not a glob). `runStartup` becomes: `createSchema` if needed, then `runner.query('SELECT pg_advisory_lock(hashtext($1))', [schema + ':cs2coach-startup'])` (X-1), then `migrate(db, runner)`, then a clearly marked `// T-13: importJson(db, runner)` slot. In `finally`: `pg_advisory_unlock` (errors ignored) and `runner.release()`. If startup fails, `ds.destroy()` and rethrow (safe errors unchanged, others through `toDbError(e, 'preparing the database')`).
  4. Entity/migration parity: `(await ds.driver.createSchemaBuilder().log()).upQueries` must be empty on a migrated schema. T-5 checks this in TS-4. Fix names or types in the migration until it is empty.
- Tests: TS-4, TS-6, TS-7 (they run in T-5, which adds the helper)
- Verify: `cd backend && npm run build`
- Done when: the build passes. `grep -rn "\.query(" backend/src` shows only the two X-1 calls in `database.ts`.
- [x] Done

### T-4: Secret crypto helper  [S]
- Refs: FR-17, FR-18, ADR-7, design "Steam secret format"
- Depends on: none
- Files: `backend/src/steam/secret-crypto.ts` (new), `backend/test/secret-crypto.test.ts` (new)
- Steps:
  1. `SecretKeyError extends Error`. Its message always contains `STEAM_SECRET_KEY` and never the key or the ciphertext.
  2. `SECRET_KEY_SETUP_MESSAGE = 'Add a valid STEAM_SECRET_KEY to backend/.env and restart the backend (see README.md)'` (shared by QR and Valve).
  3. `secretKeyState(): 'ok' | 'missing' | 'malformed'` reads `process.env.STEAM_SECRET_KEY` on every call. Empty or whitespace → `missing`. A trimmed value that doesn't match `^[A-Za-z0-9+/]{43}=$` → `malformed`.
  4. `encryptSecret(plain, field: 'gc.refreshToken' | 'fetch.authCode')`: needs `ok`, otherwise `SecretKeyError(SECRET_KEY_SETUP_MESSAGE)`. Uses `randomBytes(12)`, `aes-256-gcm` with AAD = `field`, and returns `'v1:' + base64(iv ‖ tag ‖ ct)`.
  5. `decryptSecret(ct, field)`: a wrong prefix, a payload shorter than 29 bytes, a failed auth tag or a missing/malformed key all throw `SecretKeyError('The stored Steam secrets cannot be decrypted with STEAM_SECRET_KEY. Set the key they were saved with, or see README.md "Lost STEAM_SECRET_KEY".')`.
- Tests: TS-14, TS-15, TS-16, TS-17
- Verify: `cd backend && node --test -r ts-node/register/transpile-only test/secret-crypto.test.ts` and `npm run build`
- Done when: TS-14..TS-17 pass. `grep -n "STEAM_SECRET_KEY" backend/src/steam/secret-crypto.ts` shows reads only inside functions, none at module level.
- [x] Done

### T-5: Test helpers and the database test suite  [M]
- Refs: FR-23, FR-15, FR-22, FR-11, ADR-8, X-3, X-4, design "Test strategy"
- Depends on: T-3, P-1
- Files: `backend/test/helpers/temp-database.ts` (new), `backend/test/helpers/fail-writes.ts` (new), `backend/test/fixtures/testdb-child.test.ts` (new, outside the `test/*.test.ts` glob), `backend/test/database.test.ts`
- Steps:
  1. `temp-database.ts`, run on import:
     - `resolveTestDatabaseUrl(env, envFileText)` (exported, pure): uses `env.TEST_DATABASE_URL` if it is non-empty, otherwise the key from `util.parseEnv(envFileText)`, and copies no other key. If it is unset → throws `TEST_DATABASE_URL is not set (see README.md, Tests)`. If it has the same host, port and database name as `DATABASE_URL` (from env or the file) → throws `TEST_DATABASE_URL points at the same database as DATABASE_URL. Use a separate test database.`
     - Sets `process.env.DATABASE_URL = TEST_DATABASE_URL`, `DATABASE_SCHEMA = cs2coach_test_<unixSeconds>_<pid>_<rand6>` and `STEAM_SECRET_KEY = TEST_STEAM_SECRET_KEY` (exported constant, `Buffer.alloc(32, 7).toString('base64')`).
     - Exports:
       - `testDb()`: a lazy, memoised `openDatabase()`.
       - `resetDb()`: delete query builder on `DemoRow`, `SettingsRow`, `SteamStateRow` and `JsonImportRow` (the children cascade).
       - `freshSchemaEnv()`: returns `{ DATABASE_URL, DATABASE_SCHEMA: <new name>, STEAM_SECRET_KEY }` and registers that schema for dropping.
       - `dbForSchema(name)`: opens a `Database` on another schema, for spawned-child and concurrency tests.
       - `dropLeftoverSchemas()`.
     - Leftover cleanup at start: X-3 query on a short-lived `DataSource` (`SELECT nspname FROM pg_namespace WHERE nspname LIKE 'cs2coach_test\_%'`). Drop with `QueryRunner.dropSchema(name, true, true)` every name whose `^cs2coach_test_(\d+)_` timestamp is more than 3600 s old.
     - A top-level `after()` hook closes every opened `Database` and drops this process's schemas, including those from `freshSchemaEnv()`.
  2. `fail-writes.ts`: `failWrites(t, db, times = Infinity)` mocks `db.tx` with `t.mock.method`. The first `times` calls reject with `new DbError('08006', 'saving')`, later calls run the original. Returns `{ release }`.
  3. `testdb-child.test.ts` imports both helpers, calls `testDb()`, and writes `process.env.DATABASE_SCHEMA` to the file named by `TESTDB_SCHEMA_FILE`.
  4. `database.test.ts`: add the helper imports and the scenarios below.
     - TS-10 terminates only this process's connections: `WHERE application_name = $1 AND pid <> pg_backend_pid()` with the schema name (X-4).
     - Open the database before enabling any mock timers.
- Tests: TS-2 (login refused, no such database), TS-4, TS-5, TS-6, TS-7, TS-8, TS-9, TS-10, TS-11 (array round trip), TS-12, TS-13
- Verify: `cd backend && node --test -r ts-node/register/transpile-only test/database.test.ts`. Run it twice in a row: the second run must pass too, and no schema from the first run may remain (checked by TS-13).
- Done when: every listed scenario passes against `TEST_DATABASE_URL`. The suite refuses to run when `TEST_DATABASE_URL` is unset or equal to `DATABASE_URL` (TS-12).
- [x] Done

### T-6: SettingsService on the database  [S]
- Refs: FR-1, FR-4, FR-7, design "SettingsService"
- Depends on: T-5
- Files: `backend/src/settings/settings.service.ts`, `backend/test/steam.test.ts` (new `settings:` section)
- Steps:
  1. Remove `FILE`, `readJson`/`writeJson` and the constructor.
  2. `private constructor(private readonly db: Database, private current: Settings)`. Add `static async open(db)`, which runs `repo(SettingsRow).findOneBy({ id: 1 })` (missing → `{steamId: null, name: null}`).
  3. `get(): Settings` is sync and returns a copy.
  4. `write(t: Tx, s: Partial<Settings>): Promise<Settings>` computes `next = {...current, ...s}`, runs `t.em.getRepository(SettingsRow).upsert({ id: 1, steamId: next.steamId, name: next.name }, ['id'])`, and in `t.afterCommit` sets `this.current = next`.
  5. `set(s) = db.tx(t => this.write(t, s))`. `SettingsController` is unchanged.
- Tests: TS-18, TS-19, TS-20
- Verify: `cd backend && node --test --test-name-pattern="^settings:" -r ts-node/register/transpile-only test/steam.test.ts` and `npm run build`
- Done when: TS-18..TS-20 pass and the build passes. Known red until later tasks: the `auth:`/`BUG-4:` tests in `steam.test.ts` (T-8), `valve.test.ts` (T-10), and the BUG-7 startup loop in `storage.test.ts` (T-13).
- [x] Done

### T-7: SteamStore on the database, with encrypted secrets  [L]
- Refs: FR-1, FR-4, FR-5, FR-6, FR-7, FR-10, FR-11, FR-17, FR-18a/c, ADR-6, ADR-7, design "SteamStore"
- Depends on: T-4, T-6
- Files: `backend/src/steam/steam-store.ts`, `backend/test/valve.test.ts` (the `store:` tests only)
- Steps:
  1. Remove `FILE` and the file I/O.
  2. `static async open(db)`:
     - Load with `findOneBy({ id: 1 })`. Missing → `emptyState()`, `rowExists = false`.
     - Otherwise check the shape: `state` must be an object whose `fetch` and `matches` are objects, else `UnreadableRowError('Steam state')`. A non-null `state.gc` with a null `refresh_token_enc` → also `UnreadableRowError('Steam state')`.
     - Decrypt the present ciphertexts with `decryptSecret`. A `SecretKeyError` propagates (FR-18a). Nothing is written in `open`.
     - Memory = `{ ...emptyState(), ...state }` with the secrets put back.
  3. Export `encodeSteamRow(next: SteamState, current: SteamState | null)` for the import in T-13. It returns `{ state, refreshTokenEnc?, authCodeEnc? }`:
     - `state` is a clone without `gc.refreshToken` and `fetch.authCode`.
     - A secret property is present only when the secret changed against `current` (`current === null` means everything changed).
     - A changed non-empty secret is `encryptSecret(value, field)`. A secret cleared to null or empty gives `null` and needs no key.
  4. `update(fn, also?)` and `clear(identity = null, also?)` return `Promise<void>`:
     - Calls are chained: `this.chain = this.chain.then(run, run)`. The caller gets that call's own result or rejection.
     - `run` builds `next = fn(structuredClone(this.state)) ?? clone`, then `db.tx(async t => { await also?.(t); <write>; t.afterCommit(() => { this.state = next; this.rowExists = true }) })`.
     - `<write>`: when `rowExists`, `t.em.getRepository(SteamStateRow).update({ id: 1 }, changes)`. Otherwise `insert({ id: 1, ...row })`.
     - Exceptions from `fn` or `also` reject that call, and nothing is written.
     - `clear` = `update(() => ({ ...emptyState(), identity }), also)`.
  5. `get()` and `redact()` stay unchanged.
  6. In `valve.test.ts`, rewrite the `store:` tests (around lines 30–128) to use `await SteamStore.open(await testDb())` after `await resetDb()`. Raw rows come from `db.repo(SteamStateRow).findOneBy({ id: 1 })`. Replace "creates no other file" with "no `*.json` file under `DATA_DIR`". The "older file without an owner" case becomes a row whose `state` lacks `listOwner`, saved through the repository.
- Tests: TS-21, TS-22, TS-23, TS-24, TS-25, TS-26, TS-27, TS-28, TS-29, TS-30, TS-31, TS-32
- Verify: `cd backend && node --test --test-name-pattern="^store:" -r ts-node/register/transpile-only test/valve.test.ts` and `npm run build`
- Done when: TS-21..TS-32 pass and the build passes. Known red: the rest of `valve.test.ts` (T-9/T-10) and the `auth:`/`BUG-4:` tests in `steam.test.ts` (T-8).
- [x] Done

### T-8: AuthService and AuthController async  [M]
- Refs: FR-4, FR-5, R-2, design "ValveService / QrLoginService / AuthService conversions"
- Depends on: T-7
- Files: `backend/src/steam/auth.service.ts`, `backend/src/steam/auth.controller.ts`, `backend/test/steam.test.ts`
- Steps:
  1. `handleReturn`: after `resolveName`, set `let switched = false` and `await this.store.update(s => { const previous = s.identity?.steamId ?? s.listOwner; if (previous !== steamId) { switched = true; return { ...emptyState(), identity }; } s.identity = identity; s.listOwner = null; }, t => this.settings.write(t, { steamId, name }))`. Then, only if `switched`: `this.valve.reset(); this.qr.cancel();`. Delete the "read after the last await" block.
  2. `logout()` becomes async: `await this.store.update(signedOut, t => this.settings.write(t, { steamId: null, name: null }))`, then `valve.reset()` and `qr.cancel()`.
  3. Delete `withPlayer` and `clearAccount` (they are replaced by `also`).
  4. `nameFromDemos` becomes async and runs `await this.demos.match(...)` inside its try/catch. `resolveName` awaits it.
  5. `AuthController.logout` becomes `async`, runs `await this.auth.logout()`, and returns `{ ok: true }`. `return()` already catches errors (→ `/?signin=failed`). Keep that.
  6. In `steam.test.ts`:
     - `signedInAsMe` becomes async: `resetDb()`, `SteamStore.open`, `SettingsService.open`, awaited updates.
     - `lockFile(t, file)` → `failWrites(t, db)`.
     - "after a restart" → `await SteamStore.open(db)`.
     - File byte comparisons → raw-row `deepEqual`.
     - The two `for (const file of ['steam.json','settings.json'])` loops become one variant with `failWrites`, plus TS-30 (inner failure) already in T-7.
     - "saves steam.json once" → TS-38.
- Tests: TS-33, TS-34, TS-35, TS-36, TS-37, TS-38, TS-39
- Verify: `cd backend && node --test -r ts-node/register/transpile-only test/steam.test.ts` and `npm run build`
- Done when: all of `steam.test.ts` passes, including the unchanged `guard:`, `openid:`, `nonce:`, `redact:`, `webapi:` and `sharecode:` tests. `grep -n "withPlayer\|clearAccount" backend/src` gives no hits.
- [x] Done

### T-9: QrLoginService async and key precheck  [M]
- Refs: FR-18c, FR-5, design "API" (POST /api/valve/connect, QR approval)
- Depends on: T-7
- Files: `backend/src/steam/qr-login.service.ts`, `backend/test/valve.test.ts` (shared helpers and the `qr:` tests)
- Steps:
  1. In `start()`, after the acknowledged check: `if (secretKeyState() !== 'ok') throw new BadRequestException(SECRET_KEY_SETUP_MESSAGE)`, before `this.cancel()` and `createSession()`.
  2. `approve` becomes `async`, and the listener calls `void this.approve(flow, session)`.
     - Keep the identity check.
     - `await this.store.update(s => { s.gc = {...} })`, then `if (isOpen(flow)) this.finish(flow, 'approved')`.
     - `catch (e)`: a `SecretKeyError` → `finish(flow, 'failed', e.message)`. Anything else → `finish(flow, 'failed', 'Could not save the login, try again')`. The function never rejects.
  3. In `valve.test.ts`, convert the shared helpers to async: `signedInStore()`, `fakeDemos` (now `match` returns a Promise), `readyToCheck`, `readyToDownload`, and the `TestQr` setup. Use `await SteamStore.open(await testDb())` after `resetDb()`. Rewrite the `qr:` tests.
- Tests: TS-40, TS-41, TS-42, TS-43
- Verify: `cd backend && node --test --test-name-pattern="^(qr|store):" -r ts-node/register/transpile-only test/valve.test.ts` and `npm run build`
- Done when: the `qr:` and `store:` tests pass, and no unhandled rejection is reported. Known red: the other `valve.test.ts` tests (T-10).
- [x] Done

### T-10: ValveService and ValveController async  [L]
- Refs: FR-5, FR-9, FR-18c, R-2, design "ValveService / QrLoginService / AuthService conversions", Risks "R-2 async interleavings"
- Depends on: T-8, T-9
- Files: `backend/src/steam/valve.service.ts`, `backend/src/steam/valve.controller.ts`, `backend/test/valve.test.ts`
- Steps:
  1. `status()` becomes `async` and starts with `await this.skipDeleted()`. `skipDeleted()` is async and awaits its update.
  2. `saveConfig`:
     - After the `STEAM_API_KEY` check, add `if (secretKeyState() !== 'ok') throw new BadRequestException(SECRET_KEY_SETUP_MESSAGE)`, before `nextCode` is called.
     - The final write becomes `await this.store.update(s => { if (this.checking) throw new ConflictException('A check is running'); s.fetch = ...; ... })`. The `checking` check moves inside the update function. Keep the earlier one too.
     - Return `await this.status()`.
  3. `startCheck()` becomes async and uses `await this.status()`. Replace the failure handler's try/catch around `store.update` with promise handling that never rejects: `this.store.update(...).then(() => log, () => true).then(l => { if (l) console.warn(...) })`.
  4. `requestDownload(shareCode)` becomes async:
     - `await this.skipDeleted()`.
     - `await this.store.update(s => { const m = Object.hasOwn(s.matches, shareCode) ? s.matches[shareCode] : undefined; if (!m) throw new NotFoundException('Unknown match'); if (m.status !== 'available' && m.status !== 'failed') throw new ConflictException(\`This match is ${m.status}\`); m.status = 'queued'; delete m.error; })`.
     - Then push to the queue and return `await this.status()`.
  5. `walkShareCodes` and `resolvePending`: `await` every `store.update`. `saveWithRetry` awaits `this.store.update(fn)` inside the loop.
  6. Every update function that indexes `s.matches[code]` must skip a missing match (`if (!s.matches[code]) return;`), because an account switch can commit between an epoch check and the function.
  7. The constructor is unchanged (the store is already loaded by its factory in T-14).
  8. `ValveController`: `status`, `check` (`const { started, status } = await this.valve.startCheck()`) and `download` become async.
  9. In `valve.test.ts`, convert the remaining tests:
     - `new SteamStore()` → `await SteamStore.open(db)`.
     - Setup `store.update(...)` → `await`.
     - `valve.status()`/`startCheck()`/`requestDownload()` → `await`.
     - `lockFile(t, 'steam.json')` → `failWrites(t, db)` (release → `release()`).
     - `JSON.parse(fs.readFileSync(FILE))` and byte comparisons → raw-row comparisons.
     - `new SettingsService()` → `await SettingsService.open(db)`.
     - Keep test names. In timer-mocked tests, await `testDb()` before `t.mock.timers.enable` (see Risks).
- Tests: TS-44, TS-45, TS-46, TS-47, TS-48, TS-49, TS-50, TS-51
- Verify: `cd backend && node --test -r ts-node/register/transpile-only test/valve.test.ts test/steam.test.ts` and `npm run build`
- Done when: all of `valve.test.ts` (TS-51: every existing test, converted) and `steam.test.ts` pass. `grep -n "steam.json" backend/src/steam/valve.service.ts` shows no hits apart from comments, which are reworded to "the Steam state".
- [x] Done

### T-11: DemosService on the database, with the demo writer  [L]
- Refs: FR-1, FR-4, FR-8, FR-10, FR-19, FR-20, FR-21, ADR-5, ADR-9, design "DemosService", edge cases "Delete while parsing" and "Saving a finished parse fails"
- Depends on: T-10
- Files: `backend/src/demos/demos.service.ts`, `backend/src/demos/demos.controller.ts`, `backend/test/demos.test.ts`
- Steps:
  1. Remove `INDEX`, `readJson`/`writeJson`, `parsedFile` and `readParsed`.
  2. The constructor takes `db: Database` and does nothing else.
  3. `static async open<T extends DemosService>(this: new (db: Database) => T, db): Promise<T>`, so that `FakeParserService.open(db)` returns the subclass:
     1. `const s = new this(db)`.
     2. Load `repo(DemoRow).find()` into `index`.
     3. Load `repo(ParsedMatchRow).find({ select: { demoId: true, version: true, rankType: true } })` into a map.
     4. Run today's constructor logic on that map. A status other than ready or error → `enqueue`. Ready with no row or `version !== MATCH_DATA_VERSION` → `enqueue`. A `rankType` difference → fix memory and `markDirty`.
     5. Return `s`. No `data` is loaded (FR-19).
  4. Demo writer (design ADR-5):
     - State: `dirty: Set`, `purge: Set`, a per-id generation counter, `writer: Promise<void>`, `saveTimer`.
     - `markDirty(id)` replaces `save()`. It bumps the generation and runs `scheduleFlush()`.
     - `flush()`: for every id in `purge ∪ dirty`, run one `db.tx`. If `purge` has the id → `delete({ id })` on `DemoRow` (the cascade removes the parsed and coach rows). If `index[id]` exists → `upsert({ id, meta: index[id] }, ['id'])`. On success, clear the id from both sets only if its generation is unchanged.
     - On failure: `console.error(\`Could not save demo ${id}, trying again in a second: ${e.message}\`)` (only the safe `DbError` message), `saveTimer = setTimeout(scheduleFlush, 1000).unref()`, and stop this flush.
  5. `remove(id)` stays sync: `meta(id)`, kill the current parse, delete only `.dem` and `.md` (no `.chat.json`, no parsed file), delete the memory entry and the cache entry, `purge.add(id)`, `markDirty(id)`.
  6. `parse(id)` result. After the child returns, `await` a result job queued on the same writer chain, so the next parse waits and only one `MatchData` is pending:
     - In the job, first `if (this.index[id] !== m) return`.
     - Compute the ready fields as today.
     - One `db.tx`: delete the row if `purge` has the id, `upsert` meta `{...m, ...fields}`, `upsert` `ParsedMatchRow { demoId, version: data.version, rankType: typeof data.rankType === 'number' ? data.rankType : null, data }`.
     - `afterCommit`: `Object.assign(m, fields)` (plus the rankType delete rule), `cache.delete(id)`, and clear `purge`/`dirty` for the id if its generation is unchanged.
     - On failure: `m.status = 'error'`, `m.error = 'Could not save the parsed match: ' + e.message`, `markDirty(id)`.
     - A parse error (no data) → `error` as today, plus `markDirty`.
  7. `match(id)` becomes async. LRU of 5 unchanged. On a miss: `findOne({ where: { demoId: id }, select: { demoId: true, data: true } })`. No row → `NotFoundException('Parsed data missing')`. `data` not a plain object → `UnreadableRowError('parsed match')`. Repository errors propagate as `DbError` (never 404).
  8. `whenWritten(): Promise<void>` resolves when the writer chain is idle. A pending retry timer doesn't count.
  9. `add()`: `if (mergeExtra(...)) this.markDirty(id)`. Dedupe by id is unchanged.
  10. `DemosController`: `get`, `deaths` and `insights` become async and `await this.demos.match(...)`. `remove` stays sync.
  11. In `demos.test.ts`:
      - `seed()` → `resetDb()` plus repository inserts.
      - `parsedFile` writes → `ParsedMatchRow` inserts.
      - `savedIndex()` → `await service.whenWritten()` plus `repo(DemoRow).find()`.
      - `new DemosService()`/`new FakeParserService()` → `await X.open(db)`.
      - `lockFile(t, 'index.json')` → `failWrites`.
      - The "locked/damaged parsed file" startup case (line ~361) becomes TS-60 (bad `data`) and TS-63 (connection error).
      - Leave the BUG-1 child test for T-13 (known red).
- Tests: TS-52, TS-53, TS-54, TS-55, TS-56, TS-57, TS-58, TS-59, TS-60, TS-61, TS-62, TS-63 (demos part), TS-64
- Verify: `cd backend && node --test --test-name-pattern="^(?!BUG-1:)" -r ts-node/register/transpile-only test/demos.test.ts`, then `test/valve.test.ts test/steam.test.ts`, then `npm run build`
- Done when: every `demos.test.ts` test except BUG-1 passes, and `valve.test.ts` and `steam.test.ts` still pass. Known red: BUG-1 (T-13). `coach.test.ts` stays green because it fakes the demos service.
- [x] Done

### T-11b: NestJS best-practice refactor (modules, config, DTOs, errors)  [L]
Added 2026-12-22 at the user's request. Runs after T-11 and before T-12. It is a refactor only: no route, status code, response body (except the named edge cases in step 5) or stored data changes. The user picked four areas: module and provider layout, factories and config, DTOs and validation, error handling and guards. Parts that would change a design decision are left out and listed as PQ-1..PQ-3.
- Refs: FR-3 (API unchanged), FR-24 (guard and `HOST` lines unchanged), ADR-4 (the store factories stay in T-14), user request 2026-12-22. No new FR.
- Depends on: T-11
- Files:
  - `backend/package.json`, `backend/package-lock.json` (`class-validator`, `class-transformer`, see PQ-1)
  - `backend/src/app.module.ts`
  - `backend/src/config/env.ts` (new), `backend/src/common/validation.ts` (new), `backend/src/common/app-exception.filter.ts` (new)
  - `backend/src/settings/settings.module.ts` (new), `backend/src/settings/settings.controller.ts` (new), `backend/src/settings/resolve-player.pipe.ts` (new), `backend/src/settings/settings.service.ts`
  - `backend/src/demos/demos.module.ts` (new), `backend/src/demos/demos.controller.ts`
  - `backend/src/coach/coach.module.ts` (new), `backend/src/coach/dto/coach-chat.dto.ts` (new), `backend/src/coach/coach.controller.ts`, `backend/src/coach/coach.service.ts` (the `configured()` env read only)
  - `backend/src/steam/steam.module.ts` (new), `backend/src/steam/dto/save-valve-config.dto.ts` (new), `backend/src/steam/dto/connect.dto.ts` (new), `backend/src/steam/valve.controller.ts`; env reads only in `backend/src/steam/auth.service.ts`, `steam-store.ts`, `valve.service.ts`, `secret-crypto.ts` and `backend/src/db/database.ts`
  - `backend/test/nest-structure.test.ts` (new), `backend/test/coach.test.ts` (the BUG-8 call site only)
  - `CLAUDE.md` (one Architecture bullet and the env sentence)
- Frozen, must not change: `backend/src/steam/auth.guard.ts` (byte-identical to `4a836cf`, checked by T-14 and TS-93), `backend/src/main.ts` (T-14 owns it, and its `HOST` lines must stay byte-identical), `backend/src/storage.ts`, `backend/src/parser/`, `backend/src/types.ts`, `frontend/`.
- Baseline (run first and write it in `dev-log.md`): `cd backend && npm test` → 263 tests, 259 pass, 4 fail. The four failures are the BUG-1 child test ("demos under 16 bytes") in `demos.test.ts` and the three BUG-7 child tests in `storage.test.ts` (index.json, steam.json, settings.json), all known red until T-13/T-14. `npm run build` passes. If the baseline differs, stop and report.
- Steps:
  1. **Dependencies.** `cd backend && npm install class-validator@^0.14 class-transformer@^0.5`. Don't add `@nestjs/config`, `@nestjs/testing` or anything else.
  2. **Config (`config/env.ts`, new): one place that reads `process.env`.**
     - Export one function per value. Each one reads `process.env` inside its body (CLAUDE.md "read env vars at call time"). No module-level read, no caching, no `.env` loading (`main.ts` keeps `loadEnvFile`).
     - Functions: `databaseUrl()`, `databaseSchema()`, `steamSecretKey()`, `steamApiKey()`, `appOrigin()`, `anthropicConfigured()`. The first four return the raw `string | undefined`, and each call site keeps its own trim or default logic, so every value is byte-for-byte what it is today. Move the whole body of `appOrigin()` (from `auth.service.ts`) and of `CoachService.configured()` (the `~/.config/anthropic` check included) into `env.ts`.
     - Switch the call sites: `db/database.ts` (`openDatabase`, and `schemaFromEnv`, which stays exported and keeps its `'public'` default), `steam/secret-crypto.ts` (2 sites), `steam/auth.service.ts` (`STEAM_API_KEY`; `appOrigin` stays exported from `auth.service.ts` as `export function appOrigin() { return env.appOrigin(); }`, because the frozen guard imports it from there), `steam/steam-store.ts` (redact), `steam/valve.service.ts` (3 sites) and `coach/coach.service.ts` (`configured()` calls `anthropicConfigured()`).
     - These reads stay where they are, on purpose: `auth.guard.ts` `PORT` (file frozen), `main.ts` `PORT`/`HOST` (T-14 and FR-24), and `storage.ts` `DATA_DIR` (resolved at module load by design, and used in the multer decorator).
     - No injectable config service and no `@nestjs/config`. Service constructors are fixed by the tests (`new TestValve(store)`, the T-12 `new CoachService(fakeDemos, db)`) and by the T-14 factories. `@nestjs/config` would also load `.env` itself and snapshot validated values, which conflicts with the call-time rule. Startup env validation is PQ-3 and stays out of scope.
  3. **Feature modules.** The module graph is Settings ← Demos ← Steam, and Settings and Demos ← Coach. There are no cycles and no `forwardRef`.
     - `SettingsModule`: controllers `[SettingsController]`, providers `[SettingsService]`, exports `[SettingsService]`. Move `SettingsController` unchanged from `settings.service.ts` to `settings.controller.ts`.
     - `DemosModule`: imports `[SettingsModule]`, controllers `[DemosController]`, providers `[DemosService]`, exports `[DemosService]`.
     - `SteamModule`: imports `[SettingsModule, DemosModule]`, controllers `[AuthController, ValveController]`, providers `[SteamStore, AuthService, QrLoginService, ValveService]`, exports `[SteamStore]` (the global guard needs it).
     - `CoachModule`: imports `[DemosModule, SettingsModule]`, controllers `[CoachController]`, providers `[CoachService]`.
     - `AppModule`: imports the four modules and has no controllers. Its providers are only `{ provide: APP_GUARD, useClass: SteamAuthGuard }` (the existing entry, unchanged), `{ provide: APP_PIPE, useFactory: createValidationPipe }` and `{ provide: APP_FILTER, useClass: AppExceptionFilter }`.
     - Provider kinds don't change. `SettingsService`, `SteamStore` and `DemosService` stay plain class entries, so the app still does not start until T-14, as before. Don't add a `Database` provider: T-14 adds `DatabaseModule` (`@Global()`) and puts the factories into these modules (see T-14 step 1).
  4. **Player resolution pipe (`settings/resolve-player.pipe.ts`, new).** `@Injectable() ResolvePlayerPipe implements PipeTransform`, with `SettingsService` injected.
     - `transform(v)`: a non-empty string → return `v`. `undefined`, `null` or `''` → return `settings.get().steamId` if it is set. Anything else, or no signed-in player → `throw new BadRequestException('Pick your player first')`.
     - Use it in `DemosController.deaths(@Param('id') id, @Query('steamId', ResolvePlayerPipe) steamId: string)`, `DemosController.insights(@Query('steamId', ResolvePlayerPipe) steamId: string)`, `CoachController.prompt(@Param('id') id, @Query('steamId', ResolvePlayerPipe) steamId: string)` and `CoachController.report(@Param('id') id, @Body('steamId', ResolvePlayerPipe) steamId: string, @Res() res)`. The pipe runs before the handler, so the 400 still comes before any `match()` call, as it does today.
     - Remove `SettingsService` from both controller constructors: `DemosController(demos)` and `CoachController(coach, demos)`. Nest builds the pipe in the controller's module, which is why Demos and Coach import `SettingsModule`.
     - `requirePlayer` (400 "Player not in this match", BUG-8) stays in `CoachController`, because it needs the match data.
  5. **DTOs and the global `ValidationPipe`.**
     - `common/validation.ts`: `createValidationPipe()` returns `new ValidationPipe({ transform: false, whitelist: false, validationError: { target: false, value: false }, exceptionFactory })`. The `exceptionFactory` takes the first constraint message of the first error (searching children depth-first) and returns `new BadRequestException(message)`. So the body is `{ statusCode: 400, message: '<string>', error: 'Bad Request' }`, the same as today's `BadRequestException('<string>')`.
     - No DTO message uses `$value` (BUG-9: a 400 never repeats the body).
     - `transform` stays off, because it would coerce `@Query` and `@Param` values. With `transform: false` the handler gets the original body object.
     - `steam/dto/save-valve-config.dto.ts`: `authCode` with `@IsString({ message: 'Match-history code must look like XXXX-XXXXX-XXXX' })`, then `shareCode` with `@IsString({ message: 'Share code must look like CSGO-xxxxx-xxxxx-xxxxx-xxxxx-xxxxx' })`, declared in that order. The format regexes stay in `ValveService.saveConfig`: tests call the service directly, and the 409 "A check is running" check stays first for string input. Controller: `saveConfig(@Body() body: SaveValveConfigDto)` → `this.valve.saveConfig(body.authCode, body.shareCode)`.
     - `steam/dto/connect.dto.ts`: `acknowledgedRisks` with `@Equals(true, { message: 'Acknowledge the warning first' })`. Controller: `connect(@Body() body: ConnectDto)` → `this.qr.start(body.acknowledgedRisks === true)`. `QrLoginService.start` keeps its own check.
     - `coach/dto/coach-chat.dto.ts`: `message` with `@IsString({ message: 'Empty message' })` and `@Matches(/\S/, { message: 'Empty message' })`. Controller: `chat(@Param('id') id, @Body() body: CoachChatDto, @Res() res)` → `this.coach.chat(id, body.message.trim(), sse(res))`.
     - Keep the upload check (`files?.length`, with its message) in `DemosController`. Multer files are not a body DTO, and `ParseFilePipe` would change the message.
     - Don't add pipes for `:id`, `:shareCode` or `:flowId`. A format check would turn today's 404 (for example the `demos/0000000000000000` baseline) into a 400.
     - **Named behavior changes.** The status stays 400 in every case. They only affect input that crashes or slips through today: (a) a non-string chat `message` gets 400 "Empty message" instead of a 500 TypeError. (b) A JSON array as the body on these three routes gets 400 with class-validator's unknown-value message instead of the service message. (c) A non-string `authCode` or `shareCode` sent while a check runs gets 400 instead of 409. (d) A non-string or repeated `steamId` gets 400 "Pick your player first" instead of being passed on. None of these is in the API baseline (TS-92) or used by the frontend. Record them in `dev-log.md`.
  6. **Error handling.** `common/app-exception.filter.ts`: `@Catch() AppExceptionFilter extends BaseExceptionFilter`, registered through `APP_FILTER` (not in `main.ts`).
     - An `HttpException` or any error not listed in the next point → `super.catch(e, host)`. That is Nest's default, so every existing status and body stays the same, the guard's 401 and 403 included.
     - `DbError`, `UnreadableRowError`, `UnreadableFileError` and `SecretKeyError` (safe messages by construction, FR-11): if `res.headersSent` → `res.end()`. Otherwise → `res.status(500).json({ statusCode: 500, message: 'Internal server error' })`, which is Nest's default body and the "500" in the design's API table. Then `console.error(\`${e.name}: ${e.message}\`)` once, without the stack.
     - No raw `Error` in a request path needs converting. Every throw that reaches HTTP is already an `HttpException`. The remaining `throw new Error` sites (`digest.ts`, `download.ts`, `gc-session.ts`, `share-code.ts`, `parse-demo.ts`, the Valve worker) end up in stored state, or a controller checks for them first (BUG-8). Leave them.
     - Changing the status or body for these errors is PQ-2 and stays out of scope.
     - Guards and interceptors: `SteamAuthGuard` stays as it is (the file is byte-identical, and it is still the `APP_GUARD` in `AppModule`). Add no interceptor. The only cross-cutting concerns are auth (the guard) and player resolution (the pipe, step 4). SSE and the 202/200 status of `check` belong to single routes.
  7. **`coach.test.ts`, BUG-8 test only:** `new CoachController(coach, demos)` and `controller.report('d', 'abc', {} as any)`, because the signature is now `(id, steamId, res)` and the pipe resolves `steamId` before the handler. The assertions don't change.
  8. **`test/nest-structure.test.ts` (new).** The header is `import './helpers/temp-data-dir';` only, with no database. Add TS-99..TS-104.
  9. **`CLAUDE.md`.** Add one Architecture bullet "Nest layout":
     - feature modules `settings`, `demos`, `steam` and `coach`, and `AppModule` holding only the global guard, pipe and filter;
     - request DTOs with class-validator under `<module>/dto/`;
     - env read through `config/env.ts` at call time, with the exceptions `auth.guard.ts`, `main.ts` and `storage.ts` `DATA_DIR`.

     Point the "Read env vars at call time" sentence to `config/env.ts`. Leave the Storage section for T-16.
- Out of scope, with reasons:
  - Factory providers for `Database`, `SteamStore`, `SettingsService` and `DemosService` belong to T-14 (ADR-4 startup order). Adding them earlier would let the app start on the user's real data before the T-13 import exists, and FR-14 would then block that import.
  - The `protected` test seams (`startParse`, `nextCode`, `gcSession`, `download`, `createSession`) and the lazy `new Anthropic()` stay as they are. Turning them into injected tokens would change constructors that the tests subclass, and the lazy client keeps the call-time key rule.
  - Startup env validation (PQ-3) and error status mapping (PQ-2).
- Tests: TS-99, TS-100, TS-101, TS-102, TS-103, TS-104. Every test that passed at the baseline still passes.
- Verify:
  - `cd backend && node --test -r ts-node/register/transpile-only test/nest-structure.test.ts`
  - `cd backend && node --test -r ts-node/register/transpile-only test/coach.test.ts test/steam.test.ts test/valve.test.ts test/demos.test.ts`
  - `cd backend && npm test` → the baseline count plus the new tests, and only the same 4 known-red child tests fail, with the same names.
  - `cd backend && npm run build`
  - `git diff --exit-code 4a836cf -- backend/src/steam/auth.guard.ts backend/src/main.ts backend/src/storage.ts backend/src/parser/ backend/src/types.ts frontend/` → exit 0.
  - `grep -rn "process\.env" backend/src` → hits only in `backend/src/config/env.ts`, `backend/src/steam/auth.guard.ts`, `backend/src/main.ts` and `backend/src/storage.ts`.
  - `grep -n "SettingsService" backend/src/demos/demos.controller.ts backend/src/coach/coach.controller.ts` → no output.
  - `grep -nE "@nestjs/config|@nestjs/testing" backend/package.json` → no output.
  - No live check: the app does not start until T-14 (Overview). TS-92 and TS-93 in T-14 then prove the API and access control unchanged, with no change to their expectations.
- Done when:
  1. `npm test` shows no failure apart from the 4 known-red child tests, TS-99..TS-104 pass, and `npm run build` passes.
  2. The git diff check and the three greps give the expected output.
  3. `dev-log.md` has the before and after test counts and the named behavior changes from step 5.
- [x] Done

### T-12: CoachService on the database  [M]
- Refs: FR-1, FR-10, FR-16, design "CoachService", API "coach save failed"
- Depends on: T-11, T-11b (start from the controller signatures and the `CoachModule` that T-11b leaves)
- Files: `backend/src/coach/coach.service.ts`, `backend/src/coach/coach.controller.ts`, `backend/test/coach.test.ts`
- Steps:
  1. The constructor becomes `(demos: DemosService, db: Database)`. Remove `file()` and the JSON I/O.
  2. `state(id)` becomes async: `repo(CoachStateRow).findOneBy({ demoId: id })`. No row → `null`. A `state` that isn't `{ steamId: string, report: string, reportContent: array, chat: array }` → `UnreadableRowError('review')`.
  3. `view(id)` becomes async. `prompt()` and `system()` become async and await `demos.match`.
  4. `report()`/`chat()`: await the pre-check (the "never replace an unreadable review" rule stays). The `save` callback becomes `(content) => Promise<void>` and upserts `{ demoId: id, state }` with `['demoId']` inside `db.tx`. The `.md` write stays after a successful upsert.
  5. `run()` awaits `save` before `sink.done`. On failure: `console.error('Could not save the coach answer: ' + e.message)` and `sink.error('The answer could not be saved. The database is not reachable. Try again.')`. That includes the FK violation 23503 when the demo was deleted.
  6. `CoachController`: `requirePlayer`, `get`, `prompt`, `report` and `chat` become async and await. Keep the signatures from T-11b: `CoachController(coach, demos)`, `report(id, steamId, res)` and `chat(id, body: CoachChatDto, res)`.
  7. `coach.test.ts`: `setup()` builds `new CoachService(fakeDemos, await testDb())` after `resetDb()`. The fake `match` returns a Promise. `lockFile(...chat.json)` → `failWrites`. The `busy.chat.json` `lockReads` case → TS-63 (coach part). `.md` checks stay. Seed a `DemoRow` for every demo id a save is expected to succeed for (FK).
- Tests: TS-63 (coach part), TS-65, TS-66, TS-67, TS-68, TS-69, TS-70
- Verify: `cd backend && node --test -r ts-node/register/transpile-only test/coach.test.ts` and `npm run build`
- Done when: all of `coach.test.ts` passes and the build passes. `grep -n "chat.json\|writeJson" backend/src/coach` gives no hits.
- [x] Done

### T-13: One-time JSON import and the storage trim  [L]
- Refs: FR-1, FR-12, FR-13, FR-14, FR-15, FR-16, FR-17, FR-18b, A-4, A-9, design "JSON import"
- Depends on: T-7, T-11, T-12
- Files: `backend/src/db/json-import.ts` (new), `backend/src/db/database.ts`, `backend/src/storage.ts`, `backend/test/json-import.test.ts` (new), `backend/test/storage.test.ts`, `backend/test/demos.test.ts` (BUG-1)
- Steps:
  1. `importJson(db, runner)`, called in the T-3 slot of `runStartup` on the locked runner:
     1. **Find** files in `DATA_DIR`: `index.json`, `settings.json`, `steam.json`, `parsed/*.json`, `reports/*.chat.json`, and `*.json.tmp` next to any of them. Use `path.join(DATA_DIR, 'parsed')`, since `DIRS.parsed` is gone. Never touch `reports/*.md`, `demos/` or `tmp/`.
     2. **Decide** through `runner.manager`:
        - A `JsonImportRow` exists, `filesMovedAt` is null and files are present → move only (FR-13).
        - `filesMovedAt` is set and files are present → `console.warn('JSON files found in <DATA_DIR> but the database already has its data; they were left in place.')` (FR-14).
        - No row, but `exists()` is true on `DemoRow`, `SteamStateRow`, `SettingsRow` or `CoachStateRow`, and files are present → the same warning, no import (FR-14).
        - Nothing found → no-op.
        - Otherwise → import.
     3. **Import**, all in one `db.tx(work, runner.manager)`:
        - Read `steam.json` first with `readJson(file, null, START_ATTEMPTS)`. If it has a non-empty `gc.refreshToken` or `fetch.authCode` and `secretKeyState() !== 'ok'` → throw `SecretKeyError(SECRET_KEY_SETUP_MESSAGE)` before any insert (FR-18b).
        - Read `index.json`, `settings.json` and every `*.chat.json` with the same budget. An `UnreadableFileError` aborts. Valid JSON that isn't an object → `UnreadableFileError(file, true)`.
        - A damaged `parsed/<id>.json` is skipped and counted (A-9).
        - Orphan parsed or chat files are skipped and logged (`Skipped <relative path>: no demo with that id`) (A-4).
        - Insert `DemoRow`s. Insert `ParsedMatchRow`s one `insert()` each (`version`, `rankType` from the data). Insert `CoachStateRow`s. Insert `SettingsRow` and `SteamStateRow` (`{ ...emptyState(), ...json }` through `encodeSteamRow(state, null)`). Then insert `JsonImportRow { id: 1, importedAt: new Date(), counts: { demos, parsed, reviews, steam, settings, skipped } }`.
     4. **Move** (after the commit): every found file goes to `DATA_DIR/legacy-json/<same relative path>` with `fs.mkdirSync(..., { recursive: true })` and `fs.renameSync`. If the target exists, append `.<Date.now()>`. Remove `parsed/` if it is empty. On full success → `repo(JsonImportRow).update({ id: 1 }, { filesMovedAt: new Date() })` (through `db.tx`). Any move error → `console.warn` with the file name and code, then continue.
     5. **Log** one line: `Imported <n> demos, <n> parsed matches, <n> reviews[, Steam state][, settings] from JSON; old files moved to data/legacy-json/`. If the move failed, the tail is `; moving the old files failed, they stay where they are and the move is retried on the next start`.
  2. `storage.ts`:
     - Delete `writeJson` and `DIRS.parsed`, so the startup loop no longer creates `parsed/`.
     - Keep `DATA_DIR`, `DIRS` (demos, reports, tmp), `readJson`, `retryLocked`, `UnreadableFileError` and `START_ATTEMPTS`.
     - Reword the `START_ATTEMPTS` comment to "lock-retry budget for the one-time JSON import".
  3. `storage.test.ts`: keep the two `BUG-7: readJson` tests (TS-86). Delete the `starts` loop: its cases now live in `json-import.test.ts` (TS-73, TS-82).
  4. `json-import.test.ts`:
     - Each test copies `test/fixtures/legacy-data` (or a variant) into a fresh subfolder.
     - Each test opens the database on its own schema with `dbForSchema(freshSchemaEnv().DATABASE_SCHEMA)`.
     - Point the importer at the folder by running it in a child process (`DATA_DIR` is resolved at module load), or export `importJson(db, runner, dataDir = DATA_DIR)` and pass the folder. The second is preferred and must default to `DATA_DIR`.
  5. BUG-1 child test in `demos.test.ts` (TS-85): the child script uses the env `{ ...process.env, DATA_DIR: dataDir, ...freshSchemaEnv() }` and runs `(async () => { const db = await openDatabase(); const s = await DemosService.open(db); await s.add(process.env.DATA_DIR + '/upload.tmp', 'broken.dem'); await s.queue; await s.whenWritten(); await db.close(); })().catch(e => { console.error(e.message); process.exit(1); })`. It keeps seeding `index.json`, which the import picks up. The parent asserts through `dbForSchema(...)`.
- Tests: TS-71, TS-72, TS-73, TS-74, TS-75, TS-76, TS-77, TS-78, TS-79, TS-80, TS-81, TS-82, TS-83, TS-84, TS-85, TS-86
- Verify: `cd backend && npm test` (everything must be green now) and `npm run build`. Then run `grep -rnE "writeJson|DIRS\.parsed" backend/src` → no hits, and `grep -rnE "index\.json|steam\.json|settings\.json|chat\.json" backend/src` → hits only in `backend/src/db/json-import.ts`.
- Done when: the whole backend suite passes, the build passes, and both greps give the expected result.
- [x] Done

### T-14: Bootstrap with factory providers and safe startup errors  [M]
- Refs: FR-2, FR-3, FR-9, FR-11, FR-18a, FR-24, ADR-4, design "Startup order"
- Depends on: T-13
- Files: `backend/src/app.module.ts`, `backend/src/db/database.module.ts` (new), `backend/src/settings/settings.module.ts`, `backend/src/steam/steam.module.ts`, `backend/src/demos/demos.module.ts` (the module files from T-11b), `backend/src/main.ts`, `backend/test/bootstrap.test.ts` (new)
- Steps:
  1. Providers. Changed by T-11b: they go into the feature modules, not into `app.module.ts`. `AppModule` keeps only its `APP_GUARD`, `APP_PIPE` and `APP_FILTER` entries and imports `DatabaseModule`.
     - `{ provide: Database, useFactory: () => openDatabase() }` in `DatabaseModule` (new, `@Global()`, exports `Database`)
     - `{ provide: SteamStore, useFactory: (db: Database) => SteamStore.open(db), inject: [Database] }` in `SteamModule`
     - The same pattern for `SettingsService` (in `SettingsModule`) and `DemosService` (in `DemosModule`).
     - `CoachService`, `AuthService`, `ValveService` and `QrLoginService` stay classes. `CoachService` gets `Database` by constructor injection.
     - The `APP_GUARD` entry is unchanged.
  2. `main.ts`. Keep the existing `HOST`/`host`/`loopback`/`console.warn`/`app.listen(port, host)` lines **byte-identical**, indentation included:
     - Declare `let app: NestExpressApplication;` and wrap only the `NestFactory.create(AppModule, { bodyParser: false, abortOnError: false })` assignment in try/catch.
     - The catch calls `printStartupError(e)` and `process.exit(1)`.
     - `printStartupError`: `StartupError`, `UnreadableFileError`, `UnreadableRowError`, `SecretKeyError` and `DbError` → `console.error(e.message)`. Anything else → `console.error(\`Startup failed (${e?.name ?? 'Error'}${e?.code ? ' ' + e.code : ''})\`)`.
     - Check that Nest's own exception logging during `create` prints nothing unsafe (TS-88..TS-90). If it prints the raw error, create with `logger: false` and call `app.useLogger(new ConsoleLogger())` right after a successful create (see Risks).
  3. `bootstrap.test.ts`:
     - TS-87 runs in-process: `NestFactory.create(AppModule, { logger: false })`, then `await app.close()`.
     - TS-88..TS-90 spawn `node -r ts-node/register/transpile-only src/main.ts` with every DB env key set explicitly (Conventions), `PORT=0` and a temp `DATA_DIR`.
  4. Live checks (Conventions, live setup): TS-91, TS-92 and TS-93.
- Tests: TS-87, TS-88, TS-89, TS-90, TS-91, TS-92, TS-93
- Verify:
  - `cd backend && node --test -r ts-node/register/transpile-only test/bootstrap.test.ts`, then `npm test` and `npm run build`.
  - `git diff --exit-code 4a836cf -- backend/src/steam/auth.guard.ts` → exit 0.
  - `git diff -U0 4a836cf -- backend/src/main.ts | grep -E '^[-+].*(HOST|host|loopback)'` → no output.
  - Live: `node backend/test/fixtures/capture-api.mjs http://127.0.0.1:3187/api "$TMPDIR/api-now"`, then `diff -r backend/test/fixtures/api-baseline "$TMPDIR/api-now"` → no output.
- Done when: TS-87..TS-93 pass, the baseline diff is empty, and both git diff checks give the expected result.
- [x] Done

### T-15: Cross-cutting tests and static checks  [M]
- Refs: FR-1, FR-3, FR-11, FR-17, FR-21, FR-24, design "Risks" (R-2 site list, jsonb characters, parameter leaks)
- Depends on: T-14
- Files: `backend/test/database.test.ts` (the `jsonb:`, `leak:` and `files:` sections)
- Steps:
  1. Add TS-94, TS-95 and TS-96.
  2. Confirm that each former sync read-then-write site has a test. Fix any that is missing: `requestDownload` → TS-45, `skipDeleted` → TS-46, `handleReturn` → TS-36, the `saveConfig` checking check → TS-47, `QrLoginService.approve` → TS-42/TS-43, `startCheck`'s failure handler → TS-50.
  3. Run every static check under Verification → Full feature, and record the output in `dev-log.md`.
  4. Run `cd frontend && npm run build && npm run e2e` (TS-97).
- Tests: TS-94, TS-95, TS-96, TS-97
- Verify: see Verification → Full feature (all commands).
- Done when: the full backend suite, both builds and the e2e suite pass, and every static check gives its expected output.
- [x] Done

### T-16: README.md and CLAUDE.md  [S]
- Refs: spec Scope (docs), R-4, R-5, R-7, A-11, design step 13
- Depends on: T-15
- Files: `README.md`, `CLAUDE.md`
- Steps:
  1. README:
     - A new "Database" section: PostgreSQL 14+ by local install or `docker run ... -p 127.0.0.1:5432:5432 ... postgres:17` (bound to 127.0.0.1 only), `createdb` for `cs2coach` and `cs2coach_test`.
     - The `.env` keys `DATABASE_URL`, `DATABASE_SCHEMA` (optional, default `public`), `STEAM_SECRET_KEY` and `TEST_DATABASE_URL`.
     - The key command `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.
     - "Lost STEAM_SECRET_KEY": set `refresh_token_enc` and `auth_code_enc` to NULL and remove `gc` from `state` in `steam_state` with a database tool, then reconnect the Valve account by QR and re-enter the auth code. Library, reviews and sign-in are not affected.
     - The first-start import and `data/legacy-json/`, which holds plaintext secrets and must stay private. Replace the "keep `data/steam.json` private" text at line 34 with this.
     - Two backends on one database are not supported.
     - "Re-upload a demo whose parse failed to retry".
     - Node 22.13+.
     - Update line 51 (the parse cache is now in the database) and line 57 (what `data/` holds now: `demos/`, `tmp/`, `reports/*.md`, `legacy-json/`).
     - In the Tests section (line 60): `TEST_DATABASE_URL`, one throwaway schema per test process, never `DATABASE_URL`.
  2. CLAUDE.md:
     - Storage section: replace "Storage is plain files in `data/` ... There is no database" with the PostgreSQL/TypeORM description (tables, `Database.tx`, memory-first stores, the demo writer, `legacy-json/`).
     - Env list: add `DATABASE_URL`, `DATABASE_SCHEMA`, `STEAM_SECRET_KEY` and `TEST_DATABASE_URL`.
     - Testing approach: `temp-database.ts`, `failWrites`, `resetDb`, `freshSchemaEnv`, and spawned children setting the DB env explicitly.
     - TypeORM rules: explicit column types, writes only through `db.tx` and repositories, logging off, raw SQL only X-1..X-4, recheck `MigrationExecutor`/`driver.master` on TypeORM upgrades.
     - Keep "local-only" in "What this is". Update the "Data flow" line (`MatchData` cache → database).
- Tests: none (docs). Checked by the DoD greps.
- Verify:
  - `grep -n "There is no database" CLAUDE.md` → no output.
  - `grep -c "local-only" CLAUDE.md` → at least 1.
  - `grep -nE "DATABASE_URL|DATABASE_SCHEMA|STEAM_SECRET_KEY|TEST_DATABASE_URL|legacy-json" README.md CLAUDE.md` → every key appears in both files.
  - `grep -n "data/steam.json" README.md` → no output.
- Done when: all four greps give the expected result, and the README steps alone are enough to set up both databases and the key.
- [x] Done

## Test scenarios
Level `unit` = backend `node:test` against the test PostgreSQL (or no server where noted). `api` = curl against the live setup on port 3187. `ui` = Playwright with a faked API. `manual-ui` = the user in the browser.

### Database layer (`test/database.test.ts`)
#### TS-1: Missing DATABASE_URL  [unit, no server]
- Covers: FR-2, spec 5.5
- Given `database.ts` was imported while `DATABASE_URL` was `postgres://x@127.0.0.1:1/x`, and afterwards `process.env.DATABASE_URL = ''`. When `openDatabase()` runs, then it rejects within 100 ms with a `StartupError` whose message contains `DATABASE_URL is not set` and `README.md`. This proves the variable is read at call time.
#### TS-2: Unreachable server and refused login  [unit]
- Covers: FR-11, spec 5.5, R-6
- (a, no server) Given `DATABASE_URL=postgres://cs2user:Secr3tPw@127.0.0.1:1/cs2coach`. When `openDatabase()` runs, then it rejects after 6000–8500 ms with the message `Could not connect to PostgreSQL at 127.0.0.1:1, database cs2coach (connection refused). Check DATABASE_URL in backend/.env.`, and neither the message nor `util.inspect(err)` contains `Secr3tPw`.
- (b) Given `TEST_DATABASE_URL` with its password replaced by `wrong-Pw-123`. Then the message contains `(login refused)` and not `wrong-Pw-123`.
- (c) Given the same URL with database `cs2coach_missing_db`. Then the message contains `(no such database)`.
#### TS-3: Schema setting  [unit, no server]
- Covers: FR-2
- `schemaFromEnv()` returns `public` when `DATABASE_SCHEMA` is unset or empty, and `my_schema` for `my_schema`. `openDatabase()` with `DATABASE_SCHEMA='Bad-Name'` rejects with a `StartupError` naming `DATABASE_SCHEMA`, before connecting.
#### TS-4: Migration v1 creates the schema once  [unit]
- Covers: FR-22, ADR-2
- Given a fresh schema. When `openDatabase()` runs twice (closing in between), then:
  - `runner.hasTable()` is true for `demos`, `parsed_matches`, `coach_states`, `settings`, `steam_state`, `json_import` and `schema_migrations`.
  - `MigrationExecutor.getExecutedMigrations()` has exactly 1 entry (`InitialSchema1766400000000`) after both runs.
  - `(await ds.driver.createSchemaBuilder().log()).upQueries` is `[]`.
#### TS-5: Schema isolation  [unit]
- Covers: FR-2, FR-23
- Given database A on schema S1 and database B on a fresh schema S2. When A saves `SettingsRow {id:1, steamId: ME}`, then B's `findOneBy({id:1})` returns null and A's returns ME.
#### TS-6: Concurrent startup migrates once  [unit]
- Covers: FR-15
- Given a fresh schema name. When two `dbForSchema(name)` calls run in parallel (`Promise.all`), then both resolve, and `getExecutedMigrations()` has exactly 1 entry.
#### TS-7: Unknown migration refused  [unit]
- Covers: FR-22
- Given a migrated schema where `ds.createQueryBuilder().insert().into('schema_migrations').values({ timestamp: 1999999999999, name: 'Future1999999999999' }).execute()` ran. When `openDatabase()` runs again, then it rejects with a `StartupError` containing `The database schema is newer than this version of the app`.
#### TS-8: DbError hides content  [unit]
- Covers: FR-11
- When `db.tx(t => t.em.getRepository(SettingsRow).insert({ id: 2, name: 'LEAK-MARKER-8' }))` runs, then it rejects with a `DbError` whose message is exactly `Database error (23514) while saving`, and `util.inspect(err)` doesn't contain `LEAK-MARKER-8`, `INSERT` or `detail`.
#### TS-9: tx and afterCommit  [unit]
- Covers: FR-4, FR-5
- (a) A `tx` that inserts a `SettingsRow`, registers `afterCommit(cb)` and then throws `new Error('stop')`: it rejects with that same error (not wrapped), `cb` was not called, and the row is absent.
- (b) The same without the throw: `cb` was called once, and at that point a `findOneBy` through `db.ds.manager` already sees the row.
#### TS-10: Pool survives a dropped connection  [unit]
- Covers: design "Pool error listener", spec edge case "PostgreSQL restarted"
- Given an open database with an idle pooled connection (one `findOneBy` done) and `console.error` mocked. When X-4 terminates the connections where `application_name = <schema>`, and the test waits 200 ms, then:
  - the process is still running and there was no `uncaughtException`;
  - `console.error` was called with `PostgreSQL connection error (57P01)`;
  - the next `repo(SettingsRow).findOneBy({id:1})` resolves.
#### TS-11: jsonb sanitiser and arrays  [unit]
- Covers: ADR-3, design "jsonb handling"
- (pure) `toJsonb({ 'k\u0000': 'a\u0000b', s: '\uD800x', arr: ['\u0000', 1, null, true], n: { m: '\uDC00' } })` deep-equals `{ 'k\uFFFD': 'a\uFFFDb', s: '\uFFFDx', arr: ['\uFFFD', 1, null, true], n: { m: '\uFFFD' } }`, and the input is unchanged.
- (DB) A `CoachStateRow` whose `state.chat` is a top-level-array-containing object, plus a `ParsedMatchRow.data` with nested arrays, read back deep-equal.

### Test helper (`test/database.test.ts`, prefix `testdb:`)
#### TS-12: Helper refuses unsafe setups  [unit, no server]
- Covers: FR-23, A-10
- `resolveTestDatabaseUrl({}, '')` throws `TEST_DATABASE_URL is not set (see README.md, Tests)`.
- `resolveTestDatabaseUrl({ DATABASE_URL: 'postgres://a:b@h:5432/db' }, 'TEST_DATABASE_URL=postgres://c:d@h:5432/db')` throws `...same database as DATABASE_URL...`.
- `resolveTestDatabaseUrl({}, 'TEST_DATABASE_URL=postgres://c:d@h:5432/t\nANTHROPIC_API_KEY=x')` returns the test URL and does not set `process.env.ANTHROPIC_API_KEY`.
#### TS-13: Schemas are dropped  [unit]
- Covers: FR-23
- Given a leftover schema `cs2coach_test_<now-7200>_1_abcdef` and a young one `cs2coach_test_<now-60>_1_ghijkl`, both created through `QueryRunner.createSchema`. When `node --test -r ts-node/register/transpile-only test/fixtures/testdb-child.test.ts` runs with `TESTDB_SCHEMA_FILE` set, then:
  - the child exits 0;
  - the schema it wrote to the file no longer exists (`hasSchema` false);
  - the old leftover is gone;
  - the young one still exists (the test drops it afterwards).

### Secret crypto (`test/secret-crypto.test.ts`, no server)
#### TS-14: Round trip and format  [unit]
- Covers: FR-17
- With `STEAM_SECRET_KEY = Buffer.alloc(32, 7).toString('base64')`, `encryptSecret('tok-a', 'gc.refreshToken')` matches `^v1:[A-Za-z0-9+/=]+$`, its decoded payload is 12+16+5 bytes long, and `decryptSecret(ct, 'gc.refreshToken') === 'tok-a'`. Two encryptions of the same value differ.
#### TS-15: Tampering is refused safely  [unit]
- Covers: FR-17, FR-18
- Each of these throws `SecretKeyError`: decrypting with field `'fetch.authCode'`, one flipped payload byte, prefix `v2:`, payload `v1:AAAA`. The message contains `STEAM_SECRET_KEY`, and `util.inspect(err)` contains neither the key nor the ciphertext.
#### TS-16: Key states  [unit]
- Covers: FR-18, A-12
- `secretKeyState()`:
  - unset → `missing`;
  - `''` and `'   '` → `missing`;
  - `'abc'`, the 64-char hex of 32 bytes, base64 of 31 bytes, base64 of 33 bytes, and the valid key with one char replaced by `!` → `malformed`;
  - `' ' + validKey + '\n'` → `ok`.

  `encryptSecret('x', 'gc.refreshToken')` with a missing or malformed key throws `SecretKeyError` with `SECRET_KEY_SETUP_MESSAGE`.
#### TS-17: Key read at call time  [unit]
- Covers: FR-17, spec edge case "key changed while running"
- Encrypt with key A, then set `process.env.STEAM_SECRET_KEY` to key B: decrypt throws `SecretKeyError`. Set it back to A: decrypt returns the plaintext.

### Settings (`test/steam.test.ts`, prefix `settings:`)
#### TS-18: Open, set, reopen  [unit]
- Covers: FR-1, FR-7
- On an empty database, `open(db).get()` deep-equals `{steamId: null, name: null}`. After `await set({steamId: ME, name: 'Me'})`, `get()` returns it synchronously, a new `SettingsService.open(db)` returns the same, and the raw row is `{id: 1, steamId: ME, name: 'Me'}`.
#### TS-19: Failed write  [unit]
- Covers: FR-5 (settings), FR-10
- With `failWrites(t, db, 1)`, `set({name: 'X'})` rejects with a `DbError`, and `get()` and the raw row are unchanged.
#### TS-20: write inside a failing transaction  [unit]
- Covers: FR-4
- `db.tx(async t => { await settings.write(t, {name: 'Y'}); throw new Error('later') })` rejects, and `get().name` and the raw row are unchanged.

### SteamStore (`test/valve.test.ts`, prefix `store:`)
#### TS-21: Persist, restart, clear  [unit]
- Covers: FR-1, FR-7, FR-16
- After an update that sets identity ME, `gc {refreshToken: 'tok-a', connectedAt, logonId: 7}`, `fetch.authCode 'ABCD-EFGHJ-KLMN'` and a match with `demoUrl` and `rankTypes [11]`, a fresh `SteamStore.open(db).get()` deep-equals the memory state. After `clear()`, a fresh open gives `emptyState()`. After `await store.update(signedOut)` on the signed-in state, a fresh open has `listOwner: ME`. Also: a row whose `state` lacks `listOwner` opens with `listOwner: null`.
#### TS-22: No plaintext in the raw row  [unit]
- Covers: FR-17, AC "Steam table holds no plaintext"
- After TS-21's update, the raw row from `repo(SteamStateRow).findOneBy({id:1})`:
  - `state.gc.refreshToken` and `state.fetch.authCode` are `undefined`;
  - `refreshTokenEnc` and `authCodeEnc` start with `v1:`;
  - `JSON.stringify(row)` contains none of `tok-a`, `ABCD-EFGHJ-KLMN` or the value of `STEAM_SECRET_KEY`.
#### TS-23: The CHECK constraint blocks plaintext  [unit]
- Covers: FR-17, X-2
- `db.tx(t => t.em.getRepository(SteamStateRow).insert({ id: 1, state: { ...emptyState(), gc: { refreshToken: 'plain', connectedAt: 'x', logonId: 1 } } }))` rejects with `DbError` code `23514`.
#### TS-24: A failed update changes nothing  [unit]
- Covers: FR-5
- Given a stored state. With `failWrites(t, db, 1)`, `update(s => { s.lastError = 'new' })` rejects with a `DbError`, and `get()` and the raw row deep-equal their values from before.
#### TS-25: Serialized updates  [unit]
- Covers: FR-6
- Without awaiting in between, start `p1 = update(s => { s.matches.A = valveMatch('A') })` and `p2 = update(s => { assert.ok(s.matches.A); s.matches.B = valveMatch('B') })`. After `Promise.all`, both A and B are in memory and in the raw row. Also, `p3 = update(() => { throw new ConflictException('x') })` followed by `p4 = update(s => { s.lastError = 'after' })`: p3 rejects with the `ConflictException` and p4 applies.
#### TS-26: Unchanged ciphertext is not rewritten  [unit]
- Covers: FR-18, ADR-7
- After storing both secrets, record `refreshTokenEnc` and `authCodeEnc`. Then `update(s => { s.lastError = 'x' })`: both columns are byte-identical. Then `update(s => { s.fetch.authCode = 'WXYZ-ABCDE-FGHI' })`: `authCodeEnc` changes and `refreshTokenEnc` stays identical.
#### TS-27: FR-18a, open refused with a bad key  [unit]
- Covers: FR-18a, AC "refuses to start ... ciphertext byte-for-byte unchanged"
- Store both secrets with the test key and record the raw row. For each of `STEAM_SECRET_KEY = ''`, `'not-base64'` and another valid key (`Buffer.alloc(32, 9)`): `SteamStore.open(db)` rejects with `SecretKeyError` (message contains `STEAM_SECRET_KEY` and not the key value), and the raw row deep-equals the recorded one. Restore the key at the end.
#### TS-28: FR-18c, no secrets and no key  [unit]
- Covers: FR-18c
- Given a state without secrets and `STEAM_SECRET_KEY = ''`:
  - `open` succeeds;
  - `update(s => { s.gc = { refreshToken: 'new', ... } })` rejects with `SecretKeyError`, and memory and the raw row are unchanged;
  - `update(s => { s.lastError = 'ok' })` succeeds.

  Given secrets stored with the test key, then the key set to `''` while running: `update(signedOut)` succeeds (clearing needs no key) and the raw row has both `*Enc` null.
#### TS-29: Damaged row  [unit]
- Covers: FR-10
- Insert through the repository a row with `state.gc = { connectedAt: 'x', logonId: 1 }` and `refreshTokenEnc: null`. Then `open` rejects with `UnreadableRowError` whose message contains `Steam state`, and the raw row is unchanged. The same happens for a row whose `state` is the jsonb string `"x"`.
#### TS-30: also(t) is atomic  [unit]
- Covers: FR-4
- `update(s => { s.lastError = 'z' }, async t => { await settings.write(t, { name: 'N' }); throw new Error('boom') })` rejects with `boom`, and both stores are unchanged in memory and in their raw rows. Without the throw, both change.
#### TS-31: Redact after restart  [unit]
- Covers: FR-11
- After storing `tok-redact-1` and the auth code, a fresh `open(db).redact('x tok-redact-1 ABCD-EFGHJ-KLMN y')` contains neither secret.
#### TS-32: Runtime key change  [unit]
- Covers: spec edge case "STEAM_SECRET_KEY changed while running"
- Store both secrets with key A, then switch to key B. `update(s => { s.fetch.authCode = 'WXYZ-ABCDE-FGHI' })` succeeds, the new `authCodeEnc` decrypts with B, and `refreshTokenEnc` is unchanged. Then `open(db)` under key B rejects with `SecretKeyError` (the mixed keys).

### Auth (`test/steam.test.ts`)
#### TS-33: Account switch  [unit]
- Covers: FR-4, FR-1
- `signedInAsMe`, then `signIn(OTHER)` → true. Memory identity is OTHER and the rest is `emptyState()`. A fresh `SteamStore.open` deep-equals memory. A fresh `SettingsService.open().get().steamId` is OTHER.
#### TS-34: Same account keeps everything  [unit]
- Covers: FR-3 (behavior unchanged)
- `signIn(ME)` → true. The name is `XmlName` and `signedInAt` changes. Everything else deep-equals the state from before.
#### TS-35: Rejected and cancelled sign-in  [unit]
- Covers: FR-5
- With `valid: false` and with `openid.mode=cancel`, `signIn(OTHER)` returns false, and the raw steam row and the raw settings row deep-equal their values from before.
#### TS-36: The account is compared on the latest committed state  [unit]
- Covers: R-2 (handleReturn site)
- While the name lookup is held, `await store.update(s => { s.identity = { steamId: OTHER, ... } })`. After release, `signIn(ME)` → true, identity is ME, and the rest is `emptyState()`.
#### TS-37: Failing writes change nothing, then recover  [unit]
- Covers: FR-5, AC "SteamStore.update with a failing write"
- With `failWrites(t, db)`:
  - `auth.logout()`, `signIn(OTHER)` and `signIn(ME)` each reject with `DbError`;
  - memory, a fresh `SteamStore.open` and a fresh `SettingsService.open` are unchanged.

  After `release()`, `logout()` resolves, a fresh open deep-equals `signedOut(before)` with `listOwner: ME`, and settings are `{steamId: null, name: null}`.
#### TS-38: One transaction per action, side effects after commit  [unit]
- Covers: FR-4, AC "sign-in and sign-out ... one transaction"
- Spy on `db.tx`: `signIn(OTHER)` makes exactly 1 call and `logout()` makes exactly 1. With fakes that record calls to `valve.reset`/`qr.cancel`: a failed logout (`failWrites` once) records none, and a successful switch records one of each after the commit (the raw row already shows OTHER when `reset` runs).
#### TS-39: Name from a parsed demo  [unit]
- Covers: FR-3, R-2
- The Steam profile fetch answers 500. The demos fake has a ready demo whose `match()` resolves (async) to players with ME named `DemoName`. `signIn(ME)` gives identity name `DemoName`.

### QR (`test/valve.test.ts`, prefix `qr:`)
#### TS-40: Connect without a key  [unit]
- Covers: FR-18c, design API table
- With `STEAM_SECRET_KEY = ''`, `qr.start(true)` rejects with `BadRequestException` (status 400) and message `Add a valid STEAM_SECRET_KEY to backend/.env and restart the backend (see README.md)`, and `createSession` was not called.
#### TS-41: Approval stores an encrypted token  [unit]
- Covers: FR-17
- A fake session emits `authenticated` with `refreshToken 'qr-token-1'` for ME. Then the flow is `approved`, `get().gc.refreshToken === 'qr-token-1'`, and the raw row has `refreshTokenEnc` starting `v1:` and no `qr-token-1`.
#### TS-42: Key invalid at approval  [unit]
- Covers: FR-18c
- Start with a valid key, set `STEAM_SECRET_KEY = ''`, then the session emits `authenticated`. After a flush, the flow is `failed` with an error containing `STEAM_SECRET_KEY`, `gc` is null in memory and in the raw row, and there was no unhandled rejection.
#### TS-43: Database failure at approval  [unit]
- Covers: FR-5
- With `failWrites(t, db, 1)`, approval makes the flow `failed` with `Could not save the login, try again`, nothing is stored, and the process is alive.

### Valve (`test/valve.test.ts`)
#### TS-44: Config key precheck and encryption  [unit]
- Covers: FR-18c, FR-17
- With `STEAM_API_KEY='k'` and `STEAM_SECRET_KEY=''`, `saveConfig(AUTH_CODE, CODE)` rejects with 400 and `SECRET_KEY_SETUP_MESSAGE`, and the `nextCode` fake was called 0 times. With the test key, it resolves, `authCodeMasked` is `ABCD-*****-**MN`, and the raw row's `authCodeEnc` starts `v1:`.
#### TS-45: Concurrent download requests  [unit]
- Covers: R-2 (requestDownload site)
- Given CODE `available`. `Promise.allSettled([valve.requestDownload(CODE), valve.requestDownload(CODE)])` gives one fulfilled and one rejected with `ConflictException` `This match is queued`, and the download fake runs once for CODE.
#### TS-46: Deleted demos are skipped in the same answer  [unit]
- Covers: R-2 (skipDeleted site)
- Given a match `added` with `demoId 'gone'` and a demos fake where `has('gone')` is false, `await valve.status()` lists that match as `skipped`, and so does the raw row.
#### TS-47: The checking check runs inside the update  [unit]
- Covers: R-2 (saveConfig site)
- Given `nextCode` resolving `next`, first hold the store chain with `store.update(() => {}, () => held)`, where `held` is a deferred promise. Then call `saveConfig` (it queues behind the held update) and start a check with `valve.startCheck()` (this sets `checking = true`), then resolve `held`. `saveConfig` rejects with `ConflictException` `A check is running`, and `fetch` in memory and in the raw row is unchanged.
#### TS-48: Background saves retry every second  [unit]
- Covers: FR-5, design "saveWithRetry"
- Convert the existing `valve lock:` tests to `failWrites`. During a download, while writes fail, the status stays at its old value and `console.warn` is called once. After `release()` and `t.mock.timers.tick(1000)` plus a flush, the status reaches `downloading`, then `added`, in memory and in the raw row.
#### TS-49: Startup reset with a loaded store  [unit]
- Covers: FR-9, FR-19 (Valve)
- Given a raw row with CODE `downloading` and a second match `queued`. `store = await SteamStore.open(db)`, then `new TestValve(store)` and a flush: both are `available` in memory and in the raw row.
#### TS-50: A failed write in the check failure handler is contained  [unit]
- Covers: FR-5, R-2
- `nextCode` throws `TokenError` and `failWrites(t, db)` is active. After `startCheck()` and a flush, there is no unhandled rejection, `console.warn` is called with `[valve] check failed:`, and `checking` is false.
#### TS-51: The existing Valve suite still passes  [unit]
- Covers: FR-3, FR-5
- Every test that existed in `valve.test.ts` at `4a836cf` passes after conversion, with the same test names. The count of `test(` calls is no lower than before, minus the ones listed as replaced in T-7/T-10.

### Demos (`test/demos.test.ts`)
#### TS-52: Upload to ready, persisted in one transaction  [unit]
- Covers: FR-1, FR-4
- `FakeParserService.open(db)`, `add(tmp, 'x.dem')` with a stub that resolves `parsed(id)` (version `MATCH_DATA_VERSION`, `rankType: 11`). After `await whenWritten()`:
  - the `DemoRow.meta.status` is `ready` with `rankType` 11;
  - the `ParsedMatchRow` has `version` = `MATCH_DATA_VERSION`, `rankType` 11 and `data` deep-equal to the stub data;
  - a spy on `db.tx` shows the result written by exactly one call that touched both tables;
  - a fresh `open` lists the demo as `ready`.
#### TS-53: Startup re-queue without loading data  [unit]
- Covers: FR-19, AC "Ready demos with an old version are re-parsed; others are not loaded in full"
- Seed these rows: `p` (parsing), `q` (queued), `old` (ready, parsed version 0), `none` (ready, no parsed row), `cur` (ready, current version), `err` (error). After `FakeParserService.open(db)`:
  - the stub `startParse` is called for exactly `p, q, old, none`, in index order;
  - the spy on `repo(ParsedMatchRow).find` shows that `select` has no `data`;
  - `findOne` for a parsed match was not called before the first `match()`.
#### TS-54: Rank type fixed without a re-parse  [unit]
- Covers: FR-19
- Seed `x` ready with no `rankType` in its meta and a parsed row with `rankType: 11`, current version. After `open` and `whenWritten()`, the meta has `rankType: 11` in memory and in the row, and `startParse` was not called.
#### TS-55: A failed meta write is retried and the request succeeds  [unit]
- Covers: FR-8, AC "A failed demo metadata write is retried every second"
- With mock timers, `failWrites(t, db, 3)` and `console.error` mocked: `await add(tmp, 'y.dem')` resolves, and `list()` shows the demo. `console.error` is called with `Could not save demo <id>, trying again in a second: Database error (08006) while saving`. After 3 ticks of 1000 ms and `whenWritten()`, the row equals memory.
#### TS-56: Coalescing and ordering  [unit]
- Covers: FR-8
- Make `db.tx` slow for the first call (a deferred promise). Change the meta three times (`queued` → `parsing` → `error`) while the first write is in flight, then release. The final row status is `error`, and `db.tx` was called no more than 3 times.
#### TS-57: Remove deletes files and rows  [unit]
- Covers: FR-4, AC "Deleting a demo removes its .dem file, its .md copy and all its database rows"
- Seed `d` with a `DemoRow`, a `ParsedMatchRow`, a `CoachStateRow`, `demos/d.dem` and `reports/d.md`. After `remove('d')` and `whenWritten()`: no row for `d` in the three tables, neither file exists, and the purge was one `db.tx` call.
#### TS-58: Delete or re-upload during a parse  [unit]
- Covers: spec edge case "Delete while parsing"
- (a) The stub resolves the data and `remove(id)` is called before the result job runs. Then there is no row for `id` in `demos`/`parsed_matches`, and `list()` is empty.
- (b) Delete, then re-upload the same file while the first parse is pending. Then the old result is dropped (`index[id] !== m`), the second parse writes `ready`, and exactly one `ParsedMatchRow` exists.
#### TS-59: Saving the parse result fails, and a re-upload retries  [unit]
- Covers: ADR-9 (Q-1), spec edge case "Saving a finished parse fails"
- `failWrites(t, db, 1)` is armed just before the result job. The demo ends `error` with `error` starting `Could not save the parsed match: Database error (08006)`, and there is no `ParsedMatchRow`. After `whenWritten()`, the meta row is `error`. Then `add()` of the same file (`.dem` still present) re-queues it and it ends `ready` with a parsed row.
#### TS-60: match() answers  [unit]
- Covers: FR-10, A-6
- (a) A `ready` meta with no parsed row → `match()` rejects with `NotFoundException` `Parsed data missing`.
- (b) A parsed row with `data = 'x'` (a jsonb string) → rejects with `UnreadableRowError` containing `parsed match`.
- (c) After `match()` on 6 ids, a spy on `findOne` shows the first id is loaded again on its next `match()`, and id 6 is not.
#### TS-61: Re-upload deduplicates  [unit]
- Covers: FR-20
- Uploading the same bytes twice gives the same `id` (first 16 hex chars of the SHA-1) and exactly one `DemoRow`.
#### TS-62: The parser doesn't open the database  [unit, no server]
- Covers: FR-21
- The sources of `backend/src/parser/parse-child.ts`, `parse-runner.ts` and `parse-demo.ts` contain no `typeorm`, `/db/`, `pg` import or `DATABASE_URL`. The `runner:` tests still pass.
#### TS-63: A connection error is never "no data"  [unit]
- Covers: FR-10
- `t.mock.method(db.repo(ParsedMatchRow), 'findOne', ...)` rejects with `Object.assign(new Error('x'), { code: 'ECONNREFUSED' })` (mock through `db.repo` returning the mocked repository). Then `demos.match(id)` rejects with `DbError`, not `NotFoundException`. The same for `CoachStateRow.findOneBy`: `coach.state(id)` rejects with `DbError` (not `null`), and `report()` sends `sink.error`, not a new review.
#### TS-64: Large MatchData  [unit]
- Covers: spec edge case "Large MatchData"
- A synthetic `MatchData` of about 5 MB (repeat kills with snapshots) saves through the parse-result path in under 5 s, and `match()` returns it deep-equal (after an LRU clear).

### Coach (`test/coach.test.ts`)
#### TS-65: Report saved before done  [unit]
- Covers: FR-1, FR-16
- With a fake stream whose final content is `[thinking{signature:'sig-1'}, text 'Review']`, `report('d', ME, sink)` gives:
  - the `CoachStateRow` for `d` deep-equals `{steamId: ME, report: 'Review', reportContent: <content>, chat: []}`;
  - `reports/d.md` holds `Review`;
  - `sink.done` was called after the row existed (checked inside the sink's `done`).
#### TS-66: Chat appends, and reportContent is unchanged  [unit]
- Covers: FR-16
- After TS-65, `chat('d', 'why?', sink)` gives a row with `chat` = `[user 'why?', assistant <content>]` and `reportContent` deep-equal to the TS-65 content (signature included). The second request sent to the API contains the stored `reportContent` unchanged.
#### TS-67: Save failure is reported over SSE  [unit]
- Covers: spec 5.5 "coach saves report the error"
- With `failWrites(t, db, 1)`, `sink.error` is called with `The answer could not be saved. The database is not reachable. Try again.`, `sink.done` is not called, and the row is unchanged.
#### TS-68: An unreadable review is never replaced  [unit]
- Covers: FR-10
- A `CoachStateRow` with `state = 'broken'` makes `report()` call `sink.error` with a message containing `review` and `damaged`. The fake stream is not called, and the row is unchanged.
#### TS-69: Demo deleted during the stream  [unit]
- Covers: design "CoachService" FK note
- The `DemoRow` for `d` is deleted (`db.tx` delete) while the fake stream is held. After release, `sink.error` gets the save message, and no `CoachStateRow` for `d` exists.
#### TS-70: view() without a row  [unit]
- Covers: FR-3
- `await coach.view('none')` deep-equals `{report: null, chat: []}`.

### JSON import (`test/json-import.test.ts`)
#### TS-71: Full import  [unit]
- Covers: FR-12, FR-16, FR-17, spec 5.3
- Given a copy of `test/fixtures/legacy-data`, when the importer runs on a fresh schema:
  - there are 3 `DemoRow`s, 2 `ParsedMatchRow`s (version 2, `rankType` 11 and null), 1 `CoachStateRow`, a `SettingsRow` of ME, and a `SteamStateRow` whose decrypted secrets equal the fixture values and whose raw row has no plaintext;
  - `JsonImportRow.counts` deep-equals `{demos: 3, parsed: 2, reviews: 1, steam: 1, settings: 1, skipped: 0}`, and `filesMovedAt` is set;
  - `legacy-json/index.json`, `legacy-json/parsed/<a>.json`, `legacy-json/parsed/<b>.json`, `legacy-json/reports/<a>.chat.json`, `legacy-json/settings.json` and `legacy-json/steam.json` exist with identical bytes;
  - `parsed/` is gone, and `reports/<a>.md` is still in `reports/`;
  - `console.log` was called once with `Imported 3 demos, 2 parsed matches, 1 reviews, Steam state, settings from JSON; old files moved to data/legacy-json/`.
#### TS-72: Runs once  [unit]
- Covers: FR-12, AC "a second start does not import again"
- After TS-71, open the same schema again: no summary line, the counts are unchanged, and `legacy-json/` is unchanged.
#### TS-73: A damaged store file aborts cleanly  [unit]
- Covers: FR-12, spec 5.5, AC "A damaged index.json/steam.json/settings.json/*.chat.json aborts"
- For each of `index.json`, `steam.json`, `settings.json` and `reports/<a>.chat.json` replaced by `{"cut off`, the start rejects with an `UnreadableFileError` whose message names that file and contains `damaged`. All six tables are empty, there is no `JsonImportRow`, every fixture file is still at its original path, and `legacy-json/` doesn't exist.
#### TS-74: A damaged parsed file is skipped and re-parsed  [unit]
- Covers: A-9, AC "A damaged parsed/<id>.json does not abort"
- With `parsed/<b>.json` = `{"version":`, the import commits: `b`'s meta is present, there is no parsed row for `b`, and `counts.skipped` is 1. Then `FakeParserService.open(db)` enqueues `b` (the stub is called for `b`).
#### TS-75: Orphans are skipped and moved  [unit]
- Covers: A-4
- With an extra `parsed/zzzzzzzzzzzzzzz9.json` and `reports/zzzzzzzzzzzzzzz9.chat.json`, there are no rows for that id, `counts.skipped` is 2, `console.log` contains `Skipped parsed/zzzzzzzzzzzzzzz9.json: no demo with that id`, and both files are under `legacy-json/`.
#### TS-76: Leftover temp files are moved, not imported  [unit]
- Covers: spec edge case "*.json.tmp"
- An extra `index.json.tmp` with different content doesn't change the rows, and ends up as `legacy-json/index.json.tmp`.
#### TS-77: Partial data  [unit]
- Covers: spec edge case "Partial old data"
- A folder with only `steam.json` gives a `SteamStateRow`, no demos, the counts `{demos: 0, parsed: 0, reviews: 0, steam: 1, settings: 0, skipped: 0}`, and a summary line without `settings`.
#### TS-78: Secrets without a key  [unit]
- Covers: FR-18b, AC "With secrets in steam.json and no key, migration commits nothing"
- With `STEAM_SECRET_KEY = ''`, the import rejects with `SecretKeyError` containing `STEAM_SECRET_KEY`, all tables are empty, and every file is in place. With a `steam.json` whose `gc` is null and `fetch.authCode` null, and still no key, the import succeeds.
#### TS-79: A failed move is retried on the next start  [unit]
- Covers: FR-13
- `t.mock.method(fs, 'renameSync')` throws `EPERM` for `steam.json`. The start succeeds, `console.warn` names `steam.json`, `filesMovedAt` is null, the summary has the "moving ... failed" tail, and `steam.json` is still in place. After the mock is restored, a second start does no import (the counts and `DemoRow` count are unchanged), moves the rest, and sets `filesMovedAt`.
#### TS-80: Existing data blocks the import  [unit]
- Covers: FR-14
- (a) A schema with one `DemoRow` and no `JsonImportRow`, plus the fixture files: no import, `console.warn` contains `left in place`, and the files are in place.
- (b) A `JsonImportRow` with `filesMovedAt` set, plus a new `index.json`: the same.
#### TS-81: Concurrent starts import once  [unit]
- Covers: FR-15
- Two `dbForSchema(sameFreshName)` calls run in parallel on the same fixture folder (the `dataDir` parameter). Both resolve, there are exactly 3 `DemoRow`s and one `JsonImportRow`, and the summary line was logged once.
#### TS-82: A locked file  [unit]
- Covers: spec edge case "locked by another program"
- `lockReads(t, 'index.json')` makes the import reject with `Could not read index.json (EBUSY)`, and nothing is committed. `lockReads(t, 'index.json', 60)` lets the import succeed.
#### TS-83: Fidelity  [unit]
- Covers: FR-16
- After import:
  - the `CoachStateRow.state.reportContent` deep-equals the fixture (thinking block and `signature: 'sig-fixture-1'`);
  - `StoredValveMatch.demoUrl` and `listOwner` are kept;
  - the player name `Zoë 🙂` round-trips in the parsed data.
#### TS-84: An existing target is never overwritten  [unit]
- Covers: FR-12 "never deleted"
- With a pre-existing `legacy-json/settings.json` containing `{"old":true}`, the old file is unchanged after the move, and a file matching `legacy-json/settings.json.<digits>` holds the moved content.
#### TS-85: BUG-1 tiny demos end as error (spawned backend)  [unit]
- Covers: FR-21, FR-23, regression BUG-1
- As in T-13 step 5. The child exits 0. Through `dbForSchema`, all 5 demos have status `error` and an `error` matching `/too small/`.
#### TS-86: readJson rules kept  [unit, no server]
- Covers: FR-10 (migration reader)
- The two `BUG-7: readJson` tests in `storage.test.ts` pass unchanged.

### Bootstrap (`test/bootstrap.test.ts`)
#### TS-87: Startup order in the real module  [unit]
- Covers: FR-9, ADR-4
- Given `resetDb()` and a raw steam row with identity ME and CODE `downloading`, `NestFactory.create(AppModule, { logger: false })` resolves. After a flush, the raw row shows CODE `available`. `app.get(SteamAuthGuard).canActivate(ctx)` returns synchronously (not a Promise) for an allowed Host. `await app.close()` resolves.
#### TS-88: Process refuses to start without DATABASE_URL  [unit]
- Covers: spec 5.5, FR-2
- The spawned `src/main.ts` runs with `DATABASE_URL=''`, `DATABASE_SCHEMA=''`, `STEAM_SECRET_KEY=''`, `PORT=0` and a temp `DATA_DIR`. It exits with code 1 within 10 s, stderr contains `DATABASE_URL is not set`, and stdout doesn't contain `listening`.
#### TS-89: Process refuses to start when the server is unreachable  [unit, no server]
- Covers: spec 5.5, FR-11, AC "refuses to start ... no password"
- With `DATABASE_URL=postgres://cs2user:Secr3tPw@127.0.0.1:1/cs2coach`, the process exits 1 after 5–10 s. stderr contains `127.0.0.1:1` and `cs2coach`, and neither stdout nor stderr contains `Secr3tPw`.
#### TS-90: Process refuses to start with a wrong key  [unit]
- Covers: FR-18a, AC "refuses to start ... byte-for-byte unchanged"
- Given a fresh schema env (`freshSchemaEnv()`) with secrets stored under the test key, the process is spawned with `STEAM_SECRET_KEY = Buffer.alloc(32, 9).toString('base64')`. It exits 1, stderr contains `STEAM_SECRET_KEY` and doesn't contain either key value, and the raw row deep-equals its value from before.

### Live and API
#### TS-91: Live import and restart  [api]
- Covers: FR-12, AC "same library ... second start does not import"
- With the live setup (fixture copy), the backend log has `Imported 3 demos, 2 parsed matches, 1 reviews, Steam state, settings from JSON; old files moved to data/legacy-json/` and `listening on http://127.0.0.1:3187`.
- `curl -s -H "$H" $B/auth/status` → `{"signedIn":true,"steamId":"76561198000000001","name":"Me"}`.
- `ls "$D"` shows `legacy-json`, `demos`, `reports` and `tmp`, and no `index.json`, `steam.json`, `settings.json` or `parsed`.
- Stop the backend and start it again with the same `$S` and `$K`: no `Imported` line, and the same `/auth/status`.
#### TS-92: API answers match the baseline  [api]
- Covers: FR-3
- With the live setup after TS-91, `node backend/test/fixtures/capture-api.mjs $B "$TMPDIR/api-now"` and `diff -r backend/test/fixtures/api-baseline "$TMPDIR/api-now"` print nothing.
#### TS-93: Access control unchanged  [api]
- Covers: FR-24, AC "requests from a non-allowed Host or Origin are still refused"
- `curl -s -o /dev/null -w '%{http_code}' -H 'Host: evil.example:3187' $B/auth/status` → `403`. `curl -s -o /dev/null -w '%{http_code}' -X POST -H "$H" -H 'Origin: http://evil.example' $B/auth/steam/logout` → `403`. The `guard:` tests in `steam.test.ts` pass, and `git diff --exit-code 4a836cf -- backend/src/steam/auth.guard.ts` exits 0.

### Cross-cutting (`test/database.test.ts`)
#### TS-94: NUL and lone surrogates on every write path  [unit]
- Covers: ADR-3, Upstream feedback 2
- Each of these writes succeeds, and reading back gives `\uFFFD` in place of `\u0000` and of a lone `\uD800`:
  - demo meta `fileName: 'a\u0000b\uD800.dem'` (through `DemosService.add` with that original name);
  - a parsed match player name `'P\u0000'` (parse-result path);
  - a coach chat message `'hi\u0000'` (chat save);
  - Steam identity name `'N\uD800'` (`SteamStore.update`);
  - settings name `'S\u0000'` (`SettingsService.set`);
  - an imported `steam.json` with identity name `'I\u0000'` (import path).
#### TS-95: No secret or content leaks into output  [unit]
- Covers: FR-11, R-6
- Capture `console.log/warn/error` and `process.stderr.write`. Store the secret `tok-LEAK-77`. Trigger:
  - a real constraint failure carrying `LEAK-MARKER-95` (as in TS-8);
  - a failed demo meta write (`failWrites`) on a demo whose `fileName` is `LEAK-MARKER-95.dem`;
  - a failed coach save.

  The captured output and `util.inspect` of every rejection contain none of: `LEAK-MARKER-95`, `tok-LEAK-77`, the value of `STEAM_SECRET_KEY`, the password part of `TEST_DATABASE_URL`, `INSERT`, `UPDATE`.
#### TS-96: No JSON store files are written  [unit]
- Covers: FR-1, AC "No code writes index.json ..."
- In a fresh `DATA_DIR` subfolder used as `DATA_DIR` by a spawned child (same pattern as TS-85), the child exercises `SettingsService.set`, `SteamStore.update`, `DemosService.add` (tiny demo → error) and `whenWritten`. Afterwards, `fs.readdirSync(dataDir, { recursive: true })` contains no entry ending in `.json`.

### UI and manual
#### TS-97: Frontend unchanged  [ui]
- Covers: FR-3, AC "npm run e2e passes unchanged"
- `cd frontend && npm run build && npm run e2e` pass, and `git diff --exit-code 4a836cf -- frontend/` exits 0.
#### TS-98: Real data upgrade walkthrough  [manual-ui]
- Covers: AC 1, 2, 11, 14, user-facing behavior 1–4
- This is manual because it needs the user's real `data/`, real Steam state and a real PostgreSQL with the user's `DATABASE_URL`, and agents must never touch these. The steps are in "Manual end-to-end walkthrough" below.

### NestJS refactor (`test/nest-structure.test.ts`, T-11b, no database)
#### TS-99: Module layout and no reach-ins  [unit, no server]
- Covers: T-11b step 3
- Given `AppModule`, `SettingsModule`, `DemosModule`, `SteamModule` and `CoachModule`, read with `Reflect.getMetadata('imports' | 'controllers' | 'providers' | 'exports', M)`:
  - `AppModule` has no controllers, and its providers are exactly the `APP_GUARD` (useClass `SteamAuthGuard`), `APP_PIPE` and `APP_FILTER` entries.
  - Each service is listed in exactly one module: `SettingsService` → Settings, `DemosService` → Demos, `SteamStore`/`AuthService`/`QrLoginService`/`ValveService` → Steam, `CoachService` → Coach. The same holds for each controller.
  - For every provider and controller, each `design:paramtypes` entry that is a class other than `Object` is in the same module's providers or in the exports of a module it imports directly. `Database` is exempt (the global `DatabaseModule` from T-14 provides it). `ResolvePlayerPipe`'s parameters are checked against `DemosModule` and `CoachModule`.
  - `SteamModule` exports `SteamStore`, and the import graph has no cycle.
#### TS-100: DTO validation answers exactly like today  [unit, no server]
- Covers: FR-3, T-11b step 5
- With `pipe = createValidationPipe()` and `meta = { type: 'body', metatype: <Dto>, data: undefined }`. Each rejection is a `BadRequestException` whose `getResponse()` deep-equals `{ statusCode: 400, message: <msg>, error: 'Bad Request' }`:
  - `SaveValveConfigDto`: `{}` → `'Match-history code must look like XXXX-XXXXX-XXXX'`. `{ authCode: 'ABCD-EFGHJ-KLMN' }` → `'Share code must look like CSGO-xxxxx-xxxxx-xxxxx-xxxxx-xxxxx'`. `{ authCode: 'ABCD-EFGHJ-KLMN', shareCode: 'x' }` resolves to the same object (the service checks the format). For `{ authCode: 12345 }`, `JSON.stringify(getResponse())` does not contain `12345`.
  - `ConnectDto`: `{}` and `{ acknowledgedRisks: 'true' }` → `'Acknowledge the warning first'`. `{ acknowledgedRisks: true }` resolves.
  - `CoachChatDto`: `{}`, `{ message: '   ' }` and `{ message: 5 }` → `'Empty message'`. `{ message: ' hi ' }` resolves.
  - An inline-typed body (`metatype: Object`) resolves unchanged.
#### TS-101: Player resolution pipe  [unit, no server]
- Covers: CLAUDE.md "Me resolution", T-11b step 4
- With `new ResolvePlayerPipe({ get: () => ({ steamId: ME }) } as any)`: `transform(OTHER)` → `OTHER`. `undefined`, `''` and `null` → `ME`.
- With `steamId: null` in the fake settings, `undefined` rejects with a response deep-equal to `{ statusCode: 400, message: 'Pick your player first', error: 'Bad Request' }`. `['a', 'b']` and `5` give the same 400 with either fake.
#### TS-102: Controllers pass the same values on  [unit, no server]
- Covers: FR-3, T-11b steps 4, 5 and 7
- The BUG-8 test in `coach.test.ts` passes with the changed call site.
- `new CoachController(fakeCoach, fakeDemos).chat('d', { message: ' hi ' }, fakeRes)` calls `fakeCoach.chat` with `('d', 'hi', <sink>)`.
- `new DemosController(fakeDemos).deaths('d', ME)` returns `steamId: ME`, where `fakeDemos.match` returns a two-player `match()` from the analyzer helpers.
- `ValveController.saveConfig({ authCode: 'ABCD-EFGHJ-KLMN', shareCode: SHARE_CODE })` calls `fakeValve.saveConfig('ABCD-EFGHJ-KLMN', SHARE_CODE)`.
#### TS-103: Exception filter keeps the responses  [unit, no server]
- Covers: FR-3, FR-11, FR-24, T-11b step 6
- Setup: `f = new AppExceptionFilter(new ExpressAdapter())`, a fake `ArgumentsHost` with a fake Express `res` (records `status`, `json`/`send`, `end`, `headersSent`), and `console.error` captured.
- `new BadRequestException('Pick your player first')` → 400 and `{ statusCode: 400, message: 'Pick your player first', error: 'Bad Request' }`.
- `new UnauthorizedException('Sign in with Steam first')` → 401 with the same shape.
- `new DbError('ECONNREFUSED', 'saving')` → 500 and `{ statusCode: 500, message: 'Internal server error' }`. Exactly one captured line: `DbError: Database error (ECONNREFUSED) while saving`, which does not contain `\n    at `.
- The same `DbError` with `headersSent: true` → only `end()` is called.
- `new UnreadableRowError('Steam state')` → 500 with the same body.
- `new Error('x')` → 500 and `{ statusCode: 500, message: 'Internal server error' }` (Nest's default path).
#### TS-104: Config is read at call time  [unit, no server]
- Covers: CLAUDE.md env rule, T-11b step 2
- `APP_ORIGIN='http://a.example/'` → `appOrigin()` (imported from `steam/auth.service`) returns `'http://a.example'`. After setting `'http://b.example'` with no re-import → `'http://b.example'`. After deleting the variable → `'http://localhost:4310'`.
- `DATABASE_SCHEMA=' x '` → `schemaFromEnv()` returns `'x'`. After deleting it → `'public'`.
- `steamApiKey()` returns `'k1'`, then `'k2'` after a change.
- Restore every variable afterwards.

## Verification

### Per task
Each task lists its commands. `npm run build` in `backend/` after every task.

### Full feature
```
node -v                                                     # >= v22.13.0
cd backend && npm test                                      # all suites, against TEST_DATABASE_URL
cd backend && npm run build
cd frontend && npm run build
cd frontend && npm run e2e
git diff --exit-code 4a836cf -- backend/src/steam/auth.guard.ts frontend/ backend/src/types.ts backend/src/parser/
git diff -U0 4a836cf -- backend/src/main.ts | grep -E '^[-+].*(HOST|host|loopback)'          # expect no output
grep -rnE "writeJson|DIRS\.parsed" backend/src                                                # expect no output
grep -rnE "index\.json|steam\.json|settings\.json|chat\.json" backend/src                     # expect hits only in backend/src/db/json-import.ts
grep -rn "\.query(" backend/src                                                               # expect only the two X-1 lines in backend/src/db/database.ts
grep -nE "@nestjs/typeorm|@types/pg" backend/package.json                                     # expect no output
grep -n "MATCH_DATA_VERSION = 2" backend/src/parser/parse-demo.ts                             # expect one hit
grep -rn "process\.env" backend/src                                                           # expect hits only in config/env.ts, steam/auth.guard.ts, main.ts, storage.ts (T-11b)
```
Then repeat the live checks TS-91 to TS-93 with the live setup.

### Manual end-to-end walkthrough (user, real data)
0. Before upgrading, on the old version: note the library count and statuses, open one reviewed demo, and look at the Valve page. Copy `data/` to a backup folder (the app never deletes anything, but this is cheap).
1. Start PostgreSQL and create `cs2coach` and `cs2coach_test` (README "Database"). → `docker ps` shows the container, bound to `127.0.0.1:5432`.
2. Add `DATABASE_URL`, `TEST_DATABASE_URL` and `STEAM_SECRET_KEY` (README command) to `backend/.env`.
3. From the repo root, run `npm run dev`. → The backend log shows one `Imported <n> demos, <n> parsed matches, <n> reviews, Steam state, settings from JSON; old files moved to data/legacy-json/` line, then `listening`.
4. Open http://localhost:4310. → You are still signed in, with the same name. The library has the same count and statuses as in step 0.
5. Open the reviewed demo from step 0. → The review and the chat history are shown as before.
6. Send a chat message. → The answer streams. Reload the page. → The new turn is still there.
7. Open the Valve page. → The same match list, and the auth code masked as before.
8. Upload a new `.dem`. → It goes queued → parsing → ready, and its match page opens.
9. Delete a demo you don't need. → It disappears. Restart `npm run dev`. → It is still gone, and no `Imported` line appears.
10. Look in `data/`. → `legacy-json/` holds the old JSON files. `index.json`, `steam.json`, `settings.json` and `parsed/` are gone from `data/`. `demos/` and `reports/*.md` are still there.
11. Stop the app, remove `STEAM_SECRET_KEY` from `backend/.env`, and start it. → It refuses to start with a message naming `STEAM_SECRET_KEY` (if a Valve account is connected). Put the key back. → It starts, and the Valve page works.
12. `cd backend && npm test`. → All tests pass, and your library from step 4 is unchanged afterwards (the tests use `cs2coach_test`).

## Traceability
| FR | Tasks | Tests |
|---|---|---|
| FR-1 | T-6, T-7, T-11, T-12, T-13, T-15 | TS-18, TS-21, TS-52, TS-65, TS-96 |
| FR-2 | T-2 | TS-1, TS-3, TS-5, TS-88 |
| FR-3 | T-1, T-11b, T-14, T-15 | TS-34, TS-51, TS-70, TS-92, TS-97, TS-100, TS-102, TS-103 |
| FR-4 | T-2, T-6, T-7, T-8, T-11 | TS-9, TS-20, TS-30, TS-33, TS-38, TS-52, TS-57 |
| FR-5 | T-7, T-8, T-9, T-10 | TS-24, TS-35, TS-37, TS-43, TS-48, TS-50 |
| FR-6 | T-7 | TS-25 |
| FR-7 | T-6, T-7 | TS-18, TS-21, TS-87 |
| FR-8 | T-11 | TS-55, TS-56 |
| FR-9 | T-3, T-14 | TS-49, TS-87 |
| FR-10 | T-2, T-7, T-11, T-12, T-13 | TS-19, TS-29, TS-60, TS-63, TS-68, TS-86 |
| FR-11 | T-2, T-7, T-14, T-15 | TS-2, TS-8, TS-31, TS-89, TS-95 |
| FR-12 | T-13 | TS-71, TS-72, TS-73, TS-84, TS-91 |
| FR-13 | T-13 | TS-79 |
| FR-14 | T-13 | TS-80 |
| FR-15 | T-3, T-13 | TS-6, TS-81 |
| FR-16 | T-13, T-12 | TS-21, TS-65, TS-66, TS-83 |
| FR-17 | T-4, T-7, T-9, T-13 | TS-14, TS-17, TS-22, TS-23, TS-41, TS-71 |
| FR-18 (a) | T-4, T-7, T-14 | TS-27, TS-32, TS-90 |
| FR-18 (b) | T-13 | TS-78 |
| FR-18 (c) | T-4, T-7, T-9, T-10 | TS-16, TS-28, TS-40, TS-42, TS-44 |
| FR-19 | T-11 | TS-53, TS-54 |
| FR-20 | T-11 | TS-61 |
| FR-21 | T-11, T-13 | TS-62, TS-85 |
| FR-22 | T-3 | TS-4, TS-7 |
| FR-23 | T-5 | TS-5, TS-12, TS-13 |
| FR-24 | T-11b, T-14 | TS-93, TS-103 (plus the `main.ts` HOST and `auth.guard.ts` diff checks) |

NestJS refactor (T-11b, user request, no FR of its own): module layout → TS-99, DTO validation → TS-100, player resolution → TS-101, controllers → TS-102, exception filter → TS-103, config → TS-104.

Design decisions: ADR-1/1b (T-2, T-14), ADR-2 (T-3), ADR-3 (T-2, TS-11, TS-94), ADR-4 (T-14, TS-87), ADR-5 (T-11, TS-55..TS-58), ADR-6 (T-7, TS-25, TS-30), ADR-7 (T-4, T-7, TS-26), ADR-8 (T-5), ADR-9 (T-11, TS-59). Raw SQL: X-1 (T-3), X-2 (T-2/T-3, TS-23), X-3 (T-5, TS-13), X-4 (T-5, TS-10).

## Definition of Done
- [ ] Every task's "Done when" is met. Every TS-1..TS-97 and TS-99..TS-104 passes (unit, api and ui run), and the user walked through TS-98.
- [x] `backend: npm test` and `npm run build` pass. `frontend: npm run build` passes with no new warnings, and `npm run e2e` passes unchanged.
- [x] `backend/src/types.ts`, `frontend/src/app/types.ts` and `backend/src/parser/` are unchanged against `4a836cf`, and `MATCH_DATA_VERSION` is still `2`.
- [x] The only new dependencies are `typeorm` (^1.1) and `pg` (^8), plus `class-validator` (^0.14) and `class-transformer` (^0.5) from T-11b (PQ-1). No `@nestjs/typeorm`, no `@types/pg`, no `@nestjs/config`.
- [x] T-11b layout: `AppModule` holds only the global guard, pipe and filter. `process.env` is read only in `backend/src/config/env.ts`, `steam/auth.guard.ts`, `main.ts` and `storage.ts`. Request bodies for valve config, connect and coach chat are validated by DTOs.
- [x] Raw SQL only at X-1..X-4 (`grep -rn "\.query(" backend/src` shows only X-1). jsonb is written only through repositories.
- [x] The FR-1 greps give the expected output. No `writeJson` remains.
- [x] `auth.guard.ts` is unchanged, and the `HOST` lines in `main.ts` are byte-identical (diff checks).
- [x] Each test process uses its own `cs2coach_test_<unixSeconds>_<pid>_<rand>` schema in `TEST_DATABASE_URL` and drops it. The suite refuses to run against `DATABASE_URL`. `data/` is untouched by tests and agent checks.
- [x] The Steam table holds only ciphertext for `refreshToken` and `authCode` (TS-22), and no table or file under `data/` holds `STEAM_SECRET_KEY`.
- [x] Logs and API errors never contain stored content, the database password, the key value or pg `detail` (TS-2, TS-8, TS-89, TS-95).
- [ ] Every spec acceptance criterion is checked: AC1 → TS-91/TS-92/TS-98, AC2 → TS-71/TS-72, AC3 → TS-73, AC4 → TS-74, AC5 → TS-2/TS-88/TS-89, AC6 → TS-24/TS-25, AC7 → TS-55, AC8 → TS-38, AC9 → TS-57, AC10 → TS-53, AC11 → TS-22, AC12 → TS-27/TS-90, AC13 → TS-78, AC14 → TS-28/TS-40/TS-44, AC15 → TS-93, AC16 → greps, AC17 → full suite plus TS-12/TS-13, AC18 → TS-97, AC19 → T-16 greps.
- [x] README.md and CLAUDE.md are updated as in T-16, and CLAUDE.md still says "local-only".
- [x] The dev-log records the static-check output (T-15) and any deviation from this plan.

## Risks during implementation
- **TypeORM 1.x API differs from what the design assumes** (`MigrationExecutor(ds, runner)`, `transaction = 'all'`, `driver.master`, `upsert` conflict paths, `exists()`, `update()` touching only the given columns). → T-3 and T-5 check these first (TS-4, TS-6, TS-10, TS-26). Fallbacks: `ds.runMigrations({ transaction: 'all' })` while holding the advisory lock on the same runner (`runner.connection` is shared). `findOneBy` plus `insert`/`update` in place of `upsert`. `count() > 0` in place of `exists()`. Record any fallback in `dev-log.md`.
- **Node older than 22.13.** → T-2 step 1 stops and reports.
- **No PostgreSQL or `TEST_DATABASE_URL`.** → P-1. The agent stops at T-5 and reports. It never starts Docker or edits `.env` on its own.
- **Mock timers and the pg driver.** `valve.test.ts` and `demos.test.ts` mock `setTimeout`, which pg-pool and TypeORM also use (connect timeout, query timeout, idle timeout). → Await `testDb()` and do one query before `t.mock.timers.enable`. Prefer `failWrites`, which needs no real I/O, inside timer-mocked tests. If a query hangs under mocked timers, enable them only around the code under test, or tick in a loop with `await flush()`.
- **Nest prints the raw startup error.** Nest's `ExceptionHandler` logs errors from failing providers with their stack during `NestFactory.create`, even with `abortOnError: false`. → Every error that can leave a factory is already safe (`StartupError`, `DbError`, `SecretKeyError`, `UnreadableFileError`, `UnreadableRowError`). TS-88..TS-90 check the real output. If something unsafe appears, create with `logger: false` and restore with `app.useLogger(new ConsoleLogger())` after create.
- **Size of the `valve.test.ts` rewrite (R-3).** → T-9 converts the shared helpers first. T-10 converts mechanically: keep names, replace `lockFile` with `failWrites` and file reads with raw rows. TS-51 makes sure no test silently disappears.
- **The `saveConfig` window.** Even with the check inside the update function, a check can start after the function ran and before the commit. That check reads the old codes once. → Accepted (single user, one stray request at most). Fallback if a test shows harm: a `configSaving` flag that makes `startCheck` answer `started: false` while set.
- **Parallel test processes exhaust connections.** Seven files × (5 pool + 1 startup) plus spawned children is about 50 connections. → Under the PostgreSQL default of 100. If `53300 too many connections` appears, lower `poolSize` under tests via the helper (for example `DATABASE_POOL_SIZE`, read at call time) and record it.
- **The schema-builder parity check (TS-4) flags name-only differences** for FK or check names. → Align the names in migration v1. Never set `synchronize: true`.
- **Import cycles between `database.ts`, `json-import.ts` and `steam-store.ts`.** → Error classes go in `db/errors.ts`, and stores use `import type { Database }` (Conventions).
- **T-11b wiring errors only show when the app starts (T-14).** Nest resolves modules, the pipe's dependencies and `class-validator` loading only in `NestFactory.create`, and the app doesn't start before T-14. → TS-99 checks the module graph and the pipe's dependencies statically. TS-100 builds and runs the real `ValidationPipe`. If TS-87 in T-14 still fails on a missing provider, fix the module imports and exports in T-14 and record it in the dev-log.
- **Global pipe or filter changes an answer unnoticed.** → `transform` and `whitelist` are off. The filter delegates to `BaseExceptionFilter` for everything except the four safe error types. TS-100 and TS-103 compare exact bodies, and TS-92 (baseline diff) and TS-93 in T-14 re-prove the API.

## Upstream feedback
1. **X-4 needs to target only this process's connections.** `node --test` runs files in parallel against the same test database, so `pg_terminate_backend` over `pg_stat_activity` without a filter would kill other test processes' connections. The plan adds `extra.application_name = <schema>` to the `DataSource` options (T-2) and filters X-4 on it (TS-10). This is non-blocking. The design's `extra` list should mention it.
2. **PostgreSQL `text` rejects U+0000 too, not only jsonb.** `settings.name` (a Steam profile or demo player name) is a `text` column. The plan applies the same string sanitiser to it as a `sanitizeText` transformer (T-2) and tests it in TS-94. Lone surrogates are not a problem for `text`, because the driver's UTF-8 encoding replaces them. This is non-blocking.
3. **File layout:** the design puts the error types "in the new files above". The plan puts them in `backend/src/db/errors.ts` (new) and uses `import type` for `Database` in the stores. This avoids the runtime import cycle database.ts → json-import.ts → steam-store.ts → database.ts. This is non-blocking.
4. **Nest logs errors from failing providers itself.** The design says `main.ts` prints only `error.message`, but Nest's `ExceptionHandler` also logs during `create`. Covered by the safe error types, by TS-88..TS-90 and by a fallback (see Risks). This is non-blocking.
5. **FR-3 verification method:** neither spec nor design says how "same shapes and status codes" is proven. The plan adds a baseline captured from the unchanged code (T-1) and a diff after the change (TS-92). The importer also gets an optional `dataDir` parameter (default `DATA_DIR`) so tests can point it at a fixture folder. This is non-blocking.
6. **Saving config while a check starts:** a small window remains even with the check inside the update function (see Risks). This is non-blocking.
7. **The NestJS module layout (T-11b) is not in the design.** The design's "Startup order" and ADR-4 speak of providers in `app.module.ts`. After T-11b the factories live in `DatabaseModule` and the feature modules (T-14 step 1). The startup order itself is unchanged. The design text should say "module providers". This is non-blocking.

## Planning questions
All design questions (Q-1..Q-4) are decided. These three come from the T-11b refactor (2026-12-22). None blocks T-11b: it is written for the recommended answer of PQ-1, and it leaves PQ-2 and PQ-3 out of scope.

PQ-1 [non-blocking] T-11b adds `class-validator` and `class-transformer`. The spec's Technical analysis and this plan's DoD listed only `typeorm` and `pg` as new dependencies. (options: a) add both, as T-11b is written, with the DoD amended / b) no new dependency, hand-written validation pipes per route. Recommended: a, because the user chose DTOs with class-validator, it is Nest's standard pair for `ValidationPipe`, and b repeats today's ad-hoc checks in another file.) The default if there is no answer is a.

PQ-2 [non-blocking] Should database and damaged-row errors get their own HTTP answer? Today and in the design's API table, a `DbError`, `UnreadableRowError`, `UnreadableFileError` or `SecretKeyError` that reaches HTTP is a 500 with Nest's generic body, and the safe message goes only to the log. (options: a) keep that, which T-11b does / b) map `DbError` → 503 with its safe message, and the other three → 500 with their safe message in the body, so the UI can show the recovery hint. Recommended: a for this feature, because b changes the design's API table and how the frontend shows errors. After T-11b, b becomes a one-place change in `AppExceptionFilter` for a follow-up through design-advisor.)

PQ-3 [non-blocking] Validate env at startup? Today `openDatabase` refuses a missing `DATABASE_URL` or a bad `DATABASE_SCHEMA`, `STEAM_SECRET_KEY` is checked only when secrets exist (FR-18a/c), and the API keys are optional. (options: a) nothing more / b) add a `validateEnv()` to the T-14 bootstrap that throws a `StartupError` for a set but invalid `PORT` (not an integer 0–65535) or `APP_ORIGIN` (not a URL; today every request then fails with 500 inside the guard), and changes nothing about presence. Recommended: b, but only after design-advisor adds it to the startup order (ADR-4) and the spec's refusal list (5.5), because it adds new reasons to refuse to start. It stays out of T-11b.)
