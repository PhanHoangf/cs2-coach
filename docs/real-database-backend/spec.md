# Real database (PostgreSQL) instead of JSON files

Status: Ready
Last updated: 2026-12-22

## Request
"using real BE instead of json file for backend"

Read as: replace the JSON files the backend keeps in `data/` (`index.json`, `parsed/*.json`, `reports/*.chat.json`, `settings.json`, `steam.json`) with a PostgreSQL database. Raw `.dem` uploads stay on disk. The long-term motivation is hosting the app for other users or devices (Q-6), but that is a later, separate feature (Q-7). This feature changes storage only; the app stays local-only.

## Problem and goal
Today all state lives in JSON files written through `writeJson`/`readJson` (`backend/src/storage.ts`). Every change rewrites a whole file: `DemosService.save()` rewrites all of `index.json` on every status change, and `SteamStore.save()` rewrites all of `steam.json`. Corruption and lock handling are custom code (`retryLocked`, `UnreadableFileError`, temp file plus rename). A PostgreSQL server gives transactions, per-record updates and its own crash safety. It is a groundwork step for later hosting, but adds no remote access itself.

Success: the app works exactly as it does today from the user's point of view. The data lives in PostgreSQL, existing `data/` contents are migrated without loss, the Steam secrets are encrypted at rest, access is still local-only, and the safety rules in CLAUDE.md still hold (never write a default over data that can't be read, a failing store is retried or reported, never reset).

## Scope
In scope:
- A PostgreSQL database layer in the backend that replaces `readJson`/`writeJson` for every store listed below, with connection settings in `backend/.env`.
- Moving these stores into the database:
  | Today | Owner | Content |
  |---|---|---|
  | `data/index.json` | `DemosService` (`backend/src/demos/demos.service.ts`) | `DemoMeta` per demo id |
  | `data/parsed/<id>.json` | `DemosService.match()` / `readParsed()` | `MatchData`, one JSON column per demo plus a `version` column |
  | `data/reports/<id>.chat.json` | `CoachService.state()` / `report()` / `chat()` | `CoachState` (`steamId`, `report`, `reportContent`, `chat`) |
  | `data/settings.json` | `SettingsService` (`backend/src/settings/settings.service.ts`) | `steamId`, `name` |
  | `data/steam.json` | `SteamStore` (`backend/src/steam/steam-store.ts`) | `SteamState`; `gc.refreshToken` and `fetch.authCode` encrypted |
- Rewriting the storage-facing backend code from synchronous to asynchronous (see Technical analysis).
- Encrypting `gc.refreshToken` and `fetch.authCode` with the key from `STEAM_SECRET_KEY` (Q-5, Q-8).
- A one-time automatic migration of the existing JSON files on first start, in one transaction (Q-3).
- A test setup that runs against a real PostgreSQL in a throwaway schema, never the user's database.
- Updating the backend tests that read or write these JSON files directly.
- Updating README.md (PostgreSQL setup, `.env` settings, how to generate `STEAM_SECRET_KEY`, the "keep `data/steam.json` private" warning at README line 34 and the `data/` description at line 57) and CLAUDE.md (storage section and "There is no database" sentence, the env var list with `DATABASE_URL`, `DATABASE_SCHEMA`, `STEAM_SECRET_KEY`, `TEST_DATABASE_URL`, test approach). The "local-only" description in CLAUDE.md "What this is" stays as it is.

Out of scope:
- Raw demo files `data/demos/<id>.dem`. They stay files (large binaries, passed to the parser child by path in `parse-runner.ts`).
- Temporary files in `data/tmp/` (multer uploads, `valve-*.dem.part` downloads in `valve.service.ts`).
- The human-readable review copy `data/reports/<id>.md`. It is still written as today (Q-4).
- Splitting `MatchData` into relational tables (kills, rounds, snapshots). Analysis keeps working on the whole `MatchData` object.
- Any API, frontend or `types.ts` change.
- Remote access and hosting for others (Q-7): no change to `backend/src/steam/auth.guard.ts` (`isRequestAllowed` still allows only localhost/127.0.0.1 on `PORT` and `APP_ORIGIN`), no change to the non-loopback `HOST` warning in `backend/src/main.ts`, no multi-user accounts, sessions or HTTPS.
- Key rotation, backups/export, a downgrade path back to JSON files.

