# Steam login and Valve match fetch — Test report
Verdict: **PASS WITH MINOR BUGS** (whole feature, M1 to M5; automated and local checks run and passing; the real-Steam, phone, CS2 and walkthrough results are **user-reported** on 2026-12-21 and were not observed by the verifier)
Date: 2026-12-22 · Commit: 79fefe2 (+ uncommitted changes: yes, all of T-1 to T-22)

- **Automated and local checks all pass (re-run 2026-12-22).** Backend 187/187, backend and frontend builds, the e2e typecheck and 57/57 Playwright tests.
- **Manual results are user-reported.** The user ran the real-Steam, phone, CS2, second-account and walkthrough checks on 2026-12-21 and reported them as working as expected. Source for each row: "user report, 2026-12-21, not observed by the verifier". Where the dev-log holds real evidence for a row (the 2026-12-21 QR connect, check and download), it is cited.
- **Open bugs:** BUG-2, BUG-8, BUG-9, BUG-10, BUG-11, BUG-12 and BUG-13 are open and accepted by the user. They are Minor or Trivial and were not re-filed. None is Blocker, Critical or Major, so the verdict is PASS WITH MINOR BUGS.
- **Open item for the user:** the raw `UnknownFile` text for a non-demo file (see Exploratory findings). It is not a filed bug.
- **Not proven by the verifier:** the parts of the manual checks that the user did not describe (see the Definition of Done table and the TS-61, TS-64 rows). The plan's DoD boxes are not all ticked.

## Summary
| Scope | Scenarios | PASS | FAIL | PARTIAL | BLOCKED |
|---|---|---|---|---|---|
| Unit (full suite, 187 tests; TS-1 to TS-30, TS-58 to TS-60, TS-65 to TS-68, TS-77 to TS-79) | 40 | 40 | 0 | 0 | 0 |
| API (TS-31 to TS-38, TS-61 to TS-64) | 12 | 10 | 0 | 2 (TS-61, TS-64) | 0 |
| UI automated (Playwright, TS-39, TS-41 to TS-44, TS-69 to TS-74, TS-76) | 12 | 12 (TS-44 with BUG-2 still open) | 0 | 0 | 0 |
| Manual, real Steam / phone / CS2 (TS-40, TS-45 to TS-57, TS-75) | 15 | 15 (user report, 2026-12-21) | 0 | 0 | 0 |

Open bugs: 6 Minor and 1 Trivial, all accepted by the user (BUG-2, BUG-8 to BUG-13). New in this run: 0.

Notes on the counts:
- The unit row is the full suite, not each scenario run alone. Each TS name in the plan matches a test name in `backend/test/`, and the suite passes 187 of 187.
- TS-63 is counted in the API row, and its PASS comes from the user report (its own API steps were partial in an earlier run).
- TS-50(a) ("Deauthorize all other devices") was not run by decision PQ-5. The user report covers TS-50 as a whole. The plan's Done-when accepts TS-50(a) as covered by TS-19(b) and TS-22(b).

## How this run was tested
- **Automated suites re-run on 2026-12-22** at commit 79fefe2 plus uncommitted changes: backend `npm test` and `npm run build`, frontend `npm run build`, `npm run e2e:typecheck` and `npm run e2e`. No servers were started for this pass.
- **Manual results were not re-run.** They are the user's report of 2026-12-21. The verifier did not sign in to Steam, did not contact Valve, and did not start the AI coach.
- **Earlier API checks** (TS-31 to TS-38, TS-61, TS-62, TS-64) were run against an isolated `DATA_DIR` under the system temp folder in an earlier pass. That run's details are kept in the scenario table below. The real `data/` folder was read only.
- **Chrome checks** were not repeated in this pass. Their earlier results are kept below.

