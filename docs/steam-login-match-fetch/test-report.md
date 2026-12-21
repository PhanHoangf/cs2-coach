# Steam login and Valve match fetch — Test report
Verdict: **PASS WITH MINOR BUGS** (milestones M1 and M1b, with TS-40 still blocked)
Date: 2026-12-21 · Commit: 0aa3722 (+ uncommitted changes: yes, the fixes for BUG-4 to BUG-7)

- **BUG-7 is fixed and verified.** A locked or damaged data file is no longer treated as empty, and nothing is overwritten.
- **BUG-4, BUG-5 and BUG-6 still hold** after the BUG-7 fix changed the code they share.
- **TS-40 has not been run.** Real Steam sign-in needs the user, so sign-in against real Steam is still unproven.
- M2 to M5 are not built and are out of scope.

## Summary
| Milestone | Scenarios | Passed | Failed | Blocked |
|---|---|---|---|---|
| M1b | 10 | 10 | 0 | 0 |
| M1 | 23 | 21 | 1 (TS-44, percentage only: BUG-2) | 1 (TS-40) |

Open bugs: 1 Minor (BUG-2, accepted).

## How this run was tested
- This was a focused run: BUG-7, spot checks of BUG-4 to BUG-6, and all automated suites. The unit and Playwright scenarios were repeated. The `api` scenarios below were not repeated in full; their results come from earlier runs.
- No server used the real `data/` folder. Live runs used a throwaway `DATA_DIR` on port 3187 and a synthetic identity, mostly with `node dist/main.js` ("dist"), and with ts-node-dev ("dev") where named.
- Locks were real Windows file locks, held by a PowerShell process.
- A preload script faked Steam and the Claude API. No paid request was made.
- Chrome was not used by hand. The UI was tested only with Playwright and a faked API.

## Bug re-verification
All live checks passed: 65 in the main run, and 3 for the parsed file in a separate run.

| Bug | Result | Main evidence |
|---|---|---|
| BUG-7 | Fixed-verified | long lock, short lock, damaged and missing file for `index.json`, `steam.json` and `settings.json`. Table in the bug file |
| BUG-4 | still fixed | sign-out and switch, each with `steam.json` and `settings.json` locked: nothing changes, and repeating works. 100 rapid switches: 0 failed |
| BUG-5 | still fixed | review and chat with the file locked: the stream ends with `error` and the stored file is unchanged. Without a lock the answer is stored |
| BUG-6 | still fixed | 2 of 2 uploads finish during the lock and are saved after it. A valid demo parsed during the lock ends as `ready`. Delete during a lock: 200 and removed |

Log and message check: fake secrets in `steam.json` never appeared in any server output or response.

## M1b scenario results
| TS | Level | Result | Evidence |
|---|---|---|---|
| TS-58 | unit | PASS | `runner:` tests |
| TS-59 | unit | PASS | `demos queue:` tests, plus the live `index.json` locks above |
| TS-60 | unit | PASS | `BUG-1:` tests |
| TS-61 | api | PASS | previous run, dev and dist: four bad files end as `error`, the real demo as `ready`, same process ID. The crash file isn't parsed again after a second restart |
| TS-62 | api | PASS | previous run, dev and dist: result byte-identical to the stored file, list calls within 5 ms, both delete cases without `EBUSY` or `EPERM` |
| TS-63 | api | PASS | previous run: hard kill in dev and dist leaves no parser, and the next start parses the rest. ts-node-dev restart and Ctrl+C: earlier M1b run |
| TS-64 | api | PASS | previous run: 286,657,710 bytes. dev: 1977, 2541, 2123 ms. dist: 1982, 2105, 1992 ms. Ten times the slowest is about 25 s, under the 5-minute limit |
| TS-65 | unit | PASS | `auth:` tests. Also live in dist |
| TS-69, TS-70 | ui | PASS | Playwright |

## M1 scenario results
| TS | Level | Result | Evidence / Bug |
|---|---|---|---|
| TS-1 to TS-5, TS-8 to TS-11, TS-30 | unit | PASS | repeated |
| TS-31, TS-32, TS-34, TS-38 | api | PASS | previous run, dev and dist, main checks |
| TS-33 | api | PASS | previous run: missing, bogus, cancelled, replayed, and one with a wrong provider address |
| TS-35 | api | PASS | previous run: loopback only, Host and Origin checks. LAN access and `HOST=0.0.0.0`: M1 run |
| TS-37 | api | PASS | previous run, dev and dist, with fake `gc`, `fetch` and `matches` |
| TS-39, TS-41, TS-42, TS-43 | ui | PASS | repeated in Playwright |
| TS-40 | browser | **BLOCKED (needs user)** | steps below |
| TS-44 (M1 part) | ui | **FAIL** | only the percentage: BUG-2, accepted by the user, marked `test.fail` |

