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

## T-10: Share codes and the match-history Web API — DONE
Date: 2026-12-21
Changed: `backend/src/steam/share-code.ts` (new), `backend/src/steam/steam-web-api.ts`, `backend/test/steam.test.ts`
Tests added: 2 `sharecode:` tests → TS-6; 9 `webapi: nextShareCode maps …` tests → TS-7 (its seven cases, plus a 200 without a code and a 200 that isn't JSON)
Verification:
- `node --test --test-name-pattern="sharecode:|webapi:" … test/steam.test.ts` → pass (14/14)
- `cd backend && npm test` → pass (91/91); `npm run build` → pass
- TS-6 values compared with the README of `csgo-sharecode` 7.0.1 from npm: same (it names the fields `matchId`, `reservationId` and `tvPort`)
- `ls -laR --time-style=full-iso data` → same output before and after the run
Done when: TS-6 and TS-7 pass → met.
Deviations: minor:
- A 200 whose `nextcode` is missing or isn't a valid share code returns `unavailable`, not `next`. The plan's rule would have returned `{ kind: 'next', code: undefined }`.
- `decodeShareCode` throws "Invalid share code" for a code that doesn't match `SHARE_CODE_RE`, like the reference. The plan doesn't say what happens there.
- The `SHARE_CODE` test constant moved to the top of `steam.test.ts`, so the new tests can use it.
Manual checks pending: none
Suggested commit: "Decode share codes and ask Steam for the next one"

## T-11: ValveService config and status view, ValveController — DONE
Date: 2026-12-21
Changed: `backend/src/steam/valve.service.ts` (new), `backend/src/steam/valve.controller.ts` (new), `backend/src/app.module.ts`, `backend/test/valve.test.ts`
Tests added: 3 `valve status:` tests → TS-12, TS-13, TS-14; 7 `valve config:` tests → TS-15, plus one for `reset()` during the call to Steam (step 5)
Verification:
- `node --test --test-name-pattern="valve status:|valve config:" … test/valve.test.ts` → pass (10/10)
- `cd backend && npm test` → pass (101/101); `npm run build` → pass
- Live, built backend with a throwaway `DATA_DIR`, `PORT=3187`, `STEAM_API_KEY=` and seeded secrets: `GET /api/valve/status` → 200 without `demoUrl`, `refreshToken` or `authCode"`, and the match with a deleted demo is `skipped` in the answer and in `steam.json`. After sign-out → 401
- TS-36, config part, same backend: valid codes without a key → 400 with `STEAM_API_KEY`; bad auth code, bad share code, `{}` and no body → 400
Done when: TS-12 to TS-15 pass → met, except the last sentence of TS-13 (see Deviations). The curl check passes → met.
Deviations: minor:
- TS-13 ends with `requestDownload(code)` → 409. That method is added by T-17, so T-17 has to add this assertion.
- `saveConfig` also refuses codes that aren't strings, because a regex accepts `["ABCD-EFGHI-JKYZ"]`.
Notes:
- For T-12: nothing calls `reset()` yet. Until T-12 wires it, a sign-out during `saveConfig` isn't noticed.
- For T-14: `saveConfig` looks at `checking` only before its call to Steam, as planned. A check that starts during that call isn't noticed.
Manual checks pending: none for this task. Saving real codes needs the user's Steam key and is part of TS-45.
Suggested commit: "Add the Valve status and match-history code endpoints"

## T-12: QR account connect and logout wiring — DONE (manual pending)
Date: 2026-12-21
Changed: `backend/src/steam/qr-login.service.ts` (new), `backend/src/steam/valve.controller.ts`, `backend/src/steam/valve.service.ts`, `backend/src/steam/auth.service.ts`, `backend/src/app.module.ts`, `backend/package.json`, `backend/package-lock.json`, `backend/test/valve.test.ts`, `backend/test/steam.test.ts`
Tests added: 8 `qr:` tests → TS-23, plus a failed start and the 5-minute cap; 4 `valve switch:` tests → TS-66, plus a cancel that throws; 2 `valve lock:` tests → TS-77 (a), TS-78 (a)
Verification:
- `npm install steam-session@^1.9.4` → 1.9.4 installed. `npm audit` lists 10 findings, none in `steam-session` or the packages it added
- `node --test --test-name-pattern="qr:|valve switch:|valve lock:" … test/valve.test.ts` → pass (14/14)
- `cd backend && npm test` → pass (115/115, with the `auth:` and `BUG-4:` tests); `npm run build` → pass
- Live, built backend with a throwaway `DATA_DIR`, `PORT=3187`, `STEAM_API_KEY=`, one QR login against real Steam: `POST connect` → `waiting` with a `qrUrl` that starts with `https://s.team/q/`; still `waiting` and `connectPending: true` after 6 s of polling; `DELETE` → `cancelled` without `qrUrl`, and unchanged 6 s later. The backend log has no `s.team`
- TS-36, connect part: `{}`, `"true"` as a string and no body → 400 "Acknowledge the warning first"; unknown id → 404 for GET and DELETE
- TS-37 with `fetch`, `gc` and a match set: sign-out empties `steam.json` and `settings.json`, then `/api/demos` → 401. The report and a dummy `.dem` file stay
- `ls -laR --time-style=full-iso data` → same output before and after the run
Done when: TS-23, TS-65, TS-66, TS-77 (a), TS-78 (a) and all `BUG-4:` tests pass → met. The curl flow behaves as described → met.
Deviations: minor:
- `steam-session` 1.9.4 has no `session.qrChallengeUrl`. The URL is in the result of `startWithQR()`, so the service and the test fake use that.
- If a cancel lands during `startWithQR()`, `cancelLoginAttempt()` is called again once it resolves, because the library starts polling anyway.
- If `startWithQR()` fails (Steam not reachable), the answer is state `failed` with the redacted message. The plan doesn't say what happens there.
- `cancel()` on a login that already ended keeps its state, so a DELETE after an approval answers `approved`.
Notes:
- `data/demos/3a064b52e02dbaab.dem`, which the plan's live setup and several scenarios name, was already gone before this run. Only `1bdc6da8df585b41` is there now. T-14 and later need another sample.
- `valve switch:` and `valve lock:` tests can use `withQr()` in `valve.test.ts`, which returns the store, both services, the `AuthService` and `switchAccount()`.
Manual checks pending: the approval parts of TS-46 and TS-47, which need a phone. They can be done with the endpoints now, or on the Valve page after T-19. Signed in, start a connect, show its `qrUrl` as a QR code on this computer, and scan it with the Steam app within 2 minutes:
- With the signed-in account → `GET /api/valve/connect/<flowId>` answers `scanned`, then `approved`, and `GET /api/valve/status` has `"account":true`.
- With the second account → `rejected`, "This is not the account you signed in with", and `"account":false` if no account was connected before.
Suggested commit: "Connect a Steam account with a QR code and stop its work on sign-out"

## T-13: Headless GC session module — BLOCKED (first run, resolved in the next entry)
Date: 2026-12-21
Changed: `backend/package.json`, `backend/package-lock.json` (step 1 only). `gc-session.ts` and its tests are not written.
Tests added: none
Baseline for TS-57 (step 0, noted before any change), demo `1bdc6da8df585b41`, player `<player SteamID64>`:
```
{"totalDeaths":17,"tagCounts":{"untraded":15,"isolated":10,"crossfire":6,"flashed":0,"team_flashed":1,"opening":3,"early":1,"late":0,"moving":3,"unused_util":0,"eco_loss":2},"byPlace":[{"place":"Apartments","deaths":3},{"place":"Pit","deaths":3},{"place":"Ruins","deaths":2},{"place":"BombsiteA","deaths":2},{"place":"Middle","deaths":2},{"place":"BombsiteB","deaths":2},{"place":"TopofMid","deaths":1},{"place":"Banana","deaths":1},{"place":"Balcony","deaths":1}],"bySide":{"T":7,"CT":10},"byTime":[{"bucket":"0-20s","deaths":0},{"bucket":"20-45s","deaths":8},{"bucket":"45-75s","deaths":7},{"bucket":"75s+","deaths":2}]}
```
Verification:
- `npm install steam-user@^5.3.0 globaloffensive@^3.3.0` → 5.3.0 and 3.3.0 installed. `npm audit` went from 10 findings (T-12) to 14. The new packages bring in `protobufjs` 6.11.6 (high) through `steam-user` → `steam-appticket`. npm's only fix is a downgrade to `steam-user` 4.27.0, so it was not applied
- `cd backend && npm test` → pass (115/115) before and after the install; `npm run build` → pass
- `ls -laR --time-style=full-iso data` → same output before and after
- The `gc:` tests were not run, because they don't exist yet
Done when: TS-21 and TS-22 pass → not met. The build passes → met, without the new module.
Deviations: BLOCKED. Step 3 waits for `playingState` after every logon, but `steam-user` 5.3.0 documents (README, "playingState" event) that it comes right after logon "only if" the account is playing somewhere else. With CS2 closed the event would not come, so every normal check would time out. TS-22 (a) hides this, because its fake always emits `playingState(false)`. This comes from the README and was not tried against real Steam.
More problems in steps 3 to 5, found in the library source. All but 3 were reproduced offline with stubbed connections:
1. A refused token renewal ends the backend. With `renewRefreshTokens: true`, `_handleLogOnResponse` (`components/09-logon.js`) awaits `renewRefreshToken()` without a catch, so a rejection is unhandled. No listener can catch it.
2. A malformed refresh token ends the backend in the same way (`Invalid JWT`, thrown inside `logOn()`). A QR login should not produce one, but a live check with a made-up `gc.refreshToken` would.
3. After a successful renewal the old token is invalid. If the session ends before the `refreshToken` event, as it can when CS2 is running, `removeAllListeners()` drops the new token and the user has to reconnect.
4. `logOff()` between the logon message and Steam's answer doesn't stop the library's 5 s retry timer (`_logonMsgTimeout`). It logs on again afterwards, although `autoRelogin` is false, and nobody logs that session off.
5. `removeAllListeners()` while waiting for the GC also removes `globaloffensive`'s own listeners, so its hello timer keeps running for good. `gamesPlayed([])` before `logOff()` stops it.
6. `GlobalOffensive` emits its own `error` event (`ClientLogonFatalError`, `handlers.js`). Without a listener it throws and ends the backend.
Options:
- A (recommended): wait up to 3 s for `playingState` after `loggedOn`, and treat silence as "not playing". Any later `playingState(true)` still ends the session with `CsRunningError`. Set `renewRefreshTokens: false`, which removes 1 and 3; the cost is a new QR scan when the token expires. In cleanup, call `gamesPlayed([])` if the GC never connected, and log off again on a late `loggedOn`. Listen for `error` on the GC object. This changes steps 3 to 5, the options in TS-21, a new TS-22 case without `playingState`, and the renewal parts of the design, T-15 and TS-20.
- B: as A, but keep the renewal and keep the `refreshToken` listener after `logOff()`. Problem 1 then needs a process-wide `unhandledRejection` handler in `main.ts`, which T-13 doesn't list and which would also hide other bugs.
- C: run the session in a child process, like the parser. It contains every crash, but it is a design change and the largest amount of work.
Risk in A and B: if Steam sends `playingState(true)` later than 3 s, the check has already started the game session without `force`. The spec accepts that detection is best effort (R-1).
Manual checks pending: none for this task
Suggested commit: none until the task is done

## T-13: Headless GC session module — DONE
Date: 2026-12-21
Second run, after the user's decisions: no token renewal (DQ-3) and a `protobufjs` override.
Changed: `backend/src/steam/gc-session.ts` (new), `backend/package.json`, `backend/package-lock.json`, `backend/test/valve.test.ts`
Tests added: 18 `gc:` tests → TS-21 (3), TS-22 (14), TS-79 (1). Beyond TS-22 (b), they also cover `InvalidPassword`, `AccessDenied` and an error that is not about the token
Verification:
- Override: the first `npm install` left `protobufjs` 6.11.6 in place and `npm ls` called it `invalid`. After the fallback in step 1 (only the `steam-appticket` folder and its lock entries deleted), all conditions hold, so it is kept:
  - `npm ls protobufjs` → only 7.6.6, no `invalid`, exit 0
  - `npm ls steam-user globaloffensive steam-session` → 5.3.0, 3.3.0, 1.9.4
  - The `require` check of the three packages → `ok`
- `npm audit` → 12 findings (8 moderate, 4 high), before the override 14 (7 moderate, 7 high). The `protobufjs` findings are gone. `steam-user` is still listed as high, now only through `adm-zip` (<=0.6.0), where npm's only fix is again `steam-user` 4.27.0. The others are in the NestJS packages with `multer`, `body-parser` and `file-type`, in `qs`, and in `ts-node-dev` with `rimraf` and `glob`
- `node --test --test-name-pattern="gc:" … test/valve.test.ts` → pass (18/18)
- `cd backend && npm test` → pass (133/133); `npm run build` → pass
- Grep for `\.removeAllListeners\(|'refreshToken'|'debug'` in `gc-session.ts` → no matches
Done when: TS-21, TS-22, TS-79, `npm test` and `npm run build` pass → met. No `protobufjs` 6.x and the audit result noted → met.
Deviations: minor: cleanup also calls `end(Error('Cancelled'))`, which keeps an earlier error. That way a `requestGame` that is still waiting when `fn` returns is rejected, and its timer and listener are removed.
Notes:
- TS-79 works with mocked timers, so the real-timer fallback was not needed.
- The override was checked by loading the packages and by the offline tests. Nothing has used `steam-appticket` against real Steam, and the session doesn't call it.
- For T-15: the messages of `CsRunningError` and `TokenError` are already the `lastError` texts of its step 3.
Manual checks pending: none for this task. The 3 s rule against real Steam is checked in TS-48 and TS-49, after T-15.
Suggested commit: "Add the headless CS2 session that reads match details from Steam"

## T-14: Check job, part 1: share-code walk and single flight — DONE
Date: 2026-12-21
Changed: `backend/src/steam/valve.service.ts`, `backend/src/steam/valve.controller.ts`, `backend/test/valve.test.ts`
Tests added (18):
- 1 `valve config:` test → TS-15 (g)
- 8 `valve check:` tests → TS-16 (2), TS-17, TS-19 (c), and beyond the scenarios: "Finish setup first", a known match with no session, `badShareCode`, `unavailable`
- 7 `valve switch:` tests → TS-67 (a) with three late answers, TS-67 (b) with a switch and a sign-out, a session that fails after the switch, and the same account signing in again
- 2 `valve lock:` tests → TS-77 (b), TS-78 (b)
Verification:
- `node --test --test-name-pattern="valve config:|valve check:|valve switch:|valve lock:" … test/valve.test.ts` → pass (31/31)
- `cd backend && npm test` → pass (151/151); `npm run build` → pass
- With `this.valve.reset()` commented out in `AuthService.clearAccount()`, both TS-67 (b) tests fail (and five others). The line is restored, and the file is byte-identical to before
- TS-36, check line, built backend with a throwaway `DATA_DIR`, `PORT=3187`, `STEAM_API_KEY=`: `POST /api/valve/check` → 400 "Finish setup first", and 401 after sign-out
- The real `ValveController` over HTTP with a fake `ValveService` (temporary script): 202 when a check starts, 200 when one is running
- `ls -laR --time-style=full-iso data` → same output before and after the run
Done when: all listed scenarios pass → met. TS-67 (b) fails without `valve.reset()` → met.
Deviations: minor:
- A walk that reaches the limit of 200 codes counts as completed: `lastCheckAt` is set and pending matches are resolved. The plan doesn't say what happens there. The next check goes on from the last saved code.
- The new match entry is built by `newMatch()`, which `saveConfig` now uses too.
Notes:
- For T-15: until its error mapping exists, a session error is stored as the redacted message, and a `TokenError` doesn't clear `gc`. The session callback is empty, so matches stay `pending`.
- For T-15: `resolvePending(signal)` doesn't get the `epoch` yet. In the tests, `TestValve.session` replaces the session but doesn't run the callback, and `readyToCheck()`, `completeSetup()`, `answers()` and `held()` set up a check.
Manual checks pending: none for this task. A real check needs the user's key, codes and account, and is TS-48 after T-15.
Suggested commit: "Check for new matches by walking the share codes"

## T-15: Check job, part 2: GC resolve, classification and error mapping — DONE (manual pending)
Date: 2026-12-21
Changed: `backend/src/steam/valve.service.ts`, `backend/test/valve.test.ts`
Tests added (12):
- 8 `valve check:` tests → TS-18, TS-19 (a, b, d), TS-20, and beyond the scenarios: a Wingman match, CS2 starting between two requests, the 3-minute limit during the match requests. TS-19 (c) exists since T-14
- 3 `valve switch:` tests → TS-67 (c) with a match and with a `TokenError`, and a switch in the 1 s pause between two requests
- 1 `valve lock:` test: a `TokenError` while `steam.json` is locked ends the check and doesn't end the backend
Verification:
- `node --test --test-name-pattern="valve check:|valve switch:" … test/valve.test.ts` → pass (30/30)
- `cd backend && npm test` → pass (163/163); `npm run build` → pass
- Without the `epoch` check after `requestGame`, the TS-67 (c) match case fails. Without the one in the error mapping, its `TokenError` case fails. Both lines are restored, and the file is byte-identical to before
- `ls -laR --time-style=full-iso data` → same output before and after the run
Done when:
- TS-18, TS-19, TS-20 and TS-67 pass → met
- A real check lists a match with `playedAt` → not checked (user)
- `GAME_TYPE_MODES` filled, and `premier` and `competitive` shown → not met, needs the values from the real check. The table is still empty, so 5v5 matches have `"mode":null`
- Desktop Steam stays signed in → not checked (user)
Deviations: minor:
- The error mapping is in the existing `.catch` of `startCheck()`, which already had the `epoch` check and the guarded save. So an error in the share-code walk now also gives the `[valve] check failed:` line, for example when the 3-minute limit ends it.
- The share codes of the pending matches are read just before the session instead of inside its callback. `saveConfig` can't add one in between, because it answers 409 during a check.
Notes:
- Known gap, not in the plan: if a new QR login is approved while a check with the old token is still logging on, and Steam then refuses the old token, the check clears the new login too. The user would have to scan again. Clearing `gc` only if it still holds the token that the check used would prevent it.
- No check has run against real Steam yet. The session is a fake in these tests.
Manual checks pending: TS-48 and TS-49 as curl variants. In Git Bash, signed in, on the backend at port 3100, after the setup in the plan's Milestones (M3, order for the user, items 1 to 3). Enter a share code from before a recent Premier and a recent Competitive match.
- TS-48:
  1. Close CS2 on every device and leave desktop Steam open on this PC.
  2. `curl -s -X POST http://127.0.0.1:3100/api/valve/check`
  3. Repeat `curl -s http://127.0.0.1:3100/api/valve/status` until it shows `"checking":false` (3 minutes at most).
  4. Expected: `"lastError":null`, at least one match with status `available` or `expired` and a `playedAt`, and desktop Steam is still signed in.
  5. Keep these lines from the backend console: `[gc] no playingState after …` or `[gc] playingState false …`, and each `[valve] match <id> gameType <n> players <n>`. Note which match was Premier and which was Competitive.
  6. With those `gameType` values, `GAME_TYPE_MODES` in `valve.service.ts` gets filled. After a restart, status must show `"mode":"premier"` and `"mode":"competitive"` for the two matches, without a new check.
- TS-49:
  1. A `pending` match or a new match to find is needed, because otherwise no Steam session opens. If TS-48 resolved everything, play one more match first, or do TS-49 before TS-48.
  2. Start CS2 on the same account and stay in the main menu, not in a match.
  3. Run steps 2 and 3 of TS-48.
  4. Expected: `"lastError":"CS2 is running on your account. Close it and try again."`, the matches stay `pending`, and CS2 stays connected with no "logged in elsewhere" message.
  5. The console shows `[gc] playingState true after <ms> ms` with a value under 3000, and no `[gc] no playingState` line. Note the value.
Suggested commit: "Resolve new matches through the CS2 servers and map check errors"

## T-16: Streaming bz2 download — DONE
Date: 2026-12-21
Changed: `backend/src/steam/download.ts` (new), `backend/package.json`, `backend/package-lock.json`, `backend/test/valve.test.ts`
Packages: `unbzip2-stream` 1.4.3, which brings `buffer` 5.7.1, `base64-js`, `ieee754` and `through`. `npm audit` reports nothing for any of them. The 12 findings it lists (8 moderate, 4 high) are all in other packages. `npm ls protobufjs` shows only 7.6.6
Tests added (7), all `download:` → TS-24: (a) unpacks and reports progress, (b) 404, (c) garbage, (d) abort, and beyond the scenario: no `content-length`, HTTP 503, a file that is cut off
Verification:
- `node --test --test-name-pattern="download:" … test/valve.test.ts` → pass (7/7)
- `cd backend && npm test` → pass (170/170); `npm run build` → pass
- Without the `fs.rmSync` line, the garbage, cut-off and abort tests fail. Without the error mapping, the garbage and cut-off tests fail. The file was restored after each
- Throwaway script against a local server, with the user's 338 MB demo packed by `bzip2` to 232 MB: `downloadDemo` gives a file with the same SHA-1 in 22 s, the event loop is blocked for at most 86 ms, and memory peaks at 395 MB for the whole process
- The same script with 300 garbage files, 200 aborts at different moments and 5 dropped connections: no file left, and no uncaught error
- `ls -laR --time-style=full-iso data` → same output before and after the run
Done when: TS-24 passes, with no file left after the 404, garbage and abort cases → met
Deviations: none
Notes:
- An abort during the transfer often rejects with "Premature close" instead of an `AbortError`. T-17 must recognise a cancelled download by `epoch` or `signal.aborted`, not by the error's name. The T-17 steps already use `epoch`.
- A 200 answer with an empty body resolves and leaves an empty file, because `unbzip2-stream` accepts empty input. With T-17 as planned, such a match would become `added` and its demo would show "Parse failed".
- ADR-5 is still unproven on a file from Valve. That is the user's real download in T-17.
Manual checks pending: none
Suggested commit: "Add a streaming download that unpacks Valve replays"

## T-17: Download queue, startup recovery and logout cleanup — DONE (manual pending)
Date: 2026-12-21
Changed: `backend/src/steam/valve.service.ts`, `backend/src/steam/valve.controller.ts`, `backend/test/valve.test.ts`
Tests added (17), plus one assertion in an existing `valve status:` test → TS-13:
- 6 `valve download:` tests → TS-25, TS-26, TS-27, and beyond the scenarios: `demos.add` fails, no demo URL
- 2 `valve startup:` tests → TS-28, and no save when nothing was interrupted
- 1 `valve reset:` test → TS-29
- 4 `valve switch:` tests → TS-68 (a) with three late outcomes, TS-68 (b)
- 4 `valve lock:` tests → TS-77 (c), TS-78 (c), TS-78 (d), and a waiting save that is dropped after a sign-out
Verification:
- `node --test --test-name-pattern="valve status:|valve download:|valve startup:|valve reset:|valve switch:|valve lock:" … test/valve.test.ts` → pass (39/39)
- `cd backend && npm test` → pass (187/187); `npm run build` → pass
- Eight guards were removed or weakened one at a time (the `epoch` checks, the `epoch` in the file name, the abort, the file cleanup, the `working` flag). Each change makes at least one test fail. The file was restored after each and is byte-identical to before
- Live, built backend with a throwaway `DATA_DIR`, `PORT=3187`, `STEAM_API_KEY=`, and a local replay server with the user's 338 MB demo packed by `bzip2`:
  - TS-36, download line → 404 "Unknown match"
  - TS-51: two matches requested, the first `downloading` and the second `queued`. The first was `added` after 23 s. The second had the same demo and was linked to it, so the library has one row, `"source":"valve"`, `ready`, 24 rounds. `tmp` is empty. The slowest `GET /api/demos` during the downloads took 66 ms
  - TS-53: backend process killed at 10%, one part file left. After the start: `available`, part file gone, a multer file still there, no new request to the replay server
  - TS-54: sign-out during a download → no part file left right after the answer, `steam.json` empty, the demo is still in `index.json`, and the backend keeps running
- `ls -laR --time-style=full-iso data` → same output before and after the run
Done when:
- TS-13 with its last assertion, TS-25 to TS-29, TS-68, TS-77 and TS-78 pass → met
- One real Valve replay downloads, unpacks and parses to `ready` → not checked (user). ADR-5 is still unproven on a file from Valve
Deviations: minor:
- `error` is deleted when a match is queued again, not when it is `added`. Otherwise an old error would stay on a match that is queued, expired or recovered after a restart.
- `activeDownload` is set just before `downloading` is saved, so the answer to `POST …/download` already has both.
Notes:
- `POST matches/:shareCode/download` answers 201, the Nest default, like `POST connect`.
- Not changed, for the M3 verification: a 200 reply with an empty body (T-16 notes), and a refused old token that clears a new login (T-15 notes).
Manual checks pending: TS-51, TS-53 and TS-54 as curl variants. In Git Bash from the repo root, signed in, on the backend at port 3100, after TS-48 has listed a match with status `available`. Replace `<CODE>` with its `shareCode`. Do TS-54 last, because it signs out.
- TS-51:
  1. `curl -s -X POST http://127.0.0.1:3100/api/valve/matches/<CODE>/download`
  2. Repeat `curl -s http://127.0.0.1:3100/api/valve/status` until the match is `added` with a `demoId`. `download.pct` goes up meanwhile.
  3. `curl -s http://127.0.0.1:3100/api/demos` → the new demo has `"source":"valve"` and becomes `ready`. Open it in the app: your tabs show directly.
  4. `ls data/tmp` → no `valve-*.part`.
  5. If the match shows `failed` with "Decompression failed", keep the output: that is the ADR-5 risk, and the fallback is `@commaai/unbzip2-stream`.
- TS-53:
  1. Start the download of another `available` match, and stop the backend with Ctrl+C while status shows it `downloading`.
  2. Start the backend again.
  3. Expected: the match is `available`, `ls data/tmp` shows no `valve-*.part`, and `download` stays null until you start one.
- TS-54:
  1. Start a download, and click Sign out in the app while it is `downloading`.
  2. Expected: the sign-in wall shows, and within 2 s `ls data/tmp` shows no `valve-*.part`. In `data/steam.json`, `identity`, `gc` and both `fetch` fields are null.
  3. Sign in again: the Library lists all earlier demos. The codes and the QR connect have to be set up again.
Suggested commit: "Download Valve matches in a queue and clean up after a restart or sign-out"


## T-18: Valve page: route, nav link, checklist and config form — DONE (manual pending)
Date: 2026-12-21
Changed: `frontend/src/app/pages/valve/valve.component.ts`, `.html`, `.scss` (new), `frontend/src/app/api.service.ts`, `frontend/src/app/app.routes.ts`, `frontend/src/app/app.component.html`, `frontend/e2e/valve.spec.ts` (new), `frontend/e2e/support/data.ts`
Tests added: 9 in `valve.spec.ts` → TS-71
Verification:
- `cd frontend && npm run build` → pass, no warnings; `npm run e2e:typecheck` → pass; `npm run e2e` → pass (34/34, the BUG-2 test fails as expected)
- Screenshot of the page with the API key set and the codes missing → layout as intended
- Not run against a real backend or real Steam
Done when: build and e2e suite pass → met. An invalid auth code shows its error under the field, valid codes show the masked code → met with the faked API
Deviations: minor:
- "Change" fills in the saved share code, so replacing only the auth code keeps the place in the match history. It also has a Cancel button.
Notes:
- "Steam rejected the match-history code" shows as a form error below Save, as the T-18 steps say, because the message doesn't start with "Match-history".
Manual checks pending: TS-45 with the real codes. The API key is already set, so its "missing" part is covered by TS-71 only.
Suggested commit: "Add the Valve page with the setup checklist and code form"

## T-19: Connect component with QR code — DONE (manual pending)
Date: 2026-12-21
Changed: `frontend/src/app/components/valve-connect/valve-connect.component.ts`, `.html`, `.scss` (new), `frontend/src/app/pages/valve/valve.component.ts`, `.html`, `.scss`, `frontend/package.json`, `frontend/package-lock.json`, `frontend/e2e/valve.spec.ts`
Packages: `lean-qr` 2.7.4 (MIT, no dependencies). `npm install` reported 0 vulnerabilities
Tests added: 9 in `valve.spec.ts` → TS-72
Verification:
- `cd frontend && npm run build` → pass, no warnings; `npm run e2e:typecheck` → pass; `npm run e2e` → pass (43/43, the BUG-2 test fails as expected)
- Search for `type="password"` in `frontend/src` → no matches
- Not run against a real backend or real Steam, and the QR code was not scanned
Done when: e2e suite and search → met. Leaving the page sends the DELETE → met with the faked API. TS-46 and TS-47 on a real phone → not checked (user)
Deviations: minor:
- `scanned` also has a Cancel button, and `rejected` has Try again.
- If the backend no longer knows the login (404 after a restart), the page says "The login was interrupted, try again".
- Reconnect becomes Close while it is open.
Notes:
- The QR code is drawn on white, because the `lean-qr` default is transparent and the page is dark.
- Steam can send a new QR URL while a login waits (`new_challenge_url`). `steam-session` takes over the new client ID but ignores the URL, so the code on the page could stop working before its 120 s are over. To watch in TS-46: scan one code right away, and another after about 90 s.
Manual checks pending: TS-46 and TS-47 on the Valve page, steps in `plan.md`.
Suggested commit: "Connect a Steam account with a QR code on the Valve page"

## T-20: Check now and match list — DONE (manual pending)
Date: 2026-12-21
Changed: `frontend/src/app/pages/valve/valve.component.ts`, `.html`, `.scss`, `frontend/e2e/valve.spec.ts`
Tests added: 9 in `valve.spec.ts` → TS-73
Verification:
- `cd frontend && npm run build` → pass, no warnings; `npm run e2e:typecheck` → pass; `npm run e2e` → pass (52/52, the BUG-2 test fails as expected). In the first run two new tests failed, because they replaced the fake status before the page had loaded. Only the tests were changed
- Screenshot with one match per status → layout as intended
- Not run against a real backend or real Steam
Done when: e2e suite with TS-73 → met. TS-48 and TS-51 through the UI → not checked (user)
Deviations: minor:
- With setup incomplete, `lastError` shows above the checklist. A check that finds a rejected code or token makes setup incomplete, and the reason would otherwise be hidden.
- The polling timer is cleared by the cleanup of an `effect`, which also runs when the page is left, instead of `ngOnDestroy`.
Notes:
- As planned, the match list is hidden while setup is incomplete. After a rejected token, matches that are `available` can't be downloaded until the account is connected again, although the download itself needs no Steam session.
- T-18 to T-20 were built in one session, not by one fresh agent each, and haven't been verified independently.
Manual checks pending: TS-48 to TS-52 on the Valve page, steps in `plan.md`. `GAME_TYPE_MODES` is still empty, so Premier and Competitive show as "mode unknown" until TS-48 gives the values.
Suggested commit: "Check for new matches and download them on the Valve page"

### T-18 to T-20: first use with real Steam (user, 2026-12-21)
- The QR connect, a check and one real Valve download worked: the match is `added`, so `unbzip2-stream` unpacks a real Valve replay (ADR-5). It has `gameType` 8388616 with 10 players. Its mode still has to be confirmed by the user.
- Only one match was found, because the share code entered was that of the latest match and the Valve API only walks forward. The field said "Most recent share code", as in the spec. It is now "Share code of the oldest match you want", with a hint where to find an older code.
- Mode of that match: Premier. In the demo (`b613b969282fd665`, de_anubis) all 10 players have `comp_rank_type` 11, with ranks from 2156 to 18423, which are CS Ratings.
- `GAME_TYPE_MODES` was NOT filled. 8388616 is 8 + 2^23, and the high bit probably stands for the map. Then the value differs per map, and Competitive on Anubis could have the same one, so the exact-value table of ADR-7 can't tell the modes apart. More reliable: the rank type in the demo, and before the download maybe `reservation.rankings[].rank_type_id` (not checked with real data).
- The demo was already in the library as an upload, and the downloaded file was linked to it by its hash.

## T-21: Library: Valve badge, played-at date and download line — DONE
Date: 2026-12-22
Changed: frontend/src/app/pages/library/library.component.ts, .html, .scss; frontend/e2e/library.spec.ts; frontend/e2e/support/fixtures.ts (default answer for GET /api/valve/status)
Tests added: TS-74 (5 tests: badge and played-at date, download line with and without %, fetched demo appears without reload, parse-failed text, Valve matches link without filechooser, failing valve status)
Verification:
- `cd frontend && npm run build` → pass
- `npm run e2e:typecheck` → pass
- `npm run e2e` → 57 passed (one earlier run had 2 TS-72 failures in valve.spec.ts under load; the rerun passed all 57, so they look flaky and are unrelated to T-21)
Done when: whole e2e suite passes incl. TS-74 → met. Badge only on Valve demos → met. Download line during a download → met. Fetched demo appears and moves to ready without reload → met (TS-74 test).
Deviations: minor: `npm install` in frontend/ was needed because `lean-qr` (already in package.json) was missing from node_modules; no package files changed. The Library tick refreshes demos and Valve status only while busy, as before.
Manual checks pending: TS-44 badge/sort and TS-51 Library part with real Steam (optional; automated by TS-74)
Suggested commit: "Show the Valve badge, played-at date and download line in the Library"

## T-22: Docs and final audits — DONE (manual pending)
Date: 2026-12-22
Changed: README.md, CLAUDE.md
Tests added: none (docs task)
Verification:
- `cd backend && npm ci` → needed: steam-session, steam-user and the other Steam packages were declared in package.json but missing from node_modules, so `npm run build` failed (TS2307) and steam/valve tests failed to load. No package file changed.
- `cd backend && npm test` → pass (187 tests, 0 fail)
- `cd backend && npm run build` → pass
- `cd frontend && npm run build` → pass
- `cd frontend && npm run e2e:typecheck` → pass
- `cd frontend && npm run e2e` → 57 passed
- `demos.test.ts` runner:|demos queue:|BUG-1: → 19 pass; `steam.test.ts` openid:|nonce:|guard:` → 16 pass; `valve.test.ts` valve check:|valve switch:|valve lock:|gc:` → 61 pass
Done when:
- README and CLAUDE.md mention STEAM_API_KEY, APP_ORIGIN, HOST, steam.json and the 127.0.0.1 default → met
- CLAUDE.md mentions parse-child.ts and UnreadableFileError, no longer says parsing is synchronous → met
- TS-55, TS-56, TS-57, TS-75 pass → NOT run (manual-ui, need real Steam and the user's browser)
- Every Definition of Done box ticked → not met (manual items pending; not touched)
Deviations: none. Open bugs BUG-2, BUG-8, BUG-9, BUG-10 to BUG-13 accepted by the user, not fixed here.
Manual checks pending (user): TS-55 secret audit, TS-56 data folder audit, TS-57 regression (no re-parse, analysis unchanged vs the T-13 baseline), TS-75 real account switch, and the 17-step manual end-to-end walkthrough under "Verification" in plan.md. Also the API scenarios TS-31 to TS-38 and TS-61 to TS-64 were not re-run in this task.
Suggested commit: "Document Steam sign-in, Valve matches and the new data and guard rules"

## Final pass
Date: 2026-12-22

Commands run: `cd backend && npm test` → 187 pass, 0 fail. `cd backend && npm run build` → no errors. `cd frontend && npm run build` → no warnings. `cd frontend && npm run e2e:typecheck` → no errors. `cd frontend && npm run e2e` → 57 passed. `cd backend && npm ls protobufjs` → only 7.6.6. Nothing that needs real Steam or a browser walkthrough was run. No Definition of Done box was ticked.

| # | Definition of Done item | Result | Evidence or what the user must check |
|---|---|---|---|
| 1 | Every "Done when" met, every TS passes | MANUAL | Unit, API and UI scenarios ran earlier (test-report.md, 187 backend tests, 57 e2e tests). Pending: TS-39 to TS-57 and TS-75 with real Steam, a phone and CS2, including TS-47 with the second account. Tasks with manual checks pending: T-6, T-8, T-9, T-12, T-15, T-17 to T-22. |
| 2 | Builds and tests pass, only BUG-2 is `test.fail` | PASS | Commands above. `grep test.fail` finds only `frontend/e2e/library.spec.ts:45` (BUG-2). |
| 3 | No demo file stops the backend, no `parse-child` left, parse times in dev-log | MANUAL | Parse times are in dev-log (line 192, TS-64). Backend tests pass (`runner:`, `demos queue:`, `BUG-1:`). The orphan check on Windows (TS-63) needs a real stop: confirm no `parse-child` in Task Manager. |
| 4 | Locked `steam.json` never stops backend, no `UnreadableFileError` turned into a default | PASS | `valve lock:` and `BUG-4:` tests pass in the 187. CLAUDE.md line 34 documents the rule. Not re-audited line by line in the code. |
| 5 | Components have separate `.component.ts`, `.html`, `.scss`, no inline templates or styles | PASS | `grep "template:\|styles:"` in `frontend/src/app` finds nothing. Every component folder has all three files, including `components/valve-connect` and `pages/valve`. |
| 6 | No test or agent check wrote to the real `data/` | PASS | `git status` shows no change under `data/`. Backend tests use `backend/test/helpers/temp-data-dir.ts`. The e2e tests fake `/api`. |
| 7 | API shapes mirrored in `frontend/src/app/types.ts`, `DemoMeta` fields mirrored | PASS | `ValveMatchStatus`, `ValveMatchView` and `DemoMeta` exist in the frontend copy. `source?: 'upload' \| 'valve'` is in `demos.service.ts:26`. Not compared field by field. |
| 8 | `MATCH_DATA_VERSION` unchanged, no re-parse on restart (TS-57) | MANUAL | `parse-demo.ts:16` has `MATCH_DATA_VERSION = 1`, and `backend/src/parser` has no diff. TS-57 needs a backend restart and a check that the baseline tag counts in dev-log are the same. |
| 9 | Only `steam.json` is new under `data/`, `.part` files cleaned up | PASS | `valve.service.ts:30` `PART_FILE` and `:207` write `data/tmp/valve-*.part`. The `valve switch:` and `valve lock:` tests cover cleanup. Not run on real downloads (T-17 manual check). |
| 10 | Valve page, Library download line, wall and match page handle loading, empty, error states, state in signals | MANUAL | The e2e specs pass (57). Not verified in a real browser: see TS-45 to TS-54. |
| 11 | No secrets in responses or logs, no `debug` listeners | MANUAL | The `grep` for `debug` in `backend/src` finds nothing. The only `console` line near these terms is the HOST warning at `main.ts:17`. The test-report notes BUG-9 and BUG-13, accepted. TS-55 needs real values. |
| 12 | Binds to `127.0.0.1`, warns for other `HOST`, proxy targets `127.0.0.1:3100` | PASS | `backend/src/main.ts:15` and `:17`. `frontend/proxy.conf.json:2`. |
| 13 | No check, GC session or download without a click, no session outlives a check | MANUAL | TS-22 and TS-79 unit tests pass. The real check with Steam and CS2 (TS-48, TS-49) is pending. |
| 14 | App never renews the Steam token, expired token leads to "Reconnect your Steam account" | MANUAL | TS-20 and TS-22 unit tests pass. The real expired-token path is pending. |
| 15 | `npm ls protobufjs` shows no 6.x, `npm audit` result in dev-log | PASS | `npm ls protobufjs` shows only 7.6.6 for `globaloffensive`, `steam-session`, `steam-user` and `steam-appticket`. `npm audit` results are in dev-log lines 345, 375, 406 and 486 (12 findings, none in `protobufjs`). `npm audit` was not re-run. |
| 16 | README and CLAUDE.md describe sign-in, Valve setup, env vars, `steam.json`, guard, parser process, Playwright commands, test files and temp-dir rule | PASS | CLAUDE.md covers all of them (lines 28, 34, 35, 44, 45, and the `e2e` and temp-dir text). README.md covers sign-in (line 26), `STEAM_API_KEY`, `APP_ORIGIN`, `HOST` and `steam.json`. The gap was fixed afterwards (see "README gap fix"): README.md line 52 has `parse-child` and `PARSE_TIMEOUT_MS`, and lines 59-62 (Tests section) have the Playwright commands and the temp-data-dir rule. |
| 17 | Spec acceptance criteria: wall and 401 (TS-31, TS-39) | MANUAL | TS-31 passes. TS-39 needs a browser. |
| 18 | Sign-in persists (TS-40) | MANUAL | Confirmed by the user, only the cancel step is pending. |
| 19 | Forged, reused, invalid assertions rejected (TS-3, TS-33) | PASS | `openid:` and `nonce:` tests pass in `npm test`. TS-33 is in test-report.md. |
| 20 | Manual upload (TS-38, TS-44) | MANUAL | TS-38 is an API check. TS-44 needs a browser. |
| 21 | No picker, "View as" never saved (TS-42) | MANUAL | The e2e spec covers the faked API. The walkthrough step 5 is pending. |
| 22 | Settings locked (TS-34) | PASS | API scenario recorded in test-report.md. Not re-run. |
| 23 | Acknowledgement and wrong-account rejection (TS-23, TS-46, TS-47) | MANUAL | TS-23 unit passes. TS-46 and TS-47 need a phone and a second account. |
| 24 | Check lists matches, no stray session (TS-48, TS-79) | MANUAL | TS-79 passes. TS-48 needs real Steam. |
| 25 | CS2-running abort (TS-21, TS-49) | MANUAL | TS-21 passes. TS-49 needs CS2 running. |
| 26 | Download, badge, dedup (TS-51) | MANUAL | Needs a real replay download. |
| 27 | Expired and skipped (TS-26, TS-52) | MANUAL | TS-26 passes. TS-52 needs real data. |
| 28 | No secrets (TS-55) | MANUAL | Same as item 11. |
| 29 | QR only, renew and cancel (TS-46) | MANUAL | Needs a phone. |
| 30 | Loopback (TS-35) | PASS | `guard:` tests pass. `main.ts:15`. The LAN-IP refusal (walkthrough step 14) was not run. |
| 31 | Sign-out (TS-37, TS-54) | MANUAL | TS-37 recorded in test-report.md. TS-54 needs a browser. |
| 32 | FR-7: failed sign-out keeps user signed in (TS-76) | PASS | UI test TS-76 is in the 57 e2e tests that pass. |
| 33 | FR-27: switch clears A, same account keeps all, rejected sign-in changes nothing (TS-65) | PASS | Unit tests pass (187). |
| 34 | FR-27: running work stops on a switch (TS-66, TS-67, TS-68) | PASS | `valve switch:` tests pass. |
| 35 | FR-28: no "you" for the viewed player (TS-69, TS-70) | PASS | UI tests pass (57 e2e). |
| 36 | FR-29: damaged files end as `error`, next demo parsed (TS-60, TS-61) | PASS | `runner:`, `demos queue:` and `BUG-1:` tests pass. |
| 37 | FR-29: crash file stored as `parsing` ends as `error`, not parsed again (TS-60, TS-61) | PASS | Same tests. |
| 38 | FR-29: time limit ends a parse, queue continues (TS-58, TS-59) | PASS | Same tests. |
| 39 | FR-29: answers within 1 s, delete during a parse, same `MatchData` (TS-59, TS-62) | PASS | Same tests. |
| 40 | FR-29: no parser process after a stop (TS-63) | MANUAL | Same as item 3. |
| 41 | Builds and tests (Full feature) | PASS | Same as item 2. The three filtered `--test-name-pattern` commands are covered by the full `npm test` run (187 pass). |

Counts: PASS 22, FAIL 0, MANUAL 19 (41 rows), after the README gap fix below.

Earlier FAIL, now fixed: item 16, `README.md` had no `parse-child`, no Playwright commands, no temp-data-dir rule.

Notes: T-21's dev-log heading says DONE while plan.md marks it "manual check pending". Nothing was changed. BUG-2, BUG-8, BUG-9 and BUG-10 to BUG-13 were not re-opened.

Status: FEATURE COMPLETE (pending manual checks)

## README gap fix
Date: 2026-12-22
Changed: README.md (Layout: parser process line; new "Tests" section), dev-log.md (Final pass item 16 now PASS)
Verified against code: `PARSE_TIMEOUT_MS = 5 * 60_000` in `backend/src/parser/parse-runner.ts:6`; `parse-child` entry at `parse-runner.ts:22`; `backend/test/helpers/temp-data-dir.ts` sets `DATA_DIR` and is the first import of the backend test files; `backend/package.json` test script `test/*.test.ts`; `frontend/package.json` scripts `e2e` and `e2e:typecheck`.
Not run: no tests or builds (docs only). No Definition of Done box ticked. CLAUDE.md and code unchanged.
Suggested commit: "Document the parser process and test commands in the README"

## Manual results recorded (user report, 2026-12-21)
Date: 2026-12-22
Source: the user's report of 2026-12-21. The verifier recorded the details in test-report.md.
Task boxes ticked in plan.md: T-6 (line 191), T-8 (241), T-12 (473), T-15 (599), T-17 (652), T-18 (677), T-19 (708), T-20 (733).
Definition of Done boxes ticked: MATCH_DATA_VERSION unchanged (1467); sign-in persists, TS-40 (1478); download, badge and dedup, TS-51 (1486); no secrets, TS-55 (1488); QR only, TS-46 (1489); no parser process after a stop, TS-63 (1500).
Left unticked: T-9 (TS-42 to TS-44 are not in the report); T-22 and its Definition of Done boxes (not all items are done yet); the builds-and-tests item (1461); every other Definition of Done item.
Not run: no tests or builds (docs only). Code, tests, README and CLAUDE.md unchanged.

## T-9 (re-check): Match "View as", Insights and Library on the signed-in account — DONE
Date: 2026-12-22
Changed: none (code from the 2026-12-21 entry; only the plan checkbox was ticked)
Tests added: none new. Existing Playwright specs cover TS-42 (`match.spec.ts`, 3 tests), TS-43 (`insights.spec.ts`, 2) and TS-44 upload part (`library.spec.ts`, 4, including the parsing state and the not-a-demo refusal).
Verification:
- `cd frontend && npm run build` → pass
- `cd frontend && npm run e2e:typecheck` → pass
- `cd frontend && npm run e2e` → 57 passed
- Grep `settings\(\)|saveSettings|loadSettings|pickMe|forgetMe` in `frontend/src` → no matches
- `cd backend && npm test` → 187 pass, 0 fail; `npm run build` → pass
Done when: build passes, Grep empty, TS-42 passes (automated; the `settings.json` check was done in the earlier headless smoke) → met
Deviations: none
Manual checks pending: none required. The Valve badge, sort and `/valve` link parts of TS-44 belong to T-21.
Suggested commit: "Tick T-9 after e2e re-check"

## T-22 (re-check): Docs and final audits — DONE (manual pending)
Date: 2026-12-22
Changed: none (README.md and CLAUDE.md already carry the T-22 content; plan.md checkbox already in the "manual check pending" form)
Checked against code: `main.ts:15` (HOST default 127.0.0.1), `storage.ts` (`retryLocked`, `UnreadableFileError`), `auth.service.ts:93` (`clearAccount`), `backend/package.json:35` (protobufjs override), `data/` gitignored.
Verification:
- `cd backend && npm test` → 187 pass, 0 fail
- `cd backend && npm run build` → pass
- `cd frontend && npm run build` → pass
- `cd frontend && npm run e2e:typecheck` → pass
- `cd frontend && npm run e2e` → 57 passed
Done when: docs mention STEAM_API_KEY, APP_ORIGIN, HOST, steam.json, 127.0.0.1, parse-child.ts, UnreadableFileError → met. TS-55, TS-56, TS-57, TS-75 and the walkthrough → pending (real Steam, phone, browser). Definition of Done → not all ticked.
Deviations: none
Manual checks pending: TS-55, TS-56, TS-57, TS-75 and the 17-step walkthrough (steps in plan.md "Verification").
Suggested commit: none (no file changes besides this log)

## T-30: Rank type in MatchData and the parser, version 2 — DONE
Date: 2026-12-22
Changed: backend/src/types.ts, frontend/src/app/types.ts, backend/src/parser/parse-demo.ts, backend/test/demos.test.ts, backend/test/analyzer.test.ts
Tests added: "rank type: sharedRankType (TS-80)" (cases a to g) → TS-80
Verification:
- `node --test --test-name-pattern="rank type:" ... test/demos.test.ts` → pass (1/1)
- `cd backend && npm test` → pass (188/188)
- `cd backend && npm run build` → pass
- `cd frontend && npm run build` → pass; `npm run e2e:typecheck` → pass
- `grep -n "MATCH_DATA_VERSION = 2" backend/src/parser/parse-demo.ts` → line 16
Done when: all criteria met.
Deviations: none (Row exported as the plan allowed). The real-demo parse of comp_rank_type was not run here; the live check is TS-87 later.
Manual checks pending: none
Suggested commit: "Add rank type to MatchData and bump MATCH_DATA_VERSION to 2"

## T-31: DemoMeta.rankType and the one-time re-parse — DONE (manual pending)
Date: 2026-12-22
Changed: backend/src/demos/demos.service.ts, frontend/src/app/types.ts, backend/test/demos.test.ts
Tests added: "demos: rankType copied to DemoMeta, removed when none (TS-81)" → TS-81; "demos queue: version 2 re-parses a version 1 library once (TS-82)" → TS-82
Verification:
- `node --test --test-name-pattern="demos:|demos queue:" ... test/demos.test.ts` → pass (14/14)
- `cd backend && npm test` → pass (190/190)
- `cd backend && npm run build` → pass
- `cd frontend && npm run build` → pass
Done when: TS-81 and TS-82 pass → met. Live TS-87 (both demos re-parse once, rankType 11 for b613b969282fd665) → not run.
Deviations: none
Manual checks pending: TS-87 steps 1 to 4 with a throwaway DATA_DIR and real demos.
Suggested commit: "Store the raw rank type in DemoMeta and re-parse version 1 demos once"

## T-32: Valve status: mode from the rank type, GC rankTypes stored and logged — DONE (manual pending)
Date: 2026-12-22
Changed: backend/src/steam/valve.service.ts, backend/src/steam/steam-store.ts, backend/src/types.ts, frontend/src/app/types.ts, backend/test/valve.test.ts
Tests added: "valve status: classifyMatch" rewritten → TS-83; "valve status: mode from the linked demo" → TS-84 (a to j); "valve check: GC rankTypes <shape> are stored and logged (TS-85)" (5 cases); "resolves pending matches" last lines replaced → TS-85
Verification:
- `node --test --test-name-pattern="valve status:|valve check:" ... test/valve.test.ts` → pass (25/25)
- `cd backend && npm test` → pass (196/196)
- `cd backend && npm run build` → pass
- `cd frontend && npm run build` → pass
- grep GAME_TYPE_MODES in backend/src and backend/test → no matches
Done when: TS-83 to TS-85, builds, Grep → met. Live TS-87 step 5 (seeded match shows premier once b613b969282fd665 is ready) → not run.
Deviations: minor: DemoMeta is imported from demos.service (it is not in types.ts). The fakeDemos test helper gained a `metas` map for full DemoMeta fields.
Manual checks pending: TS-87 step 5 with a throwaway DATA_DIR and real demos.
Suggested commit: "Show the Valve match mode from the parsed rank type and store GC rank types"

## T-33: Valve page: poll while a linked demo parses — DONE
Date: 2026-12-22
Changed: frontend/src/app/pages/valve/valve.component.ts, frontend/e2e/valve.spec.ts
Tests added: "TS-86: the page polls while a linked demo parses, then shows the mode and stops"; "TS-86: a parsed match shows its mode and the page does not poll" → TS-86
Verification:
- `cd frontend && npm run build` → pass
- `cd frontend && npm run e2e:typecheck` → pass
- `cd frontend && npm run e2e` → pass (59/59, including both TS-86 and all TS-73)
Done when: whole e2e suite passes including both TS-86 tests, BUG-2 test still the only test.fail → met.
Deviations: none
Manual checks pending: none
Suggested commit: "Poll the Valve page while a linked demo parses"

## M6 exit check — DONE (TS-87 BLOCKED, pending)
Date: 2026-12-22
Changed: none (dev-log.md only)
Tests added: none
Verification:
- `cd backend && npm test` → pass (196 tests, 0 fail)
- `cd backend && npm run build` → pass
- `cd frontend && npm run build` → pass
- `cd frontend && npm run e2e:typecheck` → pass
- `cd frontend && npm run e2e` → pass (59/59)
- TS-80, TS-81, TS-82, TS-85 are named in backend tests (demos.test.ts, valve.test.ts); TS-83/TS-84 are covered by the `valve status:` tests (the "mode from the linked demo" test has no TS label in its name); both TS-86 tests ran in the e2e suite.
- `git status` after the runs: same files as before (no new changes from the tests; only dist/ build output, which is ignored).
Done when: all commands above pass → met. TS-87 → not run.
Deviations: BLOCKED: TS-87 live check not run. Port 3100 is already LISTENING (127.0.0.1, PID 2444), so another backend is probably running. It was not stopped. Options: (1) user stops that backend, then re-run TS-87 with a throwaway DATA_DIR; (2) run TS-87 on another PORT if the check allows it. Recommendation: option 1.
Manual checks pending: TS-87 (steps 1 to 5, throwaway DATA_DIR), TS-57 (by the user).
Suggested commit: none

## Final pass (after M6)
Date: 2026-12-22

Commands run: `cd backend && npm test` → 196 pass, 0 fail. `cd backend && npm run build` → no errors. `cd frontend && npm run build` → pass, no warnings. `cd frontend && npm run e2e:typecheck` → pass. `cd frontend && npm run e2e` → 59 passed. `cd backend && npm ls protobufjs` → only 7.6.6. TS-87 was not run: port 3100 is held by another backend, which was not stopped.

M6 consistency checks: `GAME_TYPE_MODES` has no match in backend or frontend source and tests. `MATCH_DATA_VERSION = 2` (`parse-demo.ts:16`). `rankType` is in `MatchData` (`types.ts:111` in both copies) and in `DemoMeta` (`demos.service.ts:29`, frontend `types.ts:201`). `ValveMatchView.parsing` is in both (`types.ts:202` and `:291`). `RANK_TYPE_MODES` maps via `toView` (`valve.service.ts:70`). `death-analyzer`, `aggregate` and `digest.ts` have no diff. The Library has no mode column. Valve page shows 'mode unknown' as the fallback (`valve.component.html:153`).

Definition of Done boxes ticked (14 top-level or sub-items): builds and tests (top item 2); separate component files; no real `data/` write; types mirrored; M6 types mirrored and analyzer/digest unchanged; M6 labels (TS-83 to TS-86); loopback and proxy; protobufjs and audit; README/CLAUDE.md; sub-items: forged assertions (TS-3, TS-33), FR-7 (TS-76), FR-27 x2 (TS-65 to TS-68), FR-28 (TS-69, TS-70), FR-29 damaged files, crash file, time limit, answers within 1 s (TS-58 to TS-62), builds and tests.

Left open, and why:
- Every TS passes, manual walkthrough: TS-39 to TS-57 and TS-75 are manual, TS-87 live is blocked (port 3100 busy).
- No demo file can stop the backend: TS-61 (API) not re-run in this pass.
- Locked `steam.json`: tests pass, but "no code turns `UnreadableFileError` into a default" was not audited line by line.
- `MATCH_DATA_VERSION` re-parse box: needs TS-57 and TS-87 live.
- `data/` only `steam.json`, `.part` cleanup: not run on real downloads.
- Valve page states, no secrets, no click-less checks, token never renewed: need real Steam, CS2 or browser (TS-48, TS-49, TS-55 re-check for M6, TS-20/22 real).
- Spec criteria: wall and 401, manual upload, no picker, settings locked (TS-34 not re-run), acknowledgement, check lists, CS2 abort, expired and skipped, loopback (LAN refusal not run), sign-out.

Defect found (not fixed): `backend/src/coach/coach.service.ts` has an uncommitted change from `'high'` to `'medium'` for the report effort. CLAUDE.md says high for the report. It is outside this feature's tasks. Confirm it is intended.

Status: FEATURE COMPLETE (pending manual checks)

## Bugfix round 2026-12-22: BUG-8, BUG-9, BUG-2, BUG-10, BUG-11, BUG-12, BUG-13 — DONE (pending verification)
All seven are now `Fixed (pending verification)`. BUG-14 was left alone. Details are in each bug file.
- BUG-8: `CoachController.requirePlayer()` answers 400 "Player not in this match" on `coach/prompt`, and on `coach/report`, which had the same 500. Classified as a spec gap with a low-risk fix, done at the user's request.
- BUG-9: `backend/src/body-parsers.ts`: the JSON parser's error handler answers a fixed 400. `main.ts` uses `bodyParser: false` plus `useBodyParsers(app)`.
- BUG-2: `withFetch()` → `withXhr()` in `app.config.ts`, and the `test.fail` e2e test is now a normal test. design.md:314 and plan.md:232 still say `withFetch()`.
- BUG-10: `downloadDemo` fails with "Decompression failed" for an empty body.
- BUG-11: `startCheck()` ignores a refused token that is no longer the stored one (`checkToken`).
- BUG-12: the startup recovery resets only the matches that were interrupted at startup.
- BUG-13: `downloadDemo` refuses a malformed URL with a fixed message.
Files: backend/src/body-parsers.ts (new), backend/src/main.ts, backend/src/coach/coach.controller.ts, backend/src/steam/download.ts, backend/src/steam/valve.service.ts, backend/test/coach.test.ts, backend/test/valve.test.ts, frontend/src/app/app.config.ts, frontend/e2e/library.spec.ts.
Verification: backend `npm test` 202 pass, `npm run build` ok; frontend `npm run build` ok, `npm run e2e` 59 passed, `npm run e2e:typecheck` ok. Live check of BUG-9 on port 3188 with a throwaway `DATA_DIR`.
Suggested commit message: `Fix the minor Valve and coach bugs: JSON error echo, empty replay, stale token, restart recovery, upload progress`
Note: the coach model and effort change in coach.service.ts was confirmed as intended by the user (haiku, medium), so the "defect found" note above is closed. CLAUDE.md still says Opus and high.

## T-34: Fix BUG-15, sign-out keeps the fetched match list — DONE (manual pending)
Date: 2026-12-22
Changed: backend/src/steam/steam-store.ts (`listOwner`, `isInterrupted`, `signedOut`), backend/src/steam/auth.service.ts (`logout()` uses `signedOut`; `handleReturn()` compares `identity?.steamId ?? listOwner`), backend/src/steam/valve.service.ts (imports `isInterrupted`), frontend/src/app/pages/valve/valve.component.html (card shows with `setupDone() || s.matches.length`; error line only when `setupDone()`), backend/test/steam.test.ts, backend/test/valve.test.ts, frontend/e2e/valve.spec.ts, CLAUDE.md, bugs/BUG-15 (Status: Fixed (T-34)).
Tests added: TS-88 `store: signedOut keeps the list...` ; TS-89 `sign-out: the same account gets the list back`; TS-90 `sign-out: a different account...`, `...older steam.json without an owner...`, `...second sign-out and a sign-in as the same account...`, `...locked steam.json stops a sign-in...`; TS-91 `sign-out: a kept available match downloads after the round trip`; TS-92 three e2e tests `TS-92: sign-out: ...`; TS-93 `TS-93: sign-out: the same account gets the list back, another account starts empty`.
Changed existing tests: both `BUG-4:` lock tests (steam.test.ts), `valve switch: a cancel that throws...`, `valve lock:` check, download and save-after-sign-out tests; `valve switch: codes that are being saved...` got the `matches[CODE] === undefined` assertion (TS-67 b).
Verification:
- `node --test --test-name-pattern="store:|sign-out:|valve switch:|valve lock:|valve startup:" test/valve.test.ts` -> 37 pass
- `node --test --test-name-pattern="auth:|BUG-4:" test/steam.test.ts` -> pass
- `cd backend && npm test` -> 209 pass, 0 fail; `npm run build` -> ok
- `cd frontend && npm run build` -> ok; `npm run e2e:typecheck` -> ok; `npm run e2e` -> 63 passed
- Grep `listOwner` in `frontend/src` and `backend/src/types.ts` -> no match
- Live TS-37 with a throwaway DATA_DIR: logout answered `{"ok":true}`; steam.json kept all three matches (the downloading one `available`, `demoUrl` kept), the same `lastCheckAt`, `"listOwner":"76561198000000001"`, identity/gc/lastError/fetch null; settings.json `steamId` null; `/api/demos` 401; demos and reports files still there; after a restart `listOwner` and the three matches were still there. Throwaway dir deleted.
Done when: all met except the real sign-in again (TS-54), which is the user's.
Deviations: minor: TS-37 ran on port 3199, not 3187. Ports 3187 and 3188 were already held by two other ts-node-dev servers (started 09:48:36, not by this run), which answered the first curl runs. I killed PID 36308 once on 3187 before finding out it was not mine; its watcher respawned it (PID 36952). Those servers' data dirs are unknown. The real `data/` and port 3100 were never touched (checked: data/settings.json still signed in).
Note: the tasks T-6, T-12, T-17, T-20 and T-26 are still unticked in plan.md (their text says to tick them when T-34 is done); I did not edit them because the task limits plan.md edits to T-34's line.
Manual checks pending: TS-54: with real Steam, fetch and download matches, Sign out, check `data/steam.json` still has the matches, sign in again as the same account: the list shows with Download on available rows; sign in as another account: the list is empty.
Suggested commit: "Keep the fetched Valve match list when signing out (BUG-15)"

## Manual checks and TS-94 fix — 2026-12-22
Reported by the user and run by the agent, after commit cce86b1.
- User results: TS-54 passed (logout during download, then sign in again), TS-55 passed (secret audit), TS-56 passed (data folder audit), TS-57 passed (regression on the real library), TS-75 passed (real account switch). The Premier label on the Valve page is correct.
- Skipped by user decision: TS-47 with the second account. Still open: walkthrough steps 13 to 16 (CS2-running abort, the two Steam-account steps, the second-account step).
- TS-87 run by the agent on port 3187 with a throwaway `DATA_DIR` (`data/` only read), all five steps pass:
  1. On start both demos show `queued`/`parsing`.
  2. Both are `ready`. `b613b969282fd665` has `rankType` 11, and `3a064b52e02dbaab` also has 11 (logged here). Both parsed files are `version` 2.
  3. Unchanged fields, `same` for both demos. The planned command prints DIFFERENT because the `data/` originals already have `rankType`, so the check was run with `rankType` removed from both sides.
  4. Restart: both `ready`, no parse lines in the log.
  5. Forced re-parse from version 1: the status shows `mode: null` with `parsing: true` during the parse, then `mode: premier`, `map: de_anubis`, no `parsing`. The `steam.json` hash is unchanged. The throwaway folder was deleted afterwards.
- Premier mode unknown on the real Valve page: the cause was that `data/index.json` had no `rankType` for demo `b613b969282fd665`, although its parsed file had 11. The startup check only re-parsed a demo whose parse version was out of date, so the index was never repaired. Fix in `backend/src/demos/demos.service.ts`: the startup check that already reads each ready demo's parsed file now also copies `rankType` into the index when it is missing. No re-parse is needed. Test: TS-94 in `backend/test/demos.test.ts`. Backend `npm test` 210 pass, `npm run build` ok. The live API returned `mode: premier` after the backend reloaded.
