# Relational data model (milestone M1, phase 1) — Test report
Verdict: PASS (M1)
Date: 2026-12-29 · Commit: e873fc6 (+ uncommitted changes: yes)

Scope of this run: M1 only (T-1..T-11, TS-1..TS-24, plus the T-1 baseline run of TS-38). M2 (T-12..T-18, TS-25..TS-40 except the TS-38 baseline) is not approved and not implemented, so it is reported as out of scope, not as a failure.

All M1 scenarios pass and no bug is open. TS-24, the manual live upgrade on a scratch copy of the user's database, was run by the user, who reported it passed on 2026-12-29. QA did not run it.

## Summary
- Scenarios (M1): 24 passed, 0 failed, 0 blocked (TS-24 is manual and user-run). T-1 baseline run of TS-38: passed.
- Out of scope (M2): TS-25..TS-37 and TS-39..TS-40, not run. TS-38 "after" run not run.
- Extra QA checks, live: isolated backend upgrade copy (pre-feature code writes the data, new code migrates it), API read/delete checks, restart persistence. All passed (see Exploratory findings).
- Bugs: 0 open. Filed this run: 0. Known flaky, not filed: TS-89 (timing, failed once in the full run, passes alone), frontend TS-41 (passed this run).

## Scenario results
| TS | Level | Result | Evidence / Bug |
|---|---|---|---|
| TS-1 | unit | pass | `relational: the column transformers round-trip and keep null [RDM-TS-1]` |
| TS-2 | unit | pass | RDM-TS-2 |
| TS-3 | unit | pass | RDM-TS-3 |
| TS-4 | unit | pass | RDM-TS-4; `database: migration v1 creates the schema once [TS-4]` in full suite |
| TS-5 | unit | pass | RDM-TS-5; live: `demos` has typed columns, no `meta` |
| TS-6 | unit | pass | RDM-TS-6 |
| TS-7 | unit | pass | RDM-TS-7 (demo, coach and Valve enums) |
| TS-8 | unit | pass | RDM-TS-8 |
| TS-9 | unit | pass | RDM-TS-9; live: unknown block read back via `raw` (see live upgrade) |
| TS-10 | unit | pass | RDM-TS-10 |
| TS-11 | unit | pass | RDM-TS-11; live: GET coach on a turn-gap review returns 500, row unchanged |
| TS-12 | unit | pass | RDM-TS-12 (both tests: concurrent saves, and regenerated review) |
| TS-13 | unit | pass | RDM-TS-13 |
| TS-14 | unit | pass | RDM-TS-14; live: delete removes review rows |
| TS-15 | unit | pass | RDM-TS-15 |
| TS-16 | unit | pass | RDM-TS-16 |
| TS-17 | unit | pass | RDM-TS-17 |
| TS-18 | unit | pass | RDM-TS-18 |
| TS-19 | unit | pass | RDM-TS-19 (both tests); live: Steam state converted, no `state` column |
| TS-20 | unit | pass | `jsonb: NUL and lone surrogates are replaced on every write path [TS-94]` in full suite (file name, chat, identity name asserted there) |
| TS-21 | unit | pass | RDM-TS-21; json-import TS-71..TS-84 pass in full suite |
| TS-22 | unit | pass | RDM-TS-22; live copy upgrade gave the same demo, review, settings and sign-in |
| TS-23 | unit | pass | RDM-TS-23 |
| TS-24 | manual-ui | pass (user-run) | Reported by the user on 2026-12-29: the upgrade on a scratch copy of their database passed (steps 1–5 of the list in `dev-log.md` T-11), and `npm run dev` afterwards works. The `\d demos` step was not reported separately (see TS-5 and Exploratory finding 6). |
| TS-38 (baseline part, T-1) | perf | pass | `FR-16: save, load and insights timings and output snapshot [RDM-TS-38]`, see Build & unit results |

Out of scope (M2, not run): TS-25..TS-37, TS-38 "after" run, TS-39, TS-40.

## Build & unit results
| Command | Result |
|---|---|
| `cd backend && npm test` | 382 tests, 381 pass, 1 fail: TS-89 `bootstrap: server is unreachable [TS-89]`, took 14898 ms (limit 12000 ms). Known flaky. Rerun alone: pass, 10141 ms. |
| `cd backend && npm run build` | pass (exit 0) |
| `node --test ... test/relational.test.ts` | 24 tests, 24 pass |
| `cd backend && PERF_DEMO=<data/demos> PERF_OUT=<temp> node --test ... test/perf/storage-perf.test.ts` | pass. `PERF save_ms=58 load_ms=12 insights_ms=327 rounds=24`. Dumps identical to `$HOME/cs2-coach-perf/before` (diff excluding timings.json: none). |
| `cd frontend && npm run build` | pass (exit 0), no warnings printed |
| `cd frontend && npm run e2e` | 91 passed, 0 failed |
| `grep -rn "\.query(" backend/src` | only the two X-1 advisory-lock lines in `db/database.ts` |
| `grep -rn "type: 'jsonb'" backend/src` (outside migrations) | `parsed_matches.data` and `coach_content_blocks.raw` only (expected for phase 1) |
| `git diff --stat main -- backend/src/types.ts frontend/src/app/types.ts` | empty |
| `MATCH_DATA_VERSION` | 4 |
| `grep` for `CoachStateRow`, `coach_states`, `steam_state_no_plaintext`, `encodeSteamRow` in `backend/src` (non-migration) | no output |

