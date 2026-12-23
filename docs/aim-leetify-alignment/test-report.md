# Aim stats aligned with Leetify — Test report
Verdict: PASS
Date: 2026-12-23 · Commit: afaf584 (+ uncommitted changes: yes)

## Summary
- Round 2 (re-verification after BUG-1 and BUG-2 fixes). Automated suites all pass: backend 349/349, Playwright 89/89 (was 88 in round 1, +1 regression test for BUG-1/BUG-2).
- Scenarios re-run this round: TS-207 (pass), TS-208 (pass), TS-209 (pass), TS-214 steps 3 and 5 for the note and label (pass on real data for the note and label, Chrome). TS-213 was not re-run (per user instruction, already passed in round 1).
- Passed: all TS-181..TS-212 (unit and UI). TS-213 (round 1, live, not re-run). TS-214 steps 2, 3, 5, 8, 9, 10 (round 1; step 3 note and label now pass in round 2).
- Pending/not run: TS-215 and T-32 (waiting for the user's Leetify values, P-1). TS-180 hygiene check passed; TS-193 and TS-196 are measurement scripts, not re-run (recorded in dev log). TS-214 steps 1, 4, 6, 7 and the 1280 px layout check were not run in this round (step 6 and 8 were rejected as accepted deviations, see BUG-3 and BUG-4).
- Bugs open: 0 Blocker, 0 Critical, 0 Major, 0 Minor, 0 Trivial. BUG-1 and BUG-2 are Fixed-verified. BUG-3 and BUG-4 are Rejected by the user (accepted deviations), so they do not count toward the verdict.

## Scenario results
| TS | Level | Result | Evidence / Bug |
|---|---|---|---|
| TS-180 | manual (hygiene part) | PASS | `git status --porcelain` and `git ls-files` have no `.mesh`, `.zip` or `maps.json`. |
| TS-181..TS-192 | unit | PASS | `npm test` in backend: 349 pass, 0 fail. |
| TS-193, TS-196 | manual (measure.ts) | NOT RE-RUN | Recorded in dev log per plan. |
| TS-194, TS-195, TS-197..TS-206 | unit | PASS | In the 349-test suite. |
| TS-207 | ui (Playwright) | PASS | `npm run e2e` full run: 89 passed. Label and note assertions included. |
| TS-208 | ui (Playwright) | PASS | `npm run e2e -- -g "TS-207|TS-214|TS-208|TS-209"`: 3 passed (TS-207 matches, TS-208, TS-209). |
| TS-209 | ui (Playwright) | PASS | Same run as TS-208. |
| TS-210, TS-211, TS-212 | ui (Playwright) | PASS | In the full e2e run (89 passed). |
| TS-213 | api (live) | PASS (round 1) | Not re-run this round, per user instruction. Re-parse is not repeated. |
| TS-214 step 3 (note, label) | browser (real data) | PASS | BUG-1 and BUG-2 regression test passed (`-g "BUG-1 and BUG-2"`). Chrome on the real backend: `app-aim-tab` contains "Approximate values from the demo.", first tile label "Crosshair placement". |
| TS-214 other steps | browser | NOT RE-RUN this round | Round 1 result stands. Steps 6 and 8 failures are BUG-3 and BUG-4 (Rejected by user). |
| TS-215 | manual (script) | PENDING (P-1) | Waits for the user's six Leetify values. |

## Build & unit results
| Command | Result |
|---|---|
| `cd backend && npm test` | PASS: 349 tests, 0 fail |
| `cd backend && npm run build` | PASS (tsc, no errors) |
| `cd frontend && npm run build` | PASS (`dist/frontend` written, gitignored; git status unchanged) |
| `cd frontend && npm run e2e:typecheck` | PASS |
| `cd frontend && npm run e2e` | PASS: 89 passed, 0 failed (own dev server, port 4311, faked API) |
| `cd frontend && npm run e2e -- -g "BUG-1 and BUG-2"` | PASS: 1 passed |
| `git grep -niE "ttk\|firstHit\|time to first hit\|time to kill" backend/src backend/test frontend/src` | Only the negative-assertion regex in `backend/test/digest.test.ts:33` (expected) |
| `git grep -n "SIGHTING_GAP_SEC\|approximate_spotted_by" backend/src CLAUDE.md` | Empty |
| `git status --porcelain` filtered for `.mesh`, `.zip`, `maps.json` | Empty; `git ls-files` also empty |
| `npm run maps:status` | Not re-run this round (round 1: exit 0, CS2 not installed) |

## Definition of Done
| Item | Status | Note |
|---|---|---|
| TS-181..TS-212 pass | met | Suite and e2e pass (349 backend, 89 e2e). |
| TS-213/TS-214 run, or listed as pending | partly met | TS-213 passed (round 1). TS-214: note and label now pass; BUG-3 and BUG-4 accepted as deviations. |
| backend npm test and build pass; frontend build, e2e, typecheck pass | met | See "Build & unit results". |
| Stats tab shows the approximate note and "Crosshair placement" | met | BUG-1 and BUG-2 Fixed-verified. |
| No ttk/firstHit anywhere | met | Grep above. |
| No geometry file in git | met | Hygiene greps empty. |
| Comparison table and Insights class/per-demo tables | not met (accepted) | BUG-3 and BUG-4 Rejected by user as accepted deviations. |
| V-8 Leetify comparison (dev log) | not met (pending P-1) | TS-215, T-32 waiting for user values. |

## Exploratory findings
- No new exploratory pass this round (re-verification skips it). Round 1 findings stand.
- Chrome real-data check: no console errors on `/match/b613b969282fd665`. The network request log was not captured (tracking started after page load); the aim API returned 200 when checked with curl.

## Bugs
| Bug | Severity | Status | Title |
|---|---|---|---|
| BUG-1 | Minor | Fixed-verified | Stats tab does not show the muted note "Approximate values from the demo." |
| BUG-2 | Minor | Fixed-verified | Stats tab labels the placement stat "Placement", not "Crosshair placement" |
| BUG-3 | Major | Rejected | Stats tab has no player comparison table with the six aim columns (accepted deviation, do not re-test) |
| BUG-4 | Major | Rejected | Insights shows only the pooled aim card, not the class table or per-demo aim table (accepted deviation, do not re-test) |

## Integrity and live run
- Real-backend Chrome check: backend (`npm run dev`, real DATABASE_URL) and frontend (`npm start`) were started for this check and stopped afterwards (ports 3100 and 4310 clear). Read-only: no API writes were made.
- Backend startup log: no parse or error lines.
- `git status --porcelain` compared with the start of the run: unchanged.

## Run history
- 2026-12-23 (round 1): FAIL, 4 bugs open (2 Major Needs decision, 2 Minor). Live TS-213 passed; TS-214 failed on the four points; TS-215 and T-32 pending.
- 2026-12-23 (round 2): PASS, 0 bugs open. BUG-1 and BUG-2 Fixed-verified; BUG-3 and BUG-4 Rejected by user (not counted). TS-215 and T-32 still pending (P-1).
