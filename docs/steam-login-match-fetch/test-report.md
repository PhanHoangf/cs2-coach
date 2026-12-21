# Steam login and Valve match fetch — Test report
Verdict: **PASS WITH MINOR BUGS** (milestones M1 and M1b)
Date: 2026-12-21 · Commit: d37ff54 (+ uncommitted changes: yes)

- **TS-40 has not been run.** Real Steam sign-in needs the user, so sign-in against real Steam is still unproven.
- M2 to M5 are not built and are out of scope.

## Summary
| Milestone | Scenarios | Passed | Failed | Blocked |
|---|---|---|---|---|
| M1b | 10 | 10 | 0 | 0 |
| M1 | 23 | 21 | 1 (TS-44, percentage only: BUG-2) | 1 (TS-40) |

Open bugs: 4 Minor (BUG-2, BUG-4, BUG-5, BUG-6). BUG-1 (Critical) and BUG-3 are fixed and verified.

## How M1b was tested
- No server used the real `data/` folder. Live runs used a throwaway `DATA_DIR` on port 3187 and a synthetic identity.
- "dev" means ts-node-dev started directly with the arguments of `npm run dev`. "dist" means `node dist/main.js`.
- The account switch and the coach checks used a preload script that faked only the network answers of Steam and the Claude API. No paid request was made.
- The UI was also checked against the real backend with real demos, in Chrome through a throwaway Playwright script.

## M1b scenario results
| TS | Level | Result | Evidence |
|---|---|---|---|
| TS-58 | unit | PASS | `runner:`, 8 subtests |
| TS-59 | unit | PASS | six `demos queue:` tests, plus one for the locked `index.json` |
| TS-60 | unit | PASS | three `BUG-1:` tests |
| TS-61 | api | PASS | dev and dist: four bad files end as `error`, the real demo as `ready`, same process ID. The crash file stored as `parsing` ends as `error` and isn't parsed again |
| TS-62 | api | PASS | result byte-identical to the stored file; list calls within 7 ms during a parse; a delete while parsing removes both files; 4 quick deletes without `EBUSY` or `EPERM` |
| TS-63 | api | PASS | no parser process left after (a) hard kill, dev; (b) hard kill, dist; (c) ts-node-dev restart; (d) a real Ctrl+C event, dev and dist. After (d) the demo is still `parsing`. The next start parsed all remaining demos. See note 1 |
| TS-64 | api | PASS | 286,657,710 bytes, dev: 1805, 1781 and 1802 ms. Ten times the slowest is about 18 s, under the 5-minute limit. Not measured: overtime demos, first parse after a reboot |
| TS-65 | unit | PASS | four `auth:` tests. Also live: the same account keeps everything, another account clears it |
| TS-69 | ui | PASS | three Playwright tests |
| TS-70 | ui | PASS | three Playwright tests |

Note 1: for (c), the restart was triggered through an extra watched file instead of `touch backend/src/main.ts`, so that no product file was changed.

## M1 scenario results
All M1 unit and Playwright tests were run again. "Partly repeated" means that the rest of the result comes from the M1 run earlier the same day.

| TS | Level | Result | Evidence / Bug |
|---|---|---|---|
| TS-1 to TS-5, TS-8 to TS-11, TS-30 | unit | PASS | repeated |
| TS-31, TS-32, TS-34, TS-38 | api | PASS | repeated, main checks |
| TS-33 | api | PASS | partly repeated: missing and bogus state. Forged and replayed returns: M1 run and unit tests |
| TS-35 | api | PASS | partly repeated: address, Host and Origin checks. LAN access and `HOST=0.0.0.0`: M1 run |
| TS-37 | api | PASS | repeated with fake `gc`, `fetch` and `matches`. The report file is kept, which the M1 run had not observed |
| TS-39, TS-41, TS-42, TS-43 | ui | PASS | repeated in Playwright |
| TS-40 | browser | **BLOCKED (needs user)** | steps below |
| TS-44 (M1 part) | ui | **FAIL** | only the percentage: BUG-2, accepted by the user, marked `test.fail`. Queued, Parsing… and score now show |

### TS-40: steps for the user
1. Run `npm run dev` in `backend/` and `npm start` in `frontend/`, then open http://localhost:4310. This uses the real `data/` folder: sign-in replaces the player in `data/settings.json` and creates `data/steam.json`.
2. Click "Sign in through Steam". On Steam's page, cancel or go back without approving. If Steam returns you to the app, expect "Steam sign-in failed, try again".
3. Click it again and approve. Expect the Library, "Playing as <your Steam name>" and "Sign out".
4. Check that `data/steam.json` has your 17-digit `identity.steamId`, and that `data/settings.json` has the same `steamId` and `name`.
5. Restart the backend and reload the page. Expect to still be signed in.

