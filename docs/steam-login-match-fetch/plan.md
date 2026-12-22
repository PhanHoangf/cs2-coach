# Steam login and Valve match fetch — Implementation plan

Status: Implemented. M6 (T-30..T-33) and M7 (T-34, BUG-15 sign-out keeps the fetched match list) are done. Manual results (user, 2026-12-22): TS-54, TS-55, TS-56, TS-57 and TS-75 pass; TS-87 passes (live, throwaway folder); Premier label correct on the Valve page. Skipped by user decision: TS-47 with the second account. Still open: walkthrough steps 13 to 16 (skipped so far). Other manual checks still pending are listed per task in `dev-log.md`.
Spec: ./spec.md · Design: ./design.md
Last updated: 2026-12-22

## Overview
This plan has 29 tasks in six milestones. It adds required Steam sign-in (a hand-written OpenID module, a global guard with a Host/Origin allowlist, and a frontend wall), replaces "pick me" with a "View as" option that is never saved, and builds the Valve fetch pipeline: Web API share-code walk, a short-lived headless GC session, a QR-connected account and a queued bz2 download into `DemosService.add`. M1b was added after M1: one parser process per demo (FR-29, closes BUG-1), clearing state on an account switch (FR-27) and "View as" wording (FR-28).

- **Update 2026-12-22, later (BUG-15, spec A-4/A-11, design ADR-12):** sign-out now keeps the fetched Valve match list and `lastCheckAt`. Signing in again with the same account shows the list, with any `queued`/`downloading` match back to `available`, and its `available` matches download without codes or token. A different account signing in next clears it. One new task, T-34 [M], in the new milestone M7 Bug fixes. Agent time about 10 to 20 minutes. It replaces PQ-6 (a), which the user reversed. The tests that assert the old "sign-out wipes everything" behavior are listed in T-34 step 6 and must be changed, not deleted.
- **Update 2026-12-22 (DQ-5 decided, design ADR-7 redesign and ADR-11):** T-1..T-29 are built (T-22 with manual checks pending, see `dev-log.md`). The new milestone M6 (T-30..T-33, 2 S + 2 M) shows "Premier", "Competitive" and "Wingman" from the demo's rank type (`comp_rank_type`) instead of the empty `GAME_TYPE_MODES` table. It adds `rankType` to `MatchData`, bumps `MATCH_DATA_VERSION` from 1 to 2, so the library is re-parsed once on the next start, and stores and logs the GC's `rankTypes` without showing them. Order: T-30 → T-31 → T-32 → T-33, one fresh agent per task. Agent time about 15 to 25 minutes in total. The bullets below describe the state before this update and are kept as history.
- **State:** M1, M1b, T-29 and M2 (T-1..T-12, T-23..T-29) are built. M2 was verified as PASS WITH MINOR BUGS, and its phone and real-code checks (TS-45 to TS-47) are pending for the user. **M3 (T-13..T-17) is approved. Next is T-13**, which was blocked and is now decided: no token renewal, and a `protobufjs` override that is kept only if it works. M4 and M5 (T-18..T-22) are not approved: stop after T-17.
- **Bugs:** BUG-1 and BUG-3 to BUG-7 are closed. BUG-2 (upload progress stays at 0%), BUG-8 (coach prompt route answers 500) and BUG-9 (invalid JSON to `PUT config` gets the auth code back in the error) are open and accepted by the user (2026-12-21), so don't fix them.
- **Execution order:** T-1..T-9, T-23..T-29 and T-10..T-12 (done), then **T-13**..T-22. T-23 and up have higher numbers only because existing IDs stay stable.
- **Size:** 10 S + 19 M (relative sizes). Open: M3 (5 M), M4 and M5 (2 S + 3 M).
- **Agent time (Claude implementing, rough):** M3 about 15 to 25 minutes, M4 and M5 about the same together. The user's own checks against real Steam, a phone and CS2 come on top.
- **Critical path from here:** T-13 → T-14 → T-15 and T-17 → T-20 → T-22. T-16 depends on no open task and must be done before T-17.
- **One task per fresh agent. This still applies to every open task.** Read this Overview, the task, and the scenarios it names. The design is needed only where a task points to it.
- **Completed tasks (T-1..T-12, T-23..T-29) are history.** Where one differs from the code, the code is right (see "Deviations" in `dev-log.md`). For T-1..T-9 and T-23..T-28, their frontend file and class names are from before the refactor in commit 0aa3722 (for example `pages/match.ts` is now `pages/match/match.component.ts`, and `Api` is `ApiService`). The spec and the design still use the old names too. Use the names in the open tasks.

Conventions used below:
- **Frontend files:** each component has its own folder with `x.component.ts`, `x.component.html` and `x.component.scss`, linked with `templateUrl` and `styleUrl`. Never use inline templates or styles. Classes are `XComponent`, and the HTTP service is `ApiService` in `frontend/src/app/api.service.ts`. State lives in signals (zoneless).
- **Data files** (since the BUG-4 to BUG-7 fixes, see `backend/src/storage.ts` and `backend/src/steam/steam-store.ts`):
  - `SteamStore.update(fn)` changes a copy, saves it, and then replaces the state object. Change state only inside `fn`. Never change or keep an object from an earlier `store.get()`; call `get()` again after an update.
  - `update()` and `clear()` throw if `steam.json` stays locked for about 100 ms. Memory and file then both keep the old state. In a request this becomes a 500. In a background job, a timer or an event handler, an uncaught throw ends the backend, so it must be caught there. The tasks say how.
  - `readJson` throws `UnreadableFileError` for a locked or damaged file and returns the default only for a missing one. Never catch it to use or save a default. New code reads Steam state only through `SteamStore`.
- **Checks that need real Steam, a phone, CS2 or the user's keys** are for the user. The agent finishes everything else, logs them as pending in `dev-log.md`, and leaves the task's box unticked.
- Backend unit tests use `node:test`. New test files are `backend/test/steam.test.ts` (pure modules), `backend/test/valve.test.ts` (store, services, GC/QR fakes, download) and `backend/test/demos.test.ts`. Each one imports `./helpers/temp-data-dir` **as its first import**, so `storage.ts` resolves `DATA_DIR` to a throwaway folder and never touches the real `data/`.
  - All tests in one file share that folder. Start each new store test with `store.clear()`, and keep the existing `store:` test first in `valve.test.ts`, because it checks that no other file exists.
  - `test/helpers/lock-file.ts` has `lockFile(t, 'steam.json')`, which makes saves fail until `release()`, and `lockReads` for reads.
- Test names start with a prefix, so `--test-name-pattern="<prefix>"` selects them: `demos:`, `store:`, `redact:`, `openid:`, `nonce:`, `webapi:`, `sharecode:`, `guard:`, `valve status:`, `valve config:`, `valve check:`, `gc:`, `qr:`, `download:`, `valve download:`, `valve startup:`, `valve reset:`, and new in M1b and later: `runner:`, `demos queue:`, `BUG-n:`, `auth:`, `valve switch:`, `valve lock:`.
- UI tests are Playwright specs in `frontend/e2e/` with a faked API. The files are the user's own, and extending them is approved. **After every frontend task, `cd frontend && npm run build && npm run e2e:typecheck && npm run e2e` must pass.** The BUG-2 test stays marked `test.fail`.
- **`data/` is read-only for every test and agent check.** Live checks use a throwaway `DATA_DIR` and `PORT=3187`, so an agent replaces `3100` with `3187` in the curl commands. To test without a Steam key, start the backend with `STEAM_API_KEY=` (empty), which `backend/.env` doesn't override. A real demo may be copied out of `data/demos/`. Scenarios that name `data/...` paths (TS-31 to TS-57) mean the throwaway folder when an agent runs them, and the real folder only when the user walks through them.
- Live setup, for every agent check with a running backend (Git Bash, repo root):
  ```
  D=$(cygpath -m "$(mktemp -d)"); mkdir -p "$D/demos"
  echo '{"identity":{"steamId":"76561198000000001","name":"Me","signedInAt":"2026-12-21T00:00:00.000Z"}}' > "$D/steam.json"
  echo '{"steamId":"76561198000000001","name":"Me"}' > "$D/settings.json"
  cp data/demos/1bdc6da8df585b41.dem "$D/real.dem"             # 338 MB, de_inferno, 24 rounds. Only needed for checks that upload a demo
  (cd backend && DATA_DIR="$D" PORT=3187 npm run dev)          # or: npm run build && DATA_DIR="$D" PORT=3187 node dist/main.js
  ```
  Delete `$D` afterwards. The earlier sample demo `3a064b52e02dbaab` was deleted by the user on purpose. It remains only in the T-1 text and old log entries. To find parser processes (PowerShell): `Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object CommandLine -like '*parse-child*' | Select-Object ProcessId,ParentProcessId`. To find the backend's PID: `(Get-NetTCPConnection -LocalPort 3187 -State Listen).OwningProcess`.
- Synthetic IDs: `ME = '76561198000000001'` (signed-in account) and `OTHER = '76561198000000002'`.
- curl commands use Git Bash syntax and are run from the repo root. In PowerShell, use `curl.exe` and adjust the quoting.
- Read every env var (`STEAM_API_KEY`, `APP_ORIGIN`, `HOST`, `PORT`) inside a function at call time, never as a module-level constant, because `main.ts` loads `.env` after `AppModule` is required.
- ~~No `MATCH_DATA_VERSION` bump: `MatchData` does not change.~~ Replaced on 2026-12-22 by ADR-11 (DQ-5): T-30 adds `MatchData.rankType` and bumps `MATCH_DATA_VERSION` from 1 to 2. Every other `MatchData` field stays as it is (TS-87, TS-57).
- M6 test names use the existing prefixes plus a new one, `rank type:` (in `demos.test.ts`).
- T-34 test names use the existing `store:` prefix plus a new one, `sign-out:` (in `valve.test.ts`, because they need the real `ValveService`).

## Milestones
- **M1 Sign-in (T-1..T-9).** The app is behind the Steam wall. "Me" is the signed-in account, the match page offers "View as", and manual upload still works. **Done, except the cancel step of TS-40.**
  - M1 stands alone: no task in it depends on T-10 or later, and it needs no new npm package, `STEAM_API_KEY` or phone.
  - M1 exit check: `cd backend && npm test && npm run build`, `cd frontend && npm run build`, unit TS-1 to TS-5, TS-8 to TS-11 and TS-30, API TS-31 to TS-35, TS-37 and TS-38, and manual TS-39 to TS-44. TS-40 needs the user's real Steam sign-in, and so do the scenarios that start signed in.
  - Not testable until later milestones: `/api/valve/*` in TS-31, seeded `fetch`/`gc` values in TS-37, and the badge, sort and `/valve` link parts of TS-44. Each scenario says so.
- **M1b Robustness and wording (T-23..T-28). Done.** A damaged demo can no longer stop the backend, signing in as another account clears the previous account's state, and "View as" names the viewed player.
  - It stands alone: no new npm package, no `STEAM_API_KEY`, no phone, and nothing from T-10 or later.
  - M1b exit check: `cd backend && npm test && npm run build`, `cd frontend && npm run build && npm run e2e:typecheck && npm run e2e`, unit TS-58 to TS-60 and TS-65, live TS-61 to TS-64, UI TS-69 and TS-70. `git status` shows no change caused by tests, and the files in `data/` keep their timestamps.
- **T-29, a single task before M2. Done.** A failed sign-out shows "Sign-out failed, try again".
- **M2 Fetch setup (T-10..T-12). Built and verified, user checks pending.** `PUT /api/valve/config` validates the codes against Steam, and the QR connect stores a refresh token for the signed-in account (testable with curl and a phone).
- **M3 Check and download (T-13..T-17). Approved, next.** `POST /api/valve/check` lists matches, and `POST /api/valve/matches/:shareCode/download` adds a demo to the library (testable with curl).
  - The real checks of T-15 and T-17 are for the user, because they need the user's Steam key, codes, phone and CS2. They don't hold up the next task: log them as pending and go on.
  - Order for the user, signed in and with the real `data/` folder:
    1. Put `STEAM_API_KEY` in `backend/.env` and restart the backend.
    2. Save the codes with `PUT /api/valve/config` (body as in TS-36). Use a share code from before a recent Premier and a recent Competitive match, so the check finds both.
    3. Connect with a QR code (steps in `dev-log.md`, T-12): TS-46, and TS-47 with the second account.
    4. After T-15: TS-48 with CS2 closed, then TS-49 with CS2 in the main menu. Together they prove the 3 s rule of T-13 against real Steam, so keep the `[gc]` lines from the backend console.
    5. After T-17: TS-51, TS-53 and TS-54. TS-54 signs out, so it comes last.
- **M4 is started: the user approved T-18 to T-20 on 2026-12-21. M5 waits for the user's go-ahead.**
- **M4 Valve UI (T-18..T-21).** The full browser flow works: checklist, QR, Check now, Download, and the Library badge.
- **M5 Docs and audit (T-22).** README and CLAUDE.md are updated, the secret, data-folder and regression audits are done, and the full E2E walkthrough passes.
- **M6 Mode labels (T-30..T-33). New on 2026-12-22, not started.** An `added` match whose demo is parsed shows "Premier" (rank type 11), "Competitive" (12) or "Wingman" (7). Anything else, a demo still queued or parsing, a failed parse, and every match not yet downloaded show "mode unknown". The Library (Demos view) shows no mode (design ADR-7 consequences). Demoable after T-32 with curl and after T-33 in the browser.
  - Order: T-30 (parser, version 2) → T-31 (`DemoMeta.rankType`, one-time re-parse) → T-32 (Valve status view) → T-33 (Valve page polling).
  - It needs no new npm package, no Steam key and no phone. The user's checks are TS-57 (first start with the real library) and the ADR-7 confirmation steps for a real Competitive match (TS-48/TS-51 flow, logged in `dev-log.md`).
  - M6 exit check: `cd backend && npm test && npm run build`, `cd frontend && npm run build && npm run e2e:typecheck && npm run e2e`, unit TS-80 to TS-85, UI TS-86, live TS-87, and manual TS-57 by the user.
- **M7 Bug fixes (T-34). New on 2026-12-22, not started.** BUG-15: sign-out keeps the fetched match list (spec A-4, A-11, FR-7; design ADR-12). Demoable after T-34 with curl (TS-37) and in the browser (TS-92, TS-54).
  - It needs no new npm package, no Steam key and no phone. It doesn't depend on M6.
  - M7 exit check: `cd backend && npm test && npm run build`, `cd frontend && npm run build && npm run e2e:typecheck && npm run e2e`, unit TS-11, TS-65, TS-67, TS-77 and TS-88 to TS-91, UI TS-92 and TS-93, live TS-37, and manual TS-54 by the user.

## Tasks

### T-1: Shared types and DemoMeta source fields  [M]
- Refs: FR-21, FR-22, FR-26, DQ-2
- Depends on: none
- Files: `backend/src/types.ts`, `frontend/src/app/types.ts`, `backend/src/demos/demos.service.ts`, `backend/test/helpers/temp-data-dir.ts` (new), `backend/test/demos.test.ts` (new)
- Steps:
  1. Append a `// ---- API shapes (Steam / Valve) ----` section to `backend/src/types.ts` with `ValveMatchStatus` (including `pending` and `queued`), `ValveMode`, `AuthStatus`, `ValveMatchView`, `ValveStatus` and `ConnectStatus`, exactly as in design "Data model".
  2. Copy the same block into `frontend/src/app/types.ts`. In the frontend `DemoMeta`, add `source?: 'upload' | 'valve'`, `shareCode?: string` and `playedAt?: string`.
  3. In `demos.service.ts`:
     - Add the same three fields to `DemoMeta`.
     - Export `type DemoExtra = Pick<DemoMeta, 'source' | 'shareCode' | 'playedAt'>`.
     - Export pure `mergeExtra(meta: DemoMeta, extra: DemoExtra | undefined, isNew: boolean): boolean`. For a new demo it assigns every provided field. On a dedup hit it fills `shareCode` and `playedAt` only when they are missing and never changes `source`. It returns whether anything changed.
     - Export pure `byPlayedAtDesc(a, b)`, which compares `(x.playedAt ?? x.uploadedAt)`, newest first.
  4. Change `add(tmpPath, originalName, extra?: DemoExtra)` to call `mergeExtra` on both the new path and the dedup path, and to call `save()` on a dedup hit when `mergeExtra` returns true.
  5. Change `list()` to sort with `byPlayedAtDesc`, and add `has(id: string): boolean` (`!!this.index[id]`).
  6. Create `temp-data-dir.ts`. Always set `process.env.DATA_DIR` to `fs.mkdtempSync(path.join(os.tmpdir(), 'cs2coach-test-'))`, even if it already has a value, so tests can never write to real data. Register `process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }))`.
- Tests: TS-30
- Verify: `cd backend && node --test --test-name-pattern="demos:" -r ts-node/register/transpile-only test/demos.test.ts`, then `cd backend && npm test && npm run build`, then `cd frontend && npm run build`
- Done when: TS-30 passes. Backend and frontend builds pass. `GET /api/demos` returns the existing demo `3a064b52e02dbaab` unchanged (no `source` field).
- [x] Done

### T-2: Loopback binding and proxy pin  [S]
- Refs: FR-24, R-6
- Depends on: none
- Files: `backend/src/main.ts`, `frontend/proxy.conf.json`
- Steps:
  1. In `bootstrap()`, read `const host = process.env.HOST ?? '127.0.0.1'` and call `await app.listen(port, host)`.
  2. Define loopback as `/^127\./.test(host) || host === '::1' || host === 'localhost'`. Otherwise call `console.warn(\`HOST=${host} is not a loopback address. The stored Steam token is reachable from the network.\`)`.
  3. Change the log line to print the real host: `listening on http://${host}:${port}`.
  4. In `proxy.conf.json`, change the target to `http://127.0.0.1:3100`.
- Tests: TS-35 (binding part)
- Verify: `cd backend && npm run build`. Start `npm run dev`, then `curl -s http://127.0.0.1:3100/api/demos` should return JSON, and `curl -s -m 3 http://<LAN-IP>:3100/api/demos; echo "exit=$?"` should print `exit=7`. Run `cd frontend && npm start` and check that the Library at http://localhost:4310 still lists demos.
- Done when: the backend answers on 127.0.0.1:3100 and refuses connections on the LAN IP. `HOST=0.0.0.0 npm run dev` prints the warning. The frontend still loads through the proxy.
- [x] Done

### T-3: SteamStore and secret redaction  [S]
- Refs: FR-3, FR-7, FR-23, FR-25
- Depends on: none
- Files: `backend/src/steam/steam-store.ts` (new), `backend/src/steam/redact.ts` (new), `backend/test/valve.test.ts` (new), `backend/test/steam.test.ts` (new)
- Steps:
  1. In `steam-store.ts`, add the `SteamState` and `StoredValveMatch` interfaces from the design, plus `emptyState()`: identity null, gc null, `fetch: { authCode: null, latestShareCode: null }`, lastCheckAt null, lastError null, `matches: {}`.
  2. Add an `@Injectable() SteamStore`. The file is `path.join(DATA_DIR, 'steam.json')`. The constructor uses `readJson` merged over `emptyState()`. Methods:
     - `get(): SteamState`
     - `update(fn: (s: SteamState) => void)`, which mutates and then calls `writeJson`
     - `clear()`, which resets to `emptyState()` and writes, so it wipes matches and `lastCheckAt` too (PQ-6)
     - `redact(text: string)`, which delegates to `redactSecrets(text, [gc?.refreshToken, fetch.authCode, process.env.STEAM_API_KEY])`
  3. In `redact.ts`, export pure `redactSecrets(text: string, secrets: (string | null | undefined)[]): string`. It replaces every occurrence of each secret that is at least 6 characters long with `***`, and returns `''` for null or undefined text.
- Tests: TS-8, TS-11
- Verify: `cd backend && node --test --test-name-pattern="redact:" -r ts-node/register/transpile-only test/steam.test.ts`, `node --test --test-name-pattern="store:" -r ts-node/register/transpile-only test/valve.test.ts` and `npm run build`
- Done when: TS-8 and TS-11 pass. The store test asserts that the only new file in the temp `DATA_DIR` is `steam.json`.
- [x] Done

### T-4: OpenID 2.0 module  [M]
- Refs: FR-1, FR-2, ADR-1
- Depends on: none
- Files: `backend/src/steam/openid.ts` (new), `backend/test/steam.test.ts`
- Steps:
  1. Add the constants `OP_ENDPOINT = 'https://steamcommunity.com/openid/login'`, `CLAIMED_ID_RE = /^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/` and `IDENTIFIER_SELECT = 'http://specs.openid.net/auth/2.0/identifier_select'`.
  2. `buildLoginUrl(origin, nonce)` returns `OP_ENDPOINT?` with these params:
     - `openid.ns=http://specs.openid.net/auth/2.0`
     - `openid.mode=checkid_setup`
     - `openid.return_to=${origin}/api/auth/steam/return?state=${nonce}`
     - `openid.realm=${origin}`
     - `openid.identity` and `openid.claimed_id` set to `IDENTIFIER_SELECT`
  3. `verifyAssertion(params: URLSearchParams, expectedReturnTo: string, fetchFn = fetch): Promise<string | null>` runs these checks in order and returns null on the first failure, without calling `fetchFn`:
     - `mode === 'id_res'`
     - `op_endpoint === OP_ENDPOINT`
     - `return_to === expectedReturnTo`
     - the comma list in `openid.signed` contains `claimed_id, identity, return_to, response_nonce, op_endpoint`
     - `identity === claimed_id`
     - `claimed_id` matches the regex
  4. Then it POSTs to `OP_ENDPOINT` with `Content-Type: application/x-www-form-urlencoded`. The body is every `openid.*` param, with `openid.mode=check_authentication`. It uses `signal: AbortSignal.timeout(10_000)`. It requires a response line exactly `is_valid:true` and returns the 17-digit ID. Any thrown error returns null.
- Tests: TS-1, TS-2, TS-3
- Verify: `cd backend && node --test --test-name-pattern="openid:" -r ts-node/register/transpile-only test/steam.test.ts`
- Done when: TS-1, TS-2 and TS-3 pass. Every rejection case asserts that `fetchFn` was called 0 times, except the `is_valid:false` and fetch-throws cases.
- [x] Done

### T-5: Display name lookup  [S]
- Refs: A-2, FR-3
- Depends on: none
- Files: `backend/src/steam/steam-web-api.ts` (new), `backend/test/steam.test.ts`
- Steps:
  1. `playerName(steamId, key: string | undefined, fetchFn = fetch): Promise<string | null>`:
     - If `key` is set, call `GET https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/?key=…&steamids=…` and return `response.players[0].personaname`.
     - Otherwise, or if that call fails, call `GET https://steamcommunity.com/profiles/<id>?xml=1` and extract `<steamID><![CDATA[(.*?)]]></steamID>`.
     - Each call uses `AbortSignal.timeout(5_000)`. Return null if both fail.
  2. Never log a URL. The caller passes `process.env.STEAM_API_KEY` at call time.
- Tests: TS-5
- Verify: `cd backend && node --test --test-name-pattern="webapi:" -r ts-node/register/transpile-only test/steam.test.ts`
- Done when: TS-5 passes.
- [x] Done

### T-6: Auth service, controller and settings lockdown  [M]
- Refs: FR-1, FR-2, FR-3, FR-5, FR-6, FR-7, A-2, A-4
- Depends on: T-1, T-3, T-4, T-5
- Files: `backend/src/steam/auth.service.ts` (new), `backend/src/steam/auth.controller.ts` (new), `backend/src/settings/settings.service.ts`, `backend/src/app.module.ts`, `backend/test/steam.test.ts`
- Steps:
  1. Export `class NonceStore`:
     - `issue(now = Date.now())` returns `crypto.randomBytes(16).toString('hex')`, with a TTL of 10 min, and prunes expired entries.
     - `consume(nonce, now = Date.now())` returns a boolean, deletes the entry on success, and rejects expired or unknown nonces.
  2. `AuthService` injects `SteamStore`, `SettingsService` and `DemosService`. The DemosService dependency is for the A-2 fallback (see Upstream feedback 1).
     - `appOrigin()`: `(process.env.APP_ORIGIN ?? 'http://localhost:4310')` with any trailing `/` removed.
     - `loginUrl()`: `buildLoginUrl(appOrigin(), nonces.issue())`.
     - `handleReturn(originalUrl): Promise<boolean>`:
       - Parse the params with `new URLSearchParams(originalUrl.split('?')[1] ?? '')` and consume `state`.
       - Call `verifyAssertion(params, \`${origin}/api/auth/steam/return?state=${state}\`)`.
       - Resolve the name with `resolveName(id)`, which tries `playerName(id, process.env.STEAM_API_KEY)`, then the player name from the newest `ready` demo whose `teamA`/`teamB` contains the ID (via `demos.match(id).players`), then the ID itself.
       - Write `store.update(s => s.identity = { steamId, name, signedInAt })`, then `settings.set({ steamId, name })`.
     - `status(): AuthStatus`.
     - `logout()`: `store.clear()`, then `settings.set({ steamId: null, name: null })`. T-12 extends this. **Changed by T-34 (BUG-15, ADR-12):** `logout()` no longer clears the store. It runs `store.update(signedOut)`, which keeps `matches` and `lastCheckAt` and records `listOwner`, then `valve.reset()` and `qr.cancel()`. `store.clear()` stays for the account switch only.
  3. `AuthController` with `@Controller('auth')`:
     - `GET status`.
     - `GET steam/login`: `res.redirect(302, url)`.
     - `GET steam/return`: `@Req()`/`@Res()`. It redirects 302 to `/` on success, and to `/?signin=failed` on false or on any thrown error.
     - `POST steam/logout`: `{ ok: true }`.
  4. `SettingsController.put` throws `BadRequestException('Your player is your Steam account. Sign in with another account to change it.')`. `GET` and `SettingsService` stay unchanged.
  5. Register `AuthController`, `SteamStore` and `AuthService` in `app.module.ts`.
