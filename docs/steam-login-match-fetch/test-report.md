# Steam login and Valve match fetch — Test report
Verdict: **PASS**
Date: 2026-12-22 · Commit: 9c363c5 (+ uncommitted changes: yes; M1 to M7 and the bug notes are uncommitted)

## Summary
- **Round 3 (BUG-15 re-verification, M7 exit check, regression of the whole feature):**
  - Scenarios run this round and passed: TS-11, TS-31, TS-32, TS-37 (live), TS-65, TS-67, TS-77, TS-88, TS-89, TS-90, TS-91, TS-92, TS-93. That is 13 passed, 0 failed.
  - Partly run (signed-out parts only, see the table): TS-33 (a), TS-35 (localhost and Host/Origin parts).
  - Not run this round: TS-34 and TS-36 (both need a signed-in backend, which the throwaway backend is not), TS-54 and the other manual checks (user, real Steam, see "Manual checks pending"). Round 1 and 2 results for the rest are kept below.
  - Failed: none.
- **BUG-15 (Major) is Fixed-verified.** The fix is on disk, TS-37 passes live, and the regression tests fail with the fix reverted (8 tests). See `bugs/BUG-15-sign-out-deletes-fetched-match-list.md`.
- **Bugs by severity, open:** Blocker 0, Critical 0, Major 0, Minor 0, Trivial 0. All 9 bug files are `Fixed-verified`: BUG-2, BUG-8 to BUG-15. BUG-1 and BUG-3 to BUG-7 have no file since commit 9c363c5 and stay closed by history.
- **Verdict basis:** no Blocker, Critical or Major bug is open, and no key scenario is blocked. The verdict is PASS, not PASS WITH MINOR BUGS, because nothing is open. The manual checks (TS-54 and others) are the user's by design and are listed as pending, not as failures.