## Definition of Done (M1-relevant items)
| Item | Status | Note |
|---|---|---|
| Every T-1..T-11 "Done when" met | met | Per dev-log and this run; TS-24 user-reported. |
| `npm test` and `npm run build` pass after M1 | met, with known flake | TS-89 failed once under full-suite load; passes alone. |
| Frontend build and e2e pass | met | 91/91 |
| `types.ts` files unchanged | met | empty diff |
| `MATCH_DATA_VERSION` is 4 | met | |
| No new files under `data/`; `remove` leaves zero rows (demos/coach) | met for M1 scope | `data/` folders untouched (mtimes 23 Dec). Live delete left zero rows in `parsed_matches`, `coach_*` and `demos`. Full zero-row check across all tables is TS-35 (M2). |
| Phase 1 conversion keeps demos, reviews, Valve matches, settings, sign-in (TS-22, TS-24) | met | Automated tests, the QA copy check, and TS-24 (user-run). |
| Damaged row fails the start and changes nothing (TS-6, TS-13, TS-19) | met | unit tests |
| `json-import.ts` imports the old folder (TS-21) | met for M1 scope | TS-29 is M2 |
| FR-16 baseline recorded in dev-log, within limits | met for baseline | `dev-log.md` figures match this run's order of magnitude (save 47 ms vs 58 ms, load 10 ms vs 12 ms, insights 267 ms vs 327 ms). The "after" check is M2. |
| Only raw SQL is X-1 | met | X-2 retired (no `steam_state_no_plaintext`) |
| `schema.md` and docs (README, CLAUDE.md) updated for phase 1 | met | README "Upgrading" section and CLAUDE.md storage section are present |
| Every spec acceptance criterion checked | not verifiable (partly) | Phase 1 criteria covered by TS-1..TS-24. Phase 2 criteria are M2. |

## Exploratory findings
Environment: isolated backend on port 3199, throwaway schema in `TEST_DATABASE_URL`, temporary `DATA_DIR`. Port 3100 was not used (the user's reserved port, and the frontend proxy points at it). No browser run: M1 changes no UI, and the Playwright suite covers the UI with a faked API.

1. **Live API, new code, real demo.** Uploaded `data/demos/f76022830c1ae451.dem` (read only, 168 MB, de_cache, 17 rounds). It reached `ready` in about 2 s. `GET /api/demos`, `/api/demos/:id`, `/deaths`, `/aim`, `/api/insights`, `/coach`, `/coach/prompt`, `/api/valve/status` and `/api/settings` returned 200 with the expected shapes. Unknown demo ids return 404 "Demo not found". Wrong Host or Origin on PUT returns 403 "Request blocked". `/coach/prompt` for a player not in the match returns 400 "Player not in this match" (expected).
2. **Restart persistence.** After backend restarts the demo stays `ready` (not re-queued). Deaths are unchanged.
3. **Coach read path, no model call.** A review seeded by SQL (report, chat turns, unknown `server_tool_use` block) reads back as the report and chat text. The API was not asked to generate a review, so no model call was made.
4. **Damaged review (turn gap).** `GET /api/demos/:id/coach` returns HTTP 500 `{"message":"Internal server error"}`. The server logs `UnreadableRowError: Could not read the stored review. The database row is damaged...`. The exception filter is unchanged from HEAD, so this is the existing behaviour the spec asks to keep (spec edge case "unreadable"). Observation only, not filed. Live "report" against this demo was not run, because it could reach the paid model. TS-11 covers that path in unit tests.
5. **Delete.** `DELETE /api/demos/:id` returns `{"ok":true}`. Afterwards `demos`, `parsed_matches`, `coach_reviews`, `coach_turns` and `coach_content_blocks` have zero rows for that id. A second delete returns 404. Deleting an `error` demo with no file also returns `ok`.
6. **Live upgrade copy (substitute for TS-24, not the user's database).** The pre-feature code was extracted with `git archive HEAD backend` into the system temp folder and run on a fresh throwaway schema. It uploaded the same demo, wrote a sign-in row, and a legacy `coach_states` review with 2 chat exchanges (one with a `server_tool_use` block). Then the new code started on the same schema and data folder.
   - The start was clean: three `schema_migrations` rows, `coach_states` gone, `valve_matches` present, `demos` has typed columns and no `meta`, `steam_state` has no `state` column.
   - Before and after: `deaths`, `aim`, `insights`, `coach`, `settings` identical. `demos` identical once JSON key order is ignored (key order changed, values did not).
   - `coach_turns` is 0..4 (report, chat, chat, chat, chat). The `server_tool_use` block went to `raw` (`type 'other'`), the others to typed columns.
   - `valve` differs only in `setup.apiKey` (false → true). Cause: the pre-feature copy has no `backend/.env`, so it did not load `STEAM_API_KEY`. Environment difference, not a defect.
   - A second start on the converted schema is clean.
   - Not done by QA: the user's `pg_dump`, restore, and the visual check in TS-24 (later run by the user, see Scenario results).
7. **Known deprecation warning.** `Calling client.query() when the client is already executing a query` appears during migrations. It is in dev-log as known (`runner.getTable`). Not filed.
8. **Cleanup.** Backend processes started by QA were stopped. The temp copies, data folders and the two QA schemas were removed. The repo `node_modules` was checked after removing the temp junction link.

## Bugs
No bugs filed or open in this run. `docs/relational-data-model/bugs/` was not created.

| Bug | Severity | Status | Title |
|---|---|---|---|
| — | — | — | none |

Known flaky (not filed): TS-89 (bootstrap timing, 12 s limit under full-suite load); frontend TS-41 (`auth.spec.ts`, passed this run).

## Run history
- 2026-12-29: BLOCKED (TS-24 pending user, all automated M1 scenarios pass), 0 bugs open.
- 2026-12-29: PASS (M1). The user ran TS-24 and reported it passed; recorded without a new QA run. 0 bugs open.