### TS-40: steps for the user
1. Run `npm run dev` in `backend/` and `npm start` in `frontend/`, then open http://localhost:4310. This uses the real `data/` folder: sign-in replaces the player in `data/settings.json` and creates `data/steam.json`.
2. Click "Sign in through Steam". On Steam's page, cancel or go back without approving. If Steam returns you to the app, expect "Steam sign-in failed, try again".
3. Click it again and approve. Expect the Library, "Playing as <your Steam name>" and "Sign out".
4. Check that `data/steam.json` has your 17-digit `identity.steamId`, and that `data/settings.json` has the same `steamId` and `name`.
5. Restart the backend and reload the page. Expect to still be signed in.

## Build & unit results
| Command | Result |
|---|---|
| `cd backend && npm test` | pass, 80/80 |
| `cd backend && npm run build` | pass |
| `cd frontend && npm run build` | pass, no warnings |
| `cd frontend && npm run e2e:typecheck` | pass |
| `cd frontend && npm run e2e` | pass, 23/23 (the BUG-2 test is an expected failure) |

The styling after the refactor in 0aa3722 was not compared by eye.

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
| Wall and match page: loading, empty and error states | met | earlier run |
| No secrets in responses or logs | not verifiable | no real secrets before M2 |
| Loopback by default, warning, proxy on 127.0.0.1 | met | warning and proxy: M1 run |
| Criteria: wall, forged assertions, upload, "View as", settings, loopback, sign-out | met | |
| Criterion: sign-in persists | not verifiable | needs TS-40 |
| Criterion FR-27: switch clears the old account | met | TS-65. Stopping running work (TS-66 to TS-68) is M2 and M3 |
| Criterion FR-28: no "you" for the viewed player | met | TS-69, TS-70 |
| Criteria FR-29 (five items) | met | TS-58 to TS-63 |
| Valve items, README and CLAUDE.md | out of scope | M2 to M5 |

## Exploratory findings
None in this run. The exploratory pass is skipped on a re-verification, and no new file-lock case turned up.
Known limit from the previous run: if the backend is killed while `index.json` is still locked after a delete, the deleted demo is back as "Parse failed" after a restart.

## Open decisions for the user (not bugs)
- A failed sign-out shows no message on the page (BUG-4).
- A coach answer that can't be saved is reported, but still lost (BUG-5).
- If a data file stays locked or is damaged, the backend stops with a message in the terminal. The app itself doesn't explain it (BUG-7).

## Bugs
| Bug | Severity | Status | Title |
|---|---|---|---|
| BUG-1 | Critical (pre-existing) | Fixed-verified | An empty or tiny .dem file crashes the backend, and it crashes again on every restart |
| BUG-2 | Minor | Open (accepted) | Upload progress stays at "Uploading… 0%" until the upload finishes |
| BUG-3 | Minor | Fixed-verified | A newly uploaded demo doesn't appear until it is parsed |
| BUG-4 | Minor | Fixed-verified | Sign-out or sign-in can end half done when Windows briefly locks steam.json or settings.json |
| BUG-5 | Minor (pre-existing) | Fixed-verified | A finished AI review or chat answer is lost without a message when its file is locked |
| BUG-6 | Minor | Fixed-verified | A demo stays "Queued" when index.json is locked for longer than the retry during its upload |
| BUG-7 | Major (pre-existing) | Fixed-verified | The library list is lost if index.json can't be read when the backend starts |

## Integrity
No changes outside `docs/steam-login-match-fetch/`. `git status`, the source diff, and the sizes and timestamps in `data/` match the start of the run. The builds rewrote the gitignored `dist/` folders.

## Run history
- 2026-12-21: PASS WITH MINOR BUGS (M1 only, TS-40 blocked), 3 bugs open, 1 of them pre-existing Critical
- 2026-12-21: PASS WITH MINOR BUGS (M1 and M1b, TS-40 blocked), 4 bugs open, all Minor
- 2026-12-21: FAIL (re-verification after 0aa3722, TS-40 blocked), BUG-4 to BUG-6 verified, 2 bugs open: BUG-7 (Major, new, pre-existing) and BUG-2 (Minor, accepted)
- 2026-12-21: PASS WITH MINOR BUGS (re-verification of BUG-7, TS-40 blocked), BUG-7 verified, 1 bug open: BUG-2 (Minor, accepted)
