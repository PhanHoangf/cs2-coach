# Steam login and Valve match fetch — Test report
Verdict: **PASS WITH MINOR BUGS** (milestone M3: T-13 to T-17)
Date: 2026-12-21 · Commit: d42ed20 (+ uncommitted changes: yes, T-10 to T-17)

- **Everything in M3 that can be tested without real Steam works.** All unit and API scenarios pass, and a 338 MB demo from a local replay server is downloaded, unpacked, parsed and linked correctly.
- **Four new bugs, three Minor and one Trivial:** BUG-10 to BUG-13, all accepted by the user on 2026-12-21 (not fixed). Both gaps that the developers reported are real (BUG-10 and BUG-11).
- **Not proven yet:** nothing has run against real Steam or a real Valve replay. Those checks are for the user (table below).
- M4 and M5 are not built and are out of scope.

## Summary
| Scope | Scenarios | Passed | Failed | Blocked or pending |
|---|---|---|---|---|
| M3, unit and API | 21 | 21 | 0 | 0 |
| M3, for the user | 5 | 0 | 0 | 5 (TS-48, TS-49, TS-51, TS-53, TS-54) |
| M2, unit and API | 13 | 13 (some from the earlier run) | 0 | 0 |
| M2, for the user | 3 | 0 | 0 | 3 (TS-45, TS-46, TS-47) |
| T-29, M1b, M1 | 34 | 32 (some from earlier runs) | 1 (TS-44, percentage only: BUG-2) | 1 (TS-40, cancel step) |

Open bugs: 6 Minor and 1 Trivial, all seven accepted by the user (BUG-2, BUG-8 and BUG-9 earlier; BUG-10 to BUG-13 on 2026-12-21, not to be fixed for now). They stay Open and count toward the verdict.

## How this run was tested
- **Unit:** the full suite, three times. To check that the tests assert what the scenarios say, 51 deliberate faults were put into temporary copies of the code, one at a time. The tests caught 45 (see "Test gaps").
- **Live:** the unmodified build on port 3187 with a throwaway `DATA_DIR`, `STEAM_API_KEY=`, synthetic identities and matches, and a local replay server with `1bdc6da8df585b41.dem` packed by `bzip2`. Files were locked with a second Windows process.
- **Faked Steam:** the same build, with only `steam-user`, `globaloffensive`, the QR session and the web calls to Steam replaced. `withGcSession` itself was the real one.
- **Offline:** `withGcSession` with the real `steam-user` and `globaloffensive`, with every connection blocked.
- The frontend suite was not repeated. Git shows no change in `frontend/` since it passed earlier today on d42ed20.
- Steam and Valve were not contacted, and no AI review or chat was started.

## M3 scenario results
| TS | Level | Result | Evidence |
|---|---|---|---|
| TS-13, last assertion | unit | PASS | also live: 409 "This match is skipped" |
| TS-15 (g) | unit | PASS | |
| TS-16, TS-17 | unit | PASS | live with faked Steam: 202 for the first check, 200 for the second, 409 for a config save meanwhile |
| TS-18, TS-19, TS-20 | unit | PASS | live with faked Steam: `available`, `expired`, `skipped` (Wingman) and `pending`. The token on disk doesn't change |
| TS-21, TS-22, TS-79 | unit | PASS | offline with the real libraries: no new connection and no timer left 12 s after cleanup |
| TS-24 | unit | PASS | also 281 cut-off lengths and 236 changed bytes of one file: no wrong demo, except for an empty answer (BUG-10) |
| TS-25, TS-26, TS-27 | unit | PASS | also live, see below |
| TS-28, TS-29 | unit | PASS | also live, see below |
| TS-67, TS-68 | unit | PASS | also live with a real switch through the sign-in return |
| TS-77, TS-78 | unit | PASS | also live with real file locks |
| TS-36, all lines | api | PASS | check: 400 "Finish setup first". Download: 404 "Unknown match" |

### Live run with the local replay server
| Check | Result |
|---|---|
| Download (local variant of TS-51) | PASS. `added`, one library row, `"source":"valve"`, `ready`, 24 rounds. The parsed data is identical to that of the uploaded demo |
| Dedup (FR-21) | PASS. A match whose demo was uploaded before is linked to it. The demo stays an upload and isn't parsed again |
| Queue | PASS. One download at a time, and a second click gives 409 |
| Restart during a download and a parse (local variant of TS-53) | PASS. Both matches are `available` again, the part file is gone, nothing starts by itself, and the parse is repeated |
| Sign-out during a download (local variant of TS-54) | PASS. No part file right after the answer, `steam.json` emptied, the queued match never started, demos kept |
| Failed download and retry | PASS for HTTP 500, a web page instead of a replay, and a dropped connection. 404 gives `expired` |
| Deleting a fetched demo (FR-20) | PASS. Its match becomes `skipped`, and a running download goes on |
| Speed of the app during a download | PASS. The slowest of 204 `GET /api/demos` calls took 58 ms |

