# Steam login and Valve match fetch — Dev log

Scope of this run: milestone M1 (T-1 to T-9). M2 to M5 wait for the user's go-ahead.

How the checks were run:
- Every server check used a throwaway copy of `data/` through `DATA_DIR`. The real `data/` folder was compared by checksum before and after: unchanged.
- Checks that need a signed-in state used a synthetic identity seeded into the throwaway `steam.json`. No real Steam sign-in was done. TS-40 is still open.
- "Headless smoke" means a scripted headless Chrome run against `npm run dev` + `npm start` with that data. It supports the manual-ui scenarios but does not replace the user's walkthrough.
- Baseline before any change: backend 12 tests pass, both builds pass.
- Baseline tag counts for `3a064b52e02dbaab` (for TS-57): untraded 8, isolated 2, crossfire 1, flashed 2, team_flashed 1, opening 4, early 1, late 0, moving 2, unused_util 0, eco_loss 1 (13 deaths). Same counts after M1.

## T-1: Shared types and DemoMeta source fields — DONE
Date: 2026-12-21
Changed: `backend/src/types.ts`, `frontend/src/app/types.ts`, `backend/src/demos/demos.service.ts`, `backend/test/helpers/temp-data-dir.ts` (new), `backend/test/demos.test.ts` (new)
Tests added: 5 `demos:` tests → TS-30
Verification:
- `node --test --test-name-pattern="demos:" ... test/demos.test.ts` → pass (5/5)
- `npm test` → pass (17/17); backend `npm run build` → first run failed (TS2322 in `mergeExtra`), fixed, then pass; frontend `npm run build` → pass
- `GET /api/demos` on a copy of the real data → byte-identical to the response before the change
Done when: TS-30 passes → met. Builds pass → met. Existing demo unchanged → met.
Deviations: none
Manual checks pending: none
Suggested commit: "Add Steam/Valve API types and demo source fields"

## T-2: Loopback binding and proxy pin — DONE
Date: 2026-12-21
Changed: `backend/src/main.ts`, `frontend/proxy.conf.json`
Tests added: none (TS-35 is an API scenario)
Verification:
- backend `npm run build` → pass
- `curl http://127.0.0.1:3100/api/demos` → JSON; the same call on both LAN IPs → `exit=7`
- `HOST=0.0.0.0` (on port 3198) → "HOST=0.0.0.0 is not a loopback address. The stored Steam token is reachable from the network."
- `curl http://localhost:4310/api/demos` through the dev proxy → JSON
Done when: all met.
Deviations: none
Manual checks pending: none
Suggested commit: "Bind the backend to 127.0.0.1 by default"

## T-3: SteamStore and secret redaction — DONE
Date: 2026-12-21
Changed: `backend/src/steam/steam-store.ts` (new), `backend/src/steam/redact.ts` (new), `backend/test/valve.test.ts` (new), `backend/test/steam.test.ts` (new)
Tests added: 1 `redact:` → TS-8; 1 `store:` → TS-11
Verification:
- `redact:` → pass (1/1); `store:` → pass (1/1); `npm run build` → pass
Done when: met, including "only `steam.json` is new in the temp `DATA_DIR`".
Deviations: none
Manual checks pending: none
Suggested commit: "Add the Steam state store and secret redaction"

## T-4: OpenID 2.0 module — DONE
Date: 2026-12-21
Changed: `backend/src/steam/openid.ts` (new), `backend/test/steam.test.ts`
Tests added: 11 `openid:` tests → TS-1, TS-2, TS-3 (a to i), plus one for duplicated params
Verification:
- `openid:` → pass (11/11)
Done when: met. `fetchFn` is called 0 times for every rejection except `is_valid:false` and fetch-throws.
Deviations: minor: each `openid.*` param is sent to Steam once, with the value that was checked. Forwarding a duplicated param as-is could let Steam validate a different value than the one we read.
Manual checks pending: none
Suggested commit: "Add Steam OpenID login URL and assertion checks"

## T-5: Display name lookup — DONE
Date: 2026-12-21
Changed: `backend/src/steam/steam-web-api.ts` (new), `backend/test/steam.test.ts`
Tests added: 3 `webapi:` tests → TS-5
Verification:
- `webapi:` → pass (3/3); `npm test` → pass (33/33); `npm run build` → pass
Done when: met.
Deviations: none
Manual checks pending: none
Suggested commit: "Look up the Steam display name"