## Build & unit results
| Command | Result (2026-12-22) |
|---|---|
| `cd backend && npm test` | pass, 187 pass, 0 fail |
| `cd backend && npm run build` | pass (typecheck, exit 0) |
| `cd frontend && npm run build` | pass, exit 0, no errors |
| `cd frontend && npm run e2e:typecheck` | pass, exit 0 |
| `cd frontend && npm run e2e` | pass, 57 passed (BUG-2's `test.fail` still fails as expected, so the bug is still there) |

Not repeated in this run: the `npm ls protobufjs` and `npm audit` checks. The last `npm ls` result (only 7.6.6) is in `dev-log.md`.

## Scenario results

### Unit (backend, `npm test`)
| TS | Level | Result | Evidence / Bug |
|---|---|---|---|
| TS-1 to TS-10 | unit | PASS | full suite, 187/187 (2026-12-22) |
| TS-11 to TS-29 | unit | PASS | full suite, 187/187 (2026-12-22) |
| TS-30 | unit | PASS | full suite (2026-12-22) |
| TS-58 to TS-60 | unit | PASS | full suite (`runner:`, `BUG-1:`) |
| TS-65 to TS-68 | unit | PASS | full suite (`valve switch:`) |
| TS-77 to TS-79 | unit | PASS | full suite (`valve lock:`, `gc:`) |

### API (curl against `http://127.0.0.1:3100`, earlier pass)
| TS | Level | Result | Evidence |
|---|---|---|---|
| TS-31 | api | PASS | signed out: `demos`, `insights`, `settings`, `valve/status`, `coach/status` all 401. `GET /api/demos` body has `"message":"Sign in with Steam first"`. `auth/status` = `{"signedIn":false,"steamId":null,"name":null}` |
| TS-32 | api | PASS | `302`, Location starts with `https://steamcommunity.com/openid/login?`, `openid.mode=checkid_setup`, return_to `http%3A%2F%2Flocalhost%3A4310%2Fapi%2Fauth%2Fsteam%2Freturn%3Fstate%3D`, realm `http%3A%2F%2Flocalhost%3A4310` |
| TS-33 | api | PASS | (a) bogus state → `302 Location: /?signin=failed`. (b) real state, forged assertion, sent twice → both `302 /?signin=failed`. (c) `steam.json` not created, `auth/status` still `signedIn:false` |
| TS-34 | api | PASS | signed in as ME: `PUT /api/settings` with another steamId → 400 "Your player is your Steam account. Sign in with another account to change it." `GET /api/settings` still returns ME's steamId |
| TS-35 | api | PASS | `127.0.0.1` 200, `localhost` 200, `Host: evil.example` → 403, `POST logout` with `Origin: http://evil.example` → 403. The LAN-IP refusal is user-reported (see the walkthrough row). The `HOST=0.0.0.0` console warning was not run |
| TS-36 | api | PASS | no `STEAM_API_KEY` in `backend/.env`. `PUT valve/config` → 400 mentions `STEAM_API_KEY`. `POST valve/connect` `{}` → 400 "Acknowledge the warning first". `POST valve/check` → 400 "Finish setup first". `POST valve/matches/<unknown>/download` → 404. `GET valve/connect/nope` → 404 |
| TS-37 | api | PASS | `POST logout` → `{"ok":true}`. `steam.json`: identity null, gc null, fetch `{authCode:null, latestShareCode:null}`, matches `{}`. `settings.json` steamId null. `GET /api/demos` → 401. Demo file kept |
| TS-38 | api | PASS | `POST /api/demos` with a copy of an existing demo → 201, deduplicated by id (`3a064b52e02dbaab`) |
| TS-61 | api | PARTIAL | uploads of 0 bytes, 10 bytes, 4 KB text and the real demo: the 3 malformed files end as `error` ("File is too small to be a CS2 demo" ×2, "UnknownFile" for the text file), the real demo ends as `ready`. Not run: the restart-with-crash-file step and the PID check. Crash path is covered by unit TS-60. Not in the user report |
| TS-62 | api | PASS | parsed JSON byte-identical after the change, `DELETE` while `parsing` → 200, files removed, re-upload → `ready` |
| TS-63 | api | PASS (user report, 2026-12-21, not observed by the verifier) | Earlier API part observed: hard kill during a parse left the index `parsing`, no `parse-child` 2 s later, demo `ready` after restart. The user reports TS-63 as working, including the restart and Ctrl+C steps |
| TS-64 | api | PARTIAL | two parses of the 287 MB demo: `parseMs` 1631 and 1679, far below the 300,000 ms limit. Not run: the three-run series on the 338 MB demo. Not in the user report |

### UI automated (Playwright, `npm run e2e`, 57 passed on 2026-12-22)
| TS | Level | Result | Evidence / Bug |
|---|---|---|---|
| TS-39 | ui | PASS | `auth.spec.ts`: wall on every route, failed sign-in message |
| TS-41 | ui | PASS | `auth.spec.ts`: 401 brings the wall back; backend down shows Retry |
| TS-42 | ui | PASS | `match.spec.ts`: own match opens on my row, View as is never saved, parsing shows no picker |
| TS-43 | ui | PASS | `insights.spec.ts`: no demo of mine, charts for my account |
| TS-44 | ui | PASS, with BUG-2 open | `library.spec.ts`: queued/parsing/score, no win/loss color when not in match, non-demo refused. The percentage test is `test.fail` and still fails as expected (BUG-2) |
| TS-69 | ui | PASS | `match.spec.ts`: Overview and AI coach name the viewed player |
| TS-70 | ui | PASS | `match.spec.ts`: Deaths tab wording |
| TS-71 | ui | PASS (faked API) | `valve.spec.ts`: missing key, codes validation, save and change, status error and Retry |
| TS-72 | ui | PASS (faked API) | `valve.spec.ts`: acknowledgement, QR states, cancel, expiry, new login, leaving the page cancels |
| TS-73 | ui | PASS (faked API) | `valve.spec.ts`: one row per status, download progress, check polling, CS2 error, stale hint, rejected codes |
| TS-74 | ui | PASS (faked API) | `library.spec.ts`: Valve badge and played-at date only on Valve demos, download line, fetched demo shows, parse-failed text, `/valve` link without file chooser, failing status |
| TS-76 | ui | PASS | `auth.spec.ts`: failed sign-out message until retry succeeds |

The Playwright tests fake the API, so they prove the frontend only. The backend part is covered by the API rows above.

### Manual (real Steam, phone, CS2, Valve, second account, or the walkthrough)
Source for every row unless noted: **user report, 2026-12-21, not observed by the verifier**.

| TS | Level | Result | Evidence or note |
|---|---|---|---|
| TS-40 | manual-ui | PASS (user report, including the cancel step) | Sign-in, staying signed in, and cancelling on Steam's page. The earlier BLOCKED for the cancel step is closed by the report |
| TS-45 | manual-ui | PASS (user report) | Real auth and share codes. Faked-API version passes (TS-71) |
| TS-46 | manual-ui | PASS (user report) | QR approval with the Steam mobile app. Also dev-log, T-18 to T-20 entry (2026-12-21): the QR connect worked with real Steam |
| TS-47 | manual-ui | PASS (user report) | Second Steam account approving the QR (wrong-account rejection) |
| TS-48 | manual-ui | PASS (user report) | Real check with CS2 servers. Also dev-log, T-18 to T-20 entry: a check worked |
| TS-49 | manual-ui | PASS (user report) | CS2 running on the account, abort message |
| TS-50 | manual-ui | PASS (user report) | (b) regenerated auth code path. (a) "Deauthorize all other devices" was not run, by decision PQ-5 (see the note above) |
| TS-51 | manual-ui | PASS (user report) | Real Valve replay download. Also dev-log, T-18 to T-20 entry: one real download worked, match `added`, `gameType` 8388616 with 10 players |
| TS-52 | manual-ui | PASS (user report) | Real fetched match, `added` and `skipped` paths |
| TS-53 | manual-ui | PASS (user report) | Download in progress during Ctrl+C |
| TS-54 | manual-ui | PASS (user report) | Download in progress during sign-out |
| TS-55 | manual-ui | PASS (user report) | Full flow with real token, auth code and API key, log check |
| TS-56 | manual-ui | PASS (user report) | Real `data/` folder audit. Earlier partial listing (not the full audit): top level `demos/ index.json parsed/ reports/ settings.json tmp/`, `tmp/` empty |
| TS-57 | manual-ui | PASS (user report, plus local baseline) | Local baseline (earlier run): tag counts for player `76561198409905781` matched the T-13 baseline on demo `3a064b52e02dbaab`, and `parsed/` mtime unchanged across a restart. The real-Steam part is the user report |
| TS-75 | manual-ui | PASS (user report) | Real account switch with a second Steam account |
| Walkthrough step 14 | manual | PASS (user report) | LAN-IP refusal: from another address the connection is refused. The 403 for `Host: evil.example` was also observed earlier (TS-35) |
| Loading, empty and error states | manual | PASS (user report) | Valve page, Library download line, sign-in wall |
| Manual end-to-end walkthrough (17 steps) | manual | PASS (user report) | All 17 steps, as described by the user |

Open for the user (not described in the report):
- TS-61 restart-with-crash-file step and the PID check. Unit TS-60 covers the crash path.
- TS-64 three-run series on the 338 MB demo.
- TS-50(a) "Deauthorize all other devices" (not run by decision PQ-5).
- TS-42, TS-43 and TS-44 as manual checks. They are covered by Playwright only.

## Chrome checks (earlier pass, not repeated on 2026-12-22)
| Check | Result | Note |
|---|---|---|
| Library layout with a parsed demo (T-21 changed page) | PASS | screenshot: drop zone with the T-21 hint, the demo row, the failed rows. No overlap |
| Valve page (T-18, new page) layout and text | PASS | checklist with the "Missing" state and the `.env` instructions visible. Overflow check: none at 1920 px |
| Match deep link `/match/3a064b52e02dbaab` and reload | PASS | after reload the page shows the tabs and the match header |
| Console errors (whole session) | PASS | none |
| Network 4xx/5xx | not verified in the browser | the backend log was grepped for errors: none (other than the expected parse-failure messages of the malformed test files) |
| Narrow window (about 800 px) | NOT RUN | `resize_window` was not honored |
| Switching the picked player | NOT RUN in Chrome | covered by TS-42 Playwright |
| Library upload via `file_upload` | NOT RUN in Chrome | covered by TS-44 Playwright |

## Exploratory findings
- **Open question for the user: "UnknownFile" text.** A 4 KB text file uploaded as `.dem` ends as `error` with the text `UnknownFile`, which is a raw technical identifier. The unit test `demos.test.ts:410` asserts this value on purpose, and design line 117 defines the crash message only for crashes and invalid messages. This is an open item for the user, not a filed bug. If the user wants readable text there, the wording needs a decision.
- **Files under `bugs/`:** the reports for BUG-1 and BUG-3 to BUG-7 are shown as deleted in `git status`. The history below still lists them as Fixed-verified. The files were not recreated, because they are outside this run's scope.
- Parser and server health (earlier pass): no `parse-child` process was left after the hard kill. The backend's log showed no unhandled error.

## Definition of Done (whole feature)
Status is for the plan's DoD items. "met (user report)" means the item's own check is in the 2026-12-21 user report. "met (automated)" means it was checked by a suite or an earlier API run, not by the user report.

| Item | Status | Note |
|---|---|---|
| Every "Done when" met, every automated TS passes | not met (partly) | TS-61 and TS-64 are partial, and TS-42 to TS-44 are not in the user report. Manual TS-39 to TS-57 and TS-75 are user-reported |
| Builds and tests pass; only BUG-2 is `test.fail` | met (automated, 2026-12-22) | see Build & unit results |
| No demo file stops the backend; no `parse-child` left after a stop | not met (partly) | TS-63 user-reported. TS-61 restart and PID checks not run |
| Locked `steam.json` never stops the backend | met (automated) | unit `valve lock:` and BUG-4 test |
| No `UnreadableFileError` turned into a default | met (automated) | unit tests; not re-audited line by line |
| Components have `.ts`, `.html`, `.scss` files | met (earlier check) | checked in an earlier run |
| No test or agent check wrote to the real `data/` | met (earlier check) | real `data/` read only |
| API shapes mirrored in `frontend/src/app/types.ts` | met (earlier check) | not compared field by field |
| `MATCH_DATA_VERSION` unchanged, no re-parse on restart (TS-57) | met (user report) | TS-57 row above |
| Only `steam.json` is new under `data/`, part files cleaned up | not met (partly) | TS-56 user-reported. Cleanup paths are unit-tested. The clause on part files needs a check the user did not describe |
| Valve page, Library, wall handle loading, empty and error states | not met (partly) | the states are user-reported. The clause "all their state lives in signals" is a code check that was not done |
| No secrets in responses or logs | not met (partly) | TS-55 user-reported. BUG-9 open and accepted. The clause "no `debug` listeners on the Steam libraries" is a code check that was not done |
| Binds to 127.0.0.1, warns for other `HOST`, proxy target `127.0.0.1:3100` | not met (partly) | LAN-IP refusal user-reported. The `HOST` warning was not run |
| No check, GC session or download without a click | met (automated); real check user-reported | TS-22, TS-79 |
| The app never renews the Steam token | met (automated) | real expired-token path not verifiable |
| `npm ls protobufjs` has no 6.x | met (earlier run) | not repeated |
| `npm audit` result in `dev-log.md` | met (earlier check) | not repeated |
| README and CLAUDE.md describe the feature | not met | the dev-log records a README gap (`parse-child`, Playwright commands, temp-data rule). Not re-audited in this run |
| Sign-in persists (TS-40) | met (user report) | including the cancel step |
| Forged, reused and invalid assertions rejected (TS-3, TS-33) | met (automated) | unit and TS-33 |
| Manual upload (TS-38, TS-44) | met (automated) | TS-38 API, TS-44 Playwright |
| Settings locked (TS-34) | met (automated) | |
| Loopback (TS-35) | not met (partly) | API part met, LAN-IP refusal user-reported, `HOST` warning not run |
| Sign-out keeps demos (TS-37) | met (automated) | earlier API run |
| FR-7 failed sign-out keeps the user signed in (TS-76) | met (automated) | Playwright |
| FR-27 account switch (TS-65 to TS-68) | met (automated) | unit |
| FR-28 "View as" wording (TS-69, TS-70) | met (automated) | Playwright |
| FR-29 crash and time-limit handling (TS-58 to TS-64) | not met (partly) | TS-63 user-reported. TS-61 and TS-64 partial |
| Download, badge and dedup (TS-51) | met (user report) | |
| QR only, renew and cancel (TS-46) | met (user report) | |
| Acknowledgement and wrong-account rejection (TS-23, TS-46, TS-47) | not met (partly) | TS-46 and TS-47 user-reported. TS-23 is unit only, passing |
| Check lists matches with no stray session (TS-48, TS-79) | not met (partly) | TS-48 user-reported. TS-79 unit, passing |
| CS2-running abort (TS-21, TS-49) | not met (partly) | TS-49 user-reported. TS-21 unit, passing |
| Expired and skipped (TS-26, TS-52) | not met (partly) | TS-52 user-reported. TS-26 unit, passing |

Proposed plan ticks are listed in the "Plan ticks" section below.

## Plan ticks (proposed, not applied by the verifier)
The verifier is not allowed to edit `plan.md`. The lines below are the ticks that the user's report supports. The parent session or the user needs to apply them.

Tick (`plan.md` line, task or box):
- 191 T-6 "manual check pending (TS-40, cancel step only)": TS-40 including the cancel step is user-reported.
- 241 T-8 "manual check pending (TS-39, TS-40, TS-41)": TS-40 is user-reported. TS-39 and TS-41 are Playwright-covered.
- 473 T-12 (TS-46, TS-47): user-reported.
- 599 T-15 (TS-48, TS-49): user-reported.
- 652 T-17 (TS-51, TS-53, TS-54): user-reported.
- 677 T-18 (TS-45 with real codes): user-reported.
- 708 T-19 (TS-46, TS-47): user-reported.
- 733 T-20 (TS-48 to TS-52): user-reported. TS-50(a) by decision PQ-5.
- 1467 DoD "MATCH_DATA_VERSION is unchanged... (TS-57)": user-reported.
- 1478 acceptance "Sign-in persists (TS-40)": user-reported, cancel step now included.
- 1486 acceptance "Download, badge and dedup (TS-51)": user-reported.
- 1488 acceptance "No secrets (TS-55)": user-reported.
- 1489 acceptance "QR only, renew and cancel (TS-46)": user-reported.
- 1500 acceptance "FR-29: no parser process after a stop (TS-63)": user-reported.

Already ticked: T-21 (line 748, `[x] Done`).

Not ticked, with the reason:
- 260 T-9 (TS-42, TS-43, TS-44): not in the user report. Playwright covers them, so a manual check is needed before ticking.
- 778 T-22 (TS-55, TS-56, TS-57, TS-75, walkthrough, DoD): the TS items and the walkthrough are user-reported. T-22's Done-when also requires every DoD box to be ticked, and the DoD is not complete. The README and CLAUDE.md gap is recorded in the dev-log and is not verified here.
- 1460 "Every task's Done-when... every TS passes": TS-61 and TS-64 are partial, and TS-42 to TS-44 are not in the user report.
- 1461 "Builds and tests pass": automated, passing on 2026-12-22. The rule for ticks is "the item's own check is in the user's report", so the verifier did not tick it. The parent can decide.
- 1462, 1463, 1464, 1465, 1466, 1468, 1469, 1470, 1471, 1472, 1473, 1474, 1475: partly user-reported, partly unverified, or automated only. Each is listed in the DoD table above.
- 1476 "Every spec acceptance criterion is checked" (parent) and its other sub-items: each sub-item names TS items that are automated or partial, so they stay unticked.

## Bugs
Open bugs (accepted by the user, not fixed, counted toward the verdict). No bug was filed or re-filed in this run. No bug is `Fixed (pending verification)`, so there was no re-verification.

| Bug | Severity | Status | Title |
|---|---|---|---|
| BUG-2 | Minor | Open (accepted) | Upload progress stays at "Uploading… 0%" until the upload finishes. Still reproduces (the `test.fail` in TS-44 passes as expected) |
| BUG-8 | Minor | Open (accepted) | The coach prompt route answers 500 when the player isn't in the match. Not re-checked in this run |
| BUG-9 | Minor | Open (accepted) | A malformed config request gets the unmasked match-history code back in the error. Not re-checked |
| BUG-10 | Minor | Open (accepted) | An empty answer from the replay server is added as a broken demo instead of failing with a retry. Not re-checked |
| BUG-11 | Minor | Open (accepted) | A check with a refused old token also removes a login that was approved during the check. Not re-checked |
| BUG-12 | Minor | Open (accepted) | After a start with a locked `steam.json`, a new download can be shown as "available" while it runs. Not re-checked |
| BUG-13 | Trivial | Open (accepted) | A malformed demo URL appears in the error of a failed download. Not re-checked |

No new bugs.

## Integrity
- `git status --porcelain` was saved at the start and compared at the end of this pass. The two outputs are identical: no change outside `docs/steam-login-match-fetch/`. The only change in this pass is this report.
- Build outputs are gitignored and were rewritten by the builds: `backend/dist/`, `frontend/dist/`, `frontend/.angular/`.
- No servers were started in this pass. No AI review or chat was started.

## Run history
- 2026-12-21: PASS WITH MINOR BUGS (M1 only, TS-40 blocked), 3 bugs open, 1 of them pre-existing Critical
- 2026-12-21: PASS WITH MINOR BUGS (M1 and M1b, TS-40 blocked), 4 bugs open, all Minor
- 2026-12-21: FAIL (re-verification after 0aa3722, TS-40 blocked), BUG-4 to BUG-6 verified, 2 bugs open: BUG-7 (Major, new, pre-existing) and BUG-2 (Minor, accepted)
- 2026-12-21: PASS WITH MINOR BUGS (re-verification of BUG-7, TS-40 blocked), BUG-7 verified, 1 bug open: BUG-2 (Minor, accepted)
- 2026-12-21: PASS WITH MINOR BUGS (d42ed20: T-29 and merge regression, Playwright blocked by missing packages, TS-40 confirmed by the user except cancelling), 2 bugs open: BUG-8 (Minor, new) and BUG-2 (Minor, accepted)
- 2026-12-21: PASS WITH MINOR BUGS (d42ed20 again: frontend build, Playwright typecheck and full suite after `npm ci`, TS-40 cancel step pending), 2 bugs open, both Minor and accepted: BUG-2 and BUG-8
- 2026-12-21: PASS WITH MINOR BUGS (M2: T-10 to T-12, TS-45 to TS-47 pending for the user), 3 bugs open, all Minor: BUG-9 (new), BUG-2 and BUG-8 (accepted)
- 2026-12-21: PASS WITH MINOR BUGS (M3: T-13 to T-17, TS-45 to TS-49, TS-51, TS-53 and TS-54 pending for the user), 7 bugs open: BUG-10 to BUG-12 (Minor, new), BUG-13 (Trivial, new), and BUG-2, BUG-8 and BUG-9 (Minor, accepted)
- 2026-12-21: PASS WITH MINOR BUGS (decisions only, no code or tests run: BUG-10 to BUG-13 accepted by the user, not fixed; TS-45 to TS-49, TS-51, TS-53, TS-54 and the TS-40 cancel step still pending), 7 bugs open, all accepted: BUG-2, BUG-8 to BUG-13
- 2026-12-22: PASS WITH MINOR BUGS (whole feature M1 to M5 on 79fefe2 + uncommitted: backend 187/187, builds, e2e 57/57, API TS-31 to TS-38 pass, TS-61 and TS-64 partial, real-Steam items BLOCKED for the user), 7 bugs open, all accepted: BUG-2, BUG-8 to BUG-13; 0 new
- 2026-12-22: PASS WITH MINOR BUGS (manual results recorded from the user report of 2026-12-21, not observed by the verifier: TS-40 incl. cancel, TS-45 to TS-57, TS-63, TS-75, walkthrough step 14, loading/empty/error states, 17-step walkthrough; automated suites re-run and passing: backend 187/187, both builds, e2e typecheck, e2e 57/57), 7 bugs open, all accepted: BUG-2, BUG-8 to BUG-13; 0 new. Open for the user: TS-61 restart and PID steps, TS-64 three-run series, TS-50(a), TS-42 to TS-44 manual, the "UnknownFile" text; plan.md ticks proposed, not applied
