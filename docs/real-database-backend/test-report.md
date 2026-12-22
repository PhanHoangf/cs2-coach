# Real database (PostgreSQL) instead of JSON files — Test report
Verdict: PASS
Date: 2026-12-22 · Commit: 4a836cf (+ uncommitted changes: yes, the whole feature is uncommitted)

## Summary
- Automated scenarios: 103 of 104 TS-n ran and passed (TS-1..TS-104 except TS-98). 0 failed in the final run.
- TS-98 (real data upgrade walkthrough): pending, manual, the user's to run. Not run by QA by design.
- Full feature commands: all pass (backend `npm test` 294/294 on the final idle run, `backend npm run build`, `frontend npm run build` with no warnings, `frontend npm run e2e` 63/63, and all static greps and diff checks as expected).
- Bugs filed: 0. Open bugs: 0.
- Known, not filed (code review round 2, LOW, not approved for fixing): see "Known findings".
- Flaky observation (not filed): TS-89 failed once in a full run under heavy concurrent load (12.9 s against a 12 s test bound), and passed on every rerun (9.7 s and 9.7 s in isolation, 294/294 on the idle full run). The plan's bound is 5 to 10 s, and the process time is the 7 s connect budget plus ts-node startup, so the margin is small on this machine.

## Scenario results
| Group (TS) | Level | Result | Evidence |
|---|---|---|---|
| Database layer TS-1..TS-11 (11) | unit | 11 passed | `npm test` (test/database.test.ts, TS-10 pool, TS-11 jsonb) |
| Test helper TS-12..TS-13 (2) | unit | 2 passed | test/database.test.ts |
| Secret crypto TS-14..TS-17 (4) | unit | 4 passed | test/secret-crypto.test.ts |
| Settings TS-18..TS-20 (3) | unit | 3 passed | test/steam.test.ts |
| SteamStore TS-21..TS-32 (12) | unit | 12 passed | test/valve.test.ts `store:` tests |
| Auth TS-33..TS-39 (7) | unit | 7 passed | test/steam.test.ts |
| QR TS-40..TS-43 (4) | unit | 4 passed | test/valve.test.ts `qr:` tests |
| Valve TS-44..TS-51 (8) | unit | 8 passed | test/valve.test.ts; TS-51 count check: 112 `test(` calls now vs 90 at 4a836cf (valve), renamed tests kept |
| Demos TS-52..TS-64 (13) | unit | 13 passed | test/demos.test.ts |
| Coach TS-65..TS-70 (6) | unit | 6 passed | test/coach.test.ts |
| JSON import TS-71..TS-86 (16) | unit | 16 passed | test/json-import.test.ts, storage.test.ts (two BUG-7 readJson tests kept, TS-86) |
| Bootstrap TS-87..TS-90 (4) | unit | 4 passed | test/bootstrap.test.ts (TS-89 flaky once under load, see Summary) |
| Live and API TS-91..TS-93 (3) | api | 3 passed | Live check on an isolated instance, see below |
| Cross-cutting TS-94..TS-96 (3) | unit | 3 passed | test/database.test.ts |
| UI TS-97 | ui | passed | `npm run build` and `npm run e2e` 63/63; `git diff --exit-code 4a836cf -- frontend/` exit 0 |
| Manual TS-98 | manual-ui | PENDING (user) | Not run by QA. Needs the user's real data/ and DATABASE_URL |
| NestJS refactor TS-99..TS-104 (6) | unit | 6 passed | test/nest-structure.test.ts |

Totals: passed 103, failed 0, pending 1 (TS-98), blocked 0.