## T-6: Auth service, controller and settings lockdown — DONE (manual pending)
Date: 2026-12-21
Changed: `backend/src/steam/auth.service.ts` (new), `backend/src/steam/auth.controller.ts` (new), `backend/src/settings/settings.service.ts`, `backend/src/app.module.ts`, `backend/test/steam.test.ts`
Tests added: 1 `nonce:` → TS-4
Verification:
- `nonce:` → pass (1/1); `npm test` → pass (34/34); `npm run build` → pass
- TS-32 → 302 to Steam with the expected `return_to` and `realm`
- TS-33 → all three forged or replayed returns are 302 to `/?signin=failed`, no `steam.json` written, still signed out. Extra: a well-formed forged assertion sent through the real `check_authentication` was also rejected.
- TS-34 (synthetic identity) → 400 with the expected message, settings unchanged
- TS-37, identity part (synthetic identity) → `{"ok":true}`, state cleared, `/api/demos` 401, demo and report kept
Done when: TS-4, TS-32, TS-33, TS-34 → met. A real sign-in writes the identity → not verified, needs the user (TS-40).
Deviations: minor: `appOrigin()` is an exported function in `auth.service.ts` instead of a method, so the T-7 guard shares the same default.
Manual checks pending: TS-40: sign in through Steam, check the topbar name, `data/steam.json` and `data/settings.json`, restart the backend and reload (still signed in), cancel once on the Steam page.
Suggested commit: "Add Steam sign-in endpoints and lock the player setting"

## T-7: Global auth guard with Host/Origin allowlist — DONE
Date: 2026-12-21
Changed: `backend/src/steam/auth.guard.ts` (new), `backend/src/app.module.ts`, `backend/test/steam.test.ts`
Tests added: 4 `guard:` tests → TS-9, TS-10
Verification:
- `guard:` → pass (4/4); `npm test` → pass (38/38); `npm run build` → pass
- TS-31 → demos, insights, settings, coach/status all 401 with "Sign in with Steam first"; auth/status 200. `valve/status` is 404, as the plan expects before T-11.
- TS-35 → 127.0.0.1 and localhost 200, LAN IP `exit=7`, foreign Host 403, foreign Origin POST 403
- Through the dev proxy: auth/status 200, demos 401, logout POST with Origin `http://localhost:4310` accepted
Done when: met.
Deviations: none
Manual checks pending: none
Suggested commit: "Require Steam sign-in on all API routes" (commit together with T-8)

## T-8: Frontend auth state, 401 interceptor and sign-in wall — DONE (manual pending)
Date: 2026-12-21
Changed: `frontend/src/app/api.service.ts`, `frontend/src/app/auth.interceptor.ts` (new), `frontend/src/app/app.config.ts`, `frontend/src/app/app.ts`
Tests added: none (the frontend has no test target)
Verification:
- `cd frontend && npm run build` → pass, no warnings
- Headless smoke, signed out: `/`, `/match/:id`, `/insights`, `/valve` show only the wall and call only `/api/auth/status`. `/?signin=failed` shows the error and the address becomes `/`.
- Headless smoke: logout from a terminal, then Insights → wall without a reload. Sign out → wall. Backend stopped → "Backend not reachable" and Retry recovers. No page exceptions.
Done when: wall and failure message → met (headless). "Playing as <name>" → met with a synthetic identity only; a real sign-in needs TS-40.
Deviations: minor: the Sign out button calls a small `signOut()` in `app.ts` that reloads the auth status if the logout request fails, instead of failing silently.
Manual checks pending: TS-39, TS-40, TS-41
Suggested commit: "Add the Steam sign-in wall"

## T-9: Match "View as", Insights and Library on the signed-in account — DONE (manual pending)
Date: 2026-12-21
Changed: `frontend/src/app/pages/match.ts`, `frontend/src/app/pages/insights.ts`, `frontend/src/app/pages/library.ts`, `frontend/src/app/api.service.ts`, `frontend/src/app/types.ts`
Tests added: none (the frontend has no test target)
Verification:
- `cd frontend && npm run build` → pass, no warnings
- Search for `settings\(\)|saveSettings|loadSettings|pickMe|forgetMe` in `frontend/src` → no matches
- TS-38 (synthetic identity) → 201, one item with id `3a064b52e02dbaab`, one demo file, `tmp` empty
- Headless smoke, account not in the demo: "You're not in this match" → pick → "Viewing as <name> · change" and a "Deaths" tab that loads; `change` returns to the list; reload drops the choice; `settings.json` unchanged. Insights shows the new empty text.
- Headless smoke, account in the demo: tabs show directly, one highlighted row, "My deaths" loads, Insights renders.
Done when: build and search → met. TS-42 → met in the headless smoke, including unchanged `settings.json`; the user's walkthrough is pending.
Deviations: none
Manual checks pending: TS-42, TS-43, TS-44 (upload part). Not covered by the smoke: the drop-zone upload in the browser and opening a demo while it is parsing.
Suggested commit: "Use the signed-in account everywhere and add View as"