## Scenario results (round 3)
Level key: unit (node:test), ui (Playwright, faked API), api (curl on a free port 3190 with a throwaway `DATA_DIR`, deleted after the run; the user's 3100 was not touched).

| TS | Level | Result | Evidence / Bug |
|---|---|---|---|
| TS-37 | api | PASS (live) | Port 3190, seeded `steam.json` as the plan says. Logout → `{"ok":true}` (HTTP 201). `steam.json`: identity, gc, lastError, fetch null; `lastCheckAt` kept; `listOwner` `76561198000000001`; the three codes kept (AAAAA `available` with `demoUrl`, FFFFF `skipped`, KKKKK `downloading` → `available` with `demoUrl`). `settings.json` `steamId` null. `GET /api/demos` → 401. Demo and report files kept. After a restart the same state. BUG-15 |
| TS-88 | unit | PASS | `valve.test.ts` `store: signedOut keeps the list and its owner, and isInterrupted…` |
| TS-89 | unit | PASS | `sign-out: the same account gets the list back` |
| TS-90 | unit | PASS | `sign-out: a different account after the sign-out starts empty`, plus the older-file, second-sign-out and locked-file variants |
| TS-91 | unit | PASS | `sign-out: a kept available match downloads after the round trip` |
| TS-92 | ui | PASS | `valve.spec.ts` three `TS-92: sign-out: …` tests (kept list without setup, Download works; error shown once; incomplete setup without matches shows only the checklist) |
| TS-93 | ui | PASS | `valve.spec.ts` `TS-93: sign-out: the same account gets the list back, another account starts empty` |
| TS-11 | unit | PASS | `valve.test.ts` `store: persists to steam.json, clears, and creates no other file` |
| TS-65 | unit | PASS | `steam.test.ts` `auth:` tests (9 tests matched the `auth:|BUG-4:` pattern, all pass) |
| TS-67 | unit | PASS | `valve switch: codes that are being saved are dropped after a switch / sign-out` (with the `matches[CODE] === undefined` assertion) |
| TS-77 | unit | PASS | `BUG-4:` lock tests in `steam.test.ts` and `valve lock:` tests in `valve.test.ts` |
| TS-31 | api | PASS (live, signed out) | Port 3190: demos, insights, settings, valve/status, coach/status → 401. `/api/demos` body `"Sign in with Steam first"`. `/api/auth/status` → `{"signedIn":false,"steamId":null,"name":null}` |
| TS-32 | api | PASS (live) | `GET /api/auth/steam/login` → 302, Location `https://steamcommunity.com/openid/login?…checkid_setup…return_to=http%3A%2F%2Flocalhost%3A4310%2Fapi%2Fauth%2Fsteam%2Freturn%3Fstate%3D…` |
| TS-33 | api | PARTIAL (live, step a) | `return?state=bogus&openid.mode=id_res` → 302 `Location: /?signin=failed`. Steps b and c not run this round (round 1 result kept) |
| TS-35 | api | PARTIAL (live, on 3190) | `localhost` status → 200; `Host: evil.example` → 403; `Origin: http://evil.example` on logout → 403. The LAN IP and `HOST=0.0.0.0` checks not run this round (round 1 result kept) |
| TS-34 | api | NOT RUN this round | needs a signed-in backend; round 1 result kept |
| TS-36 | api | NOT RUN this round | the signed-in expectations need a signed-in backend; round 1 result kept |
| TS-80 to TS-85 | unit | PASS (round 2, re-run in the full suite) | 209 pass in `npm test` this round |
| TS-86 | ui | PASS (in the 63-test Playwright suite this round) | |
| TS-87 | api | PASS (round 1, unchanged) | Premier shown from the rank type |
| TS-54 | manual-ui | **PENDING (user)** | Real Steam sign-in again, not run (see "Manual checks pending") |
| TS-39, TS-41 to TS-43, TS-69 to TS-74, TS-76 | ui | PASS (in the 63-test Playwright suite this round) | |
| TS-38, TS-44 | api, ui | PASS (round 2 and round 1) | TS-44 upload part: `library.spec.ts` `BUG-2: TS-44 …` |
| TS-61, TS-62, TS-63, TS-64 | api | unchanged from round 1 and 2 | not run this round |

## Build & unit results (round 3)
| Command | Result (2026-12-22) |
|---|---|
| `cd backend && npm test` | pass, 209 pass, 0 fail |
| `cd backend && npm run build` | pass, exit 0 |
| `cd frontend && npm run build` | pass, exit 0 (output in `frontend/dist`, gitignored) |
| `cd frontend && npm run e2e:typecheck` | pass, exit 0 |
| `cd frontend && npm run e2e` | pass, 63 passed, 0 failed (31.6 s) |
| `node --test … test/valve.test.ts` with `store:\|sign-out:\|valve switch:\|valve lock:\|valve startup:` | pass, 37 pass |
| `node --test … test/steam.test.ts` with `auth:\|BUG-4:` | pass, 9 pass |
| M7 unit subset (`store: \|auth: \|valve switch: \|BUG-4: \|valve lock: \|sign-out: `) | pass, 44 pass |

**Mutation check (BUG-15):** in a throwaway copy under the system temp folder, `logout()` was changed back to `store.clear()`. Result: 8 tests fail, namely `valve switch: a cancel that throws does not stop a sign-out`, the two `valve lock: … running check/download …` tests, `valve lock: a save that waits for the lock is dropped after a sign-out`, `sign-out: the same account gets the list back`, `sign-out: a second sign-out and a sign-in as the same account keep the list`, `sign-out: a locked steam.json stops a sign-in…`, `sign-out: a kept available match downloads after the round trip`. The copy was deleted, and the repo's `node_modules` was checked afterwards (intact).

## Definition of Done (whole feature)
Status vocabulary: **met** (with its basis), **not met**, **not verifiable**. "round N" rests on an earlier run.

| Item | Status | Note |
|---|---|---|
| Every "Done when" met; every TS passes | not met (only the user's manual checks) | All automated TS pass this round. TS-54 and the manual checks pending (user). Unticked tasks T-6, T-12, T-17, T-20 and T-26 stay unticked on purpose (their notes say they wait for T-34's result; T-34 is done, but the verifier does not edit `plan.md`; the parent decides). |
| `npm test` and `npm run build` pass; frontend build with no new warnings; e2e typecheck and e2e pass; only the BUG-2 test was `test.fail` | met | round 3: backend 209/209, both builds exit 0, typecheck 0, e2e 63/63 |
| Mode labels (ADR-7, ADR-11, DQ-5) | met | Premier live (round 1); Competitive and the Valve label confirmed by the user (BUG-14 Fixed-verified) |
| `MATCH_DATA_VERSION` bumped to 2 with one re-parse of version 1 demos | met | round 1 TS-82 and TS-87 |
| Locked `steam.json` never stops the backend (`BUG-4:`, TS-77, TS-78) | met | unit pass this round |
| No demo file stops the backend; no `parse-child` left after a stop (TS-60, TS-61, TS-63) | not verifiable | TS-60 unit pass earlier; TS-61 partial; TS-63 earlier. Not re-run in round 3 |
| No code turns `UnreadableFileError` into a default | round 1 | not re-audited |
| No API response or log line has the refresh token, the unmasked auth code or `STEAM_API_KEY` (TS-55) | met (for the checked answers) | BUG-9 fixed (round 2). Round 3 sign-out answer `{"ok":true}` has no token. Full audit not repeated |
| Sign-out (FR-7, A-4): identity, token and fetch credentials cleared; demos and reports kept | met | live TS-37 round 3, with the kept match list |
| Sign-out keeps the fetched match list (user expectation) | met | BUG-15 Fixed-verified. Live TS-37 and TS-89 to TS-93 |
| No check, GC session or download without a click; no session outlives a check (TS-22, TS-79) | met | unit pass (round 1 and the full suite) |
| Never renews the token; expired token leads to "Reconnect your Steam account" (TS-20, TS-22) | met (automated) | unit; a real expired token not run |
| Binds to `127.0.0.1` by default; warns for non-loopback `HOST` | met | round 1 on 3187; round 3 Host/Origin check on 3190 |
| Acceptance: wall and 401 (TS-31, TS-39) | met | round 3 live TS-31; TS-39 Playwright |
| Acceptance: sign-in persists (TS-40) | met (user report) | steps 2 and 3 |
| Acceptance: manual upload (TS-38, TS-44) | met | TS-38 round 1; TS-44 Playwright (BUG-2 fixed) |
| Acceptance: sign-out (TS-37, TS-54) | met for TS-37; TS-54 pending | TS-37 live pass (round 3). TS-54 needs real Steam (user) |
| Acceptance: FR-14 mode label from the rank type (TS-80 to TS-87) | met | Premier live; Competitive confirmed by the user |
| Acceptance: builds and tests (Full feature) | met | round 3 |
| `README.md` and `CLAUDE.md` describe the feature | met for the sign-out wording (round 3); not re-audited otherwise | `CLAUDE.md` now says sign-out keeps the list and `listOwner` (T-34 step 7). `CLAUDE.md` still says `claude-opus-5-5` and high effort for the report, while the uncommitted code uses `claude-haiku-5-5` and medium (user confirmed the code change is intended). That doc mismatch is not part of this verdict |

## Manual checks pending (user, real Steam or phone, not run)
- **TS-54** (sign out during a download, sign in again): with real Steam, check that `data/steam.json` keeps the matches after sign-out, that sign-in as the same account shows the list with Download on the `available` rows, and that sign-in as another account starts empty.
- TS-40 cancel step, TS-46, TS-47 (QR approval with a phone), TS-48 to TS-53 (CS2 checks, download, Library badge), TS-57 (first start with the real library), TS-61 manual part and TS-75 (real account switch) are the user's, as listed in `dev-log.md`.
- These don't block the verdict; they are the user's checks.

## Exploratory findings
Not run this round (re-verification of BUG-15 and the regression pass; the feature's exploratory pass was done earlier). Notes:
- The raw `UnknownFile` text for a non-demo file uploaded as `.dem`. The unit test asserts that text on purpose. If the user wants readable wording, that needs a decision. Not filed.
- Log lines `valve.service.ts:254` and `:263` log raw file-system messages without `redact`. The messages hold paths, not tokens, by code reading. Not filed.
- No Chrome session this round. The Valve card's new show condition (`setupDone() || s.matches.length`) is checked by the Playwright tests TS-92 and TS-93 for behaviour, not for visual layout.

## Process notes (round 3)
- Ports 3100 (user's backend), 3187 and 3188 (other ts-node-dev servers), and 4310 (user's frontend) were busy and were not used or stopped. The live check ran on free port 3190 with a throwaway `DATA_DIR` in the system temp folder (deleted).
- Only my own processes were stopped: the 3190 backend and its watchers, verified by start time (09:55 and 09:57, after my run began) and parentage. The user's servers were started at 09:48:36 and are still up.
- The T-34 developer killed PID 36308 on port 3187 that was not theirs (dev-log, T-34 "Deviations"). The respawned process (PID 36952) is still running. This run did not repeat it and did not touch 3187.
- Earlier in this run, a `rm -rf` ran on a scratch folder that held a junction to the repo's `node_modules`. The repo's `node_modules` was checked afterwards: 208 entries, packages present. Nothing outside the scratch folder changed.

## Bugs
Vocabulary is the one used in the bug files.

| Bug | Severity | Status | Title |
|---|---|---|---|
| BUG-15 | Major | Fixed-verified (round 3) | Signing out deletes the Valve match list that was fetched and downloaded |
| BUG-14 | Major | Fixed-verified | Premier and Competitive show "mode unknown" because the rank type from the demo is not used |
| BUG-13 | Trivial | Fixed-verified | A malformed demo URL appears in the error of a failed download |
| BUG-12 | Minor | Fixed-verified | After a start with a locked `steam.json`, a new download can be shown as "available" while it runs |
| BUG-11 | Minor | Fixed-verified | A check with a refused old token also removes a login that was approved during the check |
| BUG-10 | Minor | Fixed-verified | An empty answer from the replay server is added as a broken demo instead of failing with a retry |
| BUG-9 | Minor | Fixed-verified | A malformed config request gets the unmasked match-history code back in the error |
| BUG-8 | Minor | Fixed-verified | The coach prompt route answers 500 when the player isn't in the match |
| BUG-2 | Minor | Fixed-verified | Upload progress stays at "Uploading… 0%" until the upload finishes |

Bugs BUG-1 and BUG-3 to BUG-7 have no file in `bugs/` (removed in commit 9c363c5) and stay closed as recorded in the history.

## Integrity
- `git status --porcelain` saved at the start (scratchpad `status-start.txt`) and compared at the end: identical. The only file this run wrote under `docs/` is `docs/steam-login-match-fetch/` (BUG-15 status and note, and this report).
- Servers started by this run: the backend on 3190 with a throwaway `DATA_DIR` (started, the tree stopped after the run). The Playwright dev server on 4311 (started and stopped by the e2e runner). Both were checked: 3100, 3187, 3188 and 4310 still listen with their original PIDs.
- No AI coach call or chat was started. No Chrome session was used this round. No real Steam flow was run. The real `data/` folder was not read or written this round.

## Run history
- 2026-12-21: PASS WITH MINOR BUGS (M1 only, TS-40 blocked), 3 bugs open, 1 of them pre-existing Critical
- 2026-12-21: PASS WITH MINOR BUGS (M1 and M1b, TS-40 blocked), 4 bugs open, all Minor
- 2026-12-21: FAIL (re-verification after 0aa3722, TS-40 blocked), BUG-4 to BUG-6 verified, 2 bugs open: BUG-7 (Major, new, pre-existing) and BUG-2 (Minor, accepted)
- 2026-12-22: PASS WITH MINOR BUGS (round 1, M6: BUG-14 pending verification), 7 bugs open (1 Major, 6 Minor, 1 Trivial)
- 2026-12-22: FAIL (round 2: BUG-2, BUG-8 to BUG-13 and BUG-14 verified; BUG-15 Major filed and open, the sign-out drops the match list), 1 bug open
- 2026-12-22: PASS (round 3: BUG-15 Fixed-verified, M7 exit check and regression pass; 0 bugs open; manual checks TS-54 and others pending with the user), 0 bugs open
