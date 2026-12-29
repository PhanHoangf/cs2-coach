# Relational data model (milestones M1 phase 1 and M2 phase 2) — Test report
Verdict: PASS (all automated M1 and M2 scenarios pass, TS-24, TS-39 and TS-40 pass as user-run walkthroughs, no bug open)
Date: 2026-12-29 · Commit: 364198d (+ uncommitted changes: yes, branch feature/relational-data-model-phase2)

Scope of this run: M1 regression (T-1..T-11, TS-1..TS-24) and M2 (T-12..T-18, TS-25..TS-38, plus the FR-13 and TS-35 live checks). TS-39 and TS-40 were not run against user data by QA, as instructed. The user walked through them later (2026-12-29).

## Summary
- Scenarios, automated (M1 and M2): all pass. Unit and API scenarios passed where run. Playwright e2e and browser checks are the UI side.
- Scenarios, manual (user-run): TS-24 (M1, user reported pass on 2026-12-29), TS-39 and TS-40 (M2, user-run pass on 2026-12-29, see the T-18 walkthrough entry in dev-log.md).
- Live checks on an isolated copy (QA): M1-to-M2 upgrade on a copy of the schema with the same data folder, FR-13 missing-.dem and missing-parsed-row paths, and TS-35 zero-row delete. All passed.
- Bugs: 0 open. Filed this run: 0.
- Observations (not filed): deaths snapshot JSON key order changed on upgrade (jsonb order before, declared order now); values equal. Known flaky timing tests TS-88 and TS-89 passed in this run (limits raised to 30 s by user decision).
- Pre-existing issues seen in the walkthrough (not caused by phase 2, not filed; suggested follow-up tasks): chat on the 2026-12-22 review of `b613b969282fd665` fails with a Claude API 400 (thinking block signature); leaving the Coach tab during a chat answer loses the loading state, and a second send fails to save (23505).
- Accepted and not in scope: FR-16 30-round measurement (user accepted the 24-round measurement for now). Round 3 and round 4 low review findings are not fixed (user decision).

## Scenario results
| TS | Level | Result | Evidence / Bug |
|---|---|---|---|
| TS-1 .. TS-23 | unit | pass | `relational.test.ts` RDM-TS-1..RDM-TS-23, plus the mapped tests in `database.test.ts`, `demos.test.ts`, `json-import.test.ts`, `steam` and `coach` suites (full `npm test`: 395 pass, 0 fail) |
| TS-24 | manual-ui | pass (user-run) | Reported by the user on 2026-12-29 (M1). QA did not run it. |
| TS-25 | unit | pass | RDM-TS-25 |
| TS-26 | unit | pass | RDM-TS-26 (round trip, geometry-less variant, replacement on save) |
| TS-27 | unit | pass | RDM-TS-27 (25,000 shots, 12,000 sightings) |
| TS-28 | unit | pass | `demos: startup re-queues without loading data [TS-53] [RDM-TS-28]` |
| TS-29 | unit | pass | RDM-TS-29; `import: a damaged parsed file is skipped and parsed again` |
| TS-30 | unit | pass | `database: migration v1 creates the schema once [TS-4]` (four migrations newest first, upQueries []) |
| TS-31 | unit | pass | RDM-TS-31; live: queued demo with missing `.dem` ends `error` (see Live checks) |
| TS-32 | unit | pass | RDM-TS-32; live: M1 to M2 upgrade re-queues and re-parses, review survives |
| TS-33 | unit | pass | RDM-TS-33 (22P02 mid-save leaves zero rows; demo `error`) |
| TS-34 | unit | pass | RDM-TS-34 |
| TS-35 | unit + live | pass | RDM-TS-35; live: after API delete, 15 tables with `demo_id` have 0 rows for the id, `demos` row gone, second delete 404 |
| TS-36 | unit | pass | RDM-TS-36 (one jsonb column, `walkable` `_int4` NOT NULL, FKs cascade, 11 enums, 22P02 on invalid values) |
| TS-37 | unit | pass | RDM-TS-37 |
| TS-38 | perf | pass | Perf test on `b613b969282fd665.dem` (24 rounds): `PERF save_ms=276 load_ms=23 insights_ms=439`, limits 2000/500/534 met; output diff against `~/cs2-coach-perf/before` empty (excluding timings.json) |
| TS-39 | manual-ui | pass (user-run) | 2026-12-29, on a scratch database and a copy of the user's data: 9 demos re-parsed to `ready`, the one with the deleted `.dem` ended `error`, 37 API answers identical to `main`. QA did not run it. |
| TS-40 | manual (psql) | pass (user-run) | 2026-12-29: all 8 schema.md queries ran without error on the scratch database; queries 6 and 7 returned 0 rows. |

## Live checks (isolated, throwaway schema, temp DATA_DIR, port 3199)
Setup: throwaway schema in TEST_DATABASE_URL, temp DATA_DIR, backend on 3199. The real DATABASE_URL, `data/`, port 3100 and the user's servers were not used. Demo input read from `data/demos/` (read only).
1. Upgrade copy: M1 code (git HEAD 364198d, extracted to a temp copy) uploaded `b613b969282fd665.dem`, seeded a sign-in and a review with one chat exchange by SQL (no model call). Then M2 started on the same schema and data folder.
   - Migration `RelationalPhase21766700000000` applied. `parsed_matches` has no `data` column. Only jsonb column left: `coach_content_blocks.raw`.
   - Demo re-queued and re-parsed to `ready`. Coach, aim and insights responses identical to M1. Demo meta and deaths equal after ignoring key order and `parseMs`.
   - Observation: deaths snapshot JSON key order differs (M1 returned jsonb key order, M2 returns declared order). Values equal. Not filed.