## Pending checks for the user
Steps are in `dev-log.md`: T-12 for TS-46 and TS-47, T-15 for TS-48 and TS-49, T-17 for TS-51, TS-53 and TS-54.

| TS | What only the real check can show |
|---|---|
| TS-45 | Steam accepts the real codes. The page itself comes with T-18 |
| TS-46, TS-47 | A real QR approval, and the rejection of a second account |
| TS-48 | The check works with the real CS2 servers, and desktop Steam stays signed in. The logged `gameType` values are needed for the Premier and Competitive labels, which are empty now |
| TS-49 | Steam reports a running CS2 within 3 seconds |
| TS-51, TS-53, TS-54 | A real Valve replay unpacks and parses |

## Build & unit results
| Command | Result |
|---|---|
| `cd backend && npm test` | pass, 187/187, three times |
| `cd backend && npm run build` | pass |
| `npm ls protobufjs` | only 7.6.6, no `invalid` |
| `npm audit` | could not be repeated, the registry was not reachable. Last result in `dev-log.md` (T-16): 12 findings, 8 moderate and 4 high |
| `cd frontend`: build, `e2e:typecheck`, `e2e` | not repeated. Passed earlier today on the same frontend code: 24 tests pass, and the BUG-2 test fails as expected |

## Dependency question: `adm-zip` in `steam-user`
**No code path of this app reaches the unzip code of `adm-zip`.** The package (0.5.18) is loaded with `steam-user`, but never called.
- Its only use is `new AdmZip(data)` in `node_modules/steam-user/components/cdn_compression.js:119`. The file is loaded at line 3.
- Only `unzip()` in that file leads there, and only `getRawManifest()` (`components/cdn.js:263`) and `downloadChunk()` (`components/cdn.js:347`) call it. These download game files from Steam.
- Inside `steam-user`, only `getManifest()` (`cdn.js:198`) and the file download at `cdn.js:436` call those two. `globaloffensive` and our code call none of them.
- Our code uses only `logOn`, `gamesPlayed`, `logOff` and events of `steam-user` (`backend/src/steam/gc-session.ts`). Replays are unpacked with `unbzip2-stream`.

This holds for `steam-user` 5.3.0. Check it again after an upgrade, or if the app starts to download game files.

## Exploratory findings
**Files and URLs**
- Startup and sign-out delete only files named `valve-*.part` directly in `data/tmp`. Uploads, `valve-notes.txt`, `xvalve-1.part`, `valve-1.part.bak`, subfolders, and `.part` files in `data/` and `data/demos/` stay.
- The download URL can't be set through the API. Extra fields in the config or download request and in the query are ignored.

**Locked files during a download**
- `steam.json` locked: a new download and a sign-out answer 500 and change nothing. The running download goes on, and the match becomes `added` after the lock ends.
- `index.json` locked: the match becomes `added`, and the index is saved after the lock ends.
- `steam.json` locked at the start: the backend starts, and interrupted matches recover after the lock. BUG-12 is a gap in that second.

**Account changes**
- A switch during a check and a download leaves nothing of the old account, and the old Steam session logs off. Signing in again as the same account interrupts nothing.

**Secrets**
- The token, auth code, API key, QR URL and valid demo URLs appear in no log line, and only the QR URL appears in responses, for connect requests. A Steam error that contained the token, key and code was stored as `***`. Exceptions: BUG-9 and BUG-13.

**Regression**
- Sign-in, sign-out, switch, upload, delete and the re-queue of an interrupted parse work. A `ready` demo isn't parsed again on a start, and its death summary equals the TS-57 baseline.

**Test gaps (not bugs)**
- No unit test notices three changes: the limit of 200 share codes per check, the `webLogOn` replacement, and the 3-second default. The live log showed 3,000 to 3,010 ms for the last one. The other three uncaught faults don't change the results.

**Notes for T-20**
- Some stored errors are technical: "terminated" for a dropped connection, "fetch failed" for a refused one.
- If the server stops sending, the download fails after about 5 minutes with "terminated", and the queue waits that long. Sign-out is the only way to end it earlier.
- A download can also end as "terminated" at 99% if the server closes the connection long before the app has unpacked what it received. This happened only with a local server that sent 248 MB in under 2 seconds and closed the idle connection after about 5. It worked with a server that waits for the receiver, at all speeds tried. A retry is possible in both cases.