## Build & unit results
| Command | Result |
|---|---|
| `cd backend && npm test` | pass, 61/61 |
| `cd backend && npm run build` | pass, `dist/parser/parse-child.js` exists |
| `cd frontend && npm run build` | pass, no warnings |
| `cd frontend && npm run e2e:typecheck` | pass |
| `cd frontend && npm run e2e` | pass, 22/22 (the BUG-2 test is an expected failure) |

## The T-24 deviation: retried index writes
**The deviation works as described.** A short lock on `index.json` is retried, and a save that still fails doesn't stop the queue: later uploads were parsed.

Limits found with a lock that outlasts the 10 retries:
- The demo being uploaded stays "Queued": BUG-6.
- The backend doesn't start if `index.json` is locked while a demo needs parsing. It starts normally once the lock is gone. Not filed: it is a clear error and nothing is lost.

**The other `writeJson` callers do have a defect:**
- `steam.json` and `settings.json`: BUG-4. Sign-out can look successful but be undone by a restart. It appeared in 4 of 400 rapid account switches without any forced lock, and in 0 of 90 actions at normal speed.
- Coach files: BUG-5. The answer is shown but not stored.

BUG-4 should be decided before T-11 and T-12, because they store real credentials in `steam.json`.

## Definition of Done (M1 and M1b parts)
| Item | Status | Note |
|---|---|---|
| Every M1 and M1b scenario passes | not met | TS-40 open, TS-44 percentage (BUG-2, accepted) |
| Builds and tests pass, only BUG-2 is `test.fail` | met | |
| No demo file can stop the backend; no parser process after a stop; times in `dev-log.md` | met | TS-60, TS-61, TS-63 |
| No agent check wrote to the real `data/` | met | for this run: sizes and timestamps unchanged |
| API shapes mirrored in both `types.ts` files | met | M1 run |
| `MATCH_DATA_VERSION` unchanged, no re-parse on restart | met | |
| `steam.json` is the only new persistent file | met | |
| Wall and match page: loading, empty and error states | met | the "Loading…" text was not captured in the M1 run |
| No secrets in responses or logs | not verifiable | no real secrets before M2 |
| Loopback by default, warning, proxy on 127.0.0.1 | met | |
| Criteria: wall, forged assertions, upload, "View as", settings, loopback, sign-out | met | sign-out with a locked file: BUG-4 |
| Criterion: sign-in persists | not verifiable | needs TS-40 |
| Criterion FR-27: switch clears the old account | met | TS-65. Stopping running work (TS-66 to TS-68) is M2 and M3 |
| Criterion FR-28: no "you" for the viewed player | met | TS-69, TS-70 |
| Criteria FR-29 (five items) | met | TS-58 to TS-63 |
| Valve items, README and CLAUDE.md | out of scope | M2 to M5 |

## Exploratory findings
- "View as" with a real demo and a name with special characters: Overview and Deaths contain no "you" or "your". The AI coach tab has them only in text for the user ("your Claude API key", "you can ask follow-up questions").
- No horizontal scrolling at 1280 and 800 px on the three match tabs. No console errors or failed requests.
- In the snapshot, the name is cut after 14 characters, as designed.

## Resolved items from the M1 run
- Signing in as another account kept the old account's data: fixed by T-26 (TS-65).
- "Your team" and "you died" while using "View as": fixed by T-27 and T-28 (TS-69, TS-70).

## Bugs
| Bug | Severity | Status | Title |
|---|---|---|---|
| BUG-1 | Critical (pre-existing) | Fixed-verified | An empty or tiny .dem file crashes the backend, and it crashes again on every restart |
| BUG-2 | Minor | Open (accepted) | Upload progress stays at "Uploading… 0%" until the upload finishes |
| BUG-3 | Minor | Fixed-verified | A newly uploaded demo doesn't appear until it is parsed |
| BUG-4 | Minor | Open | Sign-out or sign-in can end half done when Windows briefly locks steam.json or settings.json |
| BUG-5 | Minor (pre-existing) | Open | A finished AI review or chat answer is lost without a message when its file is locked |
| BUG-6 | Minor | Open | A demo stays "Queued" when index.json is locked for longer than the retry during its upload |

## Integrity
No changes outside `docs/steam-login-match-fetch/`. `git status`, the diff, and the sizes and timestamps of source files and `data/` match the start of the run. The builds rewrote the gitignored `dist/` folders.

## Run history
- 2026-12-21: PASS WITH MINOR BUGS (M1 only, TS-40 blocked), 3 bugs open, 1 of them pre-existing Critical
- 2026-12-21: PASS WITH MINOR BUGS (M1 and M1b, TS-40 blocked), 4 bugs open, all Minor