## User-facing behavior
1. Setup (once): the user installs or runs a PostgreSQL server on their machine (local install or Docker, documented in README.md), creates a database, and puts `DATABASE_URL` and `STEAM_SECRET_KEY` (generated with a README command) into `backend/.env`.
2. The user starts the app with `npm run dev` as before. The app is reached at http://localhost:4310 as before; nothing about access changes.
3. First start after the upgrade: the backend finds the old JSON files, imports them into the database in one transaction, moves them to `data/legacy-json/`, and logs one summary line ("Imported 37 demos, 30 parsed matches, 12 reviews, Steam state, settings from JSON; old files moved to data/legacy-json/"). The library, reviews, chats, sign-in and Valve match list look exactly as before. The user is still signed in.
4. Later starts: no import. Everything else (upload, parse, delete, coach, Valve fetch) behaves as today.
5. Error states:
   - `DATABASE_URL` missing: the backend refuses to start with a message naming the setting and pointing to README.md.
   - Server unreachable or login refused at start: the backend retries for the startup budget (5 to 9 s, as `START_ATTEMPTS` today), then refuses to start with a message naming host, port and database (never the password).
   - Connection lost while running: Steam writes (sign-in, sign-out, QR connect, match updates) fail with a clear error as a locked `steam.json` does today; demo status writes are retried every second in the background; coach saves report the error over SSE. Nothing is reset to a default.
   - A JSON file to migrate is damaged (except parsed caches, see Edge cases): migration stops, nothing is committed, the JSON files stay where they are, the backend refuses to start with the existing `UnreadableFileError` message naming that file.
   - `STEAM_SECRET_KEY` missing, malformed or wrong while encrypted secrets are stored (or about to be imported): the backend refuses to start with a message naming `STEAM_SECRET_KEY` (FR-18).
   - `STEAM_SECRET_KEY` missing or malformed and no secrets stored: the app starts and works normally; connecting the Valve account by QR or saving an auth code fails with a message naming `STEAM_SECRET_KEY`.