## Review of the deviations in `dev-log.md`
| Deviation | Assessment |
|---|---|
| T-13: cleanup also ends a `requestGame` that is still waiting | Fine. It keeps the first error |
| T-14: 200 share codes in one check count as a completed walk | Acceptable. The next check goes on from there, but the status doesn't say that more matches may exist |
| T-14: `newMatch()` shared with `saveConfig` | Fine |
| T-15: the error mapping sits in the handler of `startCheck()`, so errors in the walk are logged too | Fine, the text is redacted. BUG-11 is in this handler, but comes from the plan |
| T-15: the pending matches are read just before the session | Fine. A config save during a check answers 409 |
| T-16: none | |
| T-17: `error` is deleted when a match is queued again | Fine, and better than the plan: no old error stays on an expired match |
| T-17: `activeDownload` is set before `downloading` is saved | Fine. The first answer already shows both |
| T-17: the download route answers 201 | Fine. The design gives no code |
| Design changes after DQ-3 (no renewal) | The code matches: `renewRefreshTokens: false`, no `refreshToken` listener, and a check never writes a token |

**Personal data in the docs:** `dev-log.md` (T-13, baseline) and `plan.md` (T-13, step 0) contained a real SteamID64 of a player in the demo. It was replaced with a placeholder on 2026-12-21, before any commit.

## Definition of Done (parts that M3 touches)
| Item | Status | Note |
|---|---|---|
| "Done when" of T-13, T-14, T-16 | met | |
| "Done when" of T-15, T-17 | partly met | the lines that need real Steam or a real replay are pending, including `GAME_TYPE_MODES` |
| Backend tests and build pass | met | |
| A locked `steam.json` never stops the backend, leaves a match stuck or a sign-out half done | met | BUG-12 corrects itself when the download ends |
| No agent check wrote to the real `data/` | met | sizes and timestamps unchanged |
| `steam.json` is the only new persistent file, and part files are removed | met | on success, failure, sign-out and start |
| No secrets in responses or logs | met, except BUG-9 | BUG-9 is accepted. The rest of TS-55 needs real secrets |
| No check, session or download without a click, and no session outlives a check | met | |
| The app never renews the token, and an expired one leads to "Reconnect your Steam account" | met | |
| No `protobufjs` 6.x, and the audit result is in `dev-log.md` | met | |
| FR-27: running work stops on a switch | met | TS-66, TS-67, TS-68 |
| FR-18: failed downloads can be retried | **partly met** | BUG-10 (accepted, not fixed) |
| Valve page, Library line, README and CLAUDE.md | out of scope | M4 and M5 |

## M2 results
All M2 unit tests passed again. TS-37 with a stored token, codes and matches was repeated and passes. The other M2 API checks, including one cancelled QR login against real Steam, passed in the M2 run earlier today.

## Earlier milestones (M1, M1b, T-29)
| TS | Result | Source |
|---|---|---|
| TS-1 to TS-5, TS-8 to TS-11, TS-30, TS-58 to TS-60, TS-65 | PASS | repeated in this run |
| TS-31, TS-37 | PASS | repeated in this run (TS-31 only for the demo list, check and download routes) |
| TS-32 to TS-35, TS-38, TS-61 to TS-64 | PASS | earlier runs. This run repeated TS-38 |
| TS-39, TS-41 to TS-43, TS-69, TS-70, TS-76 | PASS | Playwright, earlier today |
| TS-40 | **PARTLY CONFIRMED BY THE USER** | Sign-in and staying signed in are confirmed. Cancelling on Steam's page is pending: sign out, click "Sign in through Steam", then cancel or go back. If Steam returns to the app, expect "Steam sign-in failed, try again" |
| TS-44 (M1 part) | **FAIL**, percentage only | BUG-2, accepted by the user |

The Definition of Done items of these milestones were met in earlier runs, except TS-40's cancel step and TS-44.

Known limit from an earlier run: if the backend is killed while `index.json` is still locked after a delete, the deleted demo is back as "Parse failed" after a restart.

## Open decisions for the user (not bugs)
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
| BUG-8 | Minor | Open (accepted) | The coach prompt route answers 500 when the player isn't in the match |
| BUG-9 | Minor | Open (accepted) | A malformed config request gets the unmasked match-history code back in the error |
| BUG-10 | Minor | Open (accepted) | An empty answer from the replay server is added as a broken demo instead of failing with a retry |
| BUG-11 | Minor | Open (accepted) | A check with a refused old token also removes a login that was approved during the check |
| BUG-12 | Minor | Open (accepted) | After a start with a locked steam.json, a new download can be shown as "available" while it runs |
| BUG-13 | Trivial | Open (accepted) | A malformed demo URL appears in the error of a failed download |

## Integrity
No changes outside `docs/steam-login-match-fetch/`. `git status`, the uncommitted code and the sizes and timestamps in `data/` match the start of the run. The build rewrote the gitignored `backend/dist/`.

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