### Live check (TS-91..TS-93), details
- Ran on an isolated instance: PORT 3188 (the plan says 3187, but 3187 was already held by another backend process, which I did not touch or stop). DATA_DIR was a temp copy of `backend/test/fixtures/legacy-data`. DATABASE_URL was set to the TEST_DATABASE_URL value with a fresh `qa_live_<unix>` schema. The schema was dropped afterwards. The real `cs2coach` database and `data/` were not used.
- TS-91: first start logged `Imported 3 demos, 2 parsed matches, 1 reviews, Steam state, settings from JSON; old files moved to data/legacy-json/` then `listening on http://127.0.0.1:3188`. The data dir holds `legacy-json`, `demos`, `reports`, `tmp` and none of `index.json`, `steam.json`, `settings.json`, `parsed`. `GET /api/auth/status` → `{"signedIn":true,"steamId":"76561198000000001","name":"Me"}`. Restart with the same schema and key printed no `Imported` line and the same auth status.
- TS-92: `capture-api.mjs` (copy with Host changed to port 3188) and `diff -r backend/test/fixtures/api-baseline` → no output (exit 0). The first capture differed only in `valve/status` `setup.apiKey` (false in baseline, true in run) because `backend/.env` has a `STEAM_API_KEY` set. The restart used `STEAM_API_KEY=` empty, which matches the baseline.
- TS-93: `Host: evil.example:3188` GET → 403; `Origin: http://evil.example` POST `/api/auth/steam/logout` → 403. `git diff --exit-code 4a836cf -- backend/src/steam/auth.guard.ts` exit 0.

### Exploratory pass (browser, against the isolated backend via a dev server on port 4312 with a throwaway proxy config)
- Library: lists the 3 migrated demos with status and names, `Playing as Me`, signed-in state shown. No console errors.
- Match page `/match/aaaaaaaaaaaaaaa1`: renders rounds, scoreboard and the player name `Zoë 🙂` (round-trip through the database, TS-83 fidelity visible in the UI).
- Valve page: masked match-history code `ABCD-*****-**MN` and "Done" steps shown, as before the migration. Setup step 1 shows "Missing" only because the API key was empty for the baseline run.
- Console errors on the Valve page: none. Network list was not captured for the page load (tracking started after load), so no request-level 4xx/5xx claim is made for the browser pass.
- Not covered in the browser: reload of a match after a chat turn, switching the picked player, narrow window, parsing/error demos. These need the user's data or a real demo upload; left to TS-98.

## Build & unit results
| Command | Result |
|---|---|
| `cd backend && npm test` (run 1) | 294 tests, 293 pass, 1 fail: TS-89 timing under heavy load (see Summary) |
| `cd backend && npm test` (run 2, idle, final) | 294 tests, 294 pass, 0 fail, exit 0 |
| `cd backend && node --test --test-name-pattern="TS-89" ...` (x2, isolated) | pass, 9.7 s each |
| `cd backend && npm run build` | pass, exit 0 |
| `cd frontend && npm run build` | pass, exit 0, no warnings in output |
| `cd frontend && npm run e2e` | 63 passed, exit 0 |
| `git diff --exit-code 4a836cf -- backend/src/steam/auth.guard.ts frontend/ backend/src/types.ts backend/src/parser/` | exit 0 |
| `git diff -U0 4a836cf -- backend/src/main.ts | grep -E '^[-+].*(HOST|host|loopback)'` | no output |
| `grep -rnE "writeJson|DIRS\.parsed" backend/src` | no output |
| `grep -rnE "index\.json|steam\.json|settings\.json|chat\.json" backend/src` | only `backend/src/db/json-import.ts` |
| `grep -rn "\.query(" backend/src` | only the two X-1 lines in `backend/src/db/database.ts` (193, 199) |
| `grep -nE "@nestjs/typeorm|@types/pg" backend/package.json` | no output |
| `grep -n "MATCH_DATA_VERSION = 2" backend/src/parser/parse-demo.ts` | one hit (line 16) |
| `grep -rn "process\.env" backend/src` | only `config/env.ts`, `main.ts` (2), `steam/auth.guard.ts` (1), `storage.ts` (1) |
| `grep -rn` parser sources for typeorm/db/pg (TS-62) | no hits |
| Dependencies vs 4a836cf | added only `typeorm ^1.1.4`, `pg ^8.23.1`, `class-validator ^0.14.4`, `class-transformer ^0.5.1` |