## M1 exit check — PASS (manual checks pending)
Date: 2026-12-21
- `cd backend && npm test` → pass (38/38); `npm run build` → pass
- `cd frontend && npm run build` → pass, no warnings
- Unit TS-1 to TS-5, TS-8 to TS-11, TS-30 → pass
- API TS-31 to TS-35, TS-37, TS-38 → pass (signed-in ones with a synthetic identity)
- Manual TS-39 to TS-44 → pending for the user
- `MATCH_DATA_VERSION` unchanged, no dependency added.

Notes for later milestones (not changed here, no task covers them):
- Opening `/api/auth/steam/login` by URL while already signed in, and approving with another account, replaces the identity but keeps `gc`, `fetch` and `matches`. Harmless in M1 (they are always empty), but from T-12 on it would pair one account's token with another account's identity.
- While viewing as another player, the Overview still says "your team", "you died" and "Your team". T-9 doesn't mention these texts.

## BUG-1 fix: tiny .dem files crash the backend — PARTIAL (decision needed)
Date: 2026-12-21
Changed: `backend/src/parser/parse-demo.ts`, `backend/test/demos.test.ts`
Tests added: "BUG-1: demos under 16 bytes end as error, on upload and on restart" (failed before, passes after)
Verification:
- `npm test` → pass (39/39); `npm run build` → pass
- Live server with a throwaway `DATA_DIR` on port 3187: a stuck `index.json` recovers at startup, and tiny uploads end as `error`
- Parsing a real demo after the fix → not checked
Open: a crafted file of 16 bytes or more still aborts the process, also on restart. Options are in the bug file; parsing in a child process is recommended and needs `feature-architect`.
BUG-2 and BUG-3: accepted by the user for now, not fixed.
Suggested commit: "Reject demo files too small to have a header instead of crashing"

---

Scope of this run: milestone M1b (T-23 to T-28). M2 to M5 wait for the user's go-ahead. Live checks used a throwaway `DATA_DIR` on port 3187 with a synthetic identity. Baseline before any change: backend 39 tests pass, build passes.

## T-23: Parser child process and runner — DONE
Date: 2026-12-21
Changed: `backend/src/parser/parse-child.ts` (new), `backend/src/parser/parse-runner.ts` (new), `backend/test/demos.test.ts`, `backend/test/fixtures/parse-children/` (new: `abort`, `exit-0-silent`, `exit-3`, `invalid-message`, `no-rounds`, `hang`, `valid`)
Tests added: "runner: every way a parse can end" with 8 subtests → TS-58
Verification:
- `runner:` → pass (9/9 including subtests); `npm test` → pass (48/48); `npm run build` → pass
Done when: TS-58 passes → met. `backend/dist/parser/parse-child.js` exists after the build → met.
Deviations: none
Manual checks pending: none
Suggested commit: "Parse each demo in its own process"

## T-24: DemosService parses through the runner — DONE
Date: 2026-12-21
Changed: `backend/src/demos/demos.service.ts`, `backend/test/demos.test.ts`
Tests added: 6 `demos queue:` tests → TS-59 (a to f), 2 `BUG-1:` tests → TS-60, and "demos queue: a locked index.json is retried, and never stops the queue" for the deviation below
Verification:
- `demos queue:|BUG-1:` → first version: 1 failure (`EPERM` on the rename of `index.json.tmp`), `npm test` also failed 1 of 56. After the fix: pass (10/10)
- `npm test` → pass (57/57), 12 runs in a row; `npm run build` → pass
- Search for `parseDemo(` in `backend/src` → only `parse-demo.ts` and `parse-child.ts`
Done when: all met.
Deviations: minor: Windows sometimes refuses the rename in `writeJson` for a moment (`EPERM`), probably because antivirus or the indexer has the new file open. It failed 2 of 7 full test runs, and a failed save would have stopped the parse queue for good, against "never rejects". `DemosService` now retries its own writes (up to 10 tries, 10 ms apart, synchronous), and the queue catches a save that still fails.
Not changed, outside this task: `steam.json`, `settings.json` and the coach files use the same `writeJson` without a retry. Moving the retry into `backend/src/storage.ts` would cover them all.
Manual checks pending: none
Suggested commit: "Keep the backend alive when a demo crashes the parser"