- Tests: TS-4, TS-32, TS-33, TS-34, TS-37 (identity part; its `matches` line was rewritten for BUG-15 and is T-34's), TS-40 (backend part)
- Verify: `cd backend && node --test --test-name-pattern="nonce:" -r ts-node/register/transpile-only test/steam.test.ts` and `npm run build`, then the curl steps of TS-32, TS-33 and TS-34. For a real sign-in, with the frontend running, open http://localhost:4310/api/auth/steam/login, approve on Steam, then run `cat data/steam.json data/settings.json`.
- Done when:
  - TS-4, TS-32, TS-33 and TS-34 pass.
  - A real sign-in writes `identity.steamId` (17 digits) to `data/steam.json`, and the same `steamId`/`name` to `data/settings.json`.
- [x] Done — implemented, manual check pending (TS-40, cancel step only). Re-ticked on 2026-12-22 after T-34 (BUG-15): the logout of step 2 keeps the match list.

### T-7: Global auth guard with Host/Origin allowlist  [M]
- Refs: FR-4, DQ-1, R-7, ADR-2
- Depends on: T-6
- Files: `backend/src/steam/auth.guard.ts` (new), `backend/src/app.module.ts`, `backend/test/steam.test.ts`
- Steps:
  1. Export pure `isRequestAllowed(req: { host?: string; origin?: string; method: string }, cfg: { port: number; appOrigin: string }): boolean`:
     - `host` must be in {`localhost:${port}`, `127.0.0.1:${port}`, `new URL(appOrigin).host`}.
     - For methods other than GET and HEAD, an `origin` that is present must be one of `appOrigin`, `http://localhost:${port}` or `http://127.0.0.1:${port}`. A missing `origin` is allowed.
  2. `SteamAuthGuard implements CanActivate` injects `SteamStore`:
     - It gets the request from `ctx.switchToHttp().getRequest()`.
     - If `isRequestAllowed` fails, it throws `ForbiddenException('Request blocked')`.
     - If `req.path.startsWith('/api/auth/')`, it returns true.
     - If `!store.get().identity`, it throws `UnauthorizedException('Sign in with Steam first')`. Otherwise it returns true.
     - It reads `port` and `appOrigin` at call time, from `PORT` and `APP_ORIGIN` with the same defaults as `main.ts` and `AuthService`.
  3. Add `{ provide: APP_GUARD, useClass: SteamAuthGuard }` (from `@nestjs/core`) to `providers`.
  4. Note: until T-8 lands, the frontend shows errors when signed out. This is expected, so don't ship T-7 without T-8.
- Tests: TS-9, TS-10, TS-31, TS-35 (Host header part)
- Verify: `cd backend && node --test --test-name-pattern="guard:" -r ts-node/register/transpile-only test/steam.test.ts` and `npm run build`, then the curl steps of TS-31 and TS-35.
- Done when: TS-9 and TS-10 pass. Signed out, `curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:3100/api/demos` prints `401` and `/api/auth/status` prints `200`. A request with `-H "Host: evil.example:3100"` prints `403`.
- [x] Done

### T-8: Frontend auth state, 401 interceptor and sign-in wall  [M]
- Refs: FR-5, ADR-2, spec behavior 1, 2 and 8
- Depends on: T-1, T-6, T-7
- Files: `frontend/src/app/api.service.ts`, `frontend/src/app/auth.interceptor.ts` (new), `frontend/src/app/app.config.ts`, `frontend/src/app/app.ts`
- Steps:
  1. `Api`:
     - Add `auth = signal<AuthStatus | null>(null)`, `backendDown = signal(false)` and `me = computed(() => this.auth()?.steamId ?? null)`.
     - `loadAuth()` does `GET /api/auth/status`. On success it sets `auth` and sets `backendDown` to false. On any error it sets `backendDown` to true.
     - `logout()` does `POST /api/auth/steam/logout`, then calls `signedOut()`.
     - `signedOut()` sets `auth` to `{ signedIn: false, steamId: null, name: null }`.
     - Leave `settings`, `loadSettings` and `saveSettings` in place for now; T-9 removes them.
  2. In `auth.interceptor.ts`, export `authInterceptor: HttpInterceptorFn`. It does `inject(Api)` inside the function body and wraps `next(req)` with `catchError`. On an `HttpErrorResponse` with status 401, where `req.url` starts with `/api` and isn't `/api/auth/status`, it calls `api.signedOut()`. It always rethrows.
  3. In `app.config.ts`, use `provideHttpClient(withFetch(), withInterceptors([authInterceptor]))`. **Changed by BUG-2 (2026-12-22):** `withXhr()` is used now, because the upload progress needed XHR.
  4. In `Api.stream()`, if `res.status === 401`, call `this.signedOut()` before emitting the error event.
  5. `app.ts`:
     - `ngOnInit` sets `signinFailed` from `new URLSearchParams(location.search).get('signin') === 'failed'`, calls `history.replaceState(null, '', location.pathname)` when that param is present, then calls `api.loadAuth()`. Remove the `loadSettings()` call.
     - The template has four states:
       - `backendDown()`: "Backend not reachable. Is it running on port 3100?" plus a Retry button that calls `loadAuth()`.
       - `auth() === null`: "Loading…".
       - `!auth().signedIn`: the wall card with `<a class="btn primary" href="/api/auth/steam/login">Sign in through Steam</a>` (a plain href, not `routerLink`), the line "Steam sign-in failed, try again" when `signinFailed()` is true, and a note that the app runs locally and only reads your SteamID. Don't render the topbar or the `<router-outlet>`.
       - Signed in: the topbar with nav links Demos and Insights (T-18 adds Valve matches), "Playing as <b>{{ name }}</b>", a Sign out button that calls `api.logout()`, and the `<router-outlet>`.
- Tests: TS-39, TS-41
- Verify: `cd frontend && npm run build`, then walk through TS-39 and TS-41 in the browser.
- Done when:
  - Signed out, http://localhost:4310/insights shows only the wall, and DevTools Network shows no `/api/insights` request. (The lazy page chunk may still load, see Upstream feedback 8.)
  - Opening `/?signin=failed` shows the error and the address bar becomes `/`.
  - After sign-in, the topbar shows "Playing as <name>".
- [x] Done — implemented, manual check pending (TS-39, TS-40, TS-41)

### T-9: Match "View as", Insights and Library on the signed-in account  [M]
- Refs: FR-6, FR-8, FR-9, FR-10, A-3
- Depends on: T-8
- Files: `frontend/src/app/pages/match.ts`, `frontend/src/app/pages/insights.ts`, `frontend/src/app/pages/library.ts`, `frontend/src/app/api.service.ts`, `frontend/src/app/types.ts`
- Steps:
  1. `match.ts`:
     - Remove `pickMe`, `forgetMe` and the "Not you? Change player" button.
     - Add `viewAs = signal<string | null>(null)`, `meInMatch = computed(() => !!this.data()?.players.some(p => p.steamId === this.api.me()))` and `subject = computed(() => this.meInMatch() ? this.api.me() : this.viewAs())`.
     - Use `subject()` in `meTeam`, `diedIn`, `mySide`, the scoreboard `tr.me` highlight and both tab inputs (`[steamId]="subject()!"`).
     - When `!subject()`, render a card with the heading "You're not in this match", the text "View it as one of these players. This choice isn't saved.", and the existing `.pickgrid`. Its buttons call `viewAs.set(p.steamId)`.
     - When `viewAs()` is set, the tab bar shows "Viewing as <name> · change" (`change` calls `viewAs.set(null)`) and the tab label is "Deaths" instead of "My deaths".
  2. `insights.ts`: the effect uses `this.api.me()`. Remove the `@if (!api.settings().steamId)` branch, and change the empty text to "No parsed demos with you in them yet".
  3. `library.ts`: `score()` uses `this.api.me()`.
  4. `Api`: remove `settings`, `loadSettings` and `saveSettings`, plus the `Settings` import. Remove the `Settings` interface from `frontend/src/app/types.ts`. The backend `Settings` stays.
- Tests: TS-38, TS-42, TS-43, TS-44 (upload part)
- Verify: `cd frontend && npm run build`. A Grep for `settings\(\)|saveSettings|loadSettings|pickMe|forgetMe` in `frontend/src` must return no matches. Then walk through TS-42 and TS-43.
- Done when: the build passes and the Grep is empty. TS-42 passes, including an unchanged `data/settings.json` after using "View as".
- [x] Done

### Milestone M1b (T-23..T-28, run before T-10)

### T-23: Parser child process and runner  [M]
- Refs: FR-29, ADR-9, ADR-10, BUG-1
- Depends on: none
- Files: `backend/src/parser/parse-child.ts` (new), `backend/src/parser/parse-runner.ts` (new), `backend/test/demos.test.ts`, `backend/test/fixtures/parse-children/*.js` (new)
- Steps:
  1. `parse-child.ts`:
     - The first statement is `process.on('SIGINT', () => {})`, above the imports, so Ctrl+C can't end the child before the backend.
     - Import only `fs` and `./parse-demo`, never `storage.ts`.
     - Read `[file, demoId] = process.argv.slice(2)`, run `parseDemo(fs.readFileSync(file), demoId)`, and send `{ ok: true, data }` or `{ ok: false, error: String(e?.message ?? e) }` with `process.send(msg, () => process.exit(0))`.
  2. `parse-runner.ts` exports `PARSE_TIMEOUT_MS = 5 * 60_000` and `startParse(file, demoId, opts: { timeoutMs?, entry? } = {}): { result: Promise<MatchData>; kill(): void }`. Copy the `spawn` call from design "Parser isolation". Don't use `fork`, `detached` or `process.execArgv`.
  3. Keep the last IPC message. Settle once, in a `setImmediate` after the child's `close` event. The `error` event also settles it. Resolve only if the exit code is 0 and the message is `ok` with `data.version === MATCH_DATA_VERSION`, `data.demoId === demoId` and at least one round.
  4. Use the error texts from the design table. The time-limit text takes its minutes from `PARSE_TIMEOUT_MS`. Log the exit code or signal to the console only.
  5. The timer sends `SIGKILL` and starts at the spawn. Register `process.once('exit', kill)`. Remove that handler and the timer when the parse settles.
  6. Add fake children as plain `.js` files, so they start without ts-node: `abort`, `exit-0-silent`, `exit-3`, `invalid-message`, `no-rounds`, `hang` (`while (true) {}`) and `valid`. `valid` and `no-rounds` read the version from `process.env.TEST_MATCH_DATA_VERSION`, which the test sets from `MATCH_DATA_VERSION`.
- Tests: TS-58
- Verify: `cd backend && node --test --test-name-pattern="runner:" -r ts-node/register/transpile-only test/demos.test.ts`, then `npm test && npm run build`
- Done when: TS-58 passes, and `backend/dist/parser/parse-child.js` exists after the build.
- [x] Done

### T-24: DemosService parses through the runner  [M]
- Refs: FR-29, FR-10, A-7, BUG-1
- Depends on: T-23
- Files: `backend/src/demos/demos.service.ts`, `backend/test/demos.test.ts`
- Steps:
  1. Add the protected seam `protected startParse = startParse`, and `private current: { id: string; kill(): void } | null = null`.
  2. `enqueue(id)`: set `status = 'queued'`, delete `error`, `save()`, then `this.queue = this.queue.then(() => this.parse(id))`. Remove the now duplicate `save()` before `enqueue` in `add`.
  3. `parse(id)` becomes `async` and never rejects:
     - `const m = this.index[id]`. Return unless `m?.status === 'queued'`. This also skips the second queue entry of a demo that was deleted and uploaded again while it waited.
     - Set `parsing`, `save()`, start the runner on `<id>.dem`, set `current`, and await `result`. Clear `current` in every case.
     - If `this.index[id] !== m`, drop the outcome, whether it is a result or an error.
     - Otherwise, with no `await` in between: `writeJson(parsedFile)`, cache delete, the same meta fields as today, `save()`. Any error gives status `error` and its message.
  4. `remove(id)`: if `current?.id === id`, call `current.kill()` first, then delete as today.
  5. Keep the constructor's re-queue rules. Remove the direct `parseDemo` import and keep `MATCH_DATA_VERSION`, which is not bumped.
  6. Embed the 1,331-byte crash file as the base64 constant from `bugs/BUG-1-tiny-dem-crashes-backend.md` (`zlib.gunzipSync(Buffer.from(…, 'base64'))`). Keep the existing "BUG-1: demos under 16 bytes…" test unchanged.
- Tests: TS-59, TS-60
- Verify: `cd backend && node --test --test-name-pattern="demos queue:|BUG-1:" -r ts-node/register/transpile-only test/demos.test.ts`, then `npm test && npm run build`
- Done when: TS-59, TS-60 and the existing BUG-1 test pass. A Grep for `parseDemo(` in `backend/src` finds only `parse-demo.ts` and `parse-child.ts`.
- [x] Done

### T-25: Live parser checks and time limit  [S]
- Refs: FR-29, A-10, ADR-9, BUG-1, BUG-3
- Depends on: T-24
- Files: `docs/steam-login-match-fetch/dev-log.md`. Only if a check fails: `backend/src/parser/parse-runner.ts`, `backend/src/demos/demos.service.ts`
- Steps:
  1. Run TS-61, TS-62 and TS-63 with the live setup from "Conventions", under `npm run dev` and under `node dist/main.js`.
  2. Run TS-64 and record file size and `parseMs` in `dev-log.md`. Keep 5 minutes if 10 times the slowest result is below it. Otherwise set `PARSE_TIMEOUT_MS` to that value, rounded up to a full minute, and report that spec A-10 needs an update.
  3. If deleting right after an upload fails with `EBUSY` or `EPERM`, make `remove` wait for the child's `close` before deleting, and add a `demos queue:` test for it.
  4. BUG-3 re-check (part of TS-62): record in `dev-log.md` whether it still reproduces. If it does, leave it open. The user accepted it, so don't fix it here.
- Tests: TS-61, TS-62, TS-63, TS-64
- Verify: the commands in those scenarios. Afterwards, `ls -la --time-style=full-iso data data/demos data/parsed` gives the same output as before the task.
- Done when: TS-61 to TS-64 have results in `dev-log.md`, no `parse-child` process is left after any stop in TS-63, and `data/` is unchanged.
- [x] Done

### T-26: Clear the old account on an account switch  [S]
- Refs: FR-27, FR-2, FR-7
- Depends on: T-6
- Files: `backend/src/steam/auth.service.ts`, `backend/test/steam.test.ts`
- Steps:
  1. Add `private clearAccount() { this.store.clear(); }` and use it in `logout()`.
  2. In `handleReturn`, after `resolveName` (the last `await`), read `this.store.get().identity` again. If it exists with a different `steamId`, call `clearAccount()`. Then write the identity and settings as today, with no `await` in between.
  3. T-12 adds the QR and Valve calls to `clearAccount()`.
  4. **Changed by T-34 (BUG-15, ADR-12):** `logout()` no longer uses `clearAccount()`, and the previous account in step 2 becomes `identity?.steamId ?? listOwner`. A null or different value calls `clearAccount(identity)`. A match sets `identity` and `listOwner = null` in one `store.update`.
- Tests: TS-65, and TS-89/TS-90 after T-34
- Verify: `cd backend && node --test --test-name-pattern="auth:" -r ts-node/register/transpile-only test/steam.test.ts`, then `npm test && npm run build`
- Done when: TS-65 (a) to (d) pass.
- [x] Done. Re-ticked on 2026-12-22 after T-34 (BUG-15): the account comparison also reads `listOwner` (step 4).

### T-27: "View as" wording: Overview and AI coach  [S]
- Refs: FR-28, A-9
- Depends on: T-9
- Files: `frontend/src/app/pages/match.ts`, `frontend/src/app/components/coach-tab.ts`, `frontend/e2e/match.spec.ts`
- Steps:
  1. `match.ts`: add `viewedName = computed(() => this.meInMatch() ? null : this.viewAsName() || 'this player')`. Use it in the rounds legend and the "Your team" header, and pass `[viewedName]="viewedName()"` to `app-coach-tab`.
  2. `coach-tab.ts`: add `viewedName = input<string | null>(null)`. Change the intro, the progress line and the input placeholder, and turn `suggestions` into a `computed`. The template then uses `suggestions()`.
  3. Take the exact strings from the design table "'View as' wording (FR-28)". With `null`, every string stays as it is today, character for character.
  4. Don't change prompts, the digest or any request except the message text of a clicked suggestion.
- Tests: TS-69
- Verify: `cd frontend && npm run build && npm run e2e:typecheck && npm run e2e`. One scenario: `npm run e2e -- -g "TS-69"`.
- Done when: TS-69 and the existing TS-42 tests pass, and the build has no new warnings.
- [x] Done

### T-28: "View as" wording: Deaths tab and snapshot  [S]
- Refs: FR-28, A-8
- Depends on: T-27
- Files: `frontend/src/app/types.ts`, `frontend/src/app/components/deaths-tab.ts`, `frontend/src/app/components/snapshot.ts`, `frontend/src/app/pages/match.ts`, `frontend/e2e/match.spec.ts`, `frontend/e2e/support/data.ts`
- Steps:
  1. `types.ts`: add `TAG_HELP_NEUTRAL: Record<DeathTag, string> = { ...TAG_HELP, … }` with the five replaced texts from the design. `TAG_HELP` stays unchanged. This is frontend-only, so there is nothing to mirror in the backend.
  2. `deaths-tab.ts`: add `viewedName = input<string | null>(null)`. `help` becomes a `computed` that picks one of the two maps. The empty state names the player. Pass `[victimLabel]="viewedName() ?? 'YOU'"` to `app-snapshot`.
  3. `snapshot.ts`: add `victimLabel = input('YOU')` and draw `victimLabel().slice(0, 14)`.
  4. `match.ts`: pass `[viewedName]="viewedName()"` to `app-deaths-tab`.
  5. `e2e/support/data.ts`: give the death in `deaths()` a snapshot with the victim and the killer Al (x and y inside 0 to 100, `alive: true`), and add an optional `over` parameter for the first death's fields.
- Tests: TS-70
- Verify: `cd frontend && npm run build && npm run e2e:typecheck && npm run e2e`. One scenario: `npm run e2e -- -g "TS-70"`.
- Done when: TS-70 and all existing e2e tests pass. Then run the M1b exit check from "Milestones".
- [x] Done

### Before M2

### T-29: Message when sign-out fails  [S]
- Refs: FR-7 (failed sign-out), spec behavior 8, BUG-4
- Depends on: T-8 (done). Run before T-10.
- Files: `frontend/src/app/app.component.ts`, `frontend/src/app/app.component.html`, `frontend/e2e/auth.spec.ts`
- Starting state: `signOut()` runs `this.api.logout().catch(() => this.api.loadAuth())`. When `POST /api/auth/steam/logout` fails, the backend has changed nothing, so the reloaded status still says signed in, but the page shows no message.
- Steps:
  1. `app.component.ts`: add `protected signOutFailed = signal(false)`. In `signOut()`, set it to `false` after `api.logout()` succeeds. When it fails, set it to `true` and call `api.loadAuth()` as today.
  2. `app.component.html`: inside the signed-in `<header class="topbar">`, just before the "Sign out" button, add `@if (signOutFailed()) { <span class="loss" role="alert">Sign-out failed, try again</span> }`. The topbar is sticky, so the message is visible after scrolling too. Don't put it on the wall: if the reloaded status says signed out, there is nothing to retry.
  3. `auth.spec.ts`: add the two tests of TS-76, with names starting `TS-76:`. Announce the 500 with `api.expectStatus(500)`.
  4. Don't change `ApiService`, the backend or the "Steam sign-in failed" message.
- Tests: TS-76
- Verify: `cd frontend && npm run build && npm run e2e:typecheck && npm run e2e`. Only this scenario: `npm run e2e -- -g "TS-76"`.
- Done when: TS-76 passes, all earlier e2e tests still pass, and the build has no new warnings.
- [x] Done

### Milestones M2 to M5

### T-10: Share codes and the match-history Web API  [M]
- Refs: FR-12, FR-14
- Depends on: none
- Files: `backend/src/steam/share-code.ts` (new), `backend/src/steam/steam-web-api.ts`, `backend/test/steam.test.ts`
- Steps:
  1. Add `SHARE_CODE_RE = /^CSGO(-[ABCDEFGHJKLMNOPQRSTUVWXYZabcdefhijkmnopqrstuvwxyz23456789]{5}){5}$/` and `AUTH_CODE_RE = /^[A-Z0-9]{4}-[A-Z0-9]{5}-[A-Z0-9]{4}$/`. Callers apply `trim()` to both and `toUpperCase()` to the auth code first.
  2. `decodeShareCode(code)` returns `{ matchId, outcomeId, token }`, with the u64 fields as decimal strings. Port the base-57 `BigInt` algorithm from the `csgo-sharecode` reference implementation. The published example in the unit test is the arbiter.
  3. `nextShareCode(key, steamId, authCode, knownCode, fetchFn = fetch)` calls `GET https://api.steampowered.com/ICSGOPlayers_730/GetNextMatchSharingCode/v1?key=&steamid=&steamidkey=&knowncode=` with `AbortSignal.timeout(10_000)`. It returns one of:
     - `{ kind: 'next', code }` (200 and `nextcode !== 'n/a'`)
     - `{ kind: 'none' }` (202, or `nextcode === 'n/a'`)
     - `{ kind: 'badAuthCode' }` (403)
     - `{ kind: 'badShareCode' }` (412)
     - `{ kind: 'unavailable', status? }` (any other status, or a thrown error)

     Results and error messages never contain the URL.
  4. In `steam.test.ts`, reuse the existing `fakeFetch()` helper and the `ME` constant.
- Tests: TS-6, TS-7
- Verify: `cd backend && node --test --test-name-pattern="sharecode:|webapi:" -r ts-node/register/transpile-only test/steam.test.ts`
- Done when: TS-6 and TS-7 pass.
- [x] Done

### T-11: ValveService config and status view, ValveController  [M]
- Refs: FR-11, FR-12, FR-20, FR-22, FR-23, ADR-6, ADR-7, DQ-2
- Depends on: T-1, T-3, T-7, T-10
- Files: `backend/src/steam/valve.service.ts` (new), `backend/src/steam/valve.controller.ts` (new), `backend/src/app.module.ts`, `backend/test/valve.test.ts`
- Steps:
  1. Export these pure helpers:
     - `maskAuthCode(code)`, which returns `${code.slice(0, 4)}-*****-**${code.slice(-2)}`.
     - `GAME_TYPE_MODES: Record<number, 'premier' | 'competitive'> = {}`, filled only with values confirmed in PQ-2.
     - `classifyMatch({ demoUrl, playerCount, gameType })`, which returns `{ status, mode }`. No `demoUrl` gives `expired`. A `playerCount` that is at least 1 and at most 4 gives `skipped` with mode `wingman`. A `gameType` in the table gives `available` with that mode. Anything else gives `available` with mode null.
     - `toView(m, map?)`, which builds a `ValveMatchView` from an explicit allowlist: `shareCode`, `matchId`, `status`, `playedAt`, `mode ?? null`, `map`, `demoId`, `error`.
  2. `ValveService` injects `SteamStore` and `DemosService`. It has a protected seam `protected nextCode = nextShareCode` (PQ-1) and holds in-memory `checking = false`, `activeDownload: ValveStatus['download'] = null` and `queue: string[] = []`. (The name `download` is taken by the seam that T-17 adds.)
  3. `status(): ValveStatus`:
     - First reconcile: any `added` match with `!demos.has(demoId)` becomes `skipped`. Call `store.update` only if there is such a match, because status is polled. Then read `store.get()` again to build the view.
     - The view's `download` is `activeDownload`.
     - Setup flags: `apiKey: !!process.env.STEAM_API_KEY`, `matchHistory: !!authCode && !!latestShareCode`, `account: !!gc`.
     - `map` comes from `demos.meta(demoId).map`, wrapped in try/catch.
     - Matches are sorted by `playedAt ?? foundAt`, newest first. `connectPending` is false until T-12.
  4. `saveConfig(authCode, shareCode)` checks, in this order:
     - A check is running: 409 `ConflictException('A check is running')`.
     - Auth code format: 400 "Match-history code must look like XXXX-XXXXX-XXXX".
     - Share code format: 400 "Share code must look like CSGO-xxxxx-xxxxx-xxxxx-xxxxx-xxxxx".
     - No key: 400 "Add STEAM_API_KEY to backend/.env and restart the backend".
     - Then one `nextCode(...)` call with `identity.steamId`. `badAuthCode` gives 400 "Steam rejected the match-history code". `badShareCode` gives 400 "That share code doesn't belong to your account or is invalid". `unavailable` gives 502 `BadGatewayException('Steam is not reachable, try again later')`.
     - On success, in one `store.update`: set `fetch = { authCode, latestShareCode: shareCode }`, add `matches[shareCode] = { shareCode, matchId: decodeShareCode(shareCode).matchId, foundAt: now, status: 'pending' }` if it is absent, and set `lastError = null`.
  5. Add `private epoch = 0`. `reset()` increments it and clears `checking`, `activeDownload` and `queue`. It never touches the store and never throws. T-14 and T-17 extend it. `saveConfig` remembers `epoch` before its `nextCode` call and stores nothing if it changed: 409 "Your account changed, try again" (FR-27).
  6. `ValveController` with `@Controller('valve')`: `GET status` and `PUT config` (body `{ authCode, shareCode }`). Register both in `app.module.ts`.
- Tests: TS-12, TS-13, TS-14, TS-15, TS-36 (config part)
- Verify: `cd backend && node --test --test-name-pattern="valve status:|valve config:" -r ts-node/register/transpile-only test/valve.test.ts` and `npm run build`. Signed in, `curl -s http://127.0.0.1:3100/api/valve/status` returns JSON without the strings `demoUrl`, `refreshToken` or `authCode"`.
- Done when: TS-12, TS-13, TS-14 and TS-15 pass. The curl check passes.
- [x] Done

### T-12: QR account connect and logout wiring  [M]
- Refs: FR-7, FR-13, FR-23, FR-27, ADR-4, BUG-4
- Depends on: T-3, T-6, T-11, T-26
- Files: `backend/src/steam/qr-login.service.ts` (new), `backend/src/steam/valve.controller.ts`, `backend/src/steam/valve.service.ts`, `backend/src/steam/auth.service.ts`, `backend/src/app.module.ts`, `backend/package.json`, `backend/test/valve.test.ts`, `backend/test/steam.test.ts`
- Steps:
  1. Run `cd backend && npm install steam-session@^1.9.4`.
  2. `QrLoginService` injects `SteamStore`:
     - It holds at most one `flow = { id, state, qrUrl?, expiresAt?, error?, session? }`.
     - It has a protected seam `protected createSession()`, which returns `new LoginSession(EAuthTokenPlatformType.SteamClient)` with `loginTimeout = 120_000`.
  3. `start(ack: boolean)`:
     - `!ack` gives 400 "Acknowledge the warning first".
     - Cancel any previous flow. `id = crypto.randomUUID()`. Await `session.startWithQR()`, then set `qrUrl = session.qrChallengeUrl`, `expiresAt = now + 120 s` and state `waiting`. Add a hard `setTimeout` cap of 5 min that cancels the flow.
     - Event handling:
       - `remoteInteraction`: state `scanned`.
       - `authenticated`: if `session.steamID.getSteamID64() !== store.get().identity?.steamId`, set state `rejected` with error "This is not the account you signed in with" and drop the session. Otherwise run `store.update(s => s.gc = { refreshToken: session.refreshToken, connectedAt: now, logonId: crypto.randomInt(1, 2 ** 32) })` and set state `approved`. Catch a throw from `update` here, because an uncaught error in an event handler ends the backend: set state `failed` with error "Could not save the login, try again".
       - `timeout`: state `expired`.
       - `error`: state `failed` with error `store.redact(err.message)`.
     - Ignore every event from a flow that isn't the current one or is already finished (`cancelled`, `expired`, `rejected`, `failed`). Check the same after `await session.startWithQR()`, because a cancel can land during it. Otherwise a late `authenticated` could store the old account's token after a switch (FR-27).
     - Clear `qrUrl` and `expiresAt` once the state leaves `waiting`/`scanned`. Never log `qrUrl`, the session or the token.
  4. `get(id)` returns a `ConnectStatus` or 404 `NotFoundException`. `cancel(id?)` calls `cancelLoginAttempt()` and sets state `cancelled` (404 if an `id` is given and unknown). `pending()` returns a boolean.
  5. Controller routes:
     - `POST connect` (body `{ acknowledgedRisks }`) → `qr.start(body?.acknowledgedRisks === true)`
     - `GET connect/:flowId`
     - `DELETE connect/:flowId`
  6. `ValveService` injects `QrLoginService`, and `status().connectPending = qr.pending()`. Register `QrLoginService` in `app.module.ts`, and update the `ValveService` constructor calls in `valve.test.ts`.
  7. `AuthService` injects `ValveService` and `QrLoginService` as its 4th and 5th constructor arguments. Extend the existing helper and **keep its `next` parameter**, which makes an account switch a single save (BUG-4):
     ```ts
     private clearAccount(next: SteamState['identity'] = null) {
       this.store.clear(next); // first: if it throws, sign-out or the switch fails and running work must go on
       this.valve.reset();
       this.qr.cancel();
     }
     ```
     - This order differs from the design, which clears the store last. Nothing awaits in between, so no late result can get in.
     - `logout()` and `handleReturn()` don't change. Both call `clearAccount` through `withPlayer()`, which puts `settings.json` back when the callback throws. So `reset()` and `cancel()` must never throw: catch errors from `cancelLoginAttempt()`.
     - **Changed by T-34 (BUG-15, ADR-12):** `logout()` no longer calls `clearAccount()`. Inside `withPlayer()` it runs `store.update(signedOut)` first, then `valve.reset()` and `qr.cancel()`, in the same "store first" order, so a locked file still leaves running work alone (TS-77). `clearAccount()` is used only by `handleReturn()`, for a different account or a null previous owner.
     - Update the one `new AuthService(...)` call in `steam.test.ts` (in `signedInAsMe`) with fakes for the two services.
  8. In the `valve switch:` and `valve lock:` tests, build an `AuthService` with the real `ValveService` and `QrLoginService`. "OTHER signs in" is `(auth as any).clearAccount({ steamId: OTHER, name: 'Other', signedInAt: '2026-12-21T00:00:00.000Z' })`. The sign-in around it is covered by TS-65.
- Tests: TS-23, TS-36 (connect part), TS-66, TS-77 (a), TS-78 (a). The `auth:` and `BUG-4:` tests must keep passing.
- Verify:
  - `cd backend && node --test --test-name-pattern="qr:|valve switch:|valve lock:" -r ts-node/register/transpile-only test/valve.test.ts`, then `npm test && npm run build`.
  - `curl -s -X POST -H "Content-Type: application/json" -d '{"acknowledgedRisks":true}' http://127.0.0.1:3100/api/valve/connect` returns `"state":"waiting"` and a `qrUrl` that starts with `https://s.team/q/`. `curl -s -X DELETE http://127.0.0.1:3100/api/valve/connect/<flowId>` returns `"state":"cancelled"`.
  - The backend console contains no `s.team/q`.
- Done when: TS-23, TS-65, TS-66, TS-77 (a), TS-78 (a) and all `BUG-4:` tests pass, and the curl flow behaves as described.
- [x] Done — implemented, manual check pending (TS-46, TS-47: approval with a phone). Re-ticked on 2026-12-22 after T-34 (BUG-15): sign-out no longer goes through `clearAccount()` (step 7).

### T-13: Headless GC session module  [M]
- Refs: FR-14, FR-15, FR-16, FR-25, ADR-3, R-1
- Depends on: T-10 (`decodeShareCode`)
- Files: `backend/src/steam/gc-session.ts` (new), `backend/package.json`, `backend/package-lock.json`, `backend/test/valve.test.ts`
- Starting state: the first run was BLOCKED (`dev-log.md`), and the user decided on 2026-12-21: no token renewal (DQ-3) and a `protobufjs` override. Step 0 and the install of `steam-user` 5.3.0 and `globaloffensive` 3.3.0 are done. **Start with step 1.** Event, option and method names below were checked in `backend/node_modules`.
- Steps:
  0. **Done.** The baseline for TS-57 is in `dev-log.md` (T-13). It came from this command, which reads `data/` and writes nothing: `cd backend && node -r ts-node/register/transpile-only -e "const m=require('../data/parsed/1bdc6da8df585b41.json');console.log(JSON.stringify(require('./src/analysis/aggregate').summarizeDeaths(require('./src/analysis/death-analyzer').analyzeDeaths(m,'<player SteamID64>'))))"`
  1. Add the `protobufjs` override:
     - Copy `backend/package.json` and `backend/package-lock.json` to a temp folder outside the repo. Both hold uncommitted work from T-12, so never restore them with git.
     - Add to `backend/package.json`: `"overrides": { "steam-appticket": { "protobufjs": "^7.6.6" } }`. Run `cd backend && npm install`, then `npm ls protobufjs`.
     - If a 6.x version is still listed, delete the folder `node_modules/steam-appticket` and the `package-lock.json` entries whose key is or starts with `node_modules/steam-appticket`, and run `npm install` again. Don't delete the whole lock file.
     - Keep the override only if all of these hold:
       - `npm ls protobufjs` shows no 6.x version and no `invalid`.
       - `npm ls steam-user globaloffensive steam-session` still shows 5.3.0, 3.3.0 and 1.9.4.
       - `node -e "for (const m of ['steam-appticket','steam-user','globaloffensive']) require(m); console.log('ok')"` prints `ok`.
       - `npm test` and `npm run build` pass.
     - Otherwise put both copies back, run `npm install`, log T-13 as BLOCKED with the output, and return to the user. Don't try another version.
     - Record the `npm audit` result in `dev-log.md`. Findings may remain, and they don't block the task.
  2. Create `gc-session.ts`. Load the libraries with `const SteamUser = require('steam-user')` and `const GlobalOffensive = require('globaloffensive')` (no types). Export `CsRunningError`, `TokenError` and `GcTimeoutError`, and:
     ```ts
     withGcSession<T>(opts: {
       refreshToken: string; logonId: number; signal: AbortSignal;
       deps?: { createUser?: (options) => any; createGc?: (user) => any }; // defaults: new SteamUser(options), new GlobalOffensive(user)
       timeouts?: { logon?: number; playing?: number; gc?: number; game?: number }; // 30_000, 3_000, 30_000, 15_000
     }, fn: (requestGame: (shareCode: string) => Promise<any>) => Promise<T>): Promise<T>
     ```
     There is no `onRefreshToken` option.
  3. Checks before a client exists:
     - If `signal.aborted`, throw `Error('Cancelled')`.
     - Check the token, and throw `TokenError` if any rule fails: it is a string with exactly three parts separated by `.`; the middle part, decoded as `base64url`, is a JSON object; `iss === 'steam'`; `aud` is an array containing `'client'`; `sub` matches `/^7656119\d{10}$/`; `exp`, when present, is a number and `exp * 1000 > Date.now()`. Never put the token in the error text. The library makes these checks inside an unawaited callback, where a failure ends the backend.
  4. Run the session:
     - **One way to end it.** Create `ended`, a promise that only rejects, and `end(error)`, which rejects it and remembers the first error. Attach `ended.catch(() => {})`, so it is never an unhandled rejection. Race every wait below, and `fn`, against `ended`.
     - `user = createUser({ dataDirectory: null, autoRelogin: false, renewRefreshTokens: false })`, then `user.webLogOn = () => {}`. From here on, everything runs in `try`/`finally` with the cleanup of step 5.
     - Register these listeners before `logOn()`, because `playingState` can follow `loggedOn` in the same tick. They only settle promises and never call the library:
       - `loggedOn`: sets `sawLoggedOn` and resolves the logon wait.
       - `playingState(blocked)`: `true` calls `end(new CsRunningError())`, at any time until cleanup. `false` resolves the playing wait.
       - `error(e)`: calls `end()`, with a `TokenError` when `e.eresult` is `SteamUser.EResult.InvalidPassword`, `AccessDenied`, `Expired` or `Revoked`, otherwise with `e`.
       - `abort` on `signal`: calls `end(new Error('Cancelled'))`.
       - None for `refreshToken` or `debug`.
     - `user.logOn({ refreshToken, logonID: logonId })`. Wait for `loggedOn`. After `timeouts.logon`: `GcTimeoutError('Steam is not reachable, try again later')`.
     - Wait up to `timeouts.playing` for `playingState`. Steam sends it after a logon only if the account is playing elsewhere, so **silence means "not playing"** and the session goes on. Log `console.log('[gc] playingState', blocked, 'after', ms, 'ms')` for each event, counted from `loggedOn`, and `'[gc] no playingState after', ms, 'ms'` for silence. TS-48 and TS-49 need these lines.
     - `csgo = createGc(user)`. At once register `error` on it (calls `end(e)`) and `connectedToGC`. Then call `user.gamesPlayed([730])` with no second argument, and wait for `connectedToGC`. After `timeouts.gc`: `GcTimeoutError('CS2 servers did not answer, try again later')`.
     - Return the result of `fn(requestGame)`.
     - `requestGame(shareCode)`: if the session has ended or been cleaned up, reject with the remembered error, or `Error('Cancelled')` if there is none. Otherwise listen for `matchList(matches)`, call `csgo.requestGame(shareCode)`, and resolve with the first match whose `String(matchid) === decodeShareCode(shareCode).matchId`. Reject with `GcTimeoutError` after `timeouts.game`, or with the error of `ended`. Remove its listener and timer in every case.
  5. Cleanup in `finally`, never inside a library event, **in this order**. Wrap each library call in its own `try`/`catch`, so that one failure doesn't skip the rest:
     1. `user.logOn = () => {}`. The library repeats an unanswered logon with its own 5 s timer, even after `logOff()` and with `autoRelogin: false`, and the repeat calls `this.logOn(true)`.
     2. If `gamesPlayed([730])` was called, call `user.gamesPlayed([])`. This stops the hello timer of `globaloffensive`.
     3. `user.logOff()`.
     4. Add an empty `error` listener to `user`, and to `csgo` if it exists. Both stay for good, because an `error` event without a listener ends the backend. If `sawLoggedOn` is false, also add a `loggedOn` listener that calls `user.logOff()` inside `setImmediate` (errors ignored), because a late answer can still arrive.
     5. Remove only the listeners registered while running the session (step 4 of this task, not the lasting ones just added), one by one with `off()`, plus the `abort` listener, and clear our own timers. **Never call `removeAllListeners()`**: both libraries have listeners of their own on `user`.
- Tests: TS-21, TS-22, TS-79
- Verify:
  - `cd backend && node --test --test-name-pattern="gc:" -r ts-node/register/transpile-only test/valve.test.ts`, then `npm test && npm run build`.
  - A Grep for `\.removeAllListeners\(|'refreshToken'|'debug'` in `backend/src/steam/gc-session.ts` returns no matches.
- Done when:
  - TS-21, TS-22 and TS-79 pass, and so do `npm test` and `npm run build`.
  - `npm ls protobufjs` shows no 6.x version, and the `npm audit` result is in `dev-log.md`.
- [x] Done

### T-14: Check job, part 1: share-code walk and single flight  [M]
- Refs: FR-14, FR-16, FR-27, ADR-8, BUG-4
- Depends on: T-11, T-12, T-13
- Files: `backend/src/steam/valve.service.ts`, `backend/src/steam/valve.controller.ts`, `backend/test/valve.test.ts`
- Starting state: `ValveService` has the constructor `(store, demos, qr)`, the seam `nextCode`, and the fields `checking`, `epoch`, `activeDownload` and `queue`. `reset()` already increments `epoch` and clears the other three, and `AuthService.clearAccount()` already calls it.
- Steps:
  0. Test setup in `valve.test.ts`:
     - `TestValve` sets a fake `gcSession` in its constructor, as it does for `nextCode`. Without it, a test would log on to real Steam.
     - `withQr()` takes the `answer` function for `nextCode` as an optional parameter.
     - Add a helper for a complete setup: signed in as ME, both codes, `gc`, `STEAM_API_KEY` set with `setApiKey()`, and `CODE` as a `pending` match. `resolvePending()` opens no session without a pending match.
     - Share codes must match `SHARE_CODE_RE` (no `I`, `g`, `l`, `0` or `1`). Use the constants `CODE` and `CODE_2`, and `CSGO-fffff-hhhhh-iiiii-jjjjj-kkkkk` as a third one.
  1. `startCheck(): { started: boolean; status: ValveStatus }`:
     - If any setup flag is false: 400 "Finish setup first".
     - If `checking`: return `{ started: false }`.
     - Otherwise set `checking = true`, create `checkAbort = new AbortController()`, start a 3-min `setTimeout` that calls `checkAbort.abort()`, and start `runCheck()` without awaiting it. Its `.catch` stores the redacted error as `lastError`.
     - That save can throw too. Catch it and only log the redacted text, so the job never rejects.
  2. The controller's `POST check` uses `@Res({ passthrough: true })` and sets `res.status(started ? 202 : 200)`.
  3. `runCheck()` step 1 loops at most 200 times over `nextCode(key, steamId, authCode, latestShareCode)`. Read `latestShareCode` from `store.get()` again on every pass, because `update()` replaces the state. `nextCode` takes no signal, so before every pass throw `Error('Cancelled')` if this check's own signal is aborted. Otherwise the 3-minute cap wouldn't stop the walk:
     - `next`: in one `store.update`, add a `pending` match (with decoded `matchId` and `foundAt`) if it is absent, and set `latestShareCode = code`.
     - `none`: stop.
     - `badAuthCode`: `fetch.authCode = null`, `lastError = 'Re-enter your match-history code'`, then end.
     - `badShareCode`: `fetch.latestShareCode = null`, `lastError = 'Steam rejected the saved share code. Re-enter it.'`, then end.
     - `unavailable`: `lastError = 'Steam is not reachable, try again later'`, then end.

     Set `lastCheckAt = now` and `lastError = null` only when the walk completes. In `finally`, set `checking = false` and clear the timer. A save that fails ends the check through the `.catch`. Nothing is lost, because the next check continues from the last saved code.

     After a completed walk, call `resolvePending()`. Add the protected seam `protected gcSession = withGcSession` (T-13). When a match is `pending`, `resolvePending()` calls `gcSession({ refreshToken, logonId, signal: checkAbort.signal }, async () => {})`. T-15 fills in the callback. TS-16 and TS-17 already need the session call.
  4. `reset()` also calls `checkAbort?.abort()`.
  5. Late results (FR-27): `runCheck()` keeps its own `epoch` and `AbortController` in local variables. After every `await`, in the `.catch` and in `finally`, it compares its `epoch` with `this.epoch`. On a mismatch it stops and writes nothing: no store update, no `checking = false`, no `lastError`. It clears only its own timer.
  6. `saveConfig()`: a check can start while it waits for Steam. Right after the existing `epoch` comparison that follows `await this.nextCode(...)`, add `if (this.checking) throw new ConflictException('A check is running')`. Keep the same check at the top.
     - A running check therefore always wins, and the user saves again when it is done.
     - A check that started and also ended during the wait needs no rule. The submitted code is stored, the next check walks on from there, and known matches are kept.
- Tests: TS-15 (g), TS-16, TS-17, TS-19 (auth-code part), TS-36 (check line), TS-67 (a, b), TS-77 (b), TS-78 (b)
- Verify: `cd backend && node --test --test-name-pattern="valve config:|valve check:|valve switch:|valve lock:" -r ts-node/register/transpile-only test/valve.test.ts`, then `npm test && npm run build`. Run the check line of TS-36 against the live setup.
- Done when: TS-15 (g), TS-16, TS-17, TS-67 (a, b), TS-77 (b), TS-78 (b) and the auth-code case of TS-19 pass. TS-67 (b) fails when `this.valve.reset()` is commented out in `AuthService.clearAccount()` (try it once, then restore the line).
- [x] Done

### T-15: Check job, part 2: GC resolve, classification and error mapping  [M]
- Refs: FR-14, FR-15, FR-16, FR-23, ADR-7, DQ-3 (the token is never renewed), DQ-4
- Depends on: T-13, T-14
- Files: `backend/src/steam/valve.service.ts`, `backend/test/valve.test.ts`
- Steps:
  1. Fill in the callback of the `gcSession` call that T-14 added to `resolvePending()` (step 2). A check never writes `gc.refreshToken`. The only change it makes to `gc` is setting it to null on a `TokenError` (step 3).
  2. In the session callback `async requestGame => …`, take the share codes of the pending matches first, then handle each in turn, with a 1 s gap and a stop when `signal.aborted`. Write results with `store.update(s => Object.assign(s.matches[shareCode], …))`, never through a match object read earlier:
     - `game = await requestGame(shareCode)`.
     - `rs = game.roundstatsall ?? []`, `last = rs[rs.length - 1]`. Use index access, not `.at()`, because the backend lib is ES2021.
     - `demoUrl = last?.map`, `playedAt = new Date(game.matchtime * 1000).toISOString()` (when `matchtime` is present), `gameType = last?.reservation?.game_type`, `playerCount = last?.reservation?.account_ids?.length`.
     - Apply `classifyMatch` and save after each match.
     - A `GcTimeoutError` from `requestGame` leaves the match `pending` and continues with the next one. Let every other error through, because it means the session has ended.
     - Log the raw `gameType`/`playerCount` once per match with `console.log('[valve] match', matchId, 'gameType', gameType, 'players', playerCount)` for PQ-2. These are not secrets.
  3. Error mapping around the session:
     - `CsRunningError`: `lastError = 'CS2 is running on your account. Close it and try again.'`, and matches stay `pending`.
     - `TokenError` (the stored token is malformed or expired, or Steam refused it): `gc = null` and `lastError = 'Reconnect your Steam account'`. The user then scans a new QR code.
     - Anything else: `lastError = store.redact(String(e.message))` and `console.warn('[valve] check failed:', thatRedactedText)`.
  4. The user runs one real check covering a recent Premier and a recent Competitive match (PQ-2). Fill in `GAME_TYPE_MODES` from the logged `gameType` values, and make `toView` use `m.mode ?? GAME_TYPE_MODES[m.gameType ?? -1] ?? null` (today it is `m.mode ?? null`; the agent makes this change without waiting for the real check), so matches resolved before the table was filled get their label without a new check.
  5. Apply the `epoch` rule from T-14 here too: after each `requestGame` and each 1 s gap, and in the error mapping. Without it, a late `TokenError` would clear the token of the new account (FR-27).
- Tests: TS-18, TS-19, TS-20, TS-48 (curl variant), TS-49, TS-67 (c)
- Verify:
  - `cd backend && node --test --test-name-pattern="valve check:|valve switch:" -r ts-node/register/transpile-only test/valve.test.ts` and `npm run build`.
  - For the user, with a real token and real codes (order under M3 in "Milestones"): run `curl -s -X POST http://127.0.0.1:3100/api/valve/check`, then poll `curl -s http://127.0.0.1:3100/api/valve/status` until `"checking":false`.
- Done when:
  - TS-18, TS-19, TS-20 and TS-67 pass.
  - A real check lists at least one match with status `available` or `expired`, and `playedAt` set.
  - `GAME_TYPE_MODES` holds the logged Premier and Competitive values, and `/api/valve/status` returns `"mode":"premier"` and `"mode":"competitive"` for those two matches.
  - Desktop Steam on the same PC stays signed in during the check (no "logged in elsewhere" prompt).
- [x] Done — implemented, manual check pending (TS-48, TS-49)

### T-16: Streaming bz2 download  [M]
- Refs: FR-17, FR-18, ADR-5
- Depends on: none
- Files: `backend/src/steam/download.ts` (new), `backend/package.json`, `backend/test/valve.test.ts`
- Steps:
  1. Run `cd backend && npm install unbzip2-stream@^1.4.3`, and import it with `const unbzip2Stream = require('unbzip2-stream')` (it has no types).
  2. Export `NotFoundError`.
  3. `downloadDemo(url, destPath, onProgress: (pct: number | null) => void, signal)`:
     - `res = await fetch(url, { signal })`. A 404 throws `NotFoundError`. Any other non-OK status throws `Error(\`Replay server answered HTTP ${status}\`)`.
     - `total = Number(res.headers.get('content-length')) || null`.
     - Run `pipeline(Readable.fromWeb(res.body as any), byteCounter, unbzip2Stream(), fs.createWriteStream(destPath))`. `byteCounter` is a pass-through `Transform` that calls `onProgress` only when the integer percentage changes (or with `null` when `total` is unknown).
     - Wrap errors raised by the bz2 stage as `Error('Decompression failed')`. On any error, run `fs.rmSync(destPath, { force: true })` and rethrow.
  4. The test fixture is a base64 constant holding the bzip2 of `hello demo\n` (PQ-3), served by a local `http.createServer` on port 0.
- Tests: TS-24
- Verify: `cd backend && node --test --test-name-pattern="download:" -r ts-node/register/transpile-only test/valve.test.ts` and `npm run build`
- Done when: TS-24 passes, including no file left at `destPath` after the 404, garbage and abort cases.
- [x] Done

### T-17: Download queue, startup recovery and logout cleanup  [M]
- Refs: FR-7, FR-17, FR-18, FR-19, FR-20, FR-21, FR-23, FR-27, FR-29
- Depends on: T-1, T-11, T-12, T-14, T-16, T-24
- Files: `backend/src/steam/valve.service.ts`, `backend/src/steam/valve.controller.ts`, `backend/test/valve.test.ts`
- Steps:
  0. Test setup in `valve.test.ts`:
     - `TestValve` sets a fake `download` in its constructor, so no test contacts Valve's servers.
     - `fakeDemos()` gets an `add` that records its arguments and registers the returned id, so `has(id)` is true afterwards. Otherwise `status()` turns the `added` match into `skipped`.
     - Give each match its own `matchId`. `valveMatch()` uses `'1'` for all of them, and the part file is named after it.
  1. Add the protected seam `protected download = downloadDemo`. The progress shown in `status()` is the separate field `activeDownload` (T-11).
     - Add `private async saveWithRetry(epoch: number, fn: (s: SteamState) => void): Promise<boolean>`. It returns false without writing if `epoch !== this.epoch`. Otherwise it calls `store.update(fn)` at once. If that throws, it logs the redacted text once and tries again every second, checking `epoch` each time. The worker and the startup recovery use it for every save, so a locked `steam.json` can't leave a match `downloading` with no worker, and the job never rejects.
  2. `requestDownload(shareCode)`:
     - Reconcile first with the existing `skipDeleted()`.
     - Unknown share code: 404 "Unknown match".
     - Status not `available`/`failed`: 409 "This match is <status>".
     - Otherwise save `queued` with `store.update` **first**. If that throws, the request fails and nothing is queued. Then push the share code onto `queue`, start the worker if it is idle, and return `status()`.
  3. Worker loop, one match at a time. A `working` flag marks it as busy from its start until its queue is empty. `reset()` clears the flag, and a worker with an old `epoch` never touches it:
     - Read the match from `store.get()` again. Save `downloading`, and set `this.activeDownload = { shareCode, pct: 0 }`, `dlAbort = new AbortController()` and `part = path.join(DIRS.tmp, \`valve-${matchId}-${epoch}.dem.part\`)`. The `epoch` in the name keeps an old download from deleting a new one's file.
     - A missing `demoUrl` gives `failed` with "No demo URL, run Check now again".
     - Otherwise `await this.download(demoUrl, part, pct => { if (epoch === this.epoch) this.activeDownload.pct = pct; }, dlAbort.signal)`, then `meta = await demos.add(part, \`match730_${matchId}.dem\`, { source: 'valve', shareCode, playedAt })`. Set `demoId = meta.id` and `added`, and delete `error`.
     - `demos.add` moves the part file away and queues the parse. A locked `index.json` doesn't make it fail, because `DemosService` saves the index again later.
     - `NotFoundError` gives `expired`. Any other error gives `failed` with `error = store.redact(e.message)`.
     - In every case: remove `part` with `fs.rmSync(part, { force: true })` (log a failure, don't throw), save the outcome with `saveWithRetry`, then set `this.activeDownload = null`.
     - Late results (FR-27): remember `epoch` and the `AbortController` in local variables, and compare `epoch` after every `await`, in the progress callback, in `catch` and in `finally`. On a mismatch, delete only the own `part` file, leave the store and `this.activeDownload` alone, and end the worker. If the switch lands while `demos.add` is finishing, the demo stays in the Library and no match entry is stored.
     - A demo that crashes the parser is not a download failure. The match stays `added`, and the Library shows "Parse failed" (FR-29).
  4. Startup recovery in the constructor body, which is empty today: `downloading`/`queued` matches go back to `available`, saved with `void this.saveWithRetry(...)` and only if there are any. Its first try is synchronous, so normally this is done before the first request, and a locked file doesn't stop the start. Delete every `DIRS.tmp` entry that matches `/^valve-.*\.part$/`. Leave every other file in `data/tmp` alone (multer uses it). **Changed by T-34:** the local `isInterrupted` lambda moves to `steam-store.ts` as the exported `isInterrupted(m)`, because sign-out applies the same rule. The startup behavior is unchanged (TS-28, TS-78 (d)).
  5. `reset()` already empties `queue` and clears `activeDownload`. Add: clear `working`, call `dlAbort?.abort()` and delete `valve-*.part` files. Skip a file that can't be deleted because it is still open. The download's own cleanup removes it. `reset()` still must not throw (T-12). **Changed by T-34 (BUG-15):** on a sign-out, `reset()` still aborts and cleans up as here, but the store keeps the matches: `signedOut()` has already set the interrupted ones back to `available` (with their `demoUrl`) in the same write that removed the identity. On an account switch `store.clear()` still removes them.
  6. The controller's `POST matches/:shareCode/download` calls `requestDownload`.
- Tests: TS-13 (last assertion: `requestDownload` gives 409, added to the existing `valve status:` test), TS-25, TS-26, TS-27, TS-28, TS-29, TS-36 (download line), TS-51 (curl variant), TS-53, TS-54, TS-68, TS-77 (c), TS-78 (c, d)
- Verify:
  - `cd backend && node --test --test-name-pattern="valve status:|valve download:|valve startup:|valve reset:|valve switch:|valve lock:" -r ts-node/register/transpile-only test/valve.test.ts`, then `npm test` and `npm run build`. Run the download line of TS-36 against the live setup.
  - Real run, for the user: `curl -s -X POST http://127.0.0.1:3100/api/valve/matches/<CSGO-…>/download`, then poll status until the match is `added`. `curl -s http://127.0.0.1:3100/api/demos` shows the new demo with `"source":"valve"`, and `ls data/tmp` shows no `valve-*.part`.
- Done when: TS-13 with its last assertion, TS-25 to TS-29, TS-68, TS-77 and TS-78 pass. One real Valve replay downloads, decompresses and parses to `ready` (this verifies ADR-5 on real data).
- [x] Done — implemented, manual check pending (TS-51, TS-53, TS-54). Re-ticked on 2026-12-22 after T-34 (BUG-15): a sign-out during a download keeps the match as `available` (step 5, TS-54, TS-77 (c)), and step 4's rule is in `isInterrupted()`.

### T-18: Valve page: route, nav link, checklist and config form  [M]
- Refs: FR-11, FR-12, spec behavior 5a and 5b
- Depends on: T-8, T-11
- Files: `frontend/src/app/api.service.ts`, `frontend/src/app/app.routes.ts`, `frontend/src/app/app.component.html`, `frontend/src/app/pages/valve/valve.component.ts`, `.html` and `.scss` (all new), `frontend/e2e/valve.spec.ts` (new), `frontend/e2e/support/data.ts` (add `valveStatus(over?: Partial<ValveStatus>)`, which returns an idle status with setup incomplete and no matches)
- Steps:
  1. Add these `ApiService` methods, each with `firstValueFrom`:
     - `valveStatus()` → GET `/api/valve/status`
     - `saveValveConfig(authCode, shareCode)` → PUT `/api/valve/config`
     - `startConnect()` → POST `/api/valve/connect` with `{ acknowledgedRisks: true }`
     - `connectStatus(flowId)` → GET `/api/valve/connect/:flowId`
     - `cancelConnect(flowId)` → DELETE `/api/valve/connect/:flowId`
     - `checkNow()` → POST `/api/valve/check`
     - `downloadMatch(shareCode)` → POST `/api/valve/matches/:shareCode/download`
  2. Add `{ path: 'valve', loadComponent: () => import('./pages/valve/valve.component').then((m) => m.ValveComponent) }` to `app.routes.ts` before `**`. Add a "Valve matches" link after "Insights" in the `<nav>` of `app.component.html`.
  3. `ValveComponent` (selector `app-valve`, `templateUrl`, `styleUrl`) with `FormsModule`. Reuse the global classes from `styles.scss` (`card`, `row`, `muted`, `loss`, `chip`, `btn`):
     - Signals: `status`, `loadError`, `saving`, `authCode`, `shareCode`, `authCodeError`, `shareCodeError` and `formError`.
     - Show "Loading…" while `status() === null`, and `loadError` with a Retry button if the load fails. `GET /api/valve/status` can answer 500 for a moment, when a fetched demo was deleted while `steam.json` is locked, and the next request works.
     - Item (a), read-only: the `.env` line `STEAM_API_KEY=...`, a link to https://steamcommunity.com/dev/apikey, and "restart the backend after editing .env".
     - Item (b): the form. On save, send `authCode().trim().toUpperCase()` and `shareCode().trim()`, because the backend refuses spaces and a lowercase auth code. Never change the case of the share code, which is case-sensitive. On a 400, a message that starts with "Match-history" goes to `authCodeError`, a message that starts with "Share code" or "That share code" goes to `shareCodeError`, and anything else goes to `formError`. Show the help link https://help.steampowered.com/en/wizard/HelpWithGameIssue/?appid=730&issueid=128. When the item is done, show `authCodeMasked` and a "Change" toggle.
     - Item (c): a placeholder until T-19, plus the note "The Steam mobile app is required to fetch matches."
- Tests: TS-71, TS-45 (real Steam answers only)
- Verify: `cd frontend && npm run build && npm run e2e:typecheck && npm run e2e`. The user walks through TS-45 with real codes.
- Done when: the build and the whole e2e suite pass, including TS-71. An invalid auth code shows its error under the auth-code field. Valid codes switch (b) to done and show the masked code.
- [x] Done — implemented, manual check pending (TS-45, real codes)

### T-19: Connect component with QR code  [M]
- Refs: FR-13, spec behavior 5c, ADR-4
- Depends on: T-12, T-18
- Files: `frontend/src/app/components/valve-connect/valve-connect.component.ts`, `.html` and `.scss` (all new), `frontend/src/app/pages/valve/valve.component.ts` and `.html`, `frontend/package.json`, `frontend/e2e/valve.spec.ts`
- Steps:
  1. Run `cd frontend && npm install lean-qr@^2.7.4`.
  2. `ValveConnectComponent` (selector `app-valve-connect`):
     - Signals and refs: `ack = signal(false)`, `flow = signal<ConnectStatus | null>(null)`, `error`, and `canvas = viewChild<ElementRef<HTMLCanvasElement>>('qr')`. Add `connected = output<void>()`.
     - Show these four warning points (spec behavior 5c), with a checkbox bound to `ack`. The Connect button is disabled until `ack()` is true.
       - "This signs your own Steam account into a background Steam session on this PC"
       - "During "Check now" it can interrupt CS2 if you are playing on this account"
       - "A login token for your account is saved unencrypted in the app's data folder, and anyone with access to that folder can use your account"
       - "You can revoke it at any time with Sign out, or on Steam via "Deauthorize all other devices""
  3. Connect calls `api.startConnect()` (`ApiService`, T-18) and stores the result in `flow`. While the state is `waiting`/`scanned`, poll `connectStatus(flowId)` every 2 s with `setInterval`. An `effect` calls `generate(qrUrl).toCanvas(canvas)` (`generate` from `lean-qr`, `canvas` is the native element) when both `qrUrl` and the canvas exist.
  4. UI per state:
     - `waiting`: the QR code, "Waiting for approval in the Steam app…" and Cancel (`cancelConnect`).
     - `scanned`: "Approve the login in the Steam app".
     - `expired`: "Show new code" (starts a new flow).
     - `rejected`: "This is not the account you signed in with".
     - `failed`: the error plus Try again.
     - `approved`: emit `connected`, and the parent reloads its status.
     - `cancelled`: back to the Connect button.

     Cancel stores the answer of the DELETE in `flow` and shows its state. Don't assume `cancelled`: if the login was approved just before, the DELETE answers `approved`, which is handled like any other approval. A login that already ended in another way keeps its state too.
  5. `ValveComponent` shows `<app-valve-connect (connected)="…">` in place of the T-18 placeholder for item (c). When `setup.account` is true, it shows "Connected" plus a Reconnect button that opens the same component.
  6. `ngOnDestroy` clears the interval and cancels a pending flow. There is no password or username input anywhere.
- Tests: TS-72, TS-46, TS-47
- Verify: `cd frontend && npm run build && npm run e2e:typecheck && npm run e2e`. A Grep for `type="password"` in `frontend/src` must return no matches. Walk through TS-46 with a phone, then TS-47 with the second Steam account.
- Done when: the e2e suite passes, including TS-72. TS-46 and TS-47 pass on a real phone, the Grep is empty, and leaving the page during `waiting` makes `GET /api/valve/connect/<id>` report `cancelled`.
- [x] Done — implemented, manual check pending (TS-46, TS-47: approval with a phone)

### T-20: Check now and match list  [M]
- Refs: FR-14, FR-17, FR-22, R-3, spec behavior 6 and 7
- Depends on: T-15, T-17, T-18
- Files: `frontend/src/app/pages/valve/valve.component.ts`, `.html` and `.scss`, `frontend/e2e/valve.spec.ts`
- Steps:
  1. In `ValveComponent`, add `canCheck = computed(...)`, true when all three `setup` flags are true and `checking` is false, and `stale = computed(() => !lastCheckAt || Date.now() - Date.parse(lastCheckAt) > 7 * 86_400_000)`. Show the stale hint only when `lastCheckAt` is set and older than 7 days.
  2. The Check now button is disabled unless `canCheck()`, and shows "Checking…" while `checking`. Next to it, show "Last checked: {{ lastCheckAt | date: 'MMM d, HH:mm' }}", the stale hint "Valve deletes replays after a few weeks. Check regularly." and `lastError` in red.
  3. Match rows show `playedAt | date`, the mode label ("Premier", "Competitive" or "mode unknown"; `wingman` shows "Wingman"), the map once known, and this per-status UI:
     - `pending`: "Not resolved yet, check again"
     - `available`: a Download button
     - `queued`: "Waiting…"
     - `downloading`: "Downloading 42%" (without the number when `pct` is null). The percentage is in `status().download`, not on the match.
     - `added`: a link to `/match/:demoId`
     - `expired`: "Valve no longer has this demo"
     - `skipped`: "Skipped"
     - `failed`: the error and a Retry button

     Download and Retry call `downloadMatch` and replace `status` with the response. An error message from the request (404, 409 or 500) shows inline on the row.
  4. Polling: `setInterval(1500)` reloads status only while `checking || download || some(queued|downloading)`. It starts after any action and is cleared when idle and in `ngOnDestroy`. A failed poll keeps the last status and tries again on the next tick, without an error message (see the short 500 described in T-18).
  5. Empty states: with setup incomplete, show only the checklist. With setup complete and no matches, show "No matches yet. Play a Premier or Competitive match, then Check now." **Changed by T-34 (BUG-15, design "Frontend", spec feedback 15):** the "Your matches" card shows whenever setup is complete **or** `matches.length > 0`, so a list kept across a sign-out shows, and downloads, while setup is incomplete. With setup incomplete and no matches, only the checklist shows, as before.
- Tests: TS-73, TS-48, TS-50, TS-51 (UI part), TS-52 (Valve side)
- Verify: `cd frontend && npm run build && npm run e2e:typecheck && npm run e2e`, then walk through TS-48 and TS-51 with real Steam.
- Done when: the e2e suite passes, including TS-73 with its "no polling when idle" case. TS-48 and TS-51 pass through the UI.
- [x] Done — implemented, manual check pending (TS-48 to TS-52 with real Steam). Re-ticked on 2026-12-22 after T-34 (BUG-15): the match list no longer requires a complete setup (step 5).

### T-21: Library: Valve badge, played-at date and download line  [S]
- Refs: FR-26, spec behavior 7
- Depends on: T-9, T-17, T-18
- Files: `frontend/src/app/pages/library/library.component.ts`, `.html` and `.scss`, `frontend/e2e/library.spec.ts`, `frontend/e2e/support/fixtures.ts`
- Steps:
  0. In the same commit, give `FakeApi` a default answer for `GET /api/valve/status`: `{ json: valveStatus() }` from `support/data.ts` (T-18). A spec can still replace it with `api.on`. Without it, every spec that opens the Library fails with "No fake answer for GET /api/valve/status".
  1. In `library.component.html`, show a `<span class="badge">Valve</span>` when `d.source === 'valve'`. No `.badge` style exists yet, so add it to `library.component.scss`. The date shows `(d.playedAt ?? d.uploadedAt) | date: 'MMM d, HH:mm'`.
  2. In `LibraryComponent`, add `valve = signal<ValveStatus | null>(null)`, loaded on init with `ApiService.valveStatus()` (T-18) and errors ignored. `valveActive = computed(() => !!valve()?.download || !!valve()?.matches.some(m => m.status === 'queued' || m.status === 'downloading'))`. `busy` becomes `parse states || valveActive()`, and the 1.5 s tick refreshes both demos and the Valve status.
  3. While `valve()?.download` is set, show "Downloading a match from Valve… {{ pct }}%" (without the % when `pct` is null).
  4. The drop-zone hint becomes "or click to choose .dem files. To fetch your Premier and Competitive matches, use Valve matches.", with a `routerLink="/valve"` that has `(click)="$event.stopPropagation()"`.
- Tests: TS-74, TS-44, TS-51 (Library part)
- Verify: `cd frontend && npm run build && npm run e2e:typecheck && npm run e2e`
- Done when: the whole e2e suite passes, including TS-74. The badge appears only on Valve demos. The download line shows during a download. The fetched demo appears and moves to `ready` without a manual reload.
- [x] Done

### T-22: Docs and final audits  [S]
- Refs: FR-23, FR-24, FR-25, FR-27, FR-29, DoD
- Depends on: T-1..T-21, T-23..T-29
- Files: `README.md`, `CLAUDE.md`
- Steps:
  1. README:
     - Steam sign-in.
     - The "Valve matches" setup: `STEAM_API_KEY` from https://steamcommunity.com/dev/apikey, the auth code and share code help link, and QR approval with the Steam mobile app.
     - The warning summary (R-1, R-2), and that the Steam login expires after a while and then needs a new QR code.
     - `.env` keys `STEAM_API_KEY`, `APP_ORIGIN` and `HOST`.
     - The backend now binds to 127.0.0.1 only.
     - Manual download from CS2 becomes optional.
  2. CLAUDE.md. The Playwright commands and the frontend file rules are already there. Add or change:
     - The `backend/src/steam/` folder and `data/steam.json` in the storage list.
     - The global guard and Host/Origin allowlist.
     - "Me" resolution is now the signed-in account (`settings.json` mirrors it). Replace the "Pick your player first" wording.
     - Env vars must be read at call time.
     - The new test files and the `test/helpers/temp-data-dir` rule. `npm test` runs all backend tests, not only the analyzer tests.
     - Data files: `writeJson` retries a locked file for about 100 ms and then throws. `readJson` returns the default only for a missing file and otherwise throws `UnreadableFileError`, which must not be turned into a default. `SteamStore.update()` replaces the state object.
     - Frontend `ApiService.auth`/`me` and `authInterceptor`, and `pages/valve/` in the list of lazy routes.
     - Parsing: replace "synchronous and CPU-heavy" with one child process per demo (`parse-child.ts`, `parse-runner.ts`, `PARSE_TIMEOUT_MS`, why `spawn` and not `fork`). Keep the queue, re-queue and `MATCH_DATA_VERSION` notes.
     - Playwright: `FakeApi` answers `GET /api/valve/status` by default (T-21).
     - An account switch clears `steam.json` through `AuthService.clearAccount()`.
     - `gc-session.ts` relies on internals of `steam-user` and `globaloffensive`, and `backend/package.json` overrides `protobufjs` for `steam-appticket`. Recheck both when one of these packages is upgraded.
  3. Run TS-55, TS-56, TS-57 and TS-75, plus the full manual end-to-end walkthrough.
- Tests: TS-55, TS-56, TS-57, TS-75
- Verify: the commands under "Verification → Full feature".
- Done when: README and CLAUDE.md mention `STEAM_API_KEY`, `APP_ORIGIN`, `HOST`, `data/steam.json` and the 127.0.0.1 default. CLAUDE.md mentions `parse-child.ts` and `UnreadableFileError`, and no longer says that parsing is synchronous. TS-55, TS-56, TS-57 and TS-75 pass. Every Definition of Done box is ticked.
- [ ] Done — implemented; TS-55, TS-56, TS-57 and TS-75 passed on 2026-12-22 (user). Not ticked yet: the walkthrough (steps 13 to 16 skipped) and the Definition of Done.

### M6 Mode labels (new on 2026-12-22)

Starting state, checked in the code on 2026-12-22: `rankType` and `rankTypes` appear nowhere in `backend/src` or `frontend/src`. `MATCH_DATA_VERSION = 1` (`parse-demo.ts` line 16). `GAME_TYPE_MODES` in `valve.service.ts` is `{}` and is used by `classifyMatch` and `toView`, and `valve.test.ts` imports it (TS-14 and the "resolves pending matches" test). `ValveService.mapOf` returns only `DemoMeta.map`. The Valve page renders `{{ m.mode ? modes[m.mode] : 'mode unknown' }}` (`valve.component.html` line 153), and its `active` computed polls only for a check or a download. The library has two demos, `3a064b52e02dbaab` (reports kept) and `b613b969282fd665` (the user's `added` Premier match). `1bdc6da8df585b41` is no longer in `data/` (see Upstream feedback 18).

### T-30: Rank type in MatchData and the parser, version 2  [M]
- Refs: FR-14 (step 2, mode), FR-29 (re-parse path), ADR-7 ("Parser"), ADR-11 (option A), DQ-5
- Depends on: T-23..T-25 (done)
- Files: `backend/src/types.ts`, `frontend/src/app/types.ts`, `backend/src/parser/parse-demo.ts`, `backend/test/demos.test.ts`, `backend/test/analyzer.test.ts`
- Steps:
  1. `MatchData` in both `types.ts` files gains, right after `map`, `rankType: number | null;` with the comment "Raw CS2 rank type shared by the players (11 Premier, 12 Competitive, 7 Wingman), or null if missing or mixed. Not used by the analysis, the digest or the match endpoints." Keep the two copies identical.
  2. In `parse-demo.ts`, set `MATCH_DATA_VERSION = 2` and add `'comp_rank_type'` to the `props` array (line 154). Don't add a new `parseTicks` call.
  3. Add and export `sharedRankType(rows: Row[]): number | null`: keep rows where `sid(r.steamid)` and `sideFromTeamNum(r.team_num)` are both set; read `r.comp_rank_type`; ignore values that are not finite numbers or are `<= 0`; return the value if exactly one distinct value is left, otherwise `null`. Export `Row` too if the test needs it.
  4. In the returned object, add `rankType: sharedRankType(tickRows)` right after `map`, so the key order of the other fields doesn't change.
  5. `analyzer.test.ts` `match()` helper: add `rankType: null` next to `version` and leave `version: 1` alone (the analyzer never reads it). `demos.test.ts` `parsed()` helper: add `rankType: null`.
  6. Don't change `digest.ts`, `death-analyzer.ts`, `aggregate.ts` or any controller: the field isn't shown or sent anywhere new (design "MatchData (ADR-7)").
- Tests: TS-80
- Verify: `cd backend && node --test --test-name-pattern="rank type:" -r ts-node/register/transpile-only test/demos.test.ts`, then `cd backend && npm test && npm run build`, then `cd frontend && npm run build && npm run e2e:typecheck`.
- Done when: TS-80 passes, `npm test` and both builds pass, and `grep -n "MATCH_DATA_VERSION = 2" backend/src/parser/parse-demo.ts` finds the line.
- [x] Done

### T-31: DemoMeta.rankType and the one-time re-parse  [S]
- Refs: FR-26, FR-29, ADR-7 ("Raw value stored, mapped on read"), ADR-11, DQ-5
- Depends on: T-30
- Files: `backend/src/demos/demos.service.ts`, `frontend/src/app/types.ts` (`DemoMeta` copy), `backend/test/demos.test.ts`
- Steps:
  1. `DemoMeta` (backend and the frontend copy) gains `rankType?: number; // raw CS2 rank type from MatchData (ADR-7)`.
  2. In `DemosService.parse`, after the existing `Object.assign(m, {...})` on success: `if (typeof data.rankType === 'number') m.rankType = data.rankType; else delete m.rankType;`. Nothing changes on failure: the `error` branch keeps whatever `rankType` the entry had (T-32 ignores it unless the demo is `ready`).
  3. No new startup rule. The existing constructor check already gives the one-time re-parse, and the plan relies on its current behavior:
     - `ready` with a version 1 parsed file → `needsParse` is true → queued once. After the parse the file has version 2, so the next start doesn't queue it again.
     - `queued` or `parsing` (interrupted) → queued as before, and parsed with version 2.
     - `error` → not re-queued (FR-29: a crash file isn't parsed again on later starts). It keeps its error and gets no `rankType` until the user uploads the same file again.
     - While a demo waits or parses, `DemosService.match()` (and so the match, deaths, insights and coach endpoints for it) answers 404 "Demo is queued"/"Demo is parsing", as it does today. Reports and chats in `reports/` are not touched.
  4. Don't change `remove()`: `rankType` lives in `index.json`, which `remove()` already cleans, and no new file is written.
- Tests: TS-81, TS-82
- Verify: `cd backend && node --test --test-name-pattern="demos:|demos queue:" -r ts-node/register/transpile-only test/demos.test.ts`, then `cd backend && npm test && npm run build`, `cd frontend && npm run build`. Live: TS-87 steps 1 to 4 (throwaway `DATA_DIR`).
- Done when: TS-81 and TS-82 pass, and in TS-87 both demos re-parse once on the first start and not on the second, with `rankType: 11` for `b613b969282fd665` in `GET /api/demos`.
- [x] Done — implemented. TS-87 steps 1 to 4 passed on 2026-12-22 (throwaway folder, port 3187).

### T-32: Valve status: mode from the rank type, GC rankTypes stored and logged  [M]
- Refs: FR-14 (steps 2 and 3), FR-20, FR-22, ADR-7 (table "When the mode is known", "Status view", "Wingman filter", "How the assumptions get confirmed" step 1), R-5
- Depends on: T-31
- Files: `backend/src/steam/valve.service.ts`, `backend/src/steam/steam-store.ts`, `backend/src/types.ts`, `frontend/src/app/types.ts`, `backend/test/valve.test.ts`
- Steps:
  1. Replace `GAME_TYPE_MODES` with `export const RANK_TYPE_MODES: Record<number, ValveMode> = { 11: 'premier', 12: 'competitive', 7: 'wingman' };` and the comment "CS2 rank type from the parsed demo (ADR-7). Any other value, or none, shows as "mode unknown"." Remove every use of `GAME_TYPE_MODES`.
  2. `classifyMatch(m: Pick<StoredValveMatch, 'demoUrl' | 'playerCount'>)`: no URL → `expired`/`null`, 1 to 4 players → `skipped`/`'wingman'`, otherwise `available`/`null`. `gameType` no longer has any effect.
  3. `StoredValveMatch` in `steam-store.ts` gains `rankTypes?: number[]; // distinct non-zero GC rank_type_id values, stored and logged, not shown (ADR-7)`. Don't add a migration: old entries just lack the field.
  4. `readGame` also stores `rankTypes`: from `last?.reservation?.rankings ?? []`, take `rank_type_id`, keep finite numbers `> 0`, deduplicate and sort ascending. Always store the array (empty when there is nothing), so a later follow-up can tell "asked, nothing there" from an old entry. It never sets `mode` from it.
  5. The log line in `resolvePending` becomes `console.log('[valve] match', matchId, 'gameType', gameType, 'players', playerCount, 'rankTypes', rankTypes.length ? rankTypes.join(',') : 'none')`.
  6. `ValveMatchView` in both `types.ts` files gains `parsing?: boolean; // true while the linked demo is queued or parsing`.
  7. Replace `mapOf` with `linkedDemo(m): DemoMeta | undefined` (same `try`/`catch` around `this.demos.meta`). `toView(m, demo?: Pick<DemoMeta, 'map' | 'rankType' | 'status'>)`:
     - `map: demo?.map` (as today)
     - `mode: (demo?.status === 'ready' && demo.rankType != null ? RANK_TYPE_MODES[demo.rankType] : undefined) ?? m.mode ?? null`. The demo's rank type counts only when the demo is `ready`, so a queued, parsing or failed demo shows "mode unknown" (ADR-7 table, row 2; see Upstream feedback 17).
     - `parsing: demo?.status === 'queued' || demo?.status === 'parsing' ? true : undefined`
     - `status()` passes `this.linkedDemo(m)`.
  8. Update the existing `valve.test.ts` tests: the import on line 18 uses `RANK_TYPE_MODES` instead of `GAME_TYPE_MODES`; rewrite `valve status: classifyMatch` as TS-83; in `valve check: resolves pending matches one by one...`, replace the last five lines (the `GAME_TYPE_MODES[999]` part) with the TS-85 assertions.
  9. Nothing is written to `steam.json` by the status view, and the Library is not changed.
- Tests: TS-83, TS-84, TS-85, and TS-12, TS-13, TS-14, TS-18 still pass
- Verify: `cd backend && node --test --test-name-pattern="valve status:|valve check:" -r ts-node/register/transpile-only test/valve.test.ts`, then `cd backend && npm test && npm run build`, `cd frontend && npm run build`. Grep for `GAME_TYPE_MODES` in `backend/` returns no matches. Live: TS-87 step 5.
- Done when: TS-83 to TS-85 pass, `npm test` and both builds pass, the Grep is empty, and in TS-87 the seeded match shows `"mode":"premier"` without `parsing` once `b613b969282fd665` is `ready`.
- [x] Done — implemented. TS-87 step 5 passed on 2026-12-22 (throwaway folder, port 3187).

### T-33: Valve page: poll while a linked demo parses  [S]
- Refs: FR-14, FR-22, ADR-7 (Testing: "UI: the page polls while a match has `parsing: true`, then shows Premier and stops")
- Depends on: T-32
- Files: `frontend/src/app/pages/valve/valve.component.ts`, `frontend/e2e/valve.spec.ts`
- Steps:
  1. In `ValveComponent.active`, add `s.matches.some((m) => m.parsing)` to the conditions, so the existing 1.5 s poll runs while a linked demo is queued or parsing and stops when no condition is left.
  2. The template stays as it is: `modes` already maps `premier`, `competitive` and `wingman`, and `mode: null` shows "mode unknown". Don't add a mode to the Library.
  3. Add the TS-86 tests to `valve.spec.ts`, reusing `ready()`, `valveMatch()` and `row()`. TS-73 needs no change, because the labels and their rendering are the same.
- Tests: TS-86, and TS-73 still passes
- Verify: `cd frontend && npm run build && npm run e2e:typecheck && npm run e2e`, one test: `npm run e2e -- -g "TS-86"`.
- Done when: the whole e2e suite passes including both TS-86 tests, and only the BUG-2 test is marked `test.fail`.
- [x] Done

### M7 Bug fixes (new on 2026-12-22)

### T-34: Fix BUG-15 — sign-out keeps the fetched match list  [M]
- Refs: FR-7, FR-27, FR-19, A-4, A-11, ADR-12, design flows 1 and 6, design "Frontend" (match list), design step 16, spec feedback 15, BUG-15
- Depends on: T-6, T-12, T-17, T-20, T-26 (all built; unticked only because this task changes them). Independent of M6.
- Files: `backend/src/steam/steam-store.ts`, `backend/src/steam/auth.service.ts`, `backend/src/steam/valve.service.ts`, `frontend/src/app/pages/valve/valve.component.html`, `backend/test/steam.test.ts`, `backend/test/valve.test.ts`, `frontend/e2e/valve.spec.ts`, `CLAUDE.md`, `docs/steam-login-match-fetch/bugs/BUG-15-sign-out-deletes-fetched-match-list.md` (status only)
- Starting state (checked 2026-12-22): `logout()` (`auth.service.ts:76`) calls `clearAccount()`, which runs `store.clear()` (`steam-store.ts:60`), so `matches` and `lastCheckAt` are wiped. `handleReturn` compares only with `store.get().identity` (line 67), which is null after a sign-out. The `ValveService` constructor (`valve.service.ts:98`) has a local `isInterrupted` lambda. `valve.component.html:122` renders the "Your matches" card inside `@if (setupDone())`.
- Steps:
  1. `steam-store.ts`:
     - Add `listOwner: string | null` to `SteamState`, with the comment from the design ("SteamID64 the kept matches and lastCheckAt belong to while nobody is signed in. Set by signedOut(), null while signed in. Never in the API."). `emptyState()` sets `listOwner: null`. No migration: the constructor already merges the file over `emptyState()`.
     - Export `isInterrupted(m: StoredValveMatch): boolean`, true for `downloading` and `queued` (the FR-19 rule).
     - Export the pure `signedOut(s: SteamState): void`, used as `store.update(signedOut)`. In this order: `s.listOwner = s.identity?.steamId ?? s.listOwner`, then `identity`, `gc` and `lastError` to null, `fetch` to `{ authCode: null, latestShareCode: null }`, and every match for which `isInterrupted` holds to `status: 'available'`. Keep `matches` (each `demoUrl`, `demoId`, `error` and `rankTypes` as they are) and `lastCheckAt`.
     - `clear(identity)` stays as it is. It now also resets `listOwner` to null through `emptyState()`.
  2. `auth.service.ts`:
     - `logout()`: `this.withPlayer({ steamId: null, name: null }, () => { this.store.update(signedOut); this.valve.reset(); this.qr.cancel(); })`. The store write comes first, so a lock leaves running work alone (BUG-4, TS-77). The doc comment of `clearAccount()` says it is for an account switch only.
     - `handleReturn()`: after the last `await`, read `const s = this.store.get()` and `const previous = s.identity?.steamId ?? s.listOwner`. If `previous !== steamId` (null included), call `this.clearAccount(identity)`. Otherwise `this.store.update((x) => { x.identity = identity; x.listOwner = null; })`. No `await` between the read and the write.
  3. `valve.service.ts`: the constructor imports `isInterrupted` from `./steam-store` and drops its local lambda. Nothing else changes: `reset()`, `requestDownload()` and the worker need no setup flag, and `status()` builds its view from an allowlist, so `listOwner` doesn't reach the API (check that `status()` doesn't spread the state).
  4. `valve.component.html`:
     - Change `@if (setupDone()) {` around the "Your matches" card (line 122) to `@if (setupDone() || s.matches.length) {`. The "Last checked" line and the stale hint move with the card. The Check now button stays and stays disabled through `canCheck()`.
     - Inside the card, show the `checkError() || s.lastError` line only when `setupDone()`. When setup is incomplete, the existing line at the top of the page (line 9) already shows `lastError`, and it must not show twice.
     - The "No matches yet…" text can only show with setup complete, as before. No `valve.component.ts` change is needed. The polling rule is unchanged.
  5. Add the new tests: TS-88 (`store:` in `valve.test.ts`, after the first `store:` test, which must stay first), TS-89 to TS-91 (`sign-out:` in `valve.test.ts`), and TS-92 and TS-93 in `valve.spec.ts`. For a real sign-in in `valve.test.ts`, reuse the pattern of `valve switch: a check goes on when the same account signs in again`: mock `openid.verifyAssertion` to return the wanted ID and `steam-web-api.playerName`, take the `state` from `auth.loginUrl()` and call `auth.handleReturn`. Put it in a small helper `signIn(t, auth, id)`.
  6. **Existing tests that assert the old behavior. Change them, don't delete them:**
     - `steam.test.ts`, `BUG-4: a sign-out or sign-in that fails because ${file} is locked changes nothing` (line 346): after the final `auth.logout()`, expect `new SteamStore().get()` to deep-equal `signedOut` applied to a copy of `before` (identity, gc, fetch and lastError cleared, `matches` and `lastCheckAt` kept, `listOwner: ME`), not `emptyState()`.
     - `steam.test.ts`, `BUG-4: a short lock on ${file} does not stop a sign-out or account switch` (lines 359-360): after the switch to OTHER and the logout, expect `{ ...emptyState(), listOwner: OTHER }` in memory and on disk.
     - `valve.test.ts`, `valve switch: a cancel that throws does not stop a sign-out` (line 795): expect `signedOut` of the state before the logout (`listOwner: ME`), not `emptyState()`.
     - `valve.test.ts`, `valve lock: a sign-out or switch that fails leaves a running check alone` (line 971): after the last logout and the late `next CODE_2`, expect `matches` to still hold only `CODE`, `lastCheckAt` unchanged, `fetch`, `gc` and `identity` null, and `listOwner: ME`.
     - `valve.test.ts`, `valve lock: a sign-out or switch that fails leaves a running download alone` (line 1650): after the logout, expect `CODE` `available` (it was `downloading`), `CODE_2` `added`, both with their `demoUrl`, and `listOwner: ME`.
     - `valve.test.ts`, `valve lock: a save that waits for the lock is dropped after a sign-out` (line 1693): expect `CODE` `available` with no `demoId` (the waiting save is dropped, design flow 6 "late results"), `CODE_2` `available`, and `listOwner: ME`.
     - `valve.test.ts`, `valve switch: codes that are being saved are dropped after a ${change}` (line 891) passes unchanged, because `withQr()` stores no match. Add `assert.equal(store.get().matches[CODE], undefined)` so the sign-out case proves the submitted code isn't added (TS-67 (b)).
     - The `auth:` tests (TS-65) and the `store:` test pass unchanged. They compare with `emptyState()`, which now includes `listOwner: null`.
  7. `CLAUDE.md`, Steam bullet: keep "A switch to another account clears `steam.json` through `AuthService.clearAccount()`" and add "Sign-out keeps the match list and `lastCheckAt` and records their owner in `listOwner` (`signedOut()` in `steam-store.ts`). The next sign-in by a different account clears them."
  8. Set BUG-15's `Status:` line to `Fixed (T-34)` and record the fix in `dev-log.md`.
- Tests: TS-88, TS-89, TS-90, TS-91, TS-92, TS-93, and the changed TS-11, TS-37, TS-54, TS-65, TS-67 (b), TS-77. TS-28, TS-29, TS-68, TS-73 and TS-78 must keep passing.
- Verify:
  - `cd backend && node --test --test-name-pattern="store:|sign-out:|valve switch:|valve lock:|valve startup:" -r ts-node/register/transpile-only test/valve.test.ts`
  - `cd backend && node --test --test-name-pattern="auth:|BUG-4:" -r ts-node/register/transpile-only test/steam.test.ts`
  - `cd backend && npm test && npm run build`
  - `cd frontend && npm run build && npm run e2e:typecheck && npm run e2e`, one scenario: `npm run e2e -- -g "TS-92"` and `npm run e2e -- -g "TS-93"`
  - Live: TS-37 against a throwaway `DATA_DIR` on `PORT=3187` (never 3100 and never the real `data/`).
  - Grep: `listOwner` appears in no file under `frontend/src` and in no `ValveStatus`/`AuthStatus` field in `backend/src/types.ts`.
- Done when:
  - TS-88 to TS-93 and the changed tests in step 6 pass, and `npm test`, both builds and the whole e2e suite pass (only the BUG-2 test is `test.fail`).
  - TS-37 passes live: after the logout, `steam.json` still holds the three seeded matches (the `downloading` one now `available`, all with `demoUrl`), the same `lastCheckAt` and `"listOwner":"76561198000000001"`, with `identity`, `gc`, `lastError` and both `fetch` fields null.
  - The BUG-15 repro steps no longer reproduce: after step 3 the match list is still in `steam.json`. Step 5 (a real sign-in again) is the user's TS-54 check, logged as pending in `dev-log.md`.
- [x] Done — implemented. TS-54 passed on 2026-12-22 (user, real Steam).

## Test scenarios

### Unit: `backend/test/steam.test.ts`

#### TS-1: openid: login URL params  [unit]
- Covers: FR-1
- **Given** origin `http://localhost:4310` and nonce `abc123`, **when** `buildLoginUrl` runs, **then** the URL starts with `https://steamcommunity.com/openid/login?`. It has `openid.mode=checkid_setup`, `openid.ns=http://specs.openid.net/auth/2.0` and `openid.return_to=http://localhost:4310/api/auth/steam/return?state=abc123`. It also has `openid.realm=http://localhost:4310`, and `openid.identity` and `openid.claimed_id` both set to `http://specs.openid.net/auth/2.0/identifier_select`.

#### TS-2: openid: valid assertion accepted  [unit]
- Covers: FR-2
- **Given** these params, and a fake fetch that returns `ns:http://specs.openid.net/auth/2.0\nis_valid:true\n`:
  - `openid.mode=id_res`
  - `openid.op_endpoint=https://steamcommunity.com/openid/login`
  - `openid.claimed_id` and `openid.identity` both set to `https://steamcommunity.com/openid/id/76561198000000001`
  - `openid.return_to=http://localhost:4310/api/auth/steam/return?state=abc123`
  - `openid.response_nonce=2026-12-21T10:00:00Zxyz`
  - `openid.assoc_handle=1234567890`
  - `openid.signed=signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle`
  - `openid.sig=abc=`

  **When** `verifyAssertion(params, 'http://localhost:4310/api/auth/steam/return?state=abc123', fakeFetch)` runs, **then** it returns `'76561198000000001'`. The fake was called once, with a POST to `https://steamcommunity.com/openid/login` whose body contains `openid.mode=check_authentication` and the original `openid.sig`.

#### TS-3: openid: rejections  [unit]
- Covers: FR-2
- **Given** the TS-2 params with exactly one change each, **when** `verifyAssertion` runs, **then** it returns `null` for each of these:
  - (a) fetch returns `is_valid:false`
  - (b) `claimed_id`/`identity` set to `https://evil.example/openid/id/76561198000000001`
  - (c) a 16-digit ID `https://steamcommunity.com/openid/id/7656119800000000`
  - (d) `identity` is a different ID than `claimed_id`
  - (e) `return_to` has `state=other`
  - (f) `op_endpoint` is `https://evil.example/openid/login`
  - (g) `openid.mode=cancel`
  - (h) `openid.signed` lacks `claimed_id`
  - (i) the fake fetch throws

  For (b) through (h), the fake fetch was called 0 times.

#### TS-4: nonce: single use and 10-minute expiry  [unit]
- Covers: FR-1, FR-2
- **Given** a `NonceStore`, **when** `n = issue(0)`, **then**:
  - `consume(n, 1000) === true`, and a second `consume(n, 2000) === false`
  - `consume('unknown', 0) === false`
  - for `m = issue(0)`, `consume(m, 600_001) === false`

#### TS-5: webapi: playerName resolution order  [unit]
- Covers: FR-3, A-2
- **Given** a fake fetch:
  - (a) With key `KEY123456` and GetPlayerSummaries answering `{"response":{"players":[{"personaname":"SummaryName"}]}}`, `playerName('76561198000000001', 'KEY123456', fake)` returns `'SummaryName'`.
  - (b) Without a key, and with `?xml=1` answering `<profile><steamID><![CDATA[XmlName]]></steamID></profile>`, the result is `'XmlName'`, and the API host was never called.
  - (c) When both throw, the result is `null`.

#### TS-6: sharecode: format and decode  [unit]
- Covers: FR-12
- **Given** these share codes, the regex accepts `CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2xK` and rejects `CSGO-123`, `csgo-GADqf-jjyJ8-cSP2r-smZRo-TO2xK` and `CSGO-GADq0-jjyJ8-cSP2r-smZRo-TO2xK` (`0` isn't in the alphabet).
- **Given** these auth codes, `AUTH_CODE_RE` accepts `ABCD-EFGHI-JKYZ` and rejects `ABCD-EFGH-JKYZ` and `abc`.
- **When** `decodeShareCode('CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2xK')` runs, **then** it returns `matchId: '3230642215713767580'`, `outcomeId: '3230647599455273103'` and `token: '55788'`. These are the values published in the `csgo-sharecode` README; confirm them against it when writing the test.

#### TS-7: webapi: nextShareCode status mapping  [unit]
- Covers: FR-12, FR-14
- **Given** a fake fetch, the result of `nextShareCode('KEY123456', ME, 'ABCD-EFGHI-JKYZ', 'CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2xK', fake)` is:
  - 200 `{"result":{"nextcode":"CSGO-aaaaa-bbbbb-ccccc-ddddd-eeeee"}}` → `{ kind: 'next', code: 'CSGO-aaaaa-bbbbb-ccccc-ddddd-eeeee' }`
  - 202 `{"result":{"nextcode":"n/a"}}` → `{ kind: 'none' }`
  - 200 with `n/a` → `none`
  - 403 → `badAuthCode`
  - 412 → `badShareCode`
  - 503 → `unavailable`
  - a fetch that throws `TimeoutError` → `unavailable`

  The requested URL contains `steamid=76561198000000001`, `steamidkey=ABCD-EFGHI-JKYZ` and `knowncode=CSGO-GADqf…`. `JSON.stringify(result)` never contains `KEY123456`.

#### TS-8: redact: secrets replaced  [unit]
- Covers: FR-23
- **Given** secrets `['eyJ.secret.token', 'ABCD-EFGHI-JKYZ', 'KEY123456', null, 'ab']`, **when** `redactSecrets('fail eyJ.secret.token / ABCD-EFGHI-JKYZ / KEY123456 / ab', secrets)` runs, **then** the result is `'fail *** / *** / *** / ab'`. `redactSecrets(undefined as any, secrets)` returns `''`.

#### TS-9: guard: sign-in requirement  [unit]
- Covers: FR-4
- **Given** a `SteamAuthGuard` over a store with `identity = null`, and a fake `ExecutionContext` whose request has `host: 'localhost:4310'`, **when** `canActivate` runs, **then**:
  - `GET /api/demos`, `GET /api/insights`, `GET /api/valve/status` and `PUT /api/settings` throw `UnauthorizedException` with message `Sign in with Steam first`.
  - `GET /api/auth/status`, `GET /api/auth/steam/login`, `GET /api/auth/steam/return` and `POST /api/auth/steam/logout` return `true`.
- **Given** `identity = { steamId: ME, … }`, `GET /api/demos` returns `true`.

#### TS-10: guard: Host/Origin allowlist  [unit]
- Covers: FR-4, DQ-1, R-7
- **Given** `cfg = { port: 3100, appOrigin: 'http://localhost:4310' }`, `isRequestAllowed` gives:
  - true for: `GET` host `localhost:4310`, `127.0.0.1:3100` or `localhost:3100`; `POST` host `localhost:4310` with Origin `http://localhost:4310`; `POST` with no Origin; `GET` host `localhost:4310` with Origin `http://evil.example`
  - false for: `GET` host `evil.example:3100`; a missing host; `POST` host `localhost:4310` with Origin `http://evil.example`
- The guard throws `ForbiddenException('Request blocked')` for host `evil.example:3100` even on `GET /api/auth/status`.

### Unit: `backend/test/valve.test.ts` (temp `DATA_DIR`)

#### TS-11: store: persistence and clear  [unit]
- Covers: FR-3, FR-7, FR-25, FR-27
- **Given** a new `SteamStore` in an empty temp `DATA_DIR`:
  - **When** `update(s => { s.identity = { steamId: ME, name: 'N', signedInAt: '2026-12-21T00:00:00Z' }; s.gc = { refreshToken: 'tok', connectedAt: 'x', logonId: 7 }; s.matches['CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2xK'] = {…} })` runs, **then** a second `new SteamStore()` reads the same values from `<DATA_DIR>/steam.json`.
  - **When** `clear()` runs, **then** the file holds `emptyState()`: identity null, gc null, `fetch` with null fields, `matches` `{}`, and (since T-34) `listOwner: null`.
  - Listing the files in `DATA_DIR` (excluding the `demos`, `parsed`, `reports` and `tmp` directories) shows only `steam.json`.
- Revised 2026-12-22 (BUG-15, ADR-12): `clear()` is now the account-switch reset only. A sign-out no longer uses it and keeps `matches` and `lastCheckAt` (TS-88). The existing `store:` test needs no code change, because it compares with `emptyState()`.

#### TS-12: valve status: allowlisted, masked, sorted  [unit]
- Covers: FR-11, FR-22, FR-23
- **Given**:
  - env `STEAM_API_KEY=KEY123456`
  - store `fetch.authCode = 'ABCD-EFGHI-JKYZ'`, `latestShareCode` set, `gc.refreshToken = 'tok-secret-xyz'`
  - match A `available` with `playedAt: '2026-12-01T20:00:00Z'` and `demoUrl: 'http://replay185.valve.net/730/0032_0.dem.bz2'`
  - match B `pending` with `foundAt: '2026-12-10T10:00:00Z'`

  **When** `status()` runs, **then**:
  - `setup` is `{ apiKey: true, matchHistory: true, account: true }` and `authCodeMasked === 'ABCD-*****-**YZ'`
  - `matches.map(m => m.status)` is `['pending', 'available']`
  - `JSON.stringify(status)` contains none of `tok-secret-xyz`, `EFGHI`, `replay185`, `KEY123456`, `demoUrl` or `refreshToken`
- With `STEAM_API_KEY` deleted, `setup.apiKey === false`.

#### TS-13: valve status: deleted demo reconciled to skipped  [unit]
- Covers: FR-20
- **Given** a match `added` with `demoId: 'deadbeefdeadbeef'` and a fake `DemosService` whose `has()` returns false, **when** `status()` runs, **then** the view shows `skipped` and `store.get().matches[code].status === 'skipped'`. A following `requestDownload(code)` throws 409.

#### TS-14: valve status: classifyMatch  [unit]
- Covers: FR-14, A-6, ADR-7
- **Given** no `GAME_TYPE_MODES` entry for 999, `classifyMatch` returns:
  - `{ demoUrl: 'http://x', playerCount: 10, gameType: 999 }` → `{ status: 'available', mode: null }`
  - `{ playerCount: 10 }` (no URL) → `expired`
  - `{ demoUrl: 'http://x', playerCount: 4 }` → `{ status: 'skipped', mode: 'wingman' }`
- With `GAME_TYPE_MODES[999] = 'premier'` set inside the test, the first input gives `mode: 'premier'`.

#### TS-15: valve config: validation and storage  [unit]
- Covers: FR-11, FR-12
- **Given** a `ValveService` subclass with a fake `nextCode`, and a store with `identity.steamId = ME`:
  - (a) No `STEAM_API_KEY` → 400 with a message containing `STEAM_API_KEY`.
  - (b) With the key, `saveConfig('abc', 'CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2xK')` → 400 with a message starting "Match-history code".
  - (c) `saveConfig('ABCD-EFGHI-JKYZ', 'CSGO-123')` → 400 with a message starting "Share code".
  - (d) Fake returns `badAuthCode` → 400 "Steam rejected the match-history code". Fake returns `badShareCode` → 400 "That share code doesn't belong to your account or is invalid". Fake returns `unavailable` → 502.
  - (e) Fake returns `none` → the store has `fetch = { authCode: 'ABCD-EFGHI-JKYZ', latestShareCode: 'CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2xK' }`, and `matches['CSGO-GADqf…']` is `pending` with `matchId: '3230642215713767580'`.
  - (f) With `checking = true` → 409.
  - (g) (T-14) A complete setup with C1 stored. `saveConfig('ABCD-EFGHI-JKYZ', C2)` is held in `nextCode`. Meanwhile `startCheck()` runs, its walk gets `next C3`, then `none`, and it is held in the fake `gcSession`. Release the save with `none` → 409 "A check is running", `latestShareCode === C3`, and C2 isn't in `matches`. After the check ends, the same save succeeds, with `latestShareCode === C2` and C3 still in `matches`.

#### TS-16: valve check: share-code walk  [unit]
- Covers: FR-14
- **Given** a complete setup, a fake `nextCode` that returns `next C2`, `next C3`, then `none`, and a fake `gcSession` that records calls and resolves, **when** `startCheck()` runs and the job finishes, **then**:
  - `startCheck` returned `started: true`
  - matches C2 and C3 exist
  - `latestShareCode === C3` and `lastCheckAt` is set
  - the `nextCode` calls used known codes C1, C2 and C3 in that order

  C1 is `CODE`, C2 is `CODE_2`, and C3 is `CSGO-fffff-hhhhh-iiiii-jjjjj-kkkkk`.
- **Given** `nextCode` held and the check's `checkAbort` aborted by its 3-minute timer (mock `setTimeout`, as in the 5-minute `qr:` test), **when** `nextCode` returns `next C2`, **then** `nextCode` isn't called again, `checking` is false, `lastError` is `'Cancelled'` and `lastCheckAt` is null.

#### TS-17: valve check: single flight  [unit]
- Covers: FR-14
- **Given** one `pending` match, a fake `nextCode` that returns `none`, and a fake `gcSession` blocked on a promise the test controls, **when** `startCheck()` runs twice, **then** the second call returns `started: false` with `status.checking === true`, and the fake `gcSession` was entered once. After the test releases the promise, `checking === false`.

#### TS-18: valve check: GC resolve and classify  [unit]
- Covers: FR-14
- **Given** pending matches M1 and M2, and a fake `gcSession` whose `requestGame`:
  - for M1 returns `{ matchtime: 1765000000, roundstatsall: [{}, { map: 'http://replay185.valve.net/730/M1.dem.bz2', reservation: { account_ids: [1,2,3,4,5,6,7,8,9,10], game_type: 999 } }] }`
  - for M2 returns `{ matchtime: 1765100000, roundstatsall: [] }`

  **When** the check runs, **then**:
  - M1 is `available` with `playedAt === new Date(1765000000000).toISOString()`, `playerCount === 10`, `gameType === 999` and `demoUrl` stored
  - M2 is `expired`
  - the fake session's finish/logoff counter is 1
- A third match whose `requestGame` rejects with `GcTimeoutError` stays `pending`.

#### TS-19: valve check: error mapping  [unit]
- Covers: FR-15, FR-16
- (a) A fake `gcSession` that rejects with `CsRunningError` → `lastError === 'CS2 is running on your account. Close it and try again.'`, and pending matches stay `pending`.
- (b) It rejects with `TokenError` → `store.get().gc === null`, `lastError === 'Reconnect your Steam account'` and `status().setup.account === false`.
- (c) `nextCode` returns `badAuthCode` → `fetch.authCode === null`, `lastError === 'Re-enter your match-history code'` and `setup.matchHistory === false`.
- (d) It rejects with `Error('boom tok-secret-xyz')` → `lastError === 'boom ***'`.

#### TS-20: valve check: the check never writes the token  [unit]
- Covers: FR-16, DQ-3
- **Given** `gc = { refreshToken: 'tok-secret-xyz', connectedAt: '2026-12-01T00:00:00Z', logonId: 7 }`, one `pending` match and a fake `gcSession` that records its options and runs its callback with a `requestGame` that returns M1 from TS-18, **when** the check runs, **then** the match is `available`, and `gc` deep-equals the value above both in `store.get()` and in `<DATA_DIR>/steam.json`. The recorded options have exactly the keys `refreshToken`, `logonId` and `signal`.

#### TS-21: gc: CS2 running aborts without kicking  [unit]
- Covers: FR-15, FR-25, R-1
- Test setup for TS-21, TS-22 and TS-79:
  - Tokens must be JWT-shaped. Add a helper `jwt(over = {})`: `'h.' + Buffer.from(JSON.stringify({ iss: 'steam', aud: ['client'], sub: ME, exp: Math.floor(Date.now() / 1000) + 3600, ...over })).toString('base64url') + '.s'`.
  - The fake user is an `EventEmitter` that records its constructor options and, in one ordered list, its `logOn`, `gamesPlayed` and `logOff` calls. The fake GC is an `EventEmitter` with `requestGame`.
  - Pass short `timeouts`, such as `playing: 20`, so no test waits 3 s.
- **Given** a fake user that emits `loggedOn` and then `playingState(true, 730)` after `logOn`, **when** `withGcSession({ refreshToken: jwt(), logonId: 42, … }, fn)` runs, **then**:
  - it rejects with `CsRunningError`, and `fn`, `createGc` and `gamesPlayed` were never called
  - `logOff` was called once
  - the constructor options were `{ dataDirectory: null, autoRelogin: false, renewRefreshTokens: false }`
  - `logOn` received `{ refreshToken: <the token>, logonID: 42 }`
  - while the session ran, no listener was registered for `debug` or `refreshToken`
- **Given** `playingState(true, 730)` arrives only after the playing wait, once while waiting for `connectedToGC` and once while `fn` awaits `requestGame`, **then** the session rejects with `CsRunningError`, the pending `requestGame` and any later one reject too, and `gamesPlayed([])` comes before the single `logOff`.

#### TS-22: gc: happy path, token errors, timeouts  [unit]
- Covers: FR-14, FR-16
- (a) The fake emits `loggedOn`, and the GC fake emits `connectedToGC` after `gamesPlayed`. Run it once with `playingState(false)` and once **with no `playingState` at all** → both times `fn` ran and its result is returned, and the ordered calls are `logOn`, `gamesPlayed([730])` (no second argument), `gamesPlayed([])`, `logOff`.
- (b) The fake emits `error` with `eresult` `Expired`, and in a second run `Revoked` (from `SteamUser.EResult`) → rejects with `TokenError`, and `logOff` was called.
- (c) `requestGame('CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2xK')` with `timeouts.game = 50` and no `matchList` event → rejects with `GcTimeoutError`.
- (d) A `matchList` with `matchid: '3230642215713767580'` → resolves with that match.
- (e) The signal aborts before `loggedOn` → rejects with `Cancelled`, and `logOff` was called once. Afterwards a late `error` event from the fake user doesn't throw, `user.logOn(true)` records no call, and a late `loggedOn` leads to a second `logOff` after `setImmediate`, not inside the event.
- (f) Bad tokens reject with `TokenError` and never reach `createUser`: `'tok'`, `'a.b.c'`, `jwt({ iss: 'x' })`, `jwt({ aud: ['web'] })`, `jwt({ sub: 'abc' })` and `jwt({ exp: 1 })`. No error text contains the token. A signal that is already aborted rejects with `Cancelled`, also without a client.
- (g) The GC fake emits `error` while waiting for `connectedToGC` → rejects with that error. After cleanup, another `error` on the GC fake doesn't throw.
- (h) No `loggedOn` with `timeouts.logon = 20`, and no `connectedToGC` with `timeouts.gc = 20` → `GcTimeoutError` with the text from T-13 step 4, and `logOff` was called.
- (i) `createGc` registers its own `appQuit` and `error` listeners on the user, as `globaloffensive` does → both are still registered after cleanup.

#### TS-23: qr: connect flow  [unit]
- Covers: FR-13, FR-23
- **Given** a `QrLoginService` subclass whose `createSession()` returns an `EventEmitter` fake with `startWithQR()` (it sets `qrChallengeUrl = 'https://s.team/q/1/TEST'`), `cancelLoginAttempt()`, `steamID` and `refreshToken`, and a store with `identity.steamId = ME`:
  - (a) `start(false)` → 400 "Acknowledge the warning first".
  - (b) `start(true)` → `state: 'waiting'` and `qrUrl: 'https://s.team/q/1/TEST'`, and the session's `loginTimeout === 120000`.
  - (c) The fake emits `remoteInteraction` → `get(id).state === 'scanned'`.
  - (d) The fake emits `authenticated` with `steamID` = OTHER → `state: 'rejected'`, error "This is not the account you signed in with", `store.get().gc === null`, and `qrUrl` absent.
  - (e) A new flow where `authenticated` has `steamID` = ME and `refreshToken` = `'tok-qr'` → `approved`, `gc.refreshToken === 'tok-qr'`, and `gc.logonId` is an integer from 1 to 2^32 - 1.
  - (f) The fake emits `timeout` → `expired`.
  - (g) `cancel(id)` → `cancelled`, and `cancelLoginAttempt` was called once.
  - (h) A second `start(true)` while one is pending cancels the first.
  - (i) `get('nope')` → 404.

#### TS-24: download: bz2 stream, 404, garbage, abort  [unit]
- Covers: FR-17, FR-18
- **Given** a local `http.createServer` on port 0:
  - (a) `/ok` serves the base64 fixture (bzip2 of `hello demo\n`) with `content-length` → `downloadDemo(url, <tmp>/a.dem, onProgress, signal)` resolves, the file holds `hello demo\n`, and the last `onProgress` value is 100.
  - (b) `/missing` returns 404 → rejects with `NotFoundError`, and `<tmp>/b.dem` doesn't exist.
  - (c) `/garbage` serves `not bzip2 at all` → rejects with message `Decompression failed`, and no file is left.
  - (d) `/slow` streams forever and the signal aborts after 50 ms → rejects, and no file is left.

#### TS-25: valve download: queue and add  [unit]
- Covers: FR-17
- **Given** `available` matches M1 and M2 with `demoUrl`s, a fake `download` that writes `x` to `dest` and resolves when the test releases it, and a fake `demos.add` that returns `{ id: 'aaaaaaaaaaaaaaaa' }` and records its arguments:
  - **When** `requestDownload(M1)` and `requestDownload(M2)` run, **then** while M1 is held, `status()` shows M1 `downloading`, M2 `queued` and `download.shareCode === M1`.
  - After both are released, both are `added` with `demoId: 'aaaaaaaaaaaaaaaa'`.
  - `demos.add` was called with `(…/tmp/valve-<M1 matchId>-0.dem.part, 'match730_<M1 matchId>.dem', { source: 'valve', shareCode: M1, playedAt })`.

#### TS-26: valve download: errors and guards  [unit]
- Covers: FR-17, FR-18, FR-23
- (a) A fake `download` that throws `NotFoundError` → `expired`.
- (b) It throws `Error('socket hang up tok-secret-xyz')` → `failed` with `error === 'socket hang up ***'`, and `requestDownload` on it is accepted again (Retry).
- (c) No `valve-*.part` file is left in `DIRS.tmp` after (a) or (b).
- (d) `requestDownload` on an `added` match → 409. On `'CSGO-zzzzz-zzzzz-zzzzz-zzzzz-zzzzz'` (unknown) → 404.

#### TS-27: valve download: dedup links existing demo  [unit]
- Covers: FR-21
- **Given** a fake `demos.add` that returns the existing meta `{ id: '1bdc6da8df585b41', source: undefined }`, **when** the download completes, **then** the match is `added` with `demoId: '1bdc6da8df585b41'`.

#### TS-28: valve startup: recovery  [unit]
- Covers: FR-19
- **Given** `steam.json` with M1 `downloading` and M2 `queued`, plus files `DIRS.tmp/valve-111.dem.part` and `DIRS.tmp/abc123multer`, **when** a new `ValveService` is constructed, **then** M1 and M2 are `available`, `valve-111.dem.part` is deleted, `abc123multer` still exists, and no download has started (the fake `download` was called 0 times).

#### TS-29: valve reset: aborts and cleans up  [unit]
- Covers: FR-7
- **Given** a fake `download` that waits for its signal to abort, with M1 downloading and M2 queued, and a check held inside a fake `gcSession`, **when** `reset()` runs, **then** the download signal is aborted, the `gcSession` signal is aborted, `queue` is empty, no `valve-*.part` remains, and `status().download === null` once the worker settles.

### Unit: `backend/test/demos.test.ts`

#### TS-30: demos: mergeExtra and sort  [unit]
- Covers: FR-21, FR-26
- (a) `mergeExtra(newMeta, { source: 'valve', shareCode: 'S', playedAt: '2026-12-01T20:00:00Z' }, true)` → all three fields are set.
- (b) For an existing upload `{ shareCode: undefined, source: undefined }`, `mergeExtra(m, { source: 'valve', shareCode: 'S', playedAt: 'P' }, false)` returns `true`, `shareCode === 'S'` and `playedAt === 'P'`, and `source` stays `undefined`.
- (c) For an existing meta with `shareCode: 'OLD'`, `shareCode` stays `'OLD'`.
- (d) `[a{uploadedAt:'2026-12-05'}, b{uploadedAt:'2026-12-20', playedAt:'2026-12-01'}, c{uploadedAt:'2026-12-10'}].sort(byPlayedAtDesc)` gives ids `c, a, b`.

### API (backend running at `http://127.0.0.1:3100`, curl in Git Bash from the repo root)

#### TS-31: signed out gets 401 everywhere except auth  [api]
- Covers: FR-4, FR-5
- **Given** no identity in `data/steam.json` (delete the file with the backend stopped, then start it):
  - **When** `for p in demos insights settings valve/status coach/status; do curl -s -o /dev/null -w "$p %{http_code}\n" http://127.0.0.1:3100/api/$p; done` runs, **then** every line ends in `401`. Before T-11, `valve/status` prints `404` because the route doesn't exist yet and Nest guards don't run for unmatched routes, so leave it out of the loop in M1.
  - `curl -s http://127.0.0.1:3100/api/demos` returns a body containing `"message":"Sign in with Steam first"`.
  - `curl -s http://127.0.0.1:3100/api/auth/status` returns `{"signedIn":false,"steamId":null,"name":null}`.

#### TS-32: login redirect  [api]
- Covers: FR-1
- **When** `curl -s -i http://127.0.0.1:3100/api/auth/steam/login | grep -i '^location'` runs, **then** the result is `302`, with a `Location` that starts with `https://steamcommunity.com/openid/login?` and contains `openid.mode=checkid_setup`, `openid.return_to=http%3A%2F%2Flocalhost%3A4310%2Fapi%2Fauth%2Fsteam%2Freturn%3Fstate%3D` and `openid.realm=http%3A%2F%2Flocalhost%3A4310`.

#### TS-33: forged and replayed returns rejected  [api]
- Covers: FR-2
- **Given** signed out:
  - (a) `curl -s -i "http://127.0.0.1:3100/api/auth/steam/return?state=bogus&openid.mode=id_res&openid.claimed_id=https%3A%2F%2Fsteamcommunity.com%2Fopenid%2Fid%2F76561198000000001&openid.identity=https%3A%2F%2Fsteamcommunity.com%2Fopenid%2Fid%2F76561198000000001"` → 302, `Location: /?signin=failed`.
  - (b) Take a real `state` from the TS-32 `Location` and send the same forged params with it twice. Both are 302 to `/?signin=failed` (the first consumes the nonce and fails the assertion checks, the second fails on the consumed nonce).
  - (c) After (a) and (b), `cat data/steam.json` shows `"identity":null` (or the file is absent), and `curl -s http://127.0.0.1:3100/api/auth/status` still shows `signedIn:false`.

#### TS-34: settings cannot switch "me"  [api]
- Covers: FR-6
- **Given** signed in as ME, **when** `curl -s -i -X PUT -H "Content-Type: application/json" -d '{"steamId":"76561198000000002","name":"x"}' http://127.0.0.1:3100/api/settings` runs, **then** the result is 400 with message "Your player is your Steam account. Sign in with another account to change it.", and `curl -s http://127.0.0.1:3100/api/settings` still returns ME's `steamId`.

#### TS-35: loopback binding and Host check  [api]
- Covers: FR-24, DQ-1
- **Given** the default backend start:
  - `curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:3100/api/auth/status` prints `200`.
  - `curl -s -o /dev/null -w "%{http_code}" http://localhost:3100/api/auth/status` prints `200`.
  - `curl -s -m 3 http://<LAN-IP>:3100/api/auth/status; echo "exit=$?"` prints `exit=7` (connection refused). Get the LAN IP from `ipconfig`.
  - `curl -s -o /dev/null -w "%{http_code}" -H "Host: evil.example:3100" http://127.0.0.1:3100/api/auth/status` prints `403`.
  - `curl -s -o /dev/null -w "%{http_code}" -X POST -H "Origin: http://evil.example" http://127.0.0.1:3100/api/auth/steam/logout` prints `403`.
- **When** the backend starts with `HOST=0.0.0.0 npm run dev`, **then** the console shows `HOST=0.0.0.0 is not a loopback address…`.

#### TS-36: Valve endpoint negatives  [api]
- Covers: FR-11, FR-13, FR-14, FR-17
- **Given** signed in, with no `STEAM_API_KEY` in `backend/.env` and no fetch config:
  - `curl -s -X PUT -H "Content-Type: application/json" -d '{"authCode":"ABCD-EFGHI-JKYZ","shareCode":"CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2xK"}' http://127.0.0.1:3100/api/valve/config` → 400 mentioning `STEAM_API_KEY`.
  - `curl -s -X POST -H "Content-Type: application/json" -d '{}' http://127.0.0.1:3100/api/valve/connect` → 400 "Acknowledge the warning first".
  - `curl -s -i -X POST http://127.0.0.1:3100/api/valve/check` → 400 "Finish setup first".
  - `curl -s -i -X POST http://127.0.0.1:3100/api/valve/matches/CSGO-zzzzz-zzzzz-zzzzz-zzzzz-zzzzz/download` → 404.
  - `curl -s -i http://127.0.0.1:3100/api/valve/connect/nope` → 404.

#### TS-37: logout clears credentials, keeps the match list and demos  [api]
- Covers: FR-7, A-4, A-11, ADR-12
- **Revised 2026-12-22 (BUG-15).** The old expectation `"matches":{}` was the bug's behavior: it now fails by design. Agents run this against the live setup (`$D`, `PORT=3187`), never against 3100 or the real `data/`.
- **Given** the live setup, with the backend stopped and `$D/steam.json` replaced by: identity ME, `gc` `{ "refreshToken": "tok-secret-xyz", "connectedAt": "2026-12-21T00:00:00.000Z", "logonId": 7 }`, `fetch` `{ "authCode": "ABCD-EFGHI-JKYZ", "latestShareCode": "CSGO-AAAAA-BBBBB-CCCCC-DDDDD-EEEEE" }`, `lastCheckAt` `"2026-12-20T10:00:00.000Z"`, `lastError` `"x"`, no `listOwner` key, and three matches: `CSGO-AAAAA-BBBBB-CCCCC-DDDDD-EEEEE` `available` with `demoUrl` `http://replay.test/1001.dem.bz2`, `CSGO-FFFFF-GGGGG-HHHHH-IIIII-JJJJJ` `skipped`, and `CSGO-KKKKK-LLLLL-MMMMM-NNNNN-OOOOO` `downloading` with `demoUrl` `http://replay.test/1003.dem.bz2`. Start the backend. (The startup recovery already turns the `downloading` match into `available`, as FR-19 says. Check it with `GET /api/valve/status` before the logout.)
- **When** `curl -s -X POST -H "Origin: http://localhost:4310" http://127.0.0.1:3187/api/auth/steam/logout` runs, **then**:
  - the response is `{"ok":true}`
  - `cat "$D/steam.json"` shows `"identity":null`, `"gc":null`, `"fetch":{"authCode":null,"latestShareCode":null}`, `"lastError":null`, `"lastCheckAt":"2026-12-20T10:00:00.000Z"` and `"listOwner":"76561198000000001"`, and `matches` still holds all three share codes: `AAAAA` and `KKKKK` `available` with their `demoUrl`, `FFFFF` `skipped`
  - `cat "$D/settings.json"` shows `"steamId":null`
  - `curl -s -o /dev/null -w "%{http_code}" -H "Origin: http://localhost:4310" http://127.0.0.1:3187/api/demos` prints `401`
  - every demo and report file in `$D/demos/` and `$D/reports/` is still there (the user's walkthrough: `ls data/demos data/reports` lists the same files as before)
  - after a backend restart, `$D/steam.json` still holds the three matches and `listOwner`
- In M1 (before T-12) only the identity part applied. A sign-in again can't be done with curl, so the round trip is covered by TS-89 to TS-91 (unit) and TS-54 (user).

#### TS-38: manual upload after sign-in  [api]
- Covers: FR-10
- **Given** signed in, **when** `curl -s -F "files=@data/demos/1bdc6da8df585b41.dem;filename=copy.dem" http://127.0.0.1:3100/api/demos` runs, **then** the result is 201 with a one-item array with `"id":"1bdc6da8df585b41"` (deduplicated), and `data/demos/` still holds exactly one `1bdc6da8df585b41.dem`.

### Manual UI (backend `npm run dev`, frontend `npm start`, http://localhost:4310)

#### TS-39: wall on every route, failure message  [manual-ui]
- Covers: FR-5, behavior 1 and 2
- **Given** signed out:
  - Opening `/`, `/match/1bdc6da8df585b41`, `/insights` and `/valve` each shows only the "Sign in through Steam" card, with no topbar nav. DevTools Network shows no `/api/*` call other than `/api/auth/status`. (Before T-18, `/valve` redirects to `/`; the wall still shows.)
  - Opening `/?signin=failed` shows "Steam sign-in failed, try again", and the address bar changes to `/`.

#### TS-40: real Steam sign-in persists  [manual-ui]
- Covers: FR-1, FR-2, FR-3
- Status: the user confirmed signing in with real Steam and staying signed in after a restart. Only the last step, cancelling on Steam's page, is pending.
- **Given** signed out:
  - **When** you click "Sign in through Steam" and approve on steamcommunity.com, **then** the browser lands on `/` (the Library), and the topbar shows "Playing as <your Steam name>" plus "Sign out".
  - `data/steam.json` has `identity.steamId` (17 digits), and `data/settings.json` has the same `steamId`/`name`.
  - After a backend restart (Ctrl+C, then `npm run dev`) and a page reload, you are still signed in.
  - Cancelling on the Steam page (or using its back button to `/?signin=failed`) shows the wall with the error.

#### TS-41: 401 flips back to the wall, backend down  [manual-ui]
- Covers: FR-5
- **Given** signed in on the Library, **when** you run `curl -s -X POST http://127.0.0.1:3100/api/auth/steam/logout` in a terminal and then click "Insights", **then** the wall appears without a reload.
- With the backend stopped, reloading the page shows "Backend not reachable…" with Retry. After you start the backend, Retry shows the wall or the app.

#### TS-42: match page: me vs View as  [manual-ui]
- Covers: FR-8, A-3
- **Given** signed in:
  - Open a ready demo that contains your account → the tabs show directly. There is no "Which player are you?" and no "Not you? Change player". The scoreboard highlights your row.
  - Open a ready demo without your account (for example `1bdc6da8df585b41` if you aren't in it, or a friend's demo) → "You're not in this match" plus the player grid. Click a player → the tabs appear with "Viewing as <name> · change" and a "Deaths" tab. The Deaths tab loads for that player.
  - `curl -s http://127.0.0.1:3100/api/settings` still shows your own `steamId`.
  - Reload the page → the "View as" choice is gone.
- Negative case: opening a demo while it is `parsing` shows "This demo is parsing." and no picker.

#### TS-43: Insights on the signed-in account  [manual-ui]
- Covers: FR-9
- **Given** signed in:
  - With no parsed demo containing your account, `/insights` shows "No parsed demos with you in them yet" (no "pick your player").
  - With at least one, the charts render for your account.

#### TS-44: Library upload, badge and sort  [manual-ui]
- Covers: FR-10, FR-26
- **Given** signed in:
  - Drop a `.dem` onto the drop zone → "Uploading… n%", then a row moves from Queued to Parsing… to a score from your perspective (W/L colored when you're in it).
  - After T-21, Valve-fetched demos show a "Valve" badge and their played-at date, uploads show no badge, and the list is ordered by `playedAt ?? uploadedAt`, newest first.
  - After T-21, clicking the "Valve matches" link in the drop-zone hint navigates to `/valve` without opening the file picker.

#### TS-45: Valve setup checklist and config form  [manual-ui]
- Covers: FR-11, FR-12, behavior 5a/5b
- **Given** signed in, with no `STEAM_API_KEY`:
  - `/valve` shows (a) as missing with the `.env` instructions, and Check now is disabled.
  - Add the key to `backend/.env` and restart the backend → (a) is done.
  - Enter auth code `abc` → an inline error under the auth-code field. Enter a valid-format but wrong code → "Steam rejected the match-history code".
  - Enter your real auth code and most recent share code → (b) is done, showing `XXXX-*****-**XY` (your first 4 and last 2 characters).
  - The help link opens Steam's authentication-code page.

#### TS-46: QR connect, cancel, expiry, approval  [manual-ui]
- Covers: FR-13, behavior 5c
- **Given** (a) and (b) are done:
  - Item (c) shows the four warning points and a checkbox, and Connect stays disabled until you tick it.
  - Tick it, then Connect → a QR code and "Waiting for approval in the Steam app…" with Cancel.
  - Cancel → the QR code disappears, and the state shows cancelled. Connect again and wait more than 120 s → "Show new code". Click it → a new QR code appears.
  - Scan it with the Steam mobile app → "Approve the login in the Steam app". Approve → (c) is done ("Connected").
  - No password or username field exists on the page.
  - Start a connect, then navigate to Demos → `curl -s http://127.0.0.1:3100/api/valve/status` shows `"connectPending":false`.

#### TS-47: QR approved by a different account  [manual-ui]
- Covers: FR-13
- **Given** a Steam mobile app signed in to the user's second Steam account (PQ-4), **when** you scan and approve, **then** the UI shows "This is not the account you signed in with", (c) stays missing, and `data/steam.json` has `"gc":null`.

#### TS-48: Check now lists matches  [manual-ui]
- Covers: FR-14, FR-22, behavior 6, R-3
- **Given** setup is complete and you played at least one Premier or Competitive match after the share code you entered:
  - Click Check now → the button shows "Checking…" and is disabled. Within 3 min the list shows each new match with date, mode label and status (`available` with Download, or `expired`), and "Last checked: <now>".
  - A second browser tab on `/valve` that also clicks Check now during the check just shows "Checking…" (one check).
  - Desktop Steam on this PC isn't signed out.
- **Real-Steam proof of the 3 s rule, part 1:** with CS2 closed on every device, the check doesn't end with the CS2 error. The backend console shows `[gc] no playingState after …` or `[gc] playingState false …`. Note the line in `dev-log.md`.
- Stale hint: stop the backend, edit `data/steam.json` to set `lastCheckAt` to 8 days ago, start the backend → "Valve deletes replays after a few weeks. Check regularly." is shown.
- With setup complete and nothing new, the page shows "No matches yet…" or the existing list.

#### TS-49: CS2 running aborts the check  [manual-ui]
- Covers: FR-15, R-1
- **Given** CS2 is running on the same account (in the main menu is enough, on this PC or another one) and there is at least one `pending` match (or a new match to find), **when** you click Check now, **then** the page shows "CS2 is running on your account. Close it and try again.", CS2 stays connected (not kicked to the menu, no "logged in elsewhere" message), and pending matches stay "Not resolved yet, check again".
- **Real-Steam proof of the 3 s rule, part 2:** the backend console shows `[gc] playingState true after <ms> ms` with a value under 3000, and no `[gc] no playingState` line. Note the value in `dev-log.md`. If it comes later than 3 s or not at all, see "The 3 s rule" under Risks.

#### TS-50: revoked token and regenerated auth code  [manual-ui]
- Covers: FR-16
- (a) **Not run (PQ-5): do not use "Deauthorize all other devices".** The revoked-token path ("Reconnect your Steam account", (c) missing) is covered by unit tests TS-19(b) and TS-22(b) only.
- (b) Regenerate the match-history auth code on Steam's help page, then Check now → "Re-enter your match-history code", and (b) shows missing.

#### TS-51: download adds the demo  [manual-ui]
- Covers: FR-17, FR-21, behavior 7
- **Given** an `available` match:
  - Click Download → "Downloading n%" (or "Waiting…" for a second click on another match), then `added` with a link.
  - The Library shows the demo with the "Valve" badge, a "Downloading a match from Valve…" line during the download, and it moves to `ready` without a manual reload.
  - Opening it shows the tabs directly (you're in your own match).
  - `ls data/tmp` shows no `valve-*.part`.
- Dedup: if that match was already uploaded by hand earlier, no second Library row appears, and the Valve row links to the existing demo.

#### TS-52: deleting a fetched demo skips it  [manual-ui]
- Covers: FR-20
- **Given** an `added` Valve match, **when** you delete its demo in the Library and open `/valve`, **then** the match shows "Skipped" with no Download button, and stays skipped after another Check now.

#### TS-53: restart during download  [manual-ui]
- Covers: FR-19
- **Given** a download in progress, **when** you stop the backend (Ctrl+C) and start it again, **then** the match shows `available` with Download, `data/tmp` has no `valve-*.part`, and no download starts until you click.

#### TS-54: logout during download, then sign in again  [manual-ui]
- Covers: FR-7, A-4, A-11, ADR-12 · Manual because it needs a real Steam sign-in and a real Valve download
- Revised 2026-12-22 (BUG-15): the list is now kept. The earlier version didn't check the list, so it passed with the bug present.
- **Given** at least two matches listed on `/valve` and a download in progress, **when** you click Sign out, **then** the wall shows, `data/tmp` has no `valve-*.part` within 2 s, and `data/steam.json` has `identity`, `gc`, `lastError` and the `fetch` fields null, the same `lastCheckAt`, `listOwner` set to your SteamID, and every match still listed, the one that was downloading now `available`.
- Sign in again with the **same** account → the Library still lists all earlier demos, and `/valve` shows the same matches with the same statuses, the interrupted one with a Download button. (b) and (c) show Missing and Check now is disabled. Click Download on that match → "Downloading n%", then `added` with a link, without entering codes or connecting.
- Then sign out and sign in with the **second** account (PQ-4) → `/valve` shows no matches, and `data/steam.json` holds only the second account's identity (`listOwner` null). The Library is unchanged.

#### TS-55: secret audit  [manual-ui]
- Covers: FR-23
- **Given** the backend started with its output captured, e.g. `cd backend && npm run dev 2>&1 | tee ../backend.log` in Git Bash:
  - Run the full flow: sign in, config (including one invalid code), QR connect, Check now, one Download, one failed download if possible, and Sign out.
  - Search the log for these secrets. Before Sign out, copy the first 20 characters of `gc.refreshToken` from `data/steam.json`, your full auth code and your `STEAM_API_KEY`. Then run `grep -c -F "<value>" backend.log` for each; every count is `0`. `grep -c "s.team/q" backend.log` is `0`.
  - In DevTools Network, search response bodies (Ctrl+F in the Network panel) for the same values; nothing is found. `/api/valve/status` shows only `authCodeMasked`.
  - Delete `backend.log` afterwards.

#### TS-56: data folder audit  [manual-ui]
- Covers: FR-25
- After TS-55, `ls data` shows only `demos/ parsed/ reports/ tmp/ index.json settings.json steam.json` (no other new files), and `ls data/tmp` is empty (no `valve-*`).
- steam-user's default per-user data folder (under `%LOCALAPPDATA%`, `node-steamuser`) was not created or modified by the app.

#### TS-57: regression: one re-parse, analysis unchanged  [manual-ui]
- Covers: FR-29, A-7, ADR-11 · Manual because it runs once against the user's real library. Rewritten on 2026-12-22: ADR-11 (DQ-5) replaced "no re-parse" with "re-parse once". TS-87 covers the same points in a throwaway folder for agents.
- Baselines: tag counts for `3a064b52e02dbaab` in `dev-log.md` line 10 (from M1). The T-13 baseline was for `1bdc6da8df585b41`, which is no longer in `data/`; use it only if that demo is back.
- **Given** the library holds `3a064b52e02dbaab` and `b613b969282fd665`, both `ready` at version 1, and `b613b969282fd665` is linked to an `added` Valve match, **when** the backend starts for the first time with M6, **then**:
  - (a) Each demo shows Queued and Parsing… once and returns to `ready` within a few seconds. Its report (`reports/3a064b52e02dbaab.md`) and chat are still there, and its played-at or upload date is unchanged.
  - (b) On `/valve`, the match linked to `b613b969282fd665` shows "mode unknown" while it re-parses and "Premier" after, without a click.
  - (c) The Deaths tab of `3a064b52e02dbaab` for the baseline player shows the same tag counts as the baseline.
- **When** the backend restarts a second time, **then** no demo shows Queued or Parsing….

### Added for FR-27 to FR-29 and Playwright

TS-39 and TS-41 to TS-44 are now also automated in `frontend/e2e/` (`auth`, `match`, `insights` and `library` specs), so agents run those instead of repeating the browser steps.

#### TS-58: runner: every way a parse can end  [unit]
- Covers: FR-29
- **Given** `startParse('x.dem', 'd1', { entry: <fake child>, timeoutMs })` from `test/demos.test.ts`:
  - `valid.js` → resolves, with `demoId === 'd1'` and one round.
  - `abort.js`, `exit-0-silent.js`, `exit-3.js`, `invalid-message.js` → each rejects with "This demo crashed the parser. The file is probably damaged or not supported." Don't assert exit codes.
  - `no-rounds.js` → rejects with "No rounds found in this demo (is it a CS2 match demo?)".
  - `hang.js` with `timeoutMs: 1000` → rejects with a text matching `/^Parsing took longer than/` in under 5 s, and `process.kill(pid, 0)` on the child throws `ESRCH`. The fake writes its pid to a file named by an env var.
  - `kill()` on a running `hang.js` → `result` rejects.
  - After all cases, `process.listenerCount('exit')` is the same as before.

#### TS-59: demos queue: one at a time, failures and deletes  [unit]
- Covers: FR-29, A-7
- **Given** a `DemosService` subclass whose `startParse` records its calls and returns promises that the test settles, and small unique files passed to `add`:
  - (a) Add A and B → only A's parse started, A is `parsing`, B is `queued`. Reject A with `boom` → A is `error` with `error: 'boom'`, and B starts. Resolve B → `ready`, and `parsed/<B>.json` exists.
  - (b) Delete A while it is parsing → `kill` was called once. Settle A as resolved → A isn't in `list()`, and neither `parsed/<A>.json` nor a `.tmp` file exists.
  - (c) Delete A while it is parsing and add the same file again → A's old result is dropped, a second parse starts, and its result makes A `ready`.
  - (d) Delete and re-add a demo that is still `queued` → it is parsed once.
  - (e) Upload a file with status `error` twice in a row → one new parse, not two.
  - (f) New service on an `index.json` with one demo each in `queued`, `parsing`, `error`, `ready` (current version) and `ready` (cached `version: 0`) → parses start for the `queued`, `parsing` and old-version demos only. While the old-version demo waits, `match(id)` throws 404 "Demo is queued".

#### TS-60: BUG-1: crash file ends as error through the real parser  [unit]
- Covers: FR-29, BUG-1
- **Given** the embedded 1,331-byte file (assert its length) and a real `DemosService` in a temp `DATA_DIR`:
  - (a) Upload it → `error` with `/crashed the parser/`. The test process is still running.
  - (b) Seed it as `parsing` in `index.json` and start a service → it ends as `error`. Start another service on the same folder with a recording `startParse` → 0 parses.
  - (c) 4 KB of text → `error`, with the parser's own message. The existing test covers 0, 1, 10 and 15 bytes.

#### TS-61: crash file against the running backend  [api]
- Covers: FR-29, BUG-1
- **Given** the live setup, once under `npm run dev` and once under `node dist/main.js`. Note the backend's PID.
  - **When** you upload files of 0 and 10 bytes, 4 KB of text and the crash file, followed by the real demo: `curl -s -F "files=@$D/crash.dem" http://127.0.0.1:3187/api/demos`, and so on, **then** the first four end as `error`, the real demo ends as `ready`, the PID is unchanged, and `GET /api/demos` answers 200.
  - Stop the backend, set the crash demo to `"parsing"` in `$D/index.json` and start again → it ends as `error`. After another restart it stays `error`, and no parser panic appears in the console.

#### TS-62: real demo: same result, responsive, deletable, BUG-3  [api]
- Covers: FR-29, FR-10, BUG-3
- **Given** the live setup under `npm run dev`:
  - Upload `$D/real.dem` → id `1bdc6da8df585b41` ends as `ready`, and `cmp "$D/parsed/1bdc6da8df585b41.json" data/parsed/1bdc6da8df585b41.json` prints nothing. If it differs, compare with `JSON.stringify(parseDemo(buf, id))` run directly in Node before you call it a regression, because the stored file may be older than the current parser code.
  - Right after the upload returns, call `GET /api/demos` every 200 ms with `curl -w "%{time_total}"` until the demo is `ready` → each call takes under 1 s, and at least one answer shows `queued` or `parsing`. The Library shows these states from that same call (automated in the TS-44 e2e test), so this decides whether BUG-3 still reproduces.
  - Delete the demo and upload it again. While it is `parsing`, `curl -s -X DELETE http://127.0.0.1:3187/api/demos/1bdc6da8df585b41` → 200, it is gone from the list, and neither `$D/demos/1bdc6da8df585b41.dem` nor `$D/parsed/1bdc6da8df585b41.json` exists after 5 s.
  - Upload it again and send the delete as soon as the upload returns, then upload once more → no `EBUSY`/`EPERM`, and the demo ends as `ready`.

#### TS-63: stopping the backend mid-parse leaves no parser process  [api]
- Covers: FR-29
- **Given** a `$D/index.json` with four `parsing` demos `real1` to `real4` (`cp "$D/real.dem" "$D/demos/real1.dem"`, then hard links to `real1.dem` for the others), so parsing lasts several seconds. **When** the parser process query shows a child and you stop the backend, **then** the query returns nothing within 2 s, and the next start parses the remaining demos to `ready`:
  - (a) Hard kill under `npm run dev`: `Stop-Process -Force -Id <backend PID>`.
  - (b) The same under `node dist/main.js`.
  - (c) ts-node-dev restart: `touch backend/src/main.ts` (content unchanged) → no child belongs to the old backend PID. A child of the new backend is expected.
  - (d) Ctrl+C under `npm run dev` and `node dist/main.js`. The interrupted demo must be `parsing` in `index.json`, not `error`. If the agent's shell can't send a real Ctrl+C, log (d) as a pending user check with these steps, and don't replace it with a hard kill.

#### TS-64: parse time measurement  [api]
- Covers: FR-29, A-10
- **Given** `npm run dev` with the live setup, parse the largest real demo available three times (delete and upload again), and note `size` and `parseMs`. T-25 did this with the old sample demo (287 MB, slowest 2.5 s). If this is repeated, measure `1bdc6da8df585b41` (338 MB) again instead of reusing those values. Overtime demos and the first parse after a reboot are recorded as "not measured", unless the user supplies them. **Then** 10 times the slowest `parseMs` is under 300,000, or the limit changes as described in T-25.

#### TS-65: auth: account switch  [unit]
- Covers: FR-27, FR-2
- **Given** a store with identity ME, `gc.refreshToken: 'tok-a'`, both `fetch` codes, one match, `lastCheckAt` and `lastError` set, plus a stubbed `globalThis.fetch` that answers `is_valid:true`. Each sign-in takes its `state` from `loginUrl()`:
  - (a) `handleReturn` for OTHER → `true`. `store.get()` deep-equals `emptyState()` except for `identity`, which is OTHER. `settings.json` has OTHER.
  - (b) For ME again → everything is kept. Only `name` and `signedInAt` change.
  - (c) `is_valid:false`, or a cancelled return (`openid.mode=cancel`), for OTHER → `false`, and `steam.json` is byte-identical.
  - (d) The identity changes from ME to OTHER while the name lookup is held open, and the sign-in in progress is for ME → the state stored for OTHER is cleared.
- (a) to (d) are unchanged by BUG-15. Sign-ins with nobody signed in, where `listOwner` decides, are TS-89 and TS-90.

#### TS-66: valve switch: pending QR login  [unit]
- Covers: FR-27, FR-13
- **Given** a `waiting` QR flow (the fake session from TS-23) for ME, **when** OTHER signs in, **then** `cancelLoginAttempt` was called once. A late `authenticated` from the old session, with `steamID` ME or OTHER, leaves `store.get().gc === null`. A cancel while `startWithQR()` is held open leaves the flow `cancelled` after it resolves.

#### TS-67: valve switch: check and config in progress  [unit]
- Covers: FR-27
- **Given** each call held open for ME, **when** OTHER signs in and the call is released:
  - (a) `nextCode` in a check → the check's signal is aborted (`nextCode` doesn't receive it, so read `(valve as any).checkAbort.signal` before the switch), `matches` is empty, `lastCheckAt` and `lastError` are null. A new check started for OTHER before the release stays `checking: true` afterwards.
  - (b) `nextCode` in `saveConfig` → 409 "Your account changed, try again", the `fetch` codes stay null and the submitted code is not added as a `pending` match. Run it twice, once with `switchAccount()` and once with `auth.logout()`. With `switchAccount()`, `matches` is `{}`. With `auth.logout()`, `matches` equals the matches from before the call (since BUG-15 a sign-out keeps the list, ADR-12). `withQr()` stores none, so it is `{}` there too, and the test adds `matches[CODE] === undefined` (T-34 step 6). Both go through the real `AuthService` from `withQr()`, and the test never calls `valve.reset()` itself, so it fails if a sign-out or switch stops calling it.
  - (c) `requestGame` in `gcSession` → no match is stored. Run it twice, releasing once with a match and once with a `TokenError`. OTHER's own `gc`, set before the release, stays unchanged both times.
- Signing in again as ME instead → the check continues and stores its result.

#### TS-68: valve switch: download in progress  [unit]
- Covers: FR-27, FR-17
- **Given** M1 `downloading` and M2 `queued` for ME:
  - (a) Held in `download`, OTHER signs in, then it settles → the signal is aborted, `matches` is `{}`, `status().download` is null, M2 was never downloaded, and `DIRS.tmp` has no `valve-*.part`.
  - (b) Held in `demos.add` → after the release, `matches` is `{}`, and the demo that `add` returned is not removed.

#### TS-69: Overview and coach wording  [ui]
- Covers: FR-28 · Spec: `match.spec.ts`
- **Given** signed in as OUTSIDER, viewing as Bob, with fake answers for the coach endpoints (`configured: true`):
  - Overview shows "Green = Bob's team won · ✕ = Bob died that round" and the headers "Bob's team" and "Enemy team".
  - The coach intro contains "from Bob's point of view (every round, Bob's deaths". While the report request is held open, "Watching the match… this takes a minute." shows.
  - With a stored report for Bob, the four suggestions and the placeholder match the design. Clicking the first one sends `{ "message": "Which of Bob's deaths were avoidable?" }`. Answer the POST with `route.fulfill` and a `text/event-stream` body, because `FakeApi` replies are JSON only.
  - On both tabs, the text, `title`s and placeholders inside `app-match` don't match `/\b(you|You|YOU|your|Your|me|my|My)\b/`, apart from "Then you can ask follow-up questions", which addresses the user. The player named "Me" is why the pattern is case-sensitive.
- **Given** signed in as ME → the legend, "Your team", intro, progress line, suggestions and placeholder are exactly today's strings.

#### TS-70: Deaths tab wording  [ui]
- Covers: FR-28, A-8 · Spec: `match.spec.ts`
- Record canvas labels with `page.addInitScript`, which wraps `CanvasRenderingContext2D.prototype.fillText` and stores each text.
- **Given** viewing as Bob, with one death tagged `untraded, flashed, team_flashed, moving, eco_loss`: the five chip `title`s are the `TAG_HELP_NEUTRAL` texts, the labels contain "Bob" and "Al" but not "YOU", and the pattern from TS-69 finds nothing.
- With `deaths: []` → "Bob didn't die once this match. Nothing to review here."
- **Given** signed in as ME → the chip `title`s equal `TAG_HELP`, the labels contain "YOU", and the empty state is "You didn't die once this match. Nothing to review here."

#### TS-71: Valve setup and config form  [ui]
- Covers: FR-11, FR-12 · Spec: `valve.spec.ts`
- With `setup.apiKey: false`: the `STEAM_API_KEY=...` line shows and Check now is absent or disabled.
- `PUT /api/valve/config` → 400 "Match-history code must look like XXXX-XXXXX-XXXX" shows under the auth-code field, 400 "Share code must look like…" under the share-code field, and 502 "Steam is not reachable, try again later" as a form error (announce each with `expectStatus`).
- Entering ` abcd-efghi-jkyz ` and ` CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2xK ` sends `{ "authCode": "ABCD-EFGHI-JKYZ", "shareCode": "CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2xK" }`.
- Success → the masked code `ABCD-*****-**YZ` and "Change". A status load that answers 500 shows the load error, and Retry then shows the checklist.

#### TS-72: Connect states  [ui]
- Covers: FR-13 · Spec: `valve.spec.ts`
- Connect is disabled until the checkbox is ticked, and the four warning points show. No `input[type=password]` exists.
- Fake `GET /api/valve/connect/f1` for each state: `waiting` (canvas and Cancel), `scanned`, `expired` ("Show new code" sends a new POST), `rejected`, `failed` (error and Try again), `approved` ("Connected"). Cancel and leaving the page during `waiting` each send `DELETE /api/valve/connect/f1`. A DELETE that answers `cancelled` brings back the Connect button, and one that answers `approved` shows "Connected".

#### TS-73: Check now, match list and polling  [ui]
- Covers: FR-14, FR-17, FR-22 · Spec: `valve.spec.ts`
- One row per status: `pending`, `available` (Download), `queued`, `downloading` with 42%, `added` (link to `/match/<id>`), `expired`, `skipped`, `failed` (error and Retry). Mode labels include "mode unknown".
- Check now → "Checking…", then the list after `checking` turns false. The button is disabled while checking. `lastError` "CS2 is running on your account. Close it and try again." shows.
- `lastCheckAt` 8 days ago → the stale hint. 1 day ago → no hint. No matches → "No matches yet. Play a Premier or Competitive match, then Check now."
- While checking, one poll answers 500 (`expectStatus(500)`) → the list stays, no error shows, and the next poll updates the page.
- Idle: over 4 s after loading, `api.calls` has exactly one `GET /api/valve/status`.

#### TS-74: Library with Valve demos  [ui]
- Covers: FR-26, FR-29 · Spec: `library.spec.ts`
- A demo with `source: 'valve'` and `playedAt` shows the "Valve" badge and its played-at date. An upload shows no badge and its upload date.
- `download: { shareCode, pct: 42 }` → "Downloading a match from Valve… 42%". With `pct: null` → no "%". When the next answers drop `download` and add a `ready` demo, the row appears without a reload.
- A demo with status `error` shows "Parse failed" and "This demo crashed the parser. The file is probably damaged or not supported."
- The "Valve matches" link in the hint opens `/valve`, and no `filechooser` event fires.
- A failing `GET /api/valve/status` leaves the Library usable.

#### TS-75: real account switch  [manual-ui]
- Covers: FR-27 · Manual because it needs two real Steam accounts
- **Given** signed in with (b) and (c) done and at least one match listed, **when** you open http://localhost:4310/api/auth/steam/login and sign in on Steam with the second account, **then** the topbar shows the second account, `/valve` shows (b) and (c) missing and no matches, and the Library still lists every demo.

### Added for the failed sign-out (FR-7) and locked files (BUG-4 to BUG-7)

#### TS-76: failed sign-out  [ui]
- Covers: FR-7 · Spec: `auth.spec.ts` · Two tests
- (a) **Given** signed in as ME on the Library (`GET /api/demos` → `[]`), and `POST /api/auth/steam/logout` → 500 `{ "statusCode": 500, "message": "Internal server error" }`:
  - Click "Sign out" → "Sign-out failed, try again" shows, "Playing as Me" still shows, and the "Sign in through Steam" link does not.
  - Change the logout answer to 200 `{ "ok": true }` and click "Sign out" again → the wall shows, without the message.
  - Set the auth status to signed in again and load `/`, as the return from Steam does → "Playing as Me" shows, without the message.
- (b) **Given** the same 500, but `GET /api/auth/status` answers signed out after the page has loaded, **when** you click "Sign out", **then** the wall shows, without the message.

#### TS-77: valve lock: a sign-out or switch that fails leaves running work alone  [unit]
- Covers: FR-7, FR-27, BUG-4
- **Given** ME is signed in and `lockFile(t, 'steam.json')` is active, **when** `auth.logout()` or a switch to OTHER throws `EPERM`, **then** `store.get()` is unchanged, and:
  - (a) A `waiting` QR flow stays `waiting`, and `cancelLoginAttempt` was not called.
  - (b) A check held in `nextCode` isn't aborted and `checking` stays true. After the lock ends and `nextCode` returns `none`, `lastCheckAt` is set and `checking` is false.
  - (c) A held download isn't aborted, and M2 stays `queued`. After the lock ends and the download is released, both matches end as `added`.
- After the lock ends, `auth.logout()` succeeds and stops the work as in TS-29 and TS-66. **Revised 2026-12-22 (BUG-15, ADR-12):** the store then equals `signedOut()` of the state before, not `emptyState()`: `identity`, `gc`, `lastError` and `fetch` cleared, `matches` and `lastCheckAt` kept, `listOwner: ME`, an interrupted `downloading`/`queued` match `available`, and a result that arrives late or waits for the lock is not written. The `valve lock:` tests at `valve.test.ts` lines 971, 1650 and 1693 still assert `emptyState()` and must change (T-34 step 6). A switch to OTHER after the lock still gives `emptyState()` plus OTHER's identity.

#### TS-78: valve lock: steam.json locked while a job saves  [unit]
- Covers: FR-13, FR-14, FR-17, FR-19
- An unhandled rejection or uncaught error fails the test run, so each case also proves that the backend keeps running.
  - (a) QR: locked when `authenticated` arrives for ME → state `failed`, error "Could not save the login, try again", `gc` is null. A new flow after the lock ends with `approved`.
  - (b) Check: locked when `nextCode` returns `next C2` → the check ends with `checking: false`, `latestShareCode` is still C1 and C2 isn't in `matches`. A check after the lock finds C2.
  - (c) Download: locked while the fake `download` is held, then released → the match is `downloading` while the lock lasts, and `added` with its `demoId` within 3 s after it ends. `demos.add` was called once. A `requestDownload` during a lock throws, and that match stays `available`.
  - (d) Start: `steam.json` has M1 `downloading` and is locked for saving → the `ValveService` constructor doesn't throw, and M1 is `available` within 3 s after the lock ends.

### Added for the GC session (T-13)

#### TS-79: gc: the real steam-user class doesn't log on again after cleanup  [unit]
- Covers: FR-14, R-1 · In `valve.test.ts`, offline. A fake client can't prove this, because the retry is inside the library.
- **Setup:** `t.mock.timers.enable({ apis: ['setTimeout'] })`, as in the 5-minute `qr:` test. The library uses the global `setTimeout`, so its timers are mocked too. A helper creates `new SteamUser(options)` and replaces two methods on that object. `logOn`, the 5 s timer and the retry stay the library's own:
  - `_send = () => {}`, so the logon stays unanswered.
  - `_doConnection = async () => { connects++; user._connection = { end() {} }; user._sendLogOn(); }`, so nothing touches the network.
  - A `flush()` helper awaits `setImmediate` a few times. It isn't mocked, and `logOn` needs it because it works in `process.nextTick` with awaits.
- **Control:** call `user.logOn({ refreshToken: jwt(), logonID: 42 })` directly, `flush()`, then `user.logOff()`. `tick(5000)`, `flush()`, `tick(1000)`, `flush()` → `connects === 2`. This shows that the setup reproduces the library's retry. End it with `user.logOn = () => {}` and `user.logOff()`.
- **Given** the same client passed to `withGcSession` through `deps.createUser`, with `t.mock.method(user, '_enqueueLogonAttempt')` as a spy that calls through, **when** `connects` is 1, the signal aborts, the session rejects with `Cancelled` and the same ticks run, **then** the spy was called once (the 5 s timer did fire), and `connects` is still 1.
- If the mocked timers don't work with the library, use real timers and wait 6.5 s once for both clients. Log that in `dev-log.md`.

### Added for mode labels (M6, ADR-7 and ADR-11, 2026-12-22)

#### TS-80: rank type: sharedRankType  [unit]
- Covers: FR-14 · In `demos.test.ts`, imports `sharedRankType` from `../src/parser/parse-demo`
- Rows are built as `{ steamid: '7656119800000000' + n, team_num: 2 or 3, comp_rank_type: v }` with `n` from 0 to 9 (17-digit IDs). Expected results:
  - (a) 10 rows, all `11` → `11`
  - (b) rows with `11`, `0`, `null`, `-1` and a missing field → `11`
  - (c) rows with `11` and `12` → `null`
  - (d) `[]` → `null`
  - (e) all rows `0` or `null` → `null`
  - (f) a row with `12` and no side (`team_num: 1`), plus rows with `7` → `7`
  - (g) a row with `12` and `steamid: null`, plus rows with `11` → `11`

#### TS-81: demos: rankType copied to DemoMeta, removed when none  [unit]
- Covers: FR-26 · `FakeParserService`
- Upload `A`, resolve with `{ ...parsed(id), rankType: 11 }` → `meta(id).rankType === 11`, and `index.json` has `rankType: 11`.
- Upload `B`, resolve with `rankType: null` → `'rankType' in meta(id)` is false.
- Seed `meta({ id: 'x', status: 'ready', rankType: 12 })` with a version 0 parsed file, start the service, resolve with `rankType: null` → `rankType` is gone. Seed the same again and reject with `boom` → status `error`, `error: 'boom'` (T-32 then ignores its `rankType`, see TS-84 (h)).

#### TS-82: demos queue: version 2 re-parses a version 1 library once  [unit]
- Covers: FR-29, ADR-11 · `FakeParserService`
- **Given** `index.json` with `v1` (`ready`, parsed file `{ ...parsed('v1'), version: 1 }`, no `rankType`), `parsing` (`parsing`), `failed` (`error`, `error: 'boom'`) and `current` (`ready`, parsed file at `MATCH_DATA_VERSION`), seeded in that order, **when** the service starts, **then** the `runs` ids are `['v1', 'parsing']` in index order (the first one starts at once, the second after it), `match('v1')` throws 404 "Demo is queued" or "Demo is parsing" until its run resolves, and `failed` keeps `error: 'boom'` and is never parsed.
- Resolve both runs with `{ ...parsed(id), rankType: 11 }` → both `ready` with `rankType: 11`, and `parsedFile('v1')` has `version` equal to `MATCH_DATA_VERSION` (2).
- **When** a second `FakeParserService` starts on the same folder, **then** its `runs` stays empty after `settled()`.

#### TS-83: valve status: classifyMatch without gameType  [unit]
- Covers: FR-14 · Replaces the body of the existing `valve status: classifyMatch` test (TS-14 keeps its ID and is satisfied by it)
- `{ demoUrl: 'http://x', playerCount: 10, gameType: 999 }` → `{ status: 'available', mode: null }`. `{ playerCount: 10 }` → `expired`/`null`. `{ demoUrl: 'http://x', playerCount: 4 }` → `skipped`/`'wingman'`. `{ demoUrl: 'http://x', playerCount: 0 }` → `available`/`null`.
- `RANK_TYPE_MODES` deep-equals `{ 11: 'premier', 12: 'competitive', 7: 'wingman' }`.

#### TS-84: valve status: mode from the linked demo  [unit]
- Covers: FR-14, FR-20, FR-22 · In `valve.test.ts`, with the existing `DemosService` fake extended so `has` and `meta` read from a map of `DemoMeta`
- Each case starts with `store.clear()`, seeds one `added` match (`demoId: 'd'`, no `rankTypes`) and the demo meta, and reads `valve.status().matches[0]`:
  - (a) `ready`, `rankType: 11`, `map: 'de_anubis'` → `mode: 'premier'`, `parsing` undefined, `map: 'de_anubis'`
  - (b) `ready`, `rankType: 12` → `'competitive'`
  - (c) `ready`, `rankType: 7` → `'wingman'`
  - (d) `ready`, `rankType: 99` → `null`
  - (e) `ready`, no `rankType` → `null`
  - (f) `ready`, `rankType: 11`, `source: 'upload'` → `'premier'`
  - (g) `queued`, and separately `parsing`, each with `rankType: 11` → `mode: null`, `parsing: true`
  - (h) `error`, `rankType: 11` → `mode: null`, `parsing` undefined
  - (i) the demo is gone (`has` false, `meta` throws) → the match becomes `skipped`, `mode: null`, no `map`
  - (j) a `skipped` match with stored `mode: 'wingman'` and no `demoId` → `'wingman'`
- The bytes of `steam.json` are the same before and after the `status()` calls in (a) to (h).

#### TS-85: valve check: GC rankTypes stored and logged, no mode before the download  [unit]
- Covers: FR-14, FR-23 · Extends `valve check: resolves pending matches one by one...` and adds one test per GC shape, reusing `readyToCheck` and `GAME`
- The last round's `reservation` gets each of these `rankings`. After the check the match is `available`, with `mode` undefined in the store and `null` in `status()`:
  - (a) missing → `rankTypes: []`, and the log line ends with `rankTypes none`
  - (b) `[]` → `rankTypes: []`
  - (c) `[{ rank_type_id: null }, { rank_type_id: 0 }, {}]` → `rankTypes: []`
  - (d) ten entries with `rank_type_id: 11` → `rankTypes: [11]`, and the log line ends with `rankTypes 11`
  - (e) entries with `12`, `11`, `11` → `rankTypes: [11, 12]`
- Capture the log with `t.mock.method(console, 'log')`. The line is `[valve] match <matchId> gameType 999 players 10 rankTypes ...` and contains no refresh token or auth code.

#### TS-86: Valve page polls while a linked demo parses  [ui]
- Covers: FR-14, FR-22 · Spec: `valve.spec.ts` · Two tests
- (a) `GET /api/valve/status` first answers one `added` match `valveMatch('added', { demoId: 'abc', map: 'de_anubis', mode: null, parsing: true })`. The row shows "mode unknown". Then `api.on` switches the answer to the same match with `mode: 'premier'` and no `parsing` → within 3 s the row shows "Premier", without a reload. Note the count of `GET /api/valve/status` in `api.calls`, wait 4 s, and the count is the same.
- (b) An `added` match with `mode: 'competitive'` and no `parsing` shows "Competitive", and over 4 s after loading `api.calls` has exactly one `GET /api/valve/status`.

#### TS-87: real demos: rank type 11 and a one-time re-parse  [api]
- Covers: FR-14, FR-26, FR-29, ADR-11 · Live, throwaway `DATA_DIR`, port 3187. `data/` is only read.
- Setup (Git Bash, repo root), after the `D=...` and `mkdir` lines of the usual live setup:
  ```
  mkdir -p "$D/parsed"
  cp data/demos/b613b969282fd665.dem data/demos/3a064b52e02dbaab.dem "$D/demos/"
  cp data/parsed/b613b969282fd665.json data/parsed/3a064b52e02dbaab.json "$D/parsed/"
  cp data/index.json "$D/index.json"
  echo '{"steamId":"76561198000000001","name":"Me"}' > "$D/settings.json"
  echo '{"identity":{"steamId":"76561198000000001","name":"Me","signedInAt":"2026-12-21T00:00:00.000Z"},"gc":null,"fetch":{"authCode":null,"latestShareCode":null},"lastCheckAt":null,"lastError":null,"matches":{"CSGO-aaaaa-aaaaa-aaaaa-aaaaa-aaaaa":{"shareCode":"CSGO-aaaaa-aaaaa-aaaaa-aaaaa-aaaaa","matchId":"1","foundAt":"2026-12-21T00:00:00.000Z","status":"added","demoId":"b613b969282fd665"}}}' > "$D/steam.json"
  ```
  If the copied `index.json` lists demos other than these two, remove them from the copy first. Both copied parsed files must have `"version":1`; if not, note it in `dev-log.md`.
- Steps and expected results:
  1. Start the backend (`DATA_DIR="$D" PORT=3187`). As soon as it answers, `curl -s http://127.0.0.1:3187/api/demos` shows each demo `queued` or `parsing`.
  2. Within 30 s both are `ready`, `b613b969282fd665` has `"rankType":11`, and the `rankType` of `3a064b52e02dbaab` (or its absence) is logged in `dev-log.md`. Both `$D/parsed/*.json` have `"version":2`.
  3. The other fields didn't change. This prints `same`:
     ```
     cd backend && node -e "const a=require('../data/parsed/3a064b52e02dbaab.json'),b=require(process.argv[1]);delete b.rankType;b.version=a.version;console.log(JSON.stringify(a)===JSON.stringify(b)?'same':'DIFFERENT')" "$D/parsed/3a064b52e02dbaab.json"
     ```
     Run it again with `b613b969282fd665` in both paths.
  4. Restart the backend. `GET /api/demos` straight after shows both `ready`, and the console shows no parse.
  5. Stop the backend, copy the two version 1 parsed files from `data/parsed/` over `$D/parsed/` again, and start it. During the parse, `curl -s http://127.0.0.1:3187/api/valve/status` shows the match with `"mode":null` and `"parsing":true`. After `ready` it shows `"mode":"premier"`, `"map":"de_anubis"` and no `parsing`. `$D/steam.json` has the same bytes as before step 5.
- Delete `$D` afterwards.

### Added for BUG-15 (sign-out keeps the match list, ADR-12, 2026-12-22)

All backend cases are in `backend/test/valve.test.ts` and start from `withQr()` or `readyToDownload()` (ME signed in, real `ValveService`, `QrLoginService` and `AuthService`). "Sign in as X" means a real `auth.handleReturn` with `verifyAssertion` mocked to return X (T-34 step 5). Codes: `CODE`, `CODE_2`, `CODE_3` as in the file.

#### TS-88: store: signedOut and isInterrupted  [unit]
- Covers: FR-7, FR-19, A-11, ADR-12
- `isInterrupted` is true for `downloading` and `queued`, and false for `pending`, `available`, `added`, `expired`, `skipped` and `failed`.
- **Given** a state with identity ME, `gc` set, both `fetch` codes, `lastError: 'x'`, `lastCheckAt: '2026-12-20T10:00:00.000Z'`, `listOwner: null` and one match per status (each with `demoUrl`, the `added` one with `demoId: 'aaaaaaaaaaaaaaaa'`), **when** `signedOut(s)` runs on a copy, **then** `identity`, `gc` and `lastError` are null, `fetch` is `{ authCode: null, latestShareCode: null }`, `lastCheckAt` is unchanged, `listOwner === ME`, the `downloading` and `queued` matches are `available`, every other match deep-equals its input (`demoUrl` and `demoId` kept), and no match was added or removed.
- **Given** a state already signed out (identity null, `listOwner: ME`), `signedOut` keeps `listOwner === ME` (a second logout doesn't lose the owner).
- `emptyState().listOwner === null`. A `steam.json` written without the key loads with `listOwner: null`.

#### TS-89: sign-out: the same account gets the list back  [unit]
- Covers: FR-7, FR-27, A-4, A-11, ADR-12
- **Given** `readyToDownload()` plus `completeSetup(store, 'tok-a')`, `lastCheckAt: '2026-12-20T10:00:00.000Z'`, and `CODE_3` stored as `skipped`. `requestDownload(CODE)` is held in the fake transfer (`downloading`), and `requestDownload(CODE_2)` waits (`queued`).
- **When** `auth.logout()` runs, **then** the download signal is aborted, `partFiles()` is `[]`, `status().download` is null, `settings.json` has `steamId: null`, and `store.get()` has `CODE` and `CODE_2` `available` with their `demoUrl`, `CODE_3` `skipped`, the same `lastCheckAt`, `listOwner: ME`, and `identity`, `gc`, `lastError` and `fetch` cleared.
- When the held transfer is then released, `store.get()` is unchanged and `demos.add` was not called (late result, epoch).
- **When** ME signs in again, **then** `handleReturn` returns `true`, `identity.steamId === ME`, `listOwner === null`, `matches` and `lastCheckAt` deep-equal the state after the logout, and `status().matches` lists the three share codes with `available`, `available`, `skipped`. `status().setup` is `{ apiKey: true, matchHistory: false, account: false }`, and `JSON.stringify(status())` doesn't contain `listOwner`.
- `steam.json` on disk equals `store.get()` after each step.

#### TS-90: sign-out: a different account after the sign-out starts empty  [unit]
- Covers: FR-27, A-11, ADR-12
- (a) **Given** the state after the logout in TS-89, **when** OTHER signs in, **then** `store.get()` deep-equals `{ ...emptyState(), identity: <OTHER> }` (no matches, `lastCheckAt` null, `listOwner` null), `qr.cancel` and `valve.reset` ran (a pending QR flow is `cancelled`), and `settings.json` has OTHER. Demos returned by the fake `DemosService` are untouched.
- (b) **Given** a `steam.json` with identity null, no `listOwner` key and one `available` match (an older file), **when** ME signs in, **then** the store is cleared before ME's identity is stored (a missing owner counts as a different account, ADR-12).
- (c) **Given** a logout as ME, a second `auth.logout()` while signed out, and then a sign-in as ME → the list is kept (TS-88's second case through the service).
- (d) With `lockFile(t, 'steam.json')` during OTHER's sign-in after the logout → it rejects with `EPERM`, and `store.get()` and `settings.json` are unchanged (`listOwner: ME`, matches kept).

#### TS-91: sign-out: a kept `available` match downloads after the round trip  [unit]
- Covers: FR-17, A-11, ADR-12
- **Given** the state after ME signs in again in TS-89 (no codes, no `gc`), **when** `requestDownload(CODE)` runs and the fake transfer is released, **then** the request returns a status with `CODE` `queued`, the fake `download` was called with `http://replay.test/101.dem.bz2` (the kept `demoUrl`), `demos.add` was called with `(…/tmp/valve-101-<epoch>.dem.part, 'match730_101.dem', { source: 'valve', shareCode: CODE, playedAt: '2026-12-01T20:00:00.000Z' })`, and `CODE` ends `added` with `demoId` set. No GC session was started (`valve.sessions` is empty) and `partFiles()` is `[]`.
- `requestDownload(CODE_3)` (`skipped`) still throws 409.

#### TS-92: Valve page shows a kept list without setup  [ui]
- Covers: FR-7, FR-17, A-11, design "Frontend" (spec feedback 15) · Spec: `valve.spec.ts`
- **Given** `GET /api/valve/status` → `valveStatus({ setup: { apiKey: true, matchHistory: false, account: false }, lastCheckAt: daysAgo(1), matches: [valveMatch('available'), valveMatch('skipped'), valveMatch('added', { demoId: 'aaaaaaaaaaaaaaaa' })] })`:
  - The checklist shows (b) and (c) as Missing, the "Your matches" heading shows, with a row per match ("Download", "Skipped", "Open match"), "Last checked: …", and the Check now button is disabled.
  - Clicking Download sends `POST /api/valve/matches/available/download`. Its answer, the same status with that match `queued`, shows "Waiting…" on the row.
- **Given** the same setup with `lastError: 'Re-enter your match-history code'` → that text shows exactly once on the page (`toHaveCount(1)`).
- **Given** setup incomplete and `matches: []` → no "Your matches" heading, no Check now button and no "No matches yet…" (the existing TS-73 checklist test stays green).

#### TS-93: sign out and in again in the browser  [ui]
- Covers: FR-7, FR-27, A-4, A-11 · Spec: `valve.spec.ts` (or `auth.spec.ts` if the helpers fit better there) · Faked API, so it checks the UI side of the round trip only. The backend side is TS-89 and TS-90.
- **Given** signed in as ME on `/valve` with `ready({ matches: [valveMatch('available'), valveMatch('skipped')] })`, and `POST /api/auth/steam/logout` → 200 `{ "ok": true }`:
  - Click "Sign out" → the wall shows.
  - (a) Same account: set the auth status to signed in as ME and the Valve status to the same two matches with `setup: { apiKey: true, matchHistory: false, account: false }`, then load `/valve` → both rows show, with a Download button on the `available` one, and Check now is disabled.
  - (b) Different account: set the auth status to OTHER and the Valve status to `valveStatus({ setup: { apiKey: true, matchHistory: false, account: false } })` with `matches: []`, then load `/valve` → no match row and no "Your matches" heading. The topbar shows OTHER's name.

## Verification

### Per task
Each task's "Verify" line lists the exact commands. A task is not done until its "Done when" criteria hold.

### Full feature
```
cd backend && npm test                      # analyzer + steam + valve + demos tests
cd backend && npm run build                 # typecheck (only place type errors surface)
cd frontend && npm run build                # Angular build / template typecheck, no new warnings
cd frontend && npm run e2e:typecheck        # typecheck of the Playwright specs
cd frontend && npm run e2e                  # all UI tests, no backend needed
cd backend && node --test --test-name-pattern="runner:|demos queue:|BUG-1:" -r ts-node/register/transpile-only test/demos.test.ts
cd backend && node --test --test-name-pattern="openid:|nonce:|guard:" -r ts-node/register/transpile-only test/steam.test.ts
cd backend && node --test --test-name-pattern="valve check:|valve switch:|valve lock:|gc:" -r ts-node/register/transpile-only test/valve.test.ts
cd backend && node --test --test-name-pattern="rank type:|demos:|demos queue:" -r ts-node/register/transpile-only test/demos.test.ts   # M6
cd backend && node --test --test-name-pattern="valve status:|valve check:" -r ts-node/register/transpile-only test/valve.test.ts       # M6
cd frontend && npm run e2e -- -g "TS-86"                                                                                                # M6
cd backend && node --test --test-name-pattern="store:|sign-out:|valve lock:" -r ts-node/register/transpile-only test/valve.test.ts      # M7 (BUG-15)
cd backend && node --test --test-name-pattern="auth:|BUG-4:" -r ts-node/register/transpile-only test/steam.test.ts                      # M7 (BUG-15)
cd frontend && npm run e2e -- -g "TS-9[23]"                                                                                             # M7 (BUG-15)
cd backend && npm run dev   +   cd frontend && npm start   # manual E2E at http://localhost:4310
```
Then run the API scenarios TS-31 to TS-38, TS-61 to TS-64 and TS-87, and the manual scenarios TS-39 to TS-57 and TS-75. The parts of TS-39 to TS-54 that a faked API can cover are automated in `frontend/e2e/`, so the user only walks through what needs real Steam, a phone, CS2 or Valve servers.

### Manual end-to-end walkthrough
Before you start: `backend/.env` contains `STEAM_API_KEY=...`, the backend is stopped, and `data/steam.json` has been deleted. Start `cd backend && npm run dev` and `cd frontend && npm start`.
1. Open http://localhost:4310/insights → expect only the "Sign in through Steam" card, with no nav.
2. Click "Sign in through Steam" and approve on Steam → expect to land on the Library with "Playing as <name>" and the links Demos, Insights and Valve matches.
3. Restart the backend and reload → expect to still be signed in.
4. Drop a `.dem` file → expect "Uploading…", then Queued, Parsing… and a score.
5. Open a demo you are in → expect the tabs and no picker. Open one you're not in → expect "You're not in this match". Pick a player → "Viewing as …". Reload → the choice is gone.
6. Click Valve matches → expect (a) done, and (b) and (c) missing.
7. Enter auth code `abc` → expect an inline error. Enter the real auth code and latest share code → expect (b) done with a masked code.
8. Tick the warning checkbox and click Connect → expect a QR code and "Waiting for approval in the Steam app…". Click Cancel → expect it to stop. Click Connect again, scan and approve in the Steam app → expect (c) done.
9. Click Check now → expect "Checking…", then a list of matches with dates and statuses, and "Last checked: <now>".
10. Click Download on an `available` match → expect "Downloading n%", then `added` with a link.
11. Open Demos → expect the match with a "Valve" badge, moving to `ready`. Open it → expect your tabs directly.
12. Delete that demo in the Library and open Valve matches → expect "Skipped".
13. Start CS2 on the same account and click Check now → expect "CS2 is running on your account. Close it and try again." and CS2 not kicked. Close CS2.
14. Run `curl -s -o /dev/null -w "%{http_code}" -H "Host: evil.example:3100" http://127.0.0.1:3100/api/demos` → expect `403`. From another device (or with the LAN IP), open `http://<LAN-IP>:3100/api/auth/status` → expect the connection to be refused.
15. Drop an empty file named `broken.dem` on the Library → expect "Parse failed" with a reason, and the app keeps working. Delete the row.
16. Do TS-75 (sign in with the second account) → expect an empty Valve setup and the same Library. Sign in with your own account again → expect to redo (b) and (c), because a switch clears them.
17. Click Sign out → expect the wall. `data/steam.json` has null identity, gc, lastError and fetch, keeps `matches` and `lastCheckAt`, and has `listOwner` set to your SteamID. Sign in again with the same account → expect all earlier demos still in the Library, and on Valve matches the same list as before signing out (a match that was downloading is back to Download), with (b) and (c) Missing and Check now disabled. Click Download on an `available` match → expect it to download without entering codes (TS-54). Revised 2026-12-22 for BUG-15.

M6 additions (mode labels, 2026-12-22). Do these on the first start after M6, before the steps above if you walk through both:
18. Start the backend with the real `data/` folder and open Demos → expect every demo to show Queued and Parsing… once, then its score again. Restart the backend → expect no Queued or Parsing… (TS-57).
19. Open Valve matches → expect the match linked to `b613b969282fd665` to show "mode unknown" during step 18 and "Premier" after, without a click. Not-yet-downloaded matches show "mode unknown".
20. With an older share code saved (ADR-7, "How the assumptions get confirmed"), click Check now, then Download on a Competitive match → expect "Competitive" once its demo is parsed. Copy the `[valve] match ... rankTypes ...` lines from the backend console into `dev-log.md`, next to the labels shown.
21. Open Demos → expect no mode label anywhere in the Library.

## Traceability
| FR | Tasks | Tests |
|---|---|---|
| FR-1 | T-4, T-6 | TS-1, TS-4, TS-32, TS-40 |
| FR-2 | T-4, T-6 | TS-2, TS-3, TS-4, TS-33, TS-40 |
| FR-3 | T-3, T-5, T-6 | TS-5, TS-11, TS-40 |
| FR-4 | T-7 | TS-9, TS-10, TS-31, TS-35 |
| FR-5 | T-6, T-8 | TS-31, TS-39, TS-41 |
| FR-6 | T-6, T-9 | TS-34 |
| FR-7 | T-6, T-12, T-14, T-17, T-29, T-34 | TS-11, TS-29, TS-37, TS-54, TS-76, TS-77, TS-88, TS-89, TS-92, TS-93 |
| FR-8 | T-9 | TS-42 |
| FR-9 | T-9 | TS-43 |
| FR-10 | T-9 | TS-38, TS-44 |
| FR-11 | T-11, T-18 | TS-12, TS-15, TS-36, TS-45 |
| FR-12 | T-10, T-11, T-18 | TS-6, TS-7, TS-15, TS-45 |
| FR-13 | T-12, T-19 | TS-23, TS-36, TS-46, TS-47 |
| FR-14 | T-10, T-13, T-14, T-15, T-20, T-30, T-32, T-33 | TS-7, TS-14, TS-16, TS-17, TS-18, TS-22, TS-48, TS-79, TS-80, TS-83 to TS-87 |
| FR-15 | T-13, T-15 | TS-19, TS-21, TS-22, TS-48, TS-49 |
| FR-16 | T-13, T-14, T-15 | TS-19, TS-20, TS-22, TS-50 |
| FR-17 | T-16, T-17, T-20 | TS-24, TS-25, TS-26, TS-36, TS-51 |
| FR-18 | T-16, T-17 | TS-24, TS-26 |
| FR-19 | T-17 | TS-28, TS-53 |
| FR-20 | T-11, T-17 | TS-13, TS-52 |
| FR-21 | T-1, T-17 | TS-27, TS-30, TS-51 |
| FR-22 | T-11, T-20 | TS-12, TS-48 |
| FR-23 | T-3, T-10, T-11, T-12, T-15, T-17 | TS-7, TS-8, TS-12, TS-19, TS-23, TS-26, TS-55 |
| FR-24 | T-2 | TS-35 |
| FR-25 | T-3, T-13 | TS-11, TS-21, TS-56 |
| FR-26 | T-1, T-21, T-31 | TS-30, TS-44, TS-74, TS-81, TS-87 |
| FR-27 | T-26, T-11, T-12, T-14, T-15, T-17, T-34 | TS-65, TS-66, TS-67, TS-68, TS-75, TS-77, TS-89, TS-90, TS-93 |
| FR-28 | T-27, T-28 | TS-69, TS-70 |
| FR-29 | T-23, T-24, T-25, T-17, T-30, T-31 | TS-57, TS-58 to TS-64, TS-74, TS-82, TS-87 |

M6 (2026-12-22): FR-20 and FR-22 → TS-84 (deleted demo, view built from an allowlist), FR-22 → TS-86 (polling), FR-23 → TS-85 (log line has no secrets). ADR-7 → T-32, T-33. ADR-11 → T-30, T-31.

M7 (2026-12-22, BUG-15): A-4 and A-11 → T-34, TS-37, TS-54, TS-88 to TS-93. ADR-12 → T-34. FR-17 → TS-91, TS-92 (a kept match downloads without setup). FR-19 → TS-88 (`isInterrupted`, shared with the startup recovery of TS-28).

UI coverage added to earlier rows: FR-11 and FR-12 → TS-71, FR-13 → TS-72, FR-14, FR-17 and FR-22 → TS-73. Locked-file coverage: FR-13, FR-14, FR-17 and FR-19 → TS-78.

## Definition of Done
- [ ] Every task's "Done when" criteria are met, and every TS passes (2026-12-22: TS-47 skipped by user decision; walkthrough steps 13 to 16 skipped by user, so this box stays open): unit TS-1 to TS-30, TS-58 to TS-60, TS-65 to TS-68, TS-77 to TS-79, TS-80 to TS-85 and TS-88 to TS-91 run, API TS-31 to TS-38, TS-61 to TS-64 and TS-87 run, UI TS-69 to TS-74, TS-76, TS-86, TS-92 and TS-93 run, manual TS-39 to TS-57 and TS-75 walked through, including TS-47 with the second account. The one exception is TS-50(a), which is not run (PQ-5) and is covered by TS-19(b) and TS-22(b).
- [x] `backend: npm test` and `npm run build` pass. `frontend: npm run build` passes with no new warnings, and `npm run e2e:typecheck` and `npm run e2e` pass. No e2e test is marked `test.fail` (the BUG-2 test was made a normal test in the 2026-12-22 bugfix round). Re-run after T-34 on 2026-12-22: backend 209 pass, frontend build, e2e:typecheck and e2e (63 passed) all pass.
- [ ] No demo file can stop the backend or keep it from starting, and stopping the backend leaves no `parse-child` process (TS-60, TS-61, TS-63). The measured parse times are in `dev-log.md`.
- [ ] A locked `steam.json` never stops the backend while it runs, never leaves a match stuck, and never leaves a sign-out or switch half done (`BUG-4:` tests, TS-77, TS-78). No code turns `UnreadableFileError` into a default.
- [x] New and changed components have separate `.component.ts`, `.html` and `.scss` files, with no inline templates or styles.
- [x] No test or agent check wrote to the real `data/` folder.
- [x] The new API shapes in `backend/src/types.ts` are mirrored in `frontend/src/app/types.ts`, and the `DemoMeta` fields are mirrored between `demos.service.ts` and the frontend copy.
- [x] ~~`MATCH_DATA_VERSION` is unchanged, and existing demos are not re-parsed on restart (TS-57).~~ Replaced on 2026-12-22 by ADR-11 (DQ-5), and ticked again after TS-57 and TS-87 passed on 2026-12-22: `MATCH_DATA_VERSION` is 2, every `ready` demo is re-parsed exactly once on the first start after M6 and never on later starts, `error` demos are not re-parsed, and every `MatchData` field other than `version` and `rankType` is unchanged (TS-57, TS-82, TS-87).
- [x] M6: `MatchData.rankType` and `DemoMeta.rankType` are mirrored in both `types.ts` files, and `ValveMatchView.parsing` is too. `GAME_TYPE_MODES` no longer exists. The digest, analyzer, `THRESHOLDS` and `TAG_LABELS` are unchanged.
- [x] M6: an `added` match with a `ready` demo shows "Premier" for 11, "Competitive" for 12 and "Wingman" for 7. Any other value, no value, a queued, parsing or failed demo, and every match not downloaded yet show "mode unknown". The Library shows no mode. The GC `rankTypes` are stored and logged but never change a label (TS-83 to TS-86).
- [ ] `SteamState.listOwner` is never sent to the client: no field in `backend/src/types.ts` or `frontend/src/app/types.ts`, and `status()` stays an allowlist (TS-89). `CLAUDE.md` says that sign-out keeps the match list (T-34 step 7).
- [ ] The only new persistent file under `data/` is `steam.json`. `data/tmp/valve-*.part` files are removed on success, failure, logout and startup. Demos fetched from Valve are removed by the existing `DemosService.remove`, which marks their match `skipped`.
- [ ] The Valve page, Library download line, wall and match page handle loading, empty and error states, and all their state lives in signals.
- [x] No API response or log line contains the refresh token, the unmasked auth code or `STEAM_API_KEY` (TS-55, passed 2026-12-22). The one exception is BUG-9, accepted by the user. There are no `debug` listeners on the Steam libraries.
- [x] The backend binds to `127.0.0.1` by default and warns for a non-loopback `HOST`. The dev proxy targets `127.0.0.1:3100`.
- [ ] No check, GC session or download starts without a user click, and no Steam session outlives a check (TS-22, TS-79).
- [ ] The app never renews the Steam token, and a check never writes it. An expired token leads to "Reconnect your Steam account" (TS-20, TS-22).
- [x] `npm ls protobufjs` in `backend/` shows no 6.x version, and the `npm audit` result is in `dev-log.md`.
- [x] `README.md` and `CLAUDE.md` describe sign-in, the Valve setup, `STEAM_API_KEY`/`APP_ORIGIN`/`HOST`, `data/steam.json`, the guard, the parser process, the Playwright commands, and the new test files and temp-data-dir rule.
- [ ] Every spec acceptance criterion is checked:
  - [ ] Wall and 401 (TS-31, TS-39)
  - [x] Sign-in persists (TS-40) — confirmed by the user, only the cancel step is pending
  - [x] Forged, reused or invalid assertions are rejected (TS-3, TS-33)
  - [ ] Manual upload (TS-38, TS-44)
  - [ ] No picker, and "View as" is never saved (TS-42)
  - [ ] Settings are locked (TS-34)
  - [ ] Acknowledgement and wrong-account rejection (TS-23, TS-46; TS-47 skipped by user decision 2026-12-22)
  - [ ] Check lists matches with no stray session (TS-48, TS-79)
  - [ ] CS2-running abort (TS-21, TS-49)
  - [x] Download, badge and dedup (TS-51)
  - [ ] Expired and skipped (TS-26, TS-52)
  - [x] No secrets (TS-55)
  - [x] QR only, renew and cancel (TS-46)
  - [ ] Loopback (TS-35)
  - [x] Sign-out removes the identity, token, auth code, latest share code and last error, shows the wall, and keeps all demos, reports, the match list and `lastCheckAt` (TS-37, TS-54 passed 2026-12-22, TS-89). Revised 2026-12-22 for BUG-15: the list used to be wiped.
  - [x] A-4/A-11: with an `available`, a `skipped` and a `downloading` match stored for A, sign out and in again as A → the same matches and statuses, `downloading` now `available`, and the `available` one downloads without codes. Sign out and in as B instead → B's list is empty (TS-89, TS-90, TS-91, TS-92, TS-93, TS-54)
  - [x] FR-7: a failed sign-out keeps the user signed in and shows "Sign-out failed, try again", which is gone after a successful retry and after the next sign-in (TS-76)
  - [x] FR-27: switch clears A, same account keeps everything, rejected sign-in changes nothing (TS-65)
  - [x] FR-27: running work stops on a switch, nothing of A appears later (TS-66, TS-67, TS-68)
  - [x] FR-28: no "you" for the viewed player, own match unchanged (TS-69, TS-70)
  - [x] FR-29: damaged files end as `error` with the same process ID, and the next demo is parsed (TS-60, TS-61)
  - [x] FR-29: a crash file stored as `parsing` ends as `error` and isn't parsed again (TS-60, TS-61)
  - [x] FR-29: the time limit ends a parse and the queue continues (TS-58, TS-59)
  - [x] FR-29: answers within 1 s during a parse, delete during a parse, same `MatchData` (TS-59, TS-62)
  - [x] FR-29: no parser process after a stop (TS-63)
  - [ ] Builds and tests (Full feature). Unticked on 2026-12-22: re-run after T-34.

## Risks during implementation
- **Orphaned parser processes on Windows.** The protection comes from libuv's source and is untested here. Mitigation: TS-63 is required. If a child survives, stop M1b and return to `feature-architect`, because the fallback is a design change.
- **Deleting a demo right after its child is killed.** Windows may still hold the file. Mitigation: TS-62, and the fallback in T-25 step 3.
- **ts-node start time in tests.** Each real child in TS-60 and in the existing BUG-1 test starts ts-node, so `npm test` gets slower by a few seconds. TS-58 and TS-59 avoid it with `.js` fakes and a fake `startParse`.
- **A missed `epoch` check (FR-27).** One unguarded `await` in `ValveService` can store the old account's data. Mitigation: TS-67 and TS-68 hold every kind of work open across a switch.
- **A save that fails in a background job (BUG-4 to BUG-6).** An uncaught throw from `store.update()` in a job or event handler ends the backend. Mitigation: the catch rules in T-12, T-14 and T-15, `saveWithRetry` in T-17, and TS-78.
- **GC path doesn't work as documented (R-4, R-5).** This is the riskiest part. Mitigation: run T-15's real check as soon as T-12 gives a real token. If `requestGame` never answers with `matchList`, inspect the raw event payloads (log only redacted fields), then consider the fallbacks in ADR-3 before building the UI tasks T-20 and T-21. Matches stay `pending` instead of being lost.
- **The 3 s rule (FR-15, R-1).** That Steam reports a running game within 3 s, and that silence means "not playing", comes from the library's README and source. Only TS-48 and TS-49 prove it. A later `playingState(true)` still ends the session, but by then the headless game session has started. If TS-49 shows a value over 3 s, raise the `playing` default in `gc-session.ts` and repeat it. If the event never comes, or TS-48 shows the CS2 error with CS2 closed, return to `feature-architect`.
- **The `protobufjs` override doesn't work.** `steam-appticket` wasn't released for 7.x. Mitigation: the checks in T-13 step 1. If one fails, T-13 is BLOCKED and goes back to the user.
- **An error thrown inside the Steam libraries ends the backend.** Mitigation: the token check, the cleanup order and the lasting `error` listeners in T-13. They rely on library internals, so recheck them and the design's "GC session lifecycle" table when `steam-user` or `globaloffensive` is upgraded. TS-79 covers the logon retry.
- ~~**`game_type` values unknown (ADR-7).**~~ Replaced on 2026-12-22 by the rank-type design (M6). New risks:
  - **12 (Competitive) and 7 (Wingman) not yet seen in this app (ADR-7 "What is verified").** Mitigation: walkthrough step 20 downloads a real Competitive match. If it doesn't show "Competitive", log the parsed `rankType` in `dev-log.md` and return to `feature-architect`; the table in `RANK_TYPE_MODES` can change without a re-parse.
  - **`comp_rank_type` missing at the sampled ticks.** Verified for one Premier demo only. Mitigation: TS-87 step 2. If a real demo gives `null`, it shows "mode unknown" and nothing else breaks (R-5).
  - **The re-parse changes another `MatchData` field.** Mitigation: TS-87 step 3 compares the whole file apart from `version` and `rankType`. A `DIFFERENT` stops M6.
  - **A demo that parsed at version 1 crashes at version 2.** It ends as `error` (FR-29) and loses its parsed data, so its Match page shows nothing until it is uploaded again. Mitigation: TS-87 runs both library demos first in a throwaway folder, and TS-57 is run only after TS-87 passes.
- **BUG-15: a kept list shown to the wrong account (design risk, ADR-12).** A sign-in path that writes `identity` without the `listOwner` comparison would show A's list to B. Mitigation: both branches stay in `handleReturn` (T-34 step 2), and TS-90 (a) and (b) sign in as B, and with a missing owner, after A's sign-out.
- **BUG-15: a late download result after a sign-out.** A download that finishes while the sign-out runs could store `added` on a list nobody owns, or bring back `downloading`. Mitigation: the existing `epoch` check, since `logout()` still calls `valve.reset()`. TS-89 releases the held transfer after the logout, and the changed `valve lock:` test at line 1693 drops a save that waited for the lock. The demo itself may stay in the Library with the match `available`. Downloading it again links it through the dedup (design flow 6).
- **`unbzip2-stream` on a real 300 MB replay (ADR-5).** Mitigation: T-17's real download is the acceptance check. Fallback is `@commaai/unbzip2-stream`, swapped inside `download.ts` only.
- **Tests touching the real `data/`.** `storage.ts` resolves `DATA_DIR` at import time. Mitigation: `test/helpers/temp-data-dir` must be the first import in every new test file, and T-1 reviews this.
- **Importing `valve.service.ts` loads `demos.service.ts` → `parse-demo.ts` → the native `@laihoe/demoparser2`** (Nest metadata keeps the class import at runtime). This is acceptable. If it breaks the tests, pass a plain fake object typed `any`, and move the pure helpers (`maskAuthCode`, `classifyMatch`, `toView`) into a module that doesn't import Nest classes.
- **Test files aren't typechecked** (`backend/tsconfig.json` includes only `src/**/*`, and tests run with `--transpile-only`). Mitigation: keep the test fakes minimal and rely on the assertions. `npm run build` still covers every `src` change.
- **ES2021 lib in the backend.** `Array.prototype.at` is not typed. Use index access (T-15).
- **Env loading order.** `.env` loads after `AppModule` is required. Mitigation: env is read at call time only. Check during review that no new module-level `process.env` constants exist.
- **Dev proxy and the Host allowlist.** If the Angular dev server rewrites `Host`, it becomes `127.0.0.1:3100`, which is also allowed. If you open the app at `http://127.0.0.1:4310`, the Host check returns 403 and OpenID's `return_to` doesn't match. Mitigation: use `localhost:4310`, or set `APP_ORIGIN`. README note in T-22.
- **Broken frontend between T-7 and T-8.** The guard makes the old frontend 401. Mitigation: land T-7 and T-8 together, or don't use the UI between them.
- **QR approval rejected on a VPN, or the challenge not refreshing.** Mitigation: the `expired` state and "Show new code" (T-12, T-19). Show the error text to the user.
- **Manual checks that disturb the user's own account (TS-49, TS-50(b)).** Mitigation: they run last in M3/M4. TS-49 can interrupt CS2, so run it from the main menu, not during a match. TS-50(a), deauthorizing all devices, is not run (PQ-5), so the revoked-token path is never exercised against real Steam.

## Upstream feedback
1. **Design, AuthService dependencies.** The A-2 fallback ("name in the newest parsed demo containing the account") needs `DemosService` injected into `AuthService`. The design's file table doesn't list it. The plan adds it in T-6.
2. **Design, `redact.ts` signature.** `redact(text)` needs the current token and auth code, which only `SteamStore` holds. The plan uses a pure `redactSecrets(text, secrets)` plus `SteamStore.redact(text)` (T-3). The behavior is the same.
3. **Design, testability seams.** The design has no injection points for the Steam libraries. The plan adds protected seams (`nextCode`, `gcSession`, `download`, `createSession`) and `deps` on `withGcSession` so FR-13 to FR-19 get unit tests (PQ-1).
4. **Design, `roundstatsall.at(-1)`.** The backend `target` is ES2021, so `.at()` isn't typed. It works only because `globaloffensive` is `any`. The plan uses index access.
5. ~~**Spec FR-7 and design `store.clear()` scope.** "Share-code state" is ambiguous about the stored match list. The plan wipes the whole `SteamState`, including `matches` and `lastCheckAt` (PQ-6). Demos are kept.~~ Resolved on 2026-12-22 by BUG-15: the spec (FR-7, A-4, A-11) now says sign-out keeps `matches` and `lastCheckAt`, and design ADR-12 adds `listOwner`. `store.clear()` is the account-switch reset only (T-34).
6. **Design, check edge cases not specified:**
   - When `lastCheckAt` is set after a failed walk. The plan sets it only when the share-code walk completes.
   - A 412 for the stored share code in the middle of a walk. The plan sets `latestShareCode = null` and `lastError` "Steam rejected the saved share code. Re-enter it.", which turns (b) back to missing.
7. **Design, `ValveStatus`.** It has no `connectedAt`, so the UI shows only "Connected" for (c). No change is needed unless the user wants a date.
8. **Design ADR-2 and `app.ts`, "no page chunk loads" while signed out.** Leaving out `<router-outlet>` stops the page from rendering and calling the API, but Angular's router still runs its initial navigation and resolves `loadComponent`, so the chunk may be fetched. This is harmless: the chunk holds no user data, and FR-5 only requires that pages are blocked. The plan doesn't test for it.
9. **Design "Changes in `DemosService`", double queue entry.** Deleting and re-uploading a demo that is still `queued` leaves two queue entries for one id, and the object check alone would parse it twice. T-24 also skips any entry whose status isn't `queued`.
10. **Design flow 2, `saveConfig` during a switch.** The design says to stop without writing but gives no answer for the request. T-11 returns 409 "Your account changed, try again".
11. **Design flow 6, order in `clearAccount()`.** The design stops the running work first and clears the store last. Since the BUG-4 fix, a failed clear means the old account stays signed in, so its work must go on. T-12 clears the store first. The visible behavior is otherwise the same.
12. **Design and spec, file names.** Both still name frontend files and classes from before commit 0aa3722 (`app.ts`, `pages/valve.ts`, `Api`). The open tasks here have the current names, so no change is needed.
13. **Design flow 2, a check that starts during `saveConfig`.** The design's 409 covers only a check that is already running. T-14 repeats the check after the call to Steam, with the same 409.
14. **Design API table, `DELETE /valve/connect/:flowId`.** It lists only `cancelled`. A login that already ended keeps its state, so the answer can also be `approved`. T-19 handles it.
15. **Design "GC session lifecycle", texts and logging.** The design gives no message for a logon or GC connection that times out, and no way to see when `playingState` arrives. T-13 adds two messages and the `[gc]` log lines, which TS-48 and TS-49 need.
16. **Design "GC session lifecycle", Steam Guard answers.** If Steam answers a logon with a Steam Guard result, `steam-user` 5.3.0 asks for a code in the backend console when nobody listens for `steamGuard` (`_steamGuardPrompt` in `components/09-logon.js`). This isn't expected with a refresh token, and the logon timeout still ends the check, so the plan doesn't handle it.
17. **Design ADR-7 "Status view", rank type of a demo that isn't `ready` (M6).** The formula `RANK_TYPE_MODES[rankType] ?? m.mode ?? null` would also show a label for a demo that is queued, parsing or failed but still has an older `rankType` in `DemoMeta` (for example at a later version bump). The design's table says such a match shows "mode unknown". T-32 follows the table and uses the rank type only when the demo is `ready`. For the version 1 → 2 re-parse both readings give the same result.
18. **Design ADR-7 Testing, "the TS-57 baseline for `1bdc6da8df585b41`".** That demo is no longer in `data/` (checked 2026-12-22, the library has `3a064b52e02dbaab` and `b613b969282fd665`). TS-57 and TS-87 use `3a064b52e02dbaab` and its M1 baseline, plus a whole-file comparison. No design change is needed.
19. **Spec, not yet updated for ADR-7 and ADR-11 (design Spec feedback 13 and 14).** The spec still says that changes to what the parser extracts are out of scope (line 46) and that `MATCH_DATA_VERSION` is not bumped (FR-29, line 298), and FR-26 doesn't list `rankType`. The user decided DQ-5, so this doesn't block M6, but `feature-analyst` should update the spec.
20. **Spec, kept list without setup (design spec feedback 15, BUG-15).** The spec doesn't say that the Valve page shows matches while setup is incomplete. The design does, and T-34 builds it (TS-92). A note under spec behavior 6 or A-11 would make it explicit. Non-blocking, for `feature-analyst`.
21. **Design "Frontend", `lastError` with a kept list.** Moving the list out of `@if (setupDone())` would show `lastError` twice when setup is incomplete (the page-level line and the one in the card). The design doesn't mention it. T-34 step 4 shows the card's line only when setup is complete. No design change is needed.
22. **Design flow 6, `signedOut` and the existing `valve lock:` tests.** Six backend tests (two in `steam.test.ts`, four in `valve.test.ts`, listed in T-34 step 6) assert `emptyState()` after a sign-out because the plan used to wipe everything (PQ-6). They are changed with T-34, not removed, so their lock and late-result checks stay.

## Planning questions
All resolved by the user on 2026-12-21. The FR-27 to FR-29 update, the T-29 update, the update before M3 and the T-13 update (no token renewal, `protobufjs` override) raised no new questions. The M6 update (2026-12-22, DQ-5) raised none either, and neither did the BUG-15 update (T-34): the user decided to keep the list, and ADR-12 fixed the mechanism. PQ-2 is superseded by the ADR-7 redesign: labels come from the demo's rank type, and `GAME_TYPE_MODES` is removed in T-32.

PQ-1 [decided by user: a] Should the plan add test seams to the Steam integrations (protected overridable `nextCode`, `gcSession`, `download` and `createSession`, plus a `deps` option on `withGcSession`)? (options: a) add the seams and unit-test FR-13 to FR-19 with fakes / b) keep the design's exact shapes and verify those FRs manually only; recommended: a, because the GC, QR and download paths are the riskiest and the manual checks need a real account, a phone and Valve servers.)

PQ-2 [decided by user: a] How do Premier and Competitive labels get their `game_type` values (ADR-7)? (options: a) during T-15, the user runs one real check covering a recent Premier and a recent Competitive match, and the engineer fills `GAME_TYPE_MODES` from the logged raw values / b) ship with an empty table, so those matches show "mode unknown" while Wingman is still filtered by player count, and fill it in a follow-up; recommended: a if such matches are available within the replay window, otherwise b. Neither blocks the feature.)

PQ-3 [decided by user: a] Which bz2 test fixture should TS-24 use? (options: a) a base64 constant in `valve.test.ts`, generated once with `printf 'hello demo\n' | bzip2 | base64 -w0` in Git Bash / b) a committed binary `backend/test/fixtures/hello.dem.bz2` / c) no unit test for the success path, only the real download in T-17; recommended: a, because it is self-contained, small and reviewable.)

PQ-4 [decided by user: a, a second account is available] Is a second Steam account available for TS-47 ("Connecting a different account than the signed-in one is rejected")? (options: a) yes, approve the QR from a Steam mobile app signed in to another account / b) no, rely on unit test TS-23(d) and mark that acceptance criterion as verified by unit test only; recommended: a if possible, because it is an explicit acceptance criterion.)

PQ-5 [decided by user: b] Is the user willing to run the account-affecting manual checks TS-49 (launch CS2 during Check now) and TS-50(a) ("Deauthorize all other devices" on Steam, which also signs out their other Steam sessions)? (options: a) run both / b) run TS-49 only, and verify revoked tokens with unit tests TS-19(b) and TS-22(b) / c) skip both and rely on unit tests; recommended: b, because TS-49 is an acceptance criterion and needs a real session, while deauthorizing all devices is disruptive and the unit tests cover the mapping.)

PQ-6 [decided by user: a, **reversed on 2026-12-22 to b** after BUG-15: sign-out keeps `matches` and `lastCheckAt`, and a different account signing in next clears them (spec A-4, A-11, design ADR-12, T-34)] Should Sign out also wipe the stored Valve match list and `lastCheckAt`, not just the identity, token, auth code and latest share code? (options: a) wipe all of `steam.json` state / b) keep `matches` and `lastCheckAt`; recommended: a, so a different account signing in next doesn't see the previous account's match list. Fetched demos stay in the Library either way.)