## Definition of Done
| Item | Status | Note |
|---|---|---|
| Every task's "Done when" is met | not verifiable (per task) | Verified through the TS scenarios and the builds, not task by task |
| Every TS-1..TS-97 and TS-99..TS-104 passes, and the user walked through TS-98 | not met | All automated pass. TS-98 is pending the user's manual walkthrough |
| `npm test` and `npm run build` pass; frontend build and e2e pass unchanged | met | See Build & unit results |
| `types.ts`, `frontend/src/app/types.ts`, `parser/` unchanged; `MATCH_DATA_VERSION` = 2 | met | Diff exit 0; grep hit |
| Only the new dependencies | met | typeorm, pg, class-validator, class-transformer; no @nestjs/typeorm, @types/pg, @nestjs/config |
| T-11b layout (AppModule, env.ts only, DTOs) | met | TS-99..TS-104 pass; env grep as expected |
| Raw SQL only at X-1..X-4 | met | `.query(` grep |
| FR-1 greps; no writeJson | met | greps |
| `auth.guard.ts` unchanged, HOST lines in main.ts byte-identical | met | diff checks |
| Test schema per process, dropped; refuses DATABASE_URL | met | TS-12, TS-13 pass. QA did not query for leftover schemas |
| Steam table holds only ciphertext; no key in data/ | met | TS-22, TS-23 pass. Key not located under data/ (not searched exhaustively) |
| Logs and API errors never contain content, password, key or pg detail | met | TS-2, TS-8, TS-89 (no-password assertions passed in every run), TS-95 |
| Every spec acceptance criterion checked | partly met | AC1, AC2 (TS-71/72 pass), AC11, AC14 depend on TS-98 (pending). AC15, AC16, AC17, AC18 met |
| README.md and CLAUDE.md updated; CLAUDE.md "local-only" | met | README has a Database section and Tests section. CLAUDE.md line 7 says "local-only". A few CLAUDE.md lines still name `clearAccount()`, `steam.json` and `settings.json` (round 1 LOW deferred, see Known findings) |
| dev-log records static-check output and deviations | not verified | Not part of QA scope beyond reading the log |

## Known findings (not filed as bugs, per instruction)
- Code review round 2, LOW (not approved for fixing):
  1. TokenError handler in `backend/src/steam/valve.service.ts:167-175` checks `gc.refreshToken !== checkToken` outside the update, so a QR approval landing between check and write can be erased by `s.gc = null`.
  2. A demo row that can never be saved is retried every second forever with one log line each time (`backend/src/demos/demos.service.ts:330-336`).
- Code review round 1 LOW findings 4 to 7, deferred by the user and still present: damaged-file detection by regex on the message (`json-import.ts:138`); no `enableShutdownHooks()` in `main.ts`; coach save error text blames the database for any failure (`coach.service.ts:187`); stale CLAUDE.md wording (`CLAUDE.md:37`, `:46`).

## Pending and manual
- TS-98 real data upgrade walkthrough (plan "Manual end-to-end walkthrough", steps 0 to 12): the user runs this on real `data/` and the real `DATABASE_URL`. QA did not touch them.

## Environment notes
- PostgreSQL on 127.0.0.1:5432 (Windows service) used for TEST_DATABASE_URL only. The backend was started with `DATABASE_URL` set to the test URL so it overrides `backend/.env`.
- Port 3187 was held by another backend process (ts-node-dev `src/main.ts`, not started by QA). Not touched. Live check used 3188.
- Ports 3100 and 4310 were not in use and were not used by QA.
- Servers started by QA (backend on 3188, frontend on 4312) were stopped. Schema `qa_live_1797926510` was dropped.
- Temp data folder for the live check, `/tmp/tmp.b8aRTOGBeb` (Windows: under `C:\Users\pthoang\AppData\Local\Temp\`), was NOT removed. The removal was blocked by the safety check. The user can delete it. It holds only fixture copies.
- Scratchpad files include a throwaway STEAM_SECRET_KEY used only for the dropped live schema.

## Bugs
No bugs filed. No open bugs. Known LOW findings listed above are not bugs by instruction.

## Run history
- 2026-12-22: PASS, 0 bugs open. 103 automated scenarios passed, TS-98 pending manual. Backend 294/294 on the idle run (one TS-89 timing flake under load, not reproduced).