2. FR-13 missing `.dem`: after stopping the server, deleted the parsed row of two demos and the `.dem` of one. Restart: `b613b969282fd665` → `error`, message exactly "The demo file is missing (data/demos/b613b969282fd665.dem). Upload it again."; `57f3e8bff525f2ff` re-parsed to `ready`.
3. Re-upload of the deleted demo: `ready`. Deaths equal to the M1 baseline.
4. TS-35 live: `DELETE /api/demos/b613b969282fd665` → 200; second delete → 404. Row count with that id across the 15 tables that have `demo_id` (including the 11 match tables and the 3 coach tables and `valve_matches`) → 0. `demos` row count → 0.
Cleanup: backend on 3199 stopped, throwaway schema dropped, temp DATA_DIR and copies removed, the node_modules junction removed with `rmdir`.

## Build & unit results
| Command | Result |
|---|---|
| `cd backend && npm test` | 395 tests, 395 pass, 0 fail (TS-88 and TS-89 passed) |
| `cd backend && node --test ... test/relational.test.ts` | 35 tests, 35 pass |
| `cd backend && npm run build` | pass (exit 0) |
| `cd backend && PERF_DEMO=<b613b969282fd665.dem> PERF_OUT=<temp> node --test ... test/perf/storage-perf.test.ts` | pass (`PERF save_ms=276 load_ms=23 insights_ms=439 rounds=24`) |
| `cd frontend && npm run build` | pass (exit 0) |
| `cd frontend && npm run e2e` | 91 passed, 0 failed |
| `grep -rn "\.query(" backend/src` | only the two X-1 lines in `db/database.ts` (lines 202, 210) |
| `grep -rn "type: 'jsonb'" backend/src` (outside migrations) | `coach_content_blocks.raw` only |
| `git diff --stat main -- backend/src/types.ts frontend/src/app/types.ts` | empty |
| `MATCH_DATA_VERSION` | 4 |

## Definition of Done
| Item | Status | Note |
|---|---|---|
| Every T-1..T-18 "Done when" met | met | TS-39 and TS-40 pass (user-run). |
| `npm test` and `npm run build` pass | met | 395 pass; TS-88 and TS-89 passed in this run. |
| Frontend build and e2e pass | met | 91/91 |
| `MATCH_DATA_VERSION` still 4; re-parse after phase 2 ends ready or error | met | TS-32, live FR-13 checks and TS-39 (user-run). |
| No new files under `data/`; `remove` leaves zero rows | met | Live TS-35 zero rows across all `demo_id` tables. `data/` not touched. |
| Exactly one jsonb column after both phases | met | TS-36 and grep |
| Round-trip tests for `MatchData`, `DemoMeta`, `SteamState`, `CoachState` | met | TS-2, TS-4, TS-9, TS-15, TS-16, TS-25, TS-26 |
| Failed parsed-match save leaves no event rows; demo `error` | met | TS-33, TS-34 |
| Phase 1 conversion keeps demos, reviews, Valve matches, settings, sign-in | met | TS-22 and live M1-to-M2 upgrade copy (review and outputs identical); TS-24 user-run |
| `json-import.ts` imports the old folder into the new tables | met | TS-21, TS-29 |
| FR-16 timings within limits, output diff empty | met (24-round demo) | TS-38. 30-round measurement accepted by user for now. |
| Only raw SQL is X-1; X-2 retired | met | grep |
| `schema.md`, README, CLAUDE.md updated | met | Docs present (not re-reviewed in this run) |
| Every spec acceptance criterion checked | met | Live side of phase 2: TS-39 (user-run). The 30-round FR-16 criterion rests on the user's acceptance of the 24-round measurement. |

## Exploratory findings
- Deaths key order after upgrade changed (observation above). Not a defect: values equal.
- No Chrome pass in this run. M2 changes no UI; Playwright (91 tests) covers the UI with a faked API. The live queued-state screens (TS-39 steps 5–9) were covered by the user's walkthrough.
- Git status integrity: two files outside `docs/relational-data-model/` appeared as modified during the run and were not made by QA: `.claude/agents/feature-bugfixer.md` and `.claude/agents/feature-developer.md`. QA did not change them and did not revert them. Owner to confirm.

## Bugs
No bugs filed or open in this run. `docs/relational-data-model/bugs/` not created.

| Bug | Severity | Status | Title |
|---|---|---|---|
| — | — | — | none |

## Run history
- 2026-12-29: BLOCKED (TS-24 user-reported pass; TS-39 and TS-40 pending user), 0 bugs open. M1 report.
- 2026-12-29: BLOCKED (M2 automated and live checks pass; TS-39 and TS-40 pending the user's walkthrough), 0 bugs open. Covers M1 regression and M2 (TS-25..TS-38, live FR-13 and TS-35).
- 2026-12-29: PASS (TS-39 and TS-40 user-run pass recorded), 0 bugs open.