## Functional requirements
FR-1 All five stores in the Scope table are read from and written to PostgreSQL. After the change, no code path writes `index.json`, `parsed/*.json`, `*.chat.json`, `settings.json` or `steam.json`.
FR-2 Connection settings come from `backend/.env`: `DATABASE_URL` (required, `postgres://user:password@host:port/db`) and `DATABASE_SCHEMA` (optional, default `public`; the backend sets `search_path` to it on every connection). Both are read when the database provider is created at bootstrap, not at module load (CLAUDE.md env rule). `DATA_DIR` keeps holding the files that stay on disk (`demos/`, `tmp/`, `reports/*.md`, `legacy-json/`).
FR-3 The HTTP API (all routes under `/api`) returns the same shapes and status codes as before for the same data.
FR-4 Each logical change is one transaction: a reader never sees half of an update. Examples: `SteamStore.update(fn)` and `SteamStore.clear(identity)` each commit as one transaction; `DemosService.remove(id)` deletes the demo row, its parsed match and its coach state in one transaction; a finished parse writes the parsed match and the updated `DemoMeta` in one transaction; sign-in/sign-out writes settings and Steam state in one transaction, replacing the manual rollback in `AuthService.withPlayer()`.
FR-5 `SteamStore` keeps "store first, memory second": the in-memory state changes only after the commit succeeded, and a failed write rejects and leaves both the database and memory unchanged (today's `save()` contract, covered in `steam.test.ts`/`valve.test.ts`).
FR-6 `SteamStore` writes are serialized: an `update(fn)` that starts while another is committing runs `fn` on the result of the earlier one, so no update is lost now that writes are asynchronous.
FR-7 `SteamStore.get()` and the auth guard stay synchronous (state kept in memory, loaded once at startup). `SettingsService.get()` also serves from an in-memory copy loaded at startup and updated after each commit.
FR-8 `DemosService` keeps "memory counts": the index stays in memory, a failed metadata write is logged and retried about every second until it succeeds, without failing the request (today's `save()` with `saveTimer`). Writes are per demo row (upsert/delete), not a rewrite of all metadata, and are applied in order so an older write never overwrites a newer one.
FR-9 Startup loading (index, Steam state, settings), the key check (FR-18) and migration complete before the server accepts requests, and before `ValveService` reads the store to reset interrupted downloads (today in its constructor).
FR-10 A row whose content can't be read (for example JSON that fails to decode) raises the equivalent of `UnreadableFileError` (damaged) for that item; it is never replaced by a default. A connection or timeout error is never treated as "no data".
FR-11 Error messages and logs never contain stored content, the database password, the value of `STEAM_SECRET_KEY`, or PostgreSQL error `detail` text for Steam state (it can quote row values). `SteamStore.redact()` keeps working on decrypted secrets in memory.
FR-12 Migration: on startup, if the database has no migration record and any of the old JSON files exist in `DATA_DIR`, all of them are imported in one transaction. After the commit, the old JSON files (including `parsed/`, `*.chat.json`, leftover `*.json.tmp`) are moved to `data/legacy-json/` keeping their relative paths; they are never deleted. A migration record (time, counts) is stored in the same transaction, so the import never runs twice. On failure nothing is committed and the JSON files stay where they were.
FR-13 If moving the files fails after the commit, the backend logs a warning and starts. On the next start it sees the migration record, does not import again, and retries only the move.
FR-14 If the database already has a migration record or app data and JSON files are found, the backend does not import them, leaves them in place and logs a warning (protects against pointing a second `DATA_DIR` at an already used database).
FR-15 Two backends starting against the same database at once never both migrate: the migration takes a database lock (for example an advisory lock) for its transaction.
FR-16 Migration keeps every field as stored, including `StoredValveMatch.demoUrl`, `listOwner`, `gc.refreshToken`, `fetch.authCode` (encrypted on import) and the full `reportContent` with thinking blocks (chat replay depends on them unchanged).
FR-17 Secret encryption: `gc.refreshToken` and `fetch.authCode` are stored only as ciphertext, using authenticated encryption (AES-256-GCM from `node:crypto`, no new dependency, a fresh random IV per encryption). The key is the env var `STEAM_SECRET_KEY` in `backend/.env`: base64 that decodes to exactly 32 bytes. It is read at call time (when checking at startup and when encrypting or decrypting), never at module load. The key is kept apart from both the database and `data/`: it is never stored in a table, in `data/`, or in a log, so a database dump or a copied data folder alone can't decrypt the secrets. Every other field is plain. No code path stores these secrets in plaintext, including the migration.
FR-18 Missing, malformed or wrong key. Malformed means the value is not base64 of exactly 32 bytes; wrong means decryption fails its authentication check.
  - (a) Encrypted secrets stored and the key is missing, malformed or wrong: the backend refuses to start with a message that names `STEAM_SECRET_KEY` (and does not contain its value). The stored ciphertext is never overwritten or cleared.
  - (b) Migration would import a non-empty `gc.refreshToken` or `fetch.authCode` from `steam.json` and the key is missing or malformed: the migration aborts before committing anything, the JSON files stay in place, and the backend refuses to start with the same message (no plaintext is ever stored, FR-17).
  - (c) No secrets stored and the key is missing or malformed: the backend starts normally. Any write that would store a new secret (QR connect in `qr-login.service.ts`, saving an auth code in `valve.service.ts`) is refused with an error that names `STEAM_SECRET_KEY`, and nothing is saved. Clearing a secret to empty (sign-out, account switch) is allowed, because it stores no secret.
FR-19 The startup re-queue logic in the `DemosService` constructor still works: interrupted parses are re-queued, and `ready` demos whose stored version differs from `MATCH_DATA_VERSION` are re-parsed. The version and `rankType` are read from columns without loading the `MatchData` JSON.
FR-20 Re-uploading an existing demo still deduplicates by id (first 16 hex chars of the SHA-1); the demo id stays the primary key.
FR-21 Only the backend process opens the database. The parse child (`parse-child.ts`) keeps returning `MatchData` to the runner.
FR-22 Schema changes after this feature are applied through versioned schema migrations recorded in the database, run at startup inside a transaction.
FR-23 Test isolation: backend tests use a throwaway PostgreSQL schema per test process, created and dropped by the test helper, inside a database given by `TEST_DATABASE_URL`. They never connect with `DATABASE_URL` and never touch the user's database (details in Technical analysis, Tests).
FR-24 Access control is unchanged: `auth.guard.ts` and the `HOST` warning in `main.ts` are not modified, and no new route, listener or bind address is added.

## Technical analysis
- Affected areas:
  - `backend/src/storage.ts`: `readJson`, `writeJson`, `retryLocked`, `UnreadableFileError` stay only for the migration reader (or move into the migration module); `START_ATTEMPTS` becomes a startup connect budget; `DIRS.parsed` is no longer created after migration.
  - New: a database provider (pool, `search_path`, schema migrations), a migration-from-JSON module, a secret-crypto helper (reads `STEAM_SECRET_KEY` at call time). Registered in `backend/src/app.module.ts` and awaited before `app.listen` in `backend/src/main.ts`.
  - `backend/src/demos/demos.service.ts`: `index` field initializer, `save()`/`saveTimer`, `match()`, `readParsed()`, `parse()`, `remove()`, constructor re-queue.
  - `backend/src/coach/coach.service.ts`: `state()`, `view()`, `report()`/`chat()` save callbacks, `file()`; `.md` copy unchanged.
  - `backend/src/settings/settings.service.ts`: constructor startup check, `get()`, `set()`.
  - `backend/src/steam/steam-store.ts`: `state` field initializer, `update()`, `clear()`, `save()`, plus encryption of the two secrets.
  - Callers that become async: `backend/src/steam/auth.service.ts` (`handleReturn`, `logout`, `withPlayer`, `clearAccount`, `nameFromDemos`), `backend/src/steam/valve.service.ts` (about 15 `store.update` calls, constructor reset, `saveWithRetry`), `backend/src/steam/qr-login.service.ts`, `backend/src/coach/coach.controller.ts` and `backend/src/demos/demos.controller.ts` (`demos.match()`, `coach.state()`).
  - Not changed: `backend/src/steam/auth.guard.ts`, the `HOST` handling in `backend/src/main.ts` (FR-24).
  - `backend/package.json`: new dependencies `typeorm` and `pg` (A-7), plus `class-validator` (^0.14) and `class-transformer` (^0.5) for the T-11b NestJS refactor's `ValidationPipe` (user decision on PQ-1, 2026-12-22). These four are the only new dependencies.
- Synchronous code impact (R-2): today every read is synchronous, including field initializers (`DemosService.index`, `SteamStore.state`) and constructors (`SettingsService`, `ValveService`, `DemosService`). With PostgreSQL:
  - Startup reads move to an async init (for example `onModuleInit` or async factory providers) that Nest awaits before `listen`. Order matters: the store must be loaded before `ValveService` resets interrupted downloads.
  - Hot reads stay synchronous by serving from memory: `SteamStore.get()`, `DemosService.list()/meta()/has()`, `SettingsService.get()`. This keeps `SteamAuthGuard.canActivate` synchronous.
  - Writes become `Promise`-returning: `SteamStore.update/clear`, `SettingsService.set`, coach saves. Every caller must `await` them so FR-5 errors still reach the request.
  - `DemosService.match()` and `CoachService.state()` become async (cache miss loads from the database); the in-memory LRU of 5 matches stays.
  - Code that today reads then writes with no gap (for example "read after the last await" in `handleReturn`) gets an `await` in between; FR-6 serialization covers `SteamStore`, other read-modify-write paths must be checked.
- Data model changes: new schema (tables for demos, parsed matches with `version` and `rank_type` columns, coach state, settings, Steam state with ciphertext fields, schema-migration and JSON-migration records). JSON content stored as `jsonb` (A-8). `MatchData` shape unchanged, so **no `MATCH_DATA_VERSION` bump** (stays `2` in `backend/src/parser/parse-demo.ts`). No change to `backend/src/types.ts` or `frontend/src/app/types.ts`.
- API changes: none.
- Frontend changes: none. e2e tests fake every `/api` call and are unaffected.
- Coach/digest impact: none. `buildDigest` input is the same `MatchData`.
- Tests (`backend/test/`):
  - `node --test` runs each test file in its own process, in parallel, so isolation must be per process.
  - New helper (for example `test/helpers/temp-database.ts`, imported first together with `temp-data-dir.ts`): reads `TEST_DATABASE_URL` (from the shell, or else from `backend/.env`, copying only that key; design.md Q-3), refuses to run if it is unset or points at the same database as `DATABASE_URL`, creates schema `cs2coach_test_<unixSeconds>_<pid>_<random>` (the creation time is in the name because PostgreSQL stores no schema creation time and the one-hour cleanup below needs it), sets `process.env.DATABASE_URL = TEST_DATABASE_URL` and `process.env.DATABASE_SCHEMA = <schema>` for the process, and drops the schema (`DROP SCHEMA ... CASCADE`) in a test `after` hook. Because `process.on('exit')` can't run async code, the helper also drops leftover `cs2coach_test_*` schemas older than one hour when it starts. It also sets a test `STEAM_SECRET_KEY` (never the user's). It exposes a function to create another fresh schema for spawned child backends (the bug-1 test in `demos.test.ts` spawns a backend with its own `DATA_DIR`).
  - `temp-data-dir.ts` stays for `demos/`, `tmp/`, `reports/*.md` and migration fixtures.
  - Tests that read or seed the JSON files directly switch to the database: `demos.test.ts` (`INDEX_FILE`, `parsedFile`, `savedIndex`, the spawned bug-1 backend), `steam.test.ts` and `valve.test.ts` (`STEAM_FILE`/`FILE` reads, "steam.json unchanged" checks, the check that only `steam.json` exists in `DATA_DIR`), `coach.test.ts` (`busy.chat.json`; `.md` checks stay), `storage.test.ts` (BUG-7 cases for `readJson` stay for the migration reader; new cases for unreachable database and undecodable row).
  - `helpers/lock-file.ts` fakes Windows file locks on `fs`; for FR-5/FR-8 a way to make a database write fail on demand is needed (for example a test double for the query layer, or terminating the test connection).
  - New tests: migration (each store imported, secrets encrypted, files moved to `legacy-json/`, runs once, damaged JSON aborts cleanly, move-failure retry, existing data skips import, secrets in `steam.json` without a key abort cleanly), transaction rollback on failed `SteamStore.update`, serialized concurrent updates, `remove()` cleans all rows, the three FR-18 key cases (start refused with stored ciphertext unchanged; start allowed with no secrets and new secret refused), no plaintext secret in the Steam table, key read at call time (changing `process.env.STEAM_SECRET_KEY` between calls takes effect).

## Edge cases
- Partial old data: only some JSON files exist (for example `steam.json` but no `index.json`). Import what exists.
- Index entry with no `parsed/<id>.json` (queued, parsing, or lost): import the meta only; the re-queue logic handles it.
- Orphan `parsed/*.json` or `*.chat.json` with no index entry: skip and log (A-4); the file is still moved to `legacy-json/`.
- Damaged `parsed/<id>.json` during migration: import the meta, skip the match, let the re-parse happen (A-9). Damaged `index.json`, `steam.json`, `settings.json` or `*.chat.json` abort the whole migration.
- A JSON file locked by another program during migration: retried with the existing budget, then aborts like a damaged file (nothing committed, message names the file).
- Leftover `*.json.tmp` files: not imported, moved with the rest.
- `steam.json` holds a refresh token or auth code and `STEAM_SECRET_KEY` is not set: migration aborts, nothing committed (FR-18 b). `steam.json` with empty secrets migrates without a key.
- Backend killed mid-migration: no commit, JSON files still in place, the next start retries.
- Backend killed after commit but before the move: FR-13.
- Backend killed mid-parse or mid-chat-save: the transaction rolls back, no half-written row.
- Large `MatchData` (long overtime matches, several MB): one `jsonb` value, far below the PostgreSQL 1 GB field limit; insert time must not block other requests noticeably (it is async).
- Delete while parsing (`remove()` during `parse()`): the `this.index[id] !== m` guard must still stop the old parse from writing its result; with async writes the check must happen right before the write, and the delete must win if both race.
- Two backends on the same database (for example a stray `npm run dev` plus a test run without `TEST_DATABASE_URL`): tests refuse to run (FR-23); two app backends would both write and their in-memory state diverges. Not supported, documented in README.md. No runtime lock prevents it (design.md Q-2, document only).
- Saving a finished parse fails (database unreachable): the demo is marked failed with a message, nothing half-written is stored, and the user retries by uploading the same file again. No retry button or route is added (design.md Q-1, ADR-9).
- PostgreSQL restarted while the backend runs: the pool reconnects; writes in between fail per the error states above.
- Encrypted secret with a key from another install (database copied, key not): treated as a wrong key (FR-18 a).
- `STEAM_SECRET_KEY` changed in `.env` while the backend runs: the new value is used on the next encrypt/decrypt (read at call time). If it can't decrypt the stored secret, that operation fails with a message naming `STEAM_SECRET_KEY` and the ciphertext is not overwritten; the next start refuses per FR-18 a.

## Risks and unknowns
- R-1 Setup cost: the user now has to run a PostgreSQL server for a local app and for `npm test`. This is the biggest behavior change for development.
- R-2 Async rewrite size: storage reads and writes are synchronous today and used from field initializers, constructors and about 25 call sites. Moving to async risks lost updates and new interleavings (FR-6) and touches most of `valve.service.ts` and `auth.service.ts`.
- R-3 Test rewrite size: `valve.test.ts` and `steam.test.ts` assert on raw `steam.json` contents in many places; likely the largest part of the work, plus the new test helper.
- R-4 Plaintext secrets remain in `data/legacy-json/steam.json` after migration. The "keep private" warning must cover it; deleting it is the user's choice (we never delete).
- R-5 Key loss: if `STEAM_SECRET_KEY` is lost, the stored refresh token and auth code can't be recovered and the backend refuses to start (FR-18 a). README.md must document the recovery path (clear the encrypted Steam secret fields with a database tool, then connect the Valve account and enter the auth code again). Library, reviews and sign-in data are not affected.
- R-6 PostgreSQL error messages can include row values (`detail`), and `DATABASE_URL` contains a password; both must be kept out of logs and API errors (FR-11).
- R-7 Loss of hand-editability: users can no longer fix a JSON file in a text editor; recovery is via database tools.
- R-8 Single-account design: `SteamState` and `settings` hold one global account per backend. Later hosting for several people (Q-6) needs per-user data, sessions and guard changes; this feature intentionally does not add them (Q-7).
- R-9 CLAUDE.md accuracy: its env rule ("read env vars at call time") is not fully followed today, because `DATA_DIR` is read at module load in `backend/src/storage.ts` line 4. This feature does not have to change that, but the new settings (`DATABASE_URL`, `DATABASE_SCHEMA`, `STEAM_SECRET_KEY`) must follow the rule. All other CLAUDE.md rules this spec relies on were checked against the code on 2026-12-22 and are accurate: `START_ATTEMPTS` (5 to 9 s), `UnreadableFileError`, the `writeJson` retry, `SteamStore.update()` replacing the state object, `isRequestAllowed`, the `HOST` warning, and `MATCH_DATA_VERSION`.

## Assumptions
A-1 "Real BE" means a real database used by the existing NestJS backend, not a separate backend service (the backend already exists and the request names JSON files as the thing to replace).
A-2 No change in user-facing behavior or API is wanted beyond the PostgreSQL and key setup step (the request is about storage).
A-3 Raw `.dem` files and `data/tmp/` stay on disk (large binaries handled by path and streams).
A-4 Orphan parsed or chat files with no index entry are skipped with a log line, not imported (`DemosService.remove()` would have deleted them and nothing can reach them).
A-5 No downgrade path: an older app version sees the data only if the user restores `data/legacy-json/` by hand.
A-6 The in-memory LRU of 5 parsed matches stays, so repeated reads don't reload large JSON from the database.
A-7 Data access: TypeORM 1.x with the `pg` driver, created by the backend's own Database provider (no `@nestjs/typeorm`). Schema migrations are TypeORM migration classes. Raw SQL is used only where the ORM has no equivalent (advisory lock, the `jsonb` CHECK expression, and two test-only catalog queries), as listed in `design.md`. This supersedes the earlier "plain `pg`, no ORM" assumption by user decision.
A-8 JSON content is stored as `jsonb` (validated by PostgreSQL, queryable later for insights; key order is not significant for any stored content, including `reportContent`).
A-9 A damaged parsed cache does not abort migration: it is regenerable and today's `readParsed()` already treats it as stale. This is the only exception to "all or nothing".
A-10 Backend tests that need the database fail with a clear message when `TEST_DATABASE_URL` is not set, rather than being skipped, so a green `npm test` always includes them. `analyzer.test.ts` needs no database.
A-11 README.md documents running PostgreSQL by local install or a `docker run` command; no `docker-compose.yml` is shipped.
A-12 A malformed `STEAM_SECRET_KEY` (not base64 of exactly 32 bytes) is treated like a missing key (FR-18), because it can never encrypt or decrypt anything. The app never generates or writes the key itself; README.md gives a one-line command to create one.

## Open questions
None.

## Decisions
- Q-1 Database: PostgreSQL, separate server, connection settings in `backend/.env`. Storage becomes async across the backend; tests use a throwaway schema in a separate test database (FR-2, FR-23, Technical analysis).
- Q-2 Parsed match cache moves into the database: one JSON column per demo plus a `version` column (FR-1, FR-19).
- Q-3 Migration: automatic on first start, one transaction, old files moved to `data/legacy-json/` and never deleted, all or nothing, a failed import leaves the JSON files in place (FR-12 to FR-15).
- Q-4 Keep writing the readable `data/reports/<id>.md` copy.
- Q-5 Encrypt `refreshToken` and `authCode` with a key (FR-17, FR-18).
- Q-6 Motivation: hosting for other users or devices in the long run. Scope settled by Q-7.
- Q-7 Hosting for other people or devices is a later step. This feature only moves storage to PostgreSQL. Access stays local-only: `auth.guard.ts` and the `HOST` warning in `main.ts` stay unchanged, and CLAUDE.md's "local-only" description stays true (Out of scope, FR-24).
- Q-8 Key source: env var `STEAM_SECRET_KEY` (base64 of 32 bytes) in `backend/.env`, read at call time, not at module load. The key is kept apart from the database and `data/` (FR-17).
- Q-9 Key missing or wrong while encrypted secrets are stored: the app refuses to start with a message naming `STEAM_SECRET_KEY`, and the stored secret is never overwritten. Key missing and no secrets stored: the app starts and refuses to save a new secret (FR-18).

## Acceptance criteria
- [ ] With `DATABASE_URL` and `STEAM_SECRET_KEY` set, starting the backend on an existing `data/` shows the same library, demo statuses, reviews, chat history, signed-in account and Valve match list as before.
- [ ] After migration the old JSON files are in `data/legacy-json/` (same relative paths, none deleted) and a second start does not import again.
- [ ] A damaged `index.json`/`steam.json`/`settings.json`/`*.chat.json` aborts migration with the file named, commits nothing and leaves the files in place.
- [ ] A damaged `parsed/<id>.json` does not abort migration; that demo is re-parsed after start.
- [ ] Without `DATABASE_URL`, or with the server down, the backend refuses to start after the startup budget with a message that names the setting or host and contains no password.
- [ ] `SteamStore.update` with a failing write leaves database and memory unchanged; two overlapping updates both take effect.
- [ ] A failed demo metadata write is retried every second and the request does not fail.
- [ ] Sign-in and sign-out write settings and Steam state in one transaction.
- [ ] Deleting a demo removes its `.dem` file, its `.md` copy and all its database rows.
- [ ] Ready demos with an old `MatchData.version` are re-parsed on start; others are not loaded in full at start.
- [ ] The Steam table holds no plaintext `refreshToken` or `authCode` (test checks the raw row), and no table or file under `data/` holds `STEAM_SECRET_KEY`.
- [ ] With encrypted secrets stored and `STEAM_SECRET_KEY` missing, malformed or wrong, the backend refuses to start with a message naming `STEAM_SECRET_KEY`, and the stored ciphertext is byte-for-byte unchanged afterwards.
- [ ] With secrets in `steam.json` and no key, migration commits nothing and the JSON files stay in place.
- [ ] With no secrets stored and no key, the backend starts; QR connect and saving an auth code fail with a message naming `STEAM_SECRET_KEY` and store nothing.
- [ ] `auth.guard.ts` and the `HOST` handling in `main.ts` are unchanged (diff check); requests from a non-allowed Host or Origin are still refused.
- [ ] No code writes `index.json`, `parsed/*.json`, `*.chat.json`, `settings.json` or `steam.json` any more (grep check).
- [ ] `npm test` and `npm run build` in `backend/` pass; each test process uses its own throwaway schema in `TEST_DATABASE_URL`, drops it afterwards, and refuses to run against `DATABASE_URL`; the real `data/` is untouched.
- [ ] `npm run e2e` in `frontend/` passes unchanged.
- [ ] README.md and CLAUDE.md describe PostgreSQL setup, the `.env` settings (`DATABASE_URL`, `DATABASE_SCHEMA`, `STEAM_SECRET_KEY`, `TEST_DATABASE_URL`), the test database, how to create the key and recover from losing it, and that `data/legacy-json/` holds plaintext secrets and must stay private. CLAUDE.md still describes the app as local-only.