## T-25: Live parser checks and time limit — DONE
Date: 2026-12-21
Changed: this log only
Tests added: none (TS-61 to TS-64 are live checks)
Verification:
- TS-61, under `npm run dev` and `node dist/main.js` → pass. 0 bytes, 10 bytes, text and crash file end as `error`, the real demo as `ready`, same PID, list 200. The crash demo stored as `parsing` ends as `error` after a restart, and the next restart shows no panic.
- TS-62 → pass. `parsed/3a064b52e02dbaab.json` is byte-identical to the stored one. Every `GET /api/demos` during the parse took under 5 ms. A delete while parsing removed both files. 5 rounds of upload and immediate delete, then an upload: no `EBUSY`/`EPERM`, ends as `ready`. Step 3's fallback isn't needed.
- TS-63 → pass, no parser process left in any case: (a) hard kill under dev, (b) hard kill under dist, (c) ts-node-dev restart, (d) Ctrl+C under dev and dist. (d) used a real console Ctrl+C event sent to a hidden console; the interrupted demo stayed `parsing`. The remaining demos were parsed to `ready` each time.
  - The first try at (d) proved nothing: the backend had inherited "ignore Ctrl+C" from the launching shell. It was repeated with that flag cleared.
- TS-64, 286,657,710 bytes under `npm run dev`: `parseMs` 2044, 1987, 2545. 10 times the slowest is about 25 s, so the limit stays at 5 minutes. Not measured: overtime demos and the first parse after a reboot.
- BUG-3 re-check: the API now answers with `parsing` during a parse (5 of 6 polls) and with `queued` for waiting demos, so its cause no longer reproduces at API level. Not checked in the real browser UI.
- `ls -laR --time-style=full-iso data` → same output as before the run
Done when: all met.
Deviations: none
Manual checks pending: none
Suggested commit: none (log only)

## T-26: Clear the old account on an account switch — DONE
Date: 2026-12-21
Changed: `backend/src/steam/auth.service.ts`, `backend/test/steam.test.ts`
Tests added: 4 `auth:` tests → TS-65 (a to d)
Verification:
- `auth:` → pass (4/4); `npm test` → pass (61/61); `npm run build` → pass
Done when: met.
Deviations: none
Manual checks pending: none (TS-75 needs M2 and a second Steam account)
Suggested commit: "Clear the previous account's data when another account signs in"

## T-27: "View as" wording: Overview and AI coach — DONE
Date: 2026-12-21
Changed: `frontend/src/app/pages/match.ts`, `frontend/src/app/components/coach-tab.ts`, `frontend/e2e/match.spec.ts`
Tests added: 3 `TS-69:` tests → TS-69
Verification:
- `npm run build` → pass, no warnings; `npm run e2e:typecheck` → pass; `npm run e2e` → pass (19/19, including TS-42)
Done when: met.
Deviations: none
Manual checks pending: none
Suggested commit: "Name the viewed player on Overview and AI coach"

## T-28: "View as" wording: Deaths tab and snapshot — DONE
Date: 2026-12-21
Changed: `frontend/src/app/types.ts`, `frontend/src/app/components/deaths-tab.ts`, `frontend/src/app/components/snapshot.ts`, `frontend/src/app/pages/match.ts`, `frontend/e2e/match.spec.ts`, `frontend/e2e/support/data.ts`
Tests added: 3 `TS-70:` tests → TS-70
Verification:
- `npm run build` → pass, no warnings; `npm run e2e:typecheck` → pass; `npm run e2e` → pass (22/22)
Done when: met.
Deviations: none
Manual checks pending: none
Suggested commit: "Name the viewed player on the Deaths tab"

## M1b exit check — PASS
Date: 2026-12-21
- `cd backend && npm test` → pass (61/61); `npm run build` → pass
- `cd frontend && npm run build`, `npm run e2e:typecheck`, `npm run e2e` → pass (22/22; the BUG-2 test is still `test.fail`)
- Unit TS-58 to TS-60 and TS-65, live TS-61 to TS-64, UI TS-69 and TS-70 → pass
- `git status` shows only files the tasks changed, and the files in `data/` keep their timestamps
- `MATCH_DATA_VERSION` unchanged, no dependency added

---

Bug fixes before M2 (BUG-4, BUG-5, BUG-6), approved by the user. `writeJson` now holds the retry that T-24 added to `DemosService`, so it covers every JSON file. Each bug also had its own cause. Shared verification for the three entries:
- `cd backend && npm test` → pass (73/73, 7 runs in a row); `npm run build` → pass
- Live, port 3187, throwaway `DATA_DIR`, real Windows locks, Steam and Claude faked: the repro steps of all three bugs → pass
- Frontend not changed, so its build and e2e suite were not run
- `ls -laR --time-style=full-iso data` → same output as before the live run
- `MATCH_DATA_VERSION` unchanged, no dependency added

## BUG-4 fix: sign-out or account switch can end half done — DONE
Date: 2026-12-21
Changed: `backend/src/storage.ts`, `backend/src/steam/steam-store.ts`, `backend/src/steam/auth.service.ts`, `backend/src/demos/demos.service.ts`, `backend/test/steam.test.ts`, `backend/test/helpers/lock-file.ts` (new)
Tests added: five `BUG-4:` tests (failed before, pass after)
Verification: see above; also 400 account switches without a pause → 0 failed
Note for T-12: `clearAccount(next)` passes the new identity to `store.clear(next)`, so a switch is one save. Keep the parameter when adding the QR and Valve calls.
Note for M2 and M3: `store.update()` now replaces the state object. Call `store.get()` again after an update instead of keeping the old reference.
Open: whether the page should show an error when sign-out fails (FR-7 doesn't say).
Suggested commit: "Make sign-out and account switch all or nothing when a file is locked"

## BUG-5 fix: a finished coach answer is lost without a message — DONE
Date: 2026-12-21
Changed: `backend/src/coach/coach.service.ts`, `backend/test/coach.test.ts` (new)
Tests added: four `BUG-5:` tests (failed before, pass after)
Verification: see above
Open: whether to do more than show an error when the lock lasts longer than about 100 ms (options in the bug file).
Suggested commit: "Save the coach answer before reporting it as done"

## BUG-6 fix: an upload can stay "Queued" — DONE
Date: 2026-12-21
Changed: `backend/src/demos/demos.service.ts`, `backend/test/demos.test.ts`
Tests added: three `BUG-6:` tests (failed before, pass after)
Verification: see above
Suggested commit: "Keep parsing demos while index.json is locked"

## BUG-7 fix: data is lost when a file can't be read at the start — DONE
Date: 2026-12-21
Changed: `backend/src/storage.ts`, `backend/src/demos/demos.service.ts`, `backend/src/steam/steam-store.ts`, `backend/src/settings/settings.service.ts`, `backend/src/coach/coach.service.ts`, `frontend/src/app/components/coach-tab/coach-tab.component.ts`, `backend/test/storage.test.ts` (new), `backend/test/demos.test.ts`, `backend/test/coach.test.ts`, `backend/test/helpers/lock-file.ts`, `frontend/e2e/match.spec.ts`
Tests added: seven `BUG-7:` backend tests and one `BUG-7:` Playwright test (failed before, pass after)
Verification:
- `cd backend && npm test` → pass (80/80, 3 runs in a row); `npm run build` → pass
- `cd frontend && npm run build`, `npm run e2e:typecheck`, `npm run e2e` → pass (23/23; the BUG-2 test is still `test.fail`)
- Live, port 3187, throwaway `DATA_DIR`, real exclusive locks → pass (cases in the bug file)
- `ls -laR --time-style=full-iso data` → same output as before the run
- `MATCH_DATA_VERSION` unchanged, no dependency added
Note for later tasks: `readJson` now throws `UnreadableFileError` for a locked or damaged file, and gives the default only for a missing one. Don't catch it and save a default. Pass `START_ATTEMPTS` for a file that is read once at the start.
Open: whether the backend should start anyway and show the problem in the app (options in the bug file).
Suggested commit: "Never treat an unreadable data file as empty"

## T-29: Message when sign-out fails — DONE
Date: 2026-12-21
Changed: `frontend/src/app/app.component.ts`, `frontend/src/app/app.component.html`, `frontend/e2e/auth.spec.ts`
Tests added: two `TS-76:` Playwright tests → TS-76 (a) and (b)
Verification:
- `cd frontend && npm run build` → pass (no warnings); `npm run e2e:typecheck` → pass
- `cd frontend && npm run e2e` → pass (25/25; the BUG-2 test is still `test.fail`)
- `npm run e2e -- -g "TS-76"` against the old component → (a) fails because the message is missing, as expected. (b) also holds for the old code, so it only guards against showing the message on the wall.
- `cd backend && npm test` → pass (80/80); `npm run build` → pass
- `ls -laR --time-style=full-iso data` → same output before and after the run
Done when: TS-76 passes → met. Earlier e2e tests pass → met. No new build warnings → met.
Deviations: minor: `signOut()` is now `async` with try/catch instead of a `.catch()` chain.
Manual checks pending: none
Suggested commit: "Show a message when sign-out fails"
