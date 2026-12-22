# Steam login and Valve match fetch — Technical design

Status: Approved-ready
Spec: ./spec.md
Last updated: 2026-12-22

## Summary
A new backend folder `backend/src/steam/` adds three pieces. The first is a hand-written Steam OpenID 2.0 sign-in that uses Node 22 `fetch`, with no library. The second is a global Nest guard that returns 401 for everything except `/api/auth/*` while no identity is stored. The third is a `ValveService` that implements the fetch pipeline: Web API share-code walk, then one short-lived headless Steam session (`steam-user` + `globaloffensive`) that resolves demo URLs from the CS2 GC, then a manual, queued, streamed download that is bzip2-decompressed by `unbzip2-stream` and handed to `DemosService.add`. The GC account is connected with a `steam-session` QR login (SteamClient platform). Only the refresh token is kept, in `data/steam.json`, which is the single persistent file for all new state.

On the frontend, the wall lives in `app.ts` and is driven by an `auth` signal on `Api`, and a functional HTTP interceptor flips it back on any 401. A new lazy `/valve` page handles setup, the QR flow (rendered with `lean-qr`) and the match list. It polls `GET /api/valve/status` while a check, download or QR login is active. The match page replaces "pick me" with a non-persisted "View as" signal. The mode label of a match (Premier, Competitive, Wingman) comes from the rank type stored in its demo, so it appears once the demo is parsed (ADR-7). This adds one field to `MatchData` and bumps `MATCH_DATA_VERSION` to 2, which re-parses every demo once (ADR-11).

Three requirements were added after M1: each demo is parsed in its own child process, so a native parser crash only fails that demo (FR-29). Signing in with a different account clears the previous account's fetch state (FR-27). The match page names the viewed player instead of saying "you" (FR-28).

**Revised 2026-12-22 (BUG-15):** sign-out now keeps the fetched match list and `lastCheckAt` (spec A-4, A-11, FR-7). Logout and the account switch no longer share `clearAccount()`. Logout applies a new `signedOut()` reset that deletes the identity, token, codes and last error, puts `queued`/`downloading` matches back to `available` and records the list's owner in a new `SteamState.listOwner`. The next sign-in keeps the list only if it is that owner (ADR-12). The Valve page shows the match list even while setup is incomplete, so a kept match can be downloaded right after signing in again. No new dependency, and no `MATCH_DATA_VERSION` change.

**Implementation state:** M1 (plan T-1 to T-9) is built: sign-in, guard, wall, `SteamStore`, "View as". The rest of this document describes work still to do unless it says otherwise.

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Angular (localhost:4310)"]
    APP[app.ts wall + topbar] --> API[Api service + 401 interceptor]
    VALVE[pages/valve.ts + components/valve-connect.ts] --> API
    LIB[pages/library.ts] --> API
    MATCH[pages/match.ts view-as] --> API
  end
  API -- "/api via proxy (127.0.0.1:3100)" --> GUARD
  subgraph Nest["NestJS (127.0.0.1:3100)"]
    GUARD[SteamAuthGuard APP_GUARD] --> AUTHC[AuthController]
    GUARD --> VALVEC[ValveController]
    GUARD --> EXIST[Demos/Settings/Coach controllers]
    AUTHC --> AUTHS[AuthService + openid.ts]
    AUTHS --> STORE[(SteamStore: data/steam.json)]
    AUTHS --> SETTINGS[SettingsService]
    AUTHS -- reset on logout or account switch --> VALVES
    AUTHS -- cancel on logout or account switch --> QR
    VALVEC --> VALVES[ValveService]
    VALVEC --> QR[QrLoginService]
    VALVES --> WEBAPI[steam-web-api.ts]
    VALVES --> GC[gc-session.ts: steam-user + globaloffensive]
    VALVES --> DL[download.ts: fetch + unbzip2-stream]
    VALVES --> STORE
    QR --> STORE
    DL --> DEMOS[DemosService: queue, index, writeJson]
    EXIST --> DEMOS
    DEMOS --> RUNNER[parse-runner.ts]
  end
  RUNNER -- "spawn: file path, demo id" --> CHILD["parse-child.ts (one process per demo)"]
  CHILD -- "IPC: MatchData or error" --> RUNNER
  AUTHS -- "OpenID check_authentication" --> STEAMCOMM[steamcommunity.com]
  WEBAPI -- "GetNextMatchSharingCode / GetPlayerSummaries" --> STEAMAPI[api.steampowered.com]
  QR -- "QR auth session" --> STEAMCM[Steam CM]
  GC -- "logOn(refreshToken), gamesPlayed 730, requestGame" --> STEAMCM
  DL -- "HTTP GET .dem.bz2" --> REPLAY[replayNNN.valve.net]
```

### Where logic lives
New Steam files are in `backend/src/steam/`. The two parser files for FR-29 are in `backend/src/parser/` (see "Parser isolation").

| File | Responsibility | Spec |
|---|---|---|
| `steam-store.ts` | `SteamStore` injectable. Keeps an in-memory copy of `data/steam.json`. Exposes `get()`, `update(fn)` (mutate + `writeJson`) and `clear()`. It is the only module that touches the file. Also exports the pure `signedOut(s)` (new, ADR-12), the sign-out reset applied through `update`, and `isInterrupted(m)` (new, the FR-19 rule, moved from the `ValveService` constructor so both use it). | FR-3, FR-7, FR-25 |
| `openid.ts` | Pure functions `buildLoginUrl(origin, nonce)` and `verifyAssertion(params, expectedReturnTo, fetchFn) → steamId \| null`. Testable with an injected `fetch`. | FR-1, FR-2 |
| `auth.service.ts` / `auth.controller.ts` | Nonce map (`Map<nonce, expiresAt>`, 10 min, single use), the login redirect, the return handler, status, logout. The display name is resolved through A-2, which needs `DemosService` for the demo-name fallback. An account switch, or a sign-in by someone other than `listOwner`, calls `clearAccount(identity)`: `store.clear(identity)`, `ValveService.reset()`, `QrLoginService.cancel()`. Logout no longer calls it (revised 2026-12-22, ADR-12): it runs `store.update(signedOut)`, then the same `reset()` and `cancel()`. In both, the store write comes first. | FR-1–FR-3, FR-5, FR-7, FR-27 |
| `auth.guard.ts` | `SteamAuthGuard implements CanActivate`, registered as `{ provide: APP_GUARD, useClass: SteamAuthGuard }` in `app.module.ts`. Lets requests whose `req.path` starts with `/api/auth/` through. Otherwise throws `UnauthorizedException('Sign in with Steam first')` when `store.get().identity` is null. Before that check, it applies the Host/Origin allowlist to every route, auth routes included (403 on mismatch, DQ-1 decided). | FR-4, R-7 |
| `share-code.ts` | Regexes for the share code and auth code, plus `decodeShareCode(code) → { matchId, outcomeId, token }`: base-57 with `BigInt`, about 25 lines. | FR-12, FR-17 |
| `steam-web-api.ts` | `nextShareCode(key, steamId, authCode, known)`, which maps HTTP 200/202/403/412/503 to typed results, and `playerName(steamId, key?)` (GetPlayerSummaries, then profile XML). Every call has a timeout of `AbortSignal.timeout(10_000)`. | FR-12, FR-14.1, A-2 |
| `gc-session.ts` | `withGcSession({ refreshToken, logonId, signal, deps?, timeouts? }, fn)`. Checks the token, creates `SteamUser({ dataDirectory: null, autoRelogin: false, renewRefreshTokens: false })`, logs on, waits up to 3 s for a blocked `playingState`, calls `gamesPlayed([730])` without `force`, waits for `connectedToGC`, runs `fn(requestGame)`, and cleans up in `finally`. `requestGame(shareCode)` resolves on the `matchList` event whose `matchid` matches, or times out after 15 s. Details: "GC session lifecycle". | FR-14.2, FR-15, FR-16 |
| `qr-login.service.ts` | Holds at most one `LoginSession(EAuthTokenPlatformType.SteamClient)` from `steam-session`: `startWithQR()`, `loginTimeout = 120_000`, events `remoteInteraction`/`authenticated`/`timeout`/`error`, `cancelLoginAttempt()`. On `authenticated` it compares `session.steamID` with the identity and stores only `refreshToken`. | FR-13 |
| `download.ts` | `downloadDemo(url, destPath, onProgress, signal)`: `fetch` → `Readable.fromWeb` → byte counter → `unbzip2-stream` → `fs.createWriteStream`, all in one `stream/promises.pipeline`. Throws a typed `NotFound` on HTTP 404. | FR-17, FR-18 |
| `valve.service.ts` / `valve.controller.ts` | Check job (single flight), download queue (one at a time), status view (allowlisted fields, masked auth code), startup recovery, and reconciliation of deleted demos. | FR-11, FR-12, FR-14, FR-17–FR-22 |
| `redact.ts` | Pure `redactSecrets(text, secrets)`. `SteamStore.redact(text)` calls it with the current refresh token, auth code and `STEAM_API_KEY`. Used before anything goes into `lastError`, an `error` field or `console.*`. | FR-23 |

The Steam services keep overridable protected seams (`nextCode`, `gcSession`, `download`, `createSession`) and `withGcSession` takes `deps`, so they can be tested with fakes (plan PQ-1).

### Changes to existing files
- `backend/src/main.ts`: `app.listen(port, host)` with `host = process.env.HOST ?? '127.0.0.1'`, and a warning when the host isn't loopback (`127.*`, `::1`, `localhost`) (FR-24). The log line prints the actual host.
- `backend/src/app.module.ts`: register `AuthController`, `ValveController`, `SteamStore`, `AuthService`, `ValveService`, `QrLoginService`, and `APP_GUARD` → `SteamAuthGuard`.
- `backend/src/settings/settings.service.ts`: `SettingsController.put` throws `BadRequestException('Your player is your Steam account. Sign in with another account to change it.')` (FR-6). `SettingsService` itself is unchanged; `AuthService` calls `set()` on sign-in and sign-out (FR-3, FR-7).
- `backend/src/demos/demos.service.ts`: the parse queue changes for FR-29 (see "Parser isolation"), plus three changes already made in M1.
  - `DemoMeta` gains optional `source`, `shareCode` and `playedAt`.
  - `add(tmpPath, originalName, extra?: Pick<DemoMeta, 'source'|'shareCode'|'playedAt'>)`. On a dedup hit it fills in `shareCode`/`playedAt` only if they are missing and never changes `source` (FR-21).
  - `list()` sorts by `playedAt ?? uploadedAt` (FR-26), and a new `has(id): boolean` is added for reconciliation.
- `demos.controller.ts` and `coach.controller.ts`: no change (the `settings.steamId` fallback now always equals the signed-in account).
- `frontend/proxy.conf.json`: target `http://127.0.0.1:3100` instead of `localhost`. Once the backend binds only IPv4 loopback, `localhost` can resolve to `::1` first on Windows/Node 22. Happy-eyeballs usually recovers, but pinning removes the risk (FR-24, R-6).

### Parser isolation (FR-29)

Two new files in `backend/src/parser/`, and no new dependency:

| File | Responsibility |
|---|---|
| `parse-child.ts` (new) | The child's entry point. Reads the `.dem` path and demo id from `process.argv`, calls `parseDemo`, and sends `{ ok: true, data }` or `{ ok: false, error }` with `process.send`, then exits from the send callback. It imports only `fs` and `parse-demo.ts`. It must not import `storage.ts`, which creates folders on load. |
| `parse-runner.ts` (new) | `startParse(file, demoId, opts?: { timeoutMs?, entry? }): { result: Promise<MatchData>; kill(): void }`. Starts the child, enforces the time limit, validates the result, and turns every failure into an `Error` with readable text. `entry` exists for tests. |

**Starting the child under `npm run dev`, `npm start`, tests and `dist`:**
```ts
const ext = path.extname(__filename);                     // '.ts' in dev, start and tests, '.js' in dist
const entry = opts.entry ?? path.join(__dirname, `parse-child${ext}`);
const loader = entry.endsWith('.ts') ? ['-r', require.resolve('ts-node/register/transpile-only')] : [];
spawn(process.execPath, [...loader, entry, path.resolve(file), demoId], {
  cwd: path.resolve(__dirname, '..', '..'),               // backend/, where ts-node finds tsconfig.json
  stdio: ['ignore', 'inherit', 'inherit', 'ipc'],         // Rust panics still reach the backend console
  windowsHide: true,
});
```
- **Use `spawn`, not `child_process.fork`.** ts-node-dev replaces `fork` in the backend process (`node_modules/ts-node-dev/lib/wrap.js`). A forked child would run inside its wrapper, and an uncaught error there is relayed to ts-node-dev, which then stops the backend.
- **Don't pass on `process.execArgv`.** Under ts-node-dev it holds a compile hook that depends on that dev server.
- **Never set `detached`.** It would remove the Windows orphan protection described below.
- `npm run build` already compiles `parse-child.ts`, because `tsconfig.json` includes `src/**/*`.

**How a parse ends.** Settle once, after the child's `close` event (in a `setImmediate`, so a queued IPC message is handled first). The runner resolves only if the exit code is 0 and the message holds `MatchData` with the current `version`, the right `demoId` and at least one round.

| Outcome | `DemoMeta.error` |
|---|---|
| `{ ok: false, error }` | The parser's own message, as today (for example "File is too small to be a CS2 demo") |
| No rounds | "No rounds found in this demo (is it a CS2 match demo?)", as today |
| Crash, killed from outside, non-zero exit, no message or an invalid one | "This demo crashed the parser. The file is probably damaged or not supported." The exit code or signal goes to the console only |
| Time limit reached (the runner sends `SIGKILL`) | "Parsing took longer than 5 minutes and was stopped." |
| The child can't be started (`error` event) | "Could not start the demo parser: <message>" |

**Changes in `DemosService`:**
- `enqueue(id)` sets `queued`, clears `error` and saves, then chains `this.queue = this.queue.then(() => this.parse(id))`. Parses still run one at a time.
  - Setting `queued` first matters now that requests are answered during a parse. It stops a double enqueue when a failed file is uploaded twice, and it stops an outdated cached parse from being served while its re-parse waits.
- `parse(id)` becomes async and never rejects, so one failure can't stop the queue. It keeps the `DemoMeta` object it started with (`m`). After awaiting the runner it checks `this.index[id] === m`. If not, it drops the result.
- From that check to `save()` everything is synchronous: `writeJson(parsedFile)`, cache delete, meta update. Only the parent writes files, always through `writeJson`, and a failed parse leaves no temp file.
- `remove(id)` first kills the child if `id` is the demo being parsed, then deletes as today. The object check also covers deleting a demo and uploading the same file again during its parse: same id, new `DemoMeta` object, new parse.
- A protected seam `startParse` lets tests supply a fake runner. The queue starts in a later microtask, so a subclass field is already set when the first parse runs.

**Restart behavior.** `parsing` is still saved before the child starts, and the constructor still re-queues everything that isn't `ready` or `error`, as CLAUDE.md describes. So a parse interrupted by a shutdown is retried. A crash file is retried once, only its child dies, the backend saves `error`, and later starts skip it. Uploading the file again retries it.

**Backend shutdown and orphans:**
- **Windows:** libuv puts every non-detached child in a job object that Windows closes when the parent dies, which kills the child. This also covers hard kills, such as a ts-node-dev restart, where no exit handler runs.
- **Normal exit on any system:** the runner registers a `process.once('exit')` handler that kills the child, and removes it when the parse ends.
- **Ctrl+C** reaches both processes. The child ignores `SIGINT`, so it can't die first and be saved as `error`. The demo stays `parsing` and is retried on the next start.
- **Other systems, parent killed with `SIGTERM` or `SIGKILL`:** the child finishes its current parse, can't send, and exits. Only a parser that hangs forever would stay. This is accepted, since the project targets Windows.

**Time limit.** Keep 5 minutes, as `PARSE_TIMEOUT_MS` in `parse-runner.ts`, counted from the spawn. The only stored parse took 1.97 s for 287 MB. At that rate the 2 GiB upload limit would take about 15 s, so 5 minutes leaves a wide margin. The developer must still measure it:
1. In a throwaway `DATA_DIR`, under `npm run dev`, parse the largest real demos available, including an overtime match if there is one. Note file size and `parseMs`, and note the first parse after a reboot separately (cold disk cache).
2. Record the values in `dev-log.md`.
3. If 10 times the slowest result is under 5 minutes, keep the limit. Otherwise set it to 10 times the slowest result, rounded up to a full minute, and update the error text and spec A-10 through `feature-analyst`.

### GC session lifecycle (FR-14.2, FR-15, FR-16)
Checked against the installed `steam-user` 5.3.0 and `globaloffensive` 3.3.0. An error that these libraries throw in a timer, an event or an unawaited promise can't be caught by our `await`, and it ends the backend. The rules below avoid the known cases.

**Sequence**
1. If `signal` is already aborted, stop. Check the token (below).
2. Create the client and replace its `webLogOn` with a no-op. Register the `loggedOn`, `playingState` and `error` listeners, then call `logOn({ refreshToken, logonID })`. There is no `refreshToken` listener, and a check never writes the token.
3. After `loggedOn`, wait up to 3 s for `playingState`. `blocked: true` ends the session with `CsRunningError`. `blocked: false` or silence means "not playing".
4. Create `GlobalOffensive(user)` and register its `error` listener at once. Then call `gamesPlayed([730])`, wait for `connectedToGC` and run `fn`.
5. From the first listener until cleanup, `playingState(true)`, an `error` from either library or an abort of `signal` ends the session: the outer promise rejects, and so does any pending or later `requestGame`, so `fn` stops too. The listeners only settle a promise. Cleanup always runs in `finally`, never inside a library event.

**Token check, before the library sees it.** `logOn()` decodes the token in an async callback, so a bad one becomes an unhandled rejection. The session therefore checks first: a string of three JWT parts, a JSON payload, `iss === 'steam'`, `aud` contains `client`, and `sub` is a SteamID64. An `exp` in the past also fails. Any failure is a `TokenError`, so the check says "Reconnect your Steam account" and clears `gc`. A Steam answer with one of the token results in flow 4 gives the same outcome.

**Cleanup, in this order**
1. Replace `user.logOn` with a no-op. The library retries an unanswered logon with its own 5 s timer, which `logOff()` doesn't clear and `autoRelogin: false` doesn't stop. Every such retry goes through `this.logOn(true)`, so none can log on again.
2. If `gamesPlayed([730])` was called, call `gamesPlayed([])`. It emits `appQuit`, which makes `globaloffensive` stop its hello timer: the pending one fires at most once more and does nothing.
3. Call `logOff()` and ignore its errors.
4. Remove only our own listeners. **Never call `removeAllListeners()`** on either object, because both libraries rely on listeners they registered on `user`.
5. Keep an empty `error` listener on both objects. If `loggedOn` was never seen, also keep a `loggedOn` listener that calls `logOff()` in a `setImmediate`. A logon answer that was already being unpacked can still arrive after step 3, and the library keeps using the session right after that event.

**What is confirmed**

| Point | Confirmed from the installed source | Needs real Steam |
|---|---|---|
| `playingState` | Emitted only when Steam sends `ClientPlayingSessionState` (`components/apps.js`). The README says that after a logon this happens only if the account is playing elsewhere | That it arrives within 3 s with CS2 running, and that silence really means "not playing" (TS-48, TS-49) |
| Refused renewal | `_handleLogOnResponse` awaits `renewRefreshToken()` without a catch (`components/09-logon.js`). It is skipped when the option is false | Nothing |
| Malformed token | `Helpers.decodeJwt` and the `iss`/`aud` checks throw inside the async callback of `logOn()` | Which result Steam sends for an expired or revoked token. The local `exp` check covers expiry only |
| Logon retry after cleanup | `_logonMsgTimeout` is cleared only by a logon answer. When it fires, it queues `this.logOn(true)` | That Steam drops a logon whose connection closed before the answer |
| Hello timer | `appQuit`, `disconnected` and `error` on `user` reset `_isInCSGO`, and the next `sendHello` then stops (`globaloffensive/index.js`) | Nothing |
| GC `error` event | `ClientLogonFatalError` emits `error` on the `GlobalOffensive` object (`handlers.js`) | When Valve sends it |
| `webLogOn` | Runs after every logon. If its request fails around the logoff, a retry 1 s later throws in an unhandled promise (`components/07-web.js`). We don't need web cookies | Nothing |

### End-to-end flows
1. **Sign in.** The wall button does `window.location.href = '/api/auth/steam/login'`, which 302s to Steam. Steam redirects to `/api/auth/steam/return?state=…&openid.*`, which the dev proxy forwards to `AuthService.verify`.
   - Params are parsed from `req.originalUrl` with `URLSearchParams`, not Express `qs`, to avoid array and dot quirks.
   - All checks must pass: the nonce is consumed, `openid.mode === 'id_res'`, `openid.op_endpoint === 'https://steamcommunity.com/openid/login'`, `openid.return_to` equals the exact expected URL, `openid.signed` covers `claimed_id, identity, return_to, response_nonce, op_endpoint`, `identity === claimed_id`, and `claimed_id` matches the FR-2 regex.
   - Then it POSTs `check_authentication` (all `openid.*` params with mode replaced, each sent once with the value that was checked) to the fixed Steam URL and requires the line `is_valid:true`.
   - On success it resolves the name (A-2, 5 s budget per source). **Account switch (FR-27):** after that last `await`, it reads the stored identity again. The previous account is `identity?.steamId ?? listOwner` (ADR-12, revised 2026-12-22). If that differs from the new SteamID, or is null, it calls `clearAccount(identity)`. If it matches, it clears nothing, sets `identity`, sets `listOwner` to null in the same write, and running work continues.
   - Then it writes `identity` to the store, calls `settings.set({steamId, name})`, and redirects to `/`. No `await` sits between the comparison and these writes. Any failure redirects to `/?signin=failed` and changes nothing.
   - `clearAccount()` ships with only `store.clear()` until `ValveService` and `QrLoginService` exist, and gains their calls in the tasks that add them.
2. **Config.** `PUT /api/valve/config` checks the regexes, then calls `nextShareCode` once. 200 or 202 means it's valid. 403 → 400 "Steam rejected the match-history code". 412 → 400 "That share code doesn't belong to your account or is invalid". It then stores `authCode` and `latestShareCode`, and adds the submitted code as a `pending` match (FR-12).
3. **Connect.** `POST /api/valve/connect {acknowledgedRisks:true}` cancels any previous session, starts the QR session and returns `{ flowId, state:'waiting', qrUrl, expiresAt }`. The frontend polls `GET /api/valve/connect/:flowId` every 2 s and renders `qrUrl` with `lean-qr`.
   - States: `waiting`, then `scanned` (on `remoteInteraction`), then `approved` / `rejected` (wrong account) / `expired` / `cancelled` / `failed`.
   - "Show new code" is another POST. Cancel is `DELETE /api/valve/connect/:flowId`.
   - On `approved` the store gets `gc = { refreshToken, connectedAt, logonId: random uint32 }`.
4. **Check.** `POST /api/valve/check` starts the job if it isn't already running and returns `ValveStatus` immediately. The job runs these steps:
   - Walk the share codes. A 202 or `n/a` ends the walk. 403 → `authCode = null`, error "Re-enter your match-history code". Each new code is stored as `pending`, and the store is saved after each step.
   - If any matches are `pending`, run `withGcSession`. For each pending match it calls `requestGame` sequentially, with a 1 s gap between requests.
   - It stores `playedAt` (`matchtime`), the raw `gameType`, the player count (`reservation.account_ids.length`) and `rankTypes`, the distinct non-zero `reservation.rankings[].rank_type_id` values (ADR-7: stored and logged, not shown). The demo URL comes from `map` on the last `roundstatsall` entry (index access, because the backend targets ES2021).
   - Then it classifies each match (ADR-7): no URL → `expired`, 1 to 4 players (Wingman) → `skipped`, otherwise → `available` with no mode yet.
   - Failure handling:
     - The stored token fails the token check (malformed or expired), or logon eresult `InvalidPassword`/`AccessDenied`/`Expired`/`Revoked` → `gc = null`, error "Reconnect your Steam account" (FR-16). The user scans a new QR code.
     - `playingState.blocked` → error "CS2 is running on your account. Close it and try again." The pending matches stay `pending` (FR-15).
     - 412 for the stored share code → `latestShareCode = null`, error "Steam rejected the saved share code. Re-enter it."
     - The whole job has a hard cap of 3 min. The session is always logged off in `finally`.
   - `lastCheckAt` is set only when the share-code walk completes.
5. **Download.** `POST /api/valve/matches/:shareCode/download` (only for `available`/`failed`) puts the match in the queue (`queued`) and returns status. The worker takes one match at a time and sets `downloading` with `pct`.
   - It streams into `data/tmp/valve-<matchId>-<epoch>.dem.part` (`epoch`: see flow 6), then calls `demos.add(part, 'match730_<matchId>.dem', { source:'valve', shareCode, playedAt })`, stores `demoId` and sets `added`.
   - A 404 → `expired`. Any other error → `failed` with the redacted message, and the part file is removed in every case (FR-17, FR-18).
6. **Logout and account switch.** Demos and reports are untouched by both (FR-7, FR-27). Revised 2026-12-22 (BUG-15, ADR-12): the two no longer do the same thing to `steam.json`.
   - **Logout:** `POST /api/auth/steam/logout` sets `settings` to `{steamId:null,name:null}` and runs `store.update(signedOut)`, then `ValveService.reset()` and `QrLoginService.cancel()`. `signedOut(s)` sets `listOwner = s.identity?.steamId ?? s.listOwner`, then `identity`, `gc` and `lastError` to null and both `fetch` fields to null. It keeps `matches` (with each `demoUrl`) and `lastCheckAt`, and sets every match for which `isInterrupted` holds back to `available` (FR-19, A-11). If the write throws, `withPlayer` puts `settings.json` back and nothing is stopped, as today (BUG-4).
   - **Account switch** (and a sign-in by someone other than `listOwner`): `clearAccount(identity)` runs `store.clear(identity)`, which wipes the whole `SteamState`, including matches, `lastCheckAt` and `listOwner`, then `reset()` and `cancel()`.
   - `reset()` aborts the check (which logs the Steam session off), aborts the active download (`AbortController`), empties the queue and deletes `valve-*.part` files. A file that Windows still has open is skipped there and removed by the download's own `finally`.
   - **Late results:** `reset()` also increments an in-memory `epoch`. The check job, `saveConfig` and the download worker each remember the `epoch` they started with, and compare it after every `await` and in `finally` before touching the store or `checking`/`download`. On a mismatch they stop without writing. `QrLoginService` ignores events from any flow that isn't its current one.
   - If the switch lands while `demos.add` is finishing, the demo stays in the shared library, but no match entry is stored for the new account. After a logout the same race leaves the kept match `available`. Downloading it again later hits the `DemosService.add` dedup and links the existing demo.
7. **Startup** (`ValveService` constructor, FR-19): matches left in `downloading` or `queued` go back to `available`, and any `data/tmp/valve-*.part` file is deleted. Only the `valve-` prefix is deleted, because `data/tmp` is shared with multer uploads.
8. **Deleted demo** (FR-20): when building the status view, any `added` match whose `demoId` fails `demos.has()` is set to `skipped` and saved (ADR-6).

## Data model

### `data/steam.json` (new, the only new persistent file, FR-25)
Written by `SteamStore` with `writeJson`. It is backend-only and never sent to the client as-is.
```ts
interface SteamState {
  identity: { steamId: string; name: string; signedInAt: string } | null;
  gc: { refreshToken: string; connectedAt: string; logonId: number } | null;
  fetch: { authCode: string | null; latestShareCode: string | null };
  lastCheckAt: string | null;
  lastError: string | null;
  matches: Record<string /* shareCode */, StoredValveMatch>;
  listOwner: string | null;  // (new, ADR-12, null in emptyState()) SteamID64 the kept matches and lastCheckAt belong to while
                             // nobody is signed in. Set by signedOut(), null while signed in. Never in the API.
}
interface StoredValveMatch {
  shareCode: string;
  matchId: string;          // decimal string (u64)
  foundAt: string;          // ISO, also the sort fallback
  status: ValveMatchStatus;
  playedAt?: string;        // ISO from GC matchtime
  gameType?: number;        // raw GC reservation.game_type, kept for diagnosis only
  playerCount?: number;     // reservation.account_ids.length
  rankTypes?: number[];     // (new) distinct non-zero GC rank_type_id values, not shown until confirmed (ADR-7)
  mode?: ValveMode;         // only 'wingman', set by the player count (ADR-7)
  demoUrl?: string;         // backend-only, never in the API
  demoId?: string;
  error?: string;           // redacted
}
```
Size is about 300 bytes per match, so a year of matches comes to well under 1 MB.

`listOwner` needs no migration: `SteamStore` loads the file as `{ ...emptyState(), ...file }`, so a file written before this change reads as `null`. Such a file can only hold matches while someone is signed in, because the old logout wiped them.

### `backend/src/types.ts` (API shapes, new section) and the copy in `frontend/src/app/types.ts`
```ts
export type ValveMatchStatus =
  | 'pending' | 'available' | 'queued' | 'downloading' | 'added' | 'expired' | 'skipped' | 'failed';
export type ValveMode = 'premier' | 'competitive' | 'wingman' | 'other';

export interface AuthStatus { signedIn: boolean; steamId: string | null; name: string | null }

export interface ValveMatchView {
  shareCode: string; matchId: string; status: ValveMatchStatus;
  playedAt?: string; mode: ValveMode | null; map?: string; // map joined from DemoMeta once added
  demoId?: string; error?: string;
  parsing?: boolean;               // (new) true while the linked demo is queued or parsing
}

export interface ValveStatus {
  setup: { apiKey: boolean; matchHistory: boolean; account: boolean };
  authCodeMasked: string | null;   // e.g. "ABCD-*****-**YZ"
  latestShareCode: string | null;
  lastCheckAt: string | null;
  checking: boolean;
  connectPending: boolean;
  lastError: string | null;
  download: { shareCode: string; pct: number | null } | null; // pct null if no content-length
  matches: ValveMatchView[];       // newest first: playedAt ?? foundAt
}

export interface ConnectStatus {
  flowId: string;
  state: 'waiting' | 'scanned' | 'approved' | 'rejected' | 'expired' | 'cancelled' | 'failed';
  qrUrl?: string;                  // only while waiting/scanned
  expiresAt?: string;
  error?: string;
}
```
- `pending` (found but not yet resolved through the GC) and `queued` (download requested and waiting) are additions to the spec's status list. See Spec feedback and DQ-2.
- `DemoMeta` (`backend/src/demos/demos.service.ts` and the frontend copy) gains `source?: 'upload' | 'valve'`, `shareCode?: string` and `playedAt?: string` (FR-26), and `rankType?: number` (new, ADR-7). `DemosService.parse` copies `rankType` from `MatchData`, as it does with `map`, and removes it when the parse found none.
- `Settings` is unchanged.

**`MatchData` (ADR-7).** Both copies gain `rankType: number | null` (new): the raw CS2 rank type shared by the players, or `null` if it is missing or mixed. It adds a few bytes per file. The digest, the analysis and the match endpoints don't use it.

**`MATCH_DATA_VERSION`: 1 → 2 (ADR-11).** On the first start after the update, the existing startup check re-parses every demo once. Later starts don't. FR-27 and FR-29 themselves add no stored fields and needed no bump: IPC sends the data as JSON, the same conversion `writeJson` applies, so `parsed/<id>.json` stayed byte-identical at version 1.

## API
All routes are under `/api`. "Guarded" means they return 401 `{ message: 'Sign in with Steam first' }` while signed out.

| Method | Path | Request | Response | Errors |
|---|---|---|---|---|
| GET | `/auth/status` | — | `AuthStatus` | — |
| GET | `/auth/steam/login` | — | 302 to Steam OpenID (`checkid_setup`, `return_to`, `realm` from `APP_ORIGIN`, default `http://localhost:4310`) | — |
| GET | `/auth/steam/return` | `state`, `openid.*` | 302 `/`, or `/?signin=failed` | none surfaced; all failures redirect |
| POST | `/auth/steam/logout` | — | `{ ok: true }` | — |
| GET | `/valve/status` | — | `ValveStatus` | guarded |
| PUT | `/valve/config` | `{ authCode, shareCode }` | `ValveStatus` | 400 bad format (per field); 400 `STEAM_API_KEY` missing; 400 rejected by Steam (403/412 mapped); 409 while a check is running; 502 when Steam is unreachable |
| POST | `/valve/connect` | `{ acknowledgedRisks: true }` | `ConnectStatus` | 400 "Acknowledge the warning first"; 401 not signed in (guard) |
| GET | `/valve/connect/:flowId` | — | `ConnectStatus` | 404 unknown/old flowId |
| DELETE | `/valve/connect/:flowId` | — | `ConnectStatus` (`cancelled`) | 404 unknown flowId |
| POST | `/valve/check` | — | 202 `ValveStatus` (started) or 200 `ValveStatus` (already running) | 400 "Finish setup first" when a setup flag is false |
| POST | `/valve/matches/:shareCode/download` | — | `ValveStatus` | 404 unknown share code; 409 when the status isn't `available`/`failed` |

Existing routes:
- Every route, `/auth/*` included, returns 403 `{ message: 'Request blocked' }` when the `Host` header, or the `Origin` header on a non-GET request, fails the allowlist (DQ-1).
- Every non-`/auth/*` route is guarded.
- `PUT /api/settings` always returns 400 (FR-6).
- `GET /api/demos` items carry the new optional `DemoMeta` fields.
- FR-29 changes no request or response shape. `GET /api/demos` now answers during a parse, so clients actually see `queued` and `parsing`. A demo waiting for a re-parse is `queued`, so its detail routes return the existing "not ready" answers until it finishes.
- `deaths`, `insights` and the coach routes are unchanged. Their "Pick your player first" 400 is now unreachable behind the guard, but stays as a safeguard.

FR-14 asks for "409 or the status payload". The design returns the status payload, so two tabs pressing Check now both just see `checking: true`.

## Frontend

### `Api` (`frontend/src/app/api.service.ts`)
- `auth = signal<AuthStatus | null>(null)`, where `null` means still loading. `loadAuth()` and `logout()` set it.
- `me = computed(() => this.auth()?.steamId ?? null)` replaces every `settings().steamId` use. `settings`, `loadSettings` and `saveSettings` are removed (FR-6, FR-8).
- New methods: `valveStatus()`, `saveValveConfig(authCode, shareCode)`, `startConnect()`, `connectStatus(flowId)`, `cancelConnect(flowId)`, `checkNow()` and `downloadMatch(shareCode)`.
- 401 handling:
  - A functional interceptor (`authInterceptor`, new, registered with `provideHttpClient(withXhr(), withInterceptors([authInterceptor]))` in `app.config.ts`; changed from `withFetch()` by BUG-2, which is fixed) sets `auth` to signed-out on any 401 from an `/api` call except `/api/auth/status` (FR-5).
  - `Api.stream()` gets the same check, because it uses raw `fetch`.

### `app.ts` (wall)
- `ngOnInit` reads `?signin=failed` from `location.search`, clears it with `history.replaceState`, then calls `loadAuth()`.
- The template has three states:
  - `auth() === null`: centered "Loading…".
  - Not signed in: full-page card with "Sign in through Steam" (a Steam-styled button, `href="/api/auth/steam/login"`), the optional error "Steam sign-in failed, try again", and a line saying the app is local and only your SteamID is read. The topbar and `<router-outlet>` are not rendered at all, so no page runs or calls the API. The router may still fetch the page's code chunk, which holds no user data.
  - Signed in: the topbar with nav links Demos, Insights and **Valve matches** (new), "Playing as <name>" and a "Sign out" button (it calls `logout()` and lands on the wall), plus `<router-outlet>` (FR-5, behavior 1, 2, 8).
- If `/api/auth/status` fails because the backend is down, show "Backend not reachable" with Retry instead of the wall.

### `app.routes.ts`
Add `{ path: 'valve', loadComponent: () => import('./pages/valve').then(m => m.ValvePage) }`. No route guard is needed, because the wall in `app.ts` blocks the outlet (ADR-2).

### `pages/valve.ts` (new) and `components/valve-connect.ts` (new)
**Signals:** `status = signal<ValveStatus | null>`, `error`, `saving`, `authCode`, `shareCode` (form via `FormsModule`), and the derived `canCheck = computed(() => setup.apiKey && setup.matchHistory && setup.account && !checking)`. There's also `stale = computed(() => lastCheckAt older than 7 days)`.

**Polling:** `setInterval` every 1500 ms, active only while `checking || download || any queued || any parsing`. `parsing` (new) keeps it going until the parse of an added demo ends, so its mode and map appear without a reload. It's cleared in `ngOnDestroy`.

**Sections:**
1. Checklist (a/b/c) with a done/missing icon for each item.
   - (a) shows `.env` instructions (`STEAM_API_KEY=...`, link to `https://steamcommunity.com/dev/apikey`) and is read-only.
   - (b) is the form with inline per-field errors from the 400 message and a link to Steam's "Authentication code" help page, `https://help.steampowered.com/en/wizard/HelpWithGameIssue/?appid=730&issueid=128`. When done, it shows `authCodeMasked`.
   - (c) is `<app-valve-connect>`.
2. "Check now": the button shows "Checking…" and is disabled while checking. It also shows "Last checked: <time>", the stale hint and `lastError` (red).
3. Match list. Each row shows `playedAt | date`, the mode label ("Premier", "Competitive", "Wingman", or "mode unknown" until the demo is parsed, see ADR-7) and the map once known. Then status handling:
   - `available`: Download button.
   - `queued`: "Waiting…".
   - `downloading`: "Downloading 42%".
   - `added`: link to `/match/:demoId`.
   - `expired`: "Valve no longer has this demo".
   - `skipped`: "Skipped".
   - `failed`: error text plus a Retry button.
   - `pending`: "Not resolved yet, check again".
   - **Shown whenever `matches.length > 0`** (revised 2026-12-22, ADR-12), not only when setup is complete. After signing in again, the codes and token are gone, but the kept list must show and its `available` matches must download (spec A-11 acceptance criterion). Download needs no setup flag. Today `valve.component.html` renders the list inside `@if (setupDone())`, so it moves out of that block, with its "Last checked" line. "Check now" stays gated by `canCheck`.
4. Empty states:
   - Setup incomplete and no matches: the checklist only.
   - Setup complete but no matches: "No matches yet. Play a Premier or Competitive match, then Check now."

**`valve-connect.ts`:**
- Signals: `ack` (checkbox), `flow = signal<ConnectStatus | null>`, and a `canvas = viewChild<ElementRef<HTMLCanvasElement>>`.
- An `effect` draws `generate(flow().qrUrl).toCanvas(canvas)` whenever `qrUrl` changes.
- It shows the four-point warning text from spec behavior 5c verbatim, a "Steam mobile app required" note, and the states:
  - `waiting`: QR code plus "Waiting for approval in the Steam app…" and Cancel.
  - `scanned`: "Approve the login in the Steam app".
  - `expired`: "Show new code".
  - `rejected`: "This is not the account you signed in with".
  - `failed`: the error plus Try again.
  - `approved`: emits `connected`, and the parent refreshes status.
- It polls every 2 s while `waiting`/`scanned`. `ngOnDestroy` cancels a pending flow (spec edge case: the user leaves the page).

### `pages/library.ts`
- A "Valve" badge when `d.source === 'valve'`. The date shows `playedAt ?? uploadedAt`.
- On init it also fetches `valveStatus()`. While `download` is non-null it shows a slim "Downloading a match from Valve… 42%" line.
- `busy` becomes `parse states || valveActive()`, so the 1.5 s refresh picks up the new demo when it's added.
- `score()` uses `api.me()`.
- The drop-zone hint changes to mention the Valve page.

### `pages/match.ts` (FR-8)
- Removes `pickMe`, `forgetMe` and the "Not you? Change player" link.
- Adds `viewAs = signal<string | null>(null)`, `meInMatch = computed(() => players include api.me())` and `subject = computed(() => meInMatch() ? api.me() : viewAs())`.
- `meTeam`, `diedIn`, `mySide`, the scoreboard highlight and the tab inputs all use `subject()`.
- If neither `meInMatch()` nor `viewAs()` holds, it shows "You're not in this match" with a "View as" player grid (the existing `.pickgrid` markup), which sets `viewAs`.
- While viewing as someone else, the tab bar shows "Viewing as <name> · change", and "My deaths" is labelled "Deaths".

### "View as" wording (FR-28)
`match.ts` gains `viewedName = computed(() => this.meInMatch() ? null : this.viewAsName() || 'this player')`. `null` means the page is about the signed-in user, and every text stays exactly as it is today. It is passed to both tabs as `viewedName = input<string | null>(null)`.

| File | Text while viewing as Bob |
|---|---|
| `pages/match.ts` legend | "Green = Bob's team won · ✕ = Bob died that round" |
| `pages/match.ts` scoreboard | "Bob's team"; "Enemy team" stays |
| `components/coach-tab.ts` intro | "…from Bob's point of view (every round, Bob's deaths and their tags, …)" |
| `components/coach-tab.ts` progress | "Watching the match… this takes a minute." |
| `components/coach-tab.ts` `suggestions` (becomes a `computed`) | "Which of Bob's deaths were avoidable?", "How should Bob play the T side differently?", "Was Bob's utility usage good?", "Where was Bob's positioning worst?" |
| `components/coach-tab.ts` input placeholder | "Ask the coach, e.g. what should Bob have done in round 14?" |
| `components/deaths-tab.ts` empty state | "Bob didn't die once this match. Nothing to review here." |
| `components/snapshot.ts` | New `victimLabel = input('YOU')`, cut to 14 characters like the killer's name. `deaths-tab.ts` passes the viewed name |

Tooltips: `frontend/src/app/types.ts` gains `TAG_HELP_NEUTRAL` (new), which spreads `TAG_HELP` and replaces five entries. `deaths-tab.ts` picks one of the two maps in a `computed`. `TAG_HELP` and Insights don't change.
- `untraded`: "No teammate killed the killer within 5 seconds"
- `flashed`: "An enemy flash blinded the player in the 2 seconds before the death"
- `team_flashed`: "A teammate (or the player's own flash) blinded the player in the 2 seconds before the death"
- `moving`: "The player was running (>110 u/s) while the killer stood still"
- `eco_loss`: "The player's loadout was worth more than twice the killer's"

### `pages/insights.ts` (FR-9)
The effect uses `api.me()`. The "pick your player" branch is removed, and the empty text becomes "No parsed demos with you in them yet".

## Coach / digest impact
None. The digest, prompts and token cost are unchanged. While viewing another player, a clicked suggestion sends the reworded question (FR-28). Claude's own text may still say "you" (A-9). The coach endpoints keep using `settings.steamId` or the passed `steamId` ("View as" passes the viewed player, as today).

## Decisions (ADRs)

### ADR-1: Steam OpenID implementation
- **Context:** FR-1 and FR-2 need OpenID 2.0 `checkid_setup` plus `check_authentication` against one fixed provider, with a custom `state` nonce. Sign-in must work without `STEAM_API_KEY` (FR-11).
- **Options:**
  - A. Hand-written with Node 22 `fetch` and `URLSearchParams`, about 60 lines in `openid.ts`.
  - B. The `openid` package (v2.0.19, MIT, actively released in 2026). It's generic, does Yadis discovery, and pulls in `axios` and `qs`.
  - C. `node-steam-openid` (v2.0.0, last published 2024-11-23). It wraps `openid` + `axios` and is set up with a Steam API key for profile fetching, which clashes with FR-11. `passport-steam` would also need Passport sessions the app doesn't have.
- **Decision:** A.
- **Consequences:**
  - No dependency.
  - Every check is explicit and unit-testable with an injected `fetch`: nonce, `mode`, `op_endpoint`, exact `return_to`, the `signed` list, `identity === claimed_id`, the regex and `is_valid:true`.
  - We own correctness, which the tests in the plan cover. The nonce also guards against replaying a captured Steam assertion.

### ADR-2: Where the sign-in wall is enforced
- **Context:** FR-4 needs a backend 401 on all routes except auth. FR-5 needs a frontend wall on every route.
- **Options:**
  - A. Backend `APP_GUARD` plus a frontend wall in `app.ts`, rendered conditionally around `<router-outlet>`.
  - B. Backend `@UseGuards` per controller plus Angular `canMatch` guards on each route.
  - C. Express middleware in `main.ts` plus route guards.
- **Decision:** A.
- **Consequences:**
  - One guard class covers every current and future controller, so nobody can forget a route. The allowlist is a path prefix.
  - The frontend wall needs no route config, and a 401 from anywhere flips the same signal. A page's code chunk may still load while signed out, but the page doesn't run.
  - Deep links like `/match/:id` still work: after sign-in the outlet renders the original URL. The OpenID return goes to `/`, as the spec requires.

### ADR-3: Headless Steam client and GC library
- **Context:** FR-13, FR-14 and FR-15 need a Steam client session from a refresh token, `playingState` detection, a CS2 GC connection and the full-game-info request.
- **Options:**
  - A. DoctorMcKay stack: `steam-user` 5.3.0 (MIT, published 2025-12-04), `globaloffensive` 3.3.0 (MIT, 2026-03-17; its README targets the CS2 GC and documents `requestGame(shareCodeOrDetails)` with the `matchList` event) and `steam-session` 1.9.4 (MIT, 2025-07-19, already a dependency of steam-user 5.3).
  - B. A SteamKit2 (.NET) sidecar process. It's mature, but adds a second runtime and an IPC layer to a Node-only project.
  - C. Hand-rolled protobufs over `steam-user`'s `sendToGC`, or the low-activity `node-cs2` fork. That means more code to maintain against Valve protobuf changes.
- **Decision:** A.
- **Consequences:**
  - These are the de-facto Node libraries, written by one maintainer (bus-factor risk, R-4).
  - We set `dataDirectory: null`, because steam-user's default writes under `%LOCALAPPDATA%`, which would violate FR-25.
  - We set `autoRelogin: false`. That alone doesn't stop the library's logon retry, so cleanup also disables `logOn` ("GC session lifecycle").
  - We set `renewRefreshTokens: false` (DQ-3, reversed). The user reconnects with a new QR code when the token expires.
  - Overriding `logOn` and `webLogOn` on our own client object relies on how the library calls itself. Recheck both, and the table in "GC session lifecycle", when `steam-user` or `globaloffensive` is upgraded.
  - `steam-user` pulls in an outdated `protobufjs` through `steam-appticket`. An npm override replaces it (see "Frameworks and libraries").
  - We never subscribe to `debug` events and never set `DEBUG`, because `steam-session` uses the `debug` module (FR-23).
  - We pass a random `logonID` that is stored once. steam-user documents that the same logonID from the same IP kicks the earlier session with `LogonSessionReplaced`, and this protects the user's desktop Steam (R-1).
  - `gamesPlayed([730])` is called without `force`, so we never `kickPlayingSession` (FR-15).
  - `globaloffensive` ships no types. The backend uses `strict: false`, so the import is implicitly `any`, and a narrow local interface for `matchList` keeps it readable.
  - `@types/steam-user` 5.1.1 is an optional devDependency.

### ADR-4: QR code rendering
- **Context:** FR-13 has the backend hand out a challenge URL that must be shown as a QR code. Note that `steam-session` sets `qrChallengeUrl` only once from `startWithQR()`; its poll loop updates `clientId` but never the URL. Its default `loginTimeout` is 30 s, so we set it explicitly.
- **Options:**
  - A. Frontend `lean-qr` 2.7.4 (MIT, no deps, under 4 kB gzipped, four releases in 2026), drawn to a `<canvas>` via `generate(url).toCanvas(el)`.
  - B. Backend-rendered SVG with `uqr` 0.1.3 or `qrcode` 1.5.x, sent as a `data:image/svg+xml` URL for an `<img>`. This keeps the frontend dependency-free.
  - C. Frontend `qrcode` (heavier, older dependency tree).
- **Decision:** A.
- **Consequences:**
  - It matches the spec's flow ("backend returns the URL, frontend renders it").
  - A tiny frontend dependency, and no image endpoint.
  - The URL appears only in the `ConnectStatus` returned to the holder of the `flowId` (FR-23).
  - Each code is valid for `loginTimeout = 120 s`, after which the status is `expired` and "Show new code" starts a fresh `LoginSession`. That stays within the spec's 5-minute cap.

### ADR-5: bzip2 decompression
- **Context:** Replays are `.dem.bz2`, around 100–150 MB compressed and 150–400 MB decompressed. Node `zlib` has no bzip2. Every pure-JS or wasm bzip2 package is old, but the format is frozen.
- **Options:**
  - A. `unbzip2-stream` 1.4.3 (MIT, last published 2020-05-27, around 6 M weekly downloads, deps `buffer` and `through`). It's a streaming Transform, so memory stays bounded and download and decompression happen in one pass.
  - B. `bzip2-wasm` 1.0.1 (2022, bzip2 license). It's buffer-only, so compressed and decompressed copies (up to about 550 MB) would sit in memory at once.
  - C. Run decompression in a `worker_thread` or an external `bzip2` binary. Windows has no `bzip2` on PATH, and a worker adds complexity.
- **Decision:** A, in-process, piped straight from the HTTP body to the `.dem.part` file. There's no `.bz2` temp file.
- **Consequences:**
  - Each 900 kB bzip2 block blocks the event loop for tens of ms, which is fine for a single local user and well under FR-29's 1-second response limit. This is an estimate, so check it with the first real download: poll `GET /api/demos` meanwhile.
  - Old package risk: it's verified against a real Valve replay during implementation. The fallback is the `@commaai/unbzip2-stream` fork, or moving A into a worker. If a check fails, the match becomes `failed` with "Decompression failed".

### ADR-6: Detecting deleted fetched demos (FR-20)
- **Context:** `ValveService` depends on `DemosService` (for `add`). A callback from `DemosService.remove` into `ValveService` would create a circular dependency.
- **Options:**
  - A. Reconcile on read: building the status view, or calling download, marks `added` matches whose `demoId` is gone as `skipped`.
  - B. An `onRemoved(cb)` listener hook on `DemosService` that `ValveService` registers in its constructor.
  - C. `forwardRef` with mutual injection.
- **Decision:** A.
- **Consequences:**
  - `remove()` stays untouched and there's no coupling. The status is corrected the next time the Valve page or the Library asks, which is the only place it's visible.
  - It costs one `has()` lookup per `added` match per status call, which is negligible.

### ADR-7: Mode detection and filtering (FR-14.3, A-6, R-5)
Redesigned on 2026-12-21. The user chose the rank type over the earlier exact-value table on `game_type`, and over shipping with "mode unknown".

- **Context:** The first real Premier match has `game_type` 8388616 (8 + 2^23). The high bit probably stands for the map, so a Competitive match on the same map could have the same value. The rank type names the ranked system itself.
- **Options:**
  - A. An exact-value table on `game_type` (the earlier decision). It probably can't separate the modes and would need an entry per map.
  - B. The rank type in the demo (`comp_rank_type`). The field and its values are known, but it is available only after the download and parse.
  - C. The GC's `reservation.rankings[].rank_type_id`. Available at check time, but nobody has seen whether Valve fills it in or whether it describes the match. It might list each player's Premier rating whatever the mode is.
  - D. B for the label. The GC values are stored and logged, and are used only once real matches confirm them.
- **Decision:** D.

**When the mode is known**

| Match | Label |
|---|---|
| `available`, `queued`, `downloading`, `failed`, `expired`, `pending` | "mode unknown", until the GC values are confirmed |
| `added`, demo not parsed yet or parse failed | "mode unknown" |
| `added`, demo parsed | From the demo: 11 Premier, 12 Competitive, 7 Wingman. Any other value, or none: "mode unknown" |
| 1 to 4 players in the GC data | "Wingman", `skipped`, as today |

**How it works**
- **Parser:** `parse-demo.ts` adds `comp_rank_type` to the `props` it already reads, so there is no extra pass over the demo. A pure helper `sharedRankType(rows)` (new, exported) looks at rows with a SteamID and a T or CT side, ignores missing values and values of 0 or less, and returns the value only if exactly one distinct value is left. Otherwise it returns `null`.
- **Raw value stored, mapped on read:** `MatchData.rankType` → `DemoMeta.rankType` → `RANK_TYPE_MODES` (new) in `valve.service.ts`, which replaces `GAME_TYPE_MODES`. Changing the table later needs no re-parse.
- **Status view:** `mapOf` becomes a lookup of the linked `DemoMeta` that gives `map`, `rankType` and `parsing`. The mode is `RANK_TYPE_MODES[rankType] ?? m.mode ?? null`. The demo wins over anything from the GC. Nothing is written to `steam.json` for this.
- **Wingman filter:** still the player count only. `classifyMatch` no longer takes `gameType`. If a Wingman match ever gets past the count, it is downloaded, labeled "Wingman" and kept (A-6).

**Matches and demos that already exist**
- **The user's existing match** is `added` and linked to `b613b969282fd665`. The one-time re-parse (ADR-11) fills in `rankType`, so it becomes "Premier" with no new check or download, and `steam.json` needs no migration. While the re-parse waits or runs, it shows "mode unknown".
- **A download linked by hash to a demo already in the library** uses that demo's `DemoMeta`, whatever its `source`. If the demo is already parsed, the label is there at once.
- **Stored matches without `rankTypes`** are fine, because the field is optional. A check only asks the GC about `pending` matches, so old entries never get it.
- **A deleted demo** makes its match `skipped`, and its mode goes back to "mode unknown", as its map already does.

**What is verified**

| Point | State |
|---|---|
| The installed `@laihoe/demoparser2` 0.42.3 reads `comp_rank_type`, and a real Premier demo has 11 for all 10 players | Verified (`dev-log.md`, first use with real Steam) |
| 12 is Competitive, 7 is Wingman | Two outside sources agree: the [demoinfocs-golang docs](https://pkg.go.dev/github.com/markus-wa/demoinfocs-golang/v5/pkg/demoinfocs/common) and [an untraded pull request](https://github.com/untraded/untraded/pull/66) that checked 20 demos (16 with 11, 1 with 12, 3 with 7). Not yet seen in this app |
| The value is present at the ticks `parse-demo.ts` samples (round starts and deaths) | Assumption. Confirmed by parsing `b613b969282fd665` in a throwaway `DATA_DIR` |
| `rankings` and `rank_type_id` exist in the GC message | Verified in the `.proto` file of `globaloffensive` 3.3.0. Whether Valve fills them in is unknown |
| `game_type` contains the map | Assumption. The design no longer depends on it |
| A Wingman match has 4 entries in `account_ids` | Assumption, unchanged. Only the 10 of a 5v5 match has been seen |

**How the assumptions get confirmed (user, with real Steam)**
1. Extend the existing log line to `[valve] match <id> gameType <n> players <n> rankTypes <list or none>`. These are not secrets.
2. Enter an older share code on the Valve page, so the check walks forward over several matches. It must include one Competitive match, and a Wingman match if there is one.
3. Download one Competitive match. It must become "Competitive", which confirms 12.
4. Compare `rankTypes` with the label from the demo, for at least one Premier and one Competitive match. If both agree, a small follow-up adds a last fallback to the mode: a `rankTypes` list with exactly one value, mapped through the same table. Matches stored by then get their label before the download, without a new check. If the list is empty or disagrees, remove `rankTypes`.

- **Consequences:**
  - Labels are reliable, but at first they appear only after a download, so they don't yet help to choose what to download.
  - An unconfirmed GC value can never produce a wrong label or hide a match.
  - A demo without a rank type, such as a third-party one, shows "mode unknown". The Library shows no mode, because nobody asked for it.
  - The parser output changes (ADR-11).

### ADR-8: Check execution model
- **Context:** A check takes seconds to minutes (logon, GC connect, one request per match). Downloads need progress too.
- **Options:**
  - A. A background job: `POST /check` returns status immediately, and the frontend polls `GET /valve/status` (1.5 s) while there's activity.
  - B. A blocking `POST /check` that answers when done.
  - C. SSE over POST, like the coach.
- **Decision:** A.
- **Consequences:**
  - One polling mechanism serves check, download progress and multi-tab consistency (a second tab sees `checking: true`).
  - It survives navigating away from the page, and no SSE plumbing is needed.
  - The polling is cheap: one small JSON response every 1.5 s, only while active.

### ADR-9: How the parser child process is started (FR-29)
- **Context:** The user chose a separate process per demo. The entry point must run from TypeScript (ts-node-dev, ts-node, `node --test`) and from `dist`, on Windows.
- **Options:**
  - A. `spawn(process.execPath, …)` with an `ipc` stdio slot. The loader is chosen from the entry file's extension.
  - B. `child_process.fork`. Shorter, but ts-node-dev replaces it: the child runs in its wrapper, and its errors can stop the backend. It also inherits `execArgv` by default.
  - C. One long-lived child that parses all demos. It saves the startup time, but needs restart logic after each crash, and memory stays allocated between parses.
- **Decision:** A.
- **Consequences:**
  - The same code path runs in all four environments.
  - Each parse pays for a Node start, plus loading ts-node in dev. The estimate is about a second or less. `parseMs` now includes it.
  - A code error in `parse-demo.ts` during development marks demos as `error`, as today. ts-node-dev doesn't watch `parse-child.ts`, but the next parse picks up its changes anyway.

### ADR-10: How the result gets back (FR-29)
- **Context:** The one stored `MatchData` file is on the order of 1 MB of JSON. FR-29 wants no partial results and no leftover temp files.
- **Options:**
  - A. IPC message. The parent validates it and writes it with `writeJson`.
  - B. The child writes `data/tmp/parse-<id>.json`, and the parent validates and moves it. No size concern, but the temp file needs cleanup after crashes, timeouts, deletes and restarts.
  - C. The child writes `parsed/<id>.json` directly. Least data to pass, but a killed or outdated child could write after a delete.
- **Decision:** A.
- **Consequences:**
  - Only the parent writes to `data/`, so the check for a deleted demo and the write can't be interleaved.
  - The parent parses and writes about 1 MB per demo, which should take tens of milliseconds.
  - If `MatchData` ever grows to tens of MB, switch to B inside `parse-runner.ts`.

### ADR-11: Getting the rank type out of the parser (ADR-7)
- **Context:** Demos parsed before this change have no rank type, including the one linked to the user's existing match. CLAUDE.md requires a `MATCH_DATA_VERSION` bump when the parser output changes. The plan's conventions, its Definition of Done and TS-57 promised that the version is unchanged and existing demos aren't re-parsed. This decision replaces that promise, so the plan must be updated. The spec also lists changes to what the parser extracts as out of scope (Spec feedback 14).
- **Options:**
  - A. Add `rankType` to `MatchData` and bump the version to 2. The existing startup check re-parses every demo once.
  - B. Keep `MatchData` as it is. The child sends the rank type next to it, `DemosService` saves it only in `DemoMeta`, and a new rule re-parses only demos with a `shareCode` and no recorded rank type.
  - C. No bump and no re-parse. Only demos parsed from now on get a rank type.
- **Decision:** A (DQ-5, decided by the user on 2026-12-21).
- **Consequences:**
  - It uses the existing mechanism, with no special case, and follows the CLAUDE.md rule.
  - The library has two demos, which last took 1.4 s and 1.3 s to parse. So expect a few seconds as "Queued" and "Parsing…" on the first start. Reports, chats and `DemoMeta` dates are kept.
  - The other `MatchData` fields must not change. The TS-57 baseline still proves that.
- **Why not B or C:** with B, the parser output changes without the version saying so, and the extra re-parse rule must also cover a download linked by hash to an older demo. C leaves the user's existing match at "mode unknown".

### ADR-12: Who owns the match list kept after sign-out (A-4, A-11, BUG-15)
Added on 2026-12-22.

- **Context:** Sign-out now keeps `matches` and `lastCheckAt` but deletes `identity`. A-11 says the list belongs to the account that fetched it, and must be cleared if a different account signs in next. Today the switch check in `AuthService.handleReturn` compares with `identity`, which is null after sign-out, so without more state the next sign-in can't tell A from B.
- **Options:**
  - A. A top-level `listOwner: string | null` in `SteamState`. `signedOut()` sets it to the leaving SteamID. Sign-in compares with `identity?.steamId ?? listOwner`: a match keeps everything and sets `listOwner` to null, anything else (including null) runs `clearAccount(identity)`.
  - B. Keep a stripped identity after sign-out, for example `identity` with a `signedOut` flag. No new field, but the guard, `status()` and every `identity` null check would have to learn the flag, and a missed check would let a signed-out install through the wall.
  - C. Clear the list at the next sign-in whenever nobody is signed in, unless a cheap hint says it is the same account, such as `settings.json` or the players in the linked demos. FR-7 clears `settings.json`, and the demos can't prove who fetched the list. It would also break the round trip the user asked for.
  - D. Keep one list per SteamID (`lists: Record<steamId, …>`). B's sign-in would then hide A's list instead of deleting it. The spec asks for the list to be cleared, so this is storage nobody asked for.
- **Decision:** A.
- **Consequences:**
  - One small field, written in the same `writeJson` as the rest of the sign-out, so a crash can't separate the list from its owner. The sign-in check stays one comparison, and the account switch path (`clearAccount`, `store.clear`) is unchanged.
  - `identity` keeps meaning "signed in", so the guard and the wall need no change.
  - A SteamID stays in `steam.json` after sign-out. It is not a secret (FR-23 covers the token, auth code and API key), and the kept list already identifies the account. The status view is allowlisted, so `listOwner` never reaches the API.
  - A missing `listOwner` (an older file, or a first sign-in) counts as "different account", so the store is cleared. It is empty in both cases, so nothing is lost.
  - The kept list has no setup after the round trip (codes and token are deleted, FR-7). Its `available` matches still download, because FR-17 uses the stored `demoUrl` and needs no GC session. The Valve page therefore shows the list outside the setup-complete block (see "Frontend").

## Frameworks and libraries

| Need | Choice | Why | Alternatives considered |
|---|---|---|---|
| Steam OpenID | None (hand-written, Node 22 `fetch`) | About 60 lines, no API key, every check explicit (ADR-1) | `openid` 2.0.19, `node-steam-openid` 2.0.0, `passport-steam` |
| Headless Steam client | `steam-user` ^5.3.0 (MIT, 2025-12-04, Node >=14, CommonJS) | De-facto Node Steam client: `logOn({refreshToken})`, `playingState`, `gamesPlayed`, `dataDirectory: null` | SteamKit2 sidecar |
| Safe `protobufjs` under `steam-appticket` 1.0.2 | npm `overrides` in `backend/package.json`, scoped to `steam-appticket`: `protobufjs` `^7.6.6` (decided by user, conditional, see below) | `steam-appticket` asks for `^6.8.8` and gets 6.11.6, which has high-severity advisories. The other Steam packages already use 7.6.6 | Accept the advisories; downgrade to `steam-user` 4.27.0 (npm's only automatic fix) |
| CS2 GC | `globaloffensive` ^3.3.0 (MIT, 2026-03-17, CS2 GC, `requestGame`/`matchList`) | Matches steam-user v5, already decodes share codes internally | `node-cs2` fork, hand-rolled protobufs |
| QR login | `steam-session` ^1.9.4 (MIT, 2025-07-19) | `startWithQR`, `remoteInteraction`/`authenticated`/`timeout`, `cancelLoginAttempt`. Same maintainer, already a steam-user dependency | none viable in Node |
| bzip2 | `unbzip2-stream` ^1.4.3 (MIT) | Streaming, bounded memory, widely used, stable format (ADR-5) | `bzip2-wasm`, `@commaai/unbzip2-stream`, `seek-bzip` |
| QR rendering (frontend) | `lean-qr` ^2.7.4 (MIT, no deps, under 4 kB) | Tiny, actively maintained, renders to canvas (ADR-4) | `uqr` 0.1.3 (backend SVG), `qrcode` 1.5.x |
| Share-code decode | None (`share-code.ts`, BigInt base-57) | About 25 lines, needed for `matchId` (correlating `matchList`, file name), unit-testable against the published example in the `csgo-sharecode` README | `globaloffensive-sharecode` (only a transitive dependency today) |
| HTTP download, Web API | None (Node 22 `fetch`, `stream/promises`) | Built in, supports `AbortSignal` | `axios`, `got` |
| Parser process | None (`node:child_process`) | `spawn` with IPC covers it (ADR-9, ADR-10) | `child_process.fork`, a worker thread (BUG-1 shows the abort still kills the main process) |
| UI tests | `@playwright/test` ^1.66.1, already installed by the user | Existing suite in `frontend/e2e/` | — |
| Types (dev, optional) | `@types/steam-user` ^5.1.1 | Typed client API; `globaloffensive` stays implicitly `any` under `strict: false` | `@types/globaloffensive` 2.3.4 (targets v2) |

**The `protobufjs` override:**
```json
"overrides": { "steam-appticket": { "protobufjs": "^7.6.6" } }
```
- **Why it should work:** the only generated file in `steam-appticket` uses `Reader`, `Writer`, `util` and `roots` from `protobufjs/minimal`, and 7.6.6 still has all of them. It then shares `roots["default"]` with `globaloffensive`, but adds only the name `EncryptedAppTicket`, which `globaloffensive` doesn't use. This comes from reading the source and has not been run.
- **Keep it only if** all of these hold. Otherwise remove it and return to the user:
  - `npm ls protobufjs` shows no 6.x version. A plain `npm install` may keep the locked 6.11.6. In that case, reinstall `steam-appticket` so the lock file is updated.
  - `steam-appticket`, `steam-user` and `globaloffensive` load.
  - `npm test` and `npm run build` pass.
- **Advisories:** [Snyk's list for 6.11.6](https://security.snyk.io/package/npm/protobufjs/6.11.6) (read 2026-12-21) shows 7.6.6 or lower as the fix for all entries but one, which has no fixed version. `npm audit` may therefore still report something. Record its result in `dev-log.md`.

All backend packages are CommonJS, which suits the `module: commonjs` tsconfig with no ESM interop. `lean-qr` is ESM and is bundled by the Angular builder.

## Testing approach
**Backend (`node:test`).** New test files import `./helpers/temp-data-dir` first, so they never touch the real `data/`.
- **Runner with fake children:** small `.js` files in `backend/test/fixtures/parse-children/` (new), passed as `entry`. Because they are `.js`, they start without ts-node. Cases:
  - `process.abort()`
  - exit 0 without a message
  - a non-zero exit
  - an invalid message
  - `while (true) {}` with a short `timeoutMs`, which proves that a blocked process is really killed
  - a valid result
- **Don't assert exact crash codes.** BUG-1 saw both 127 and 3221226505. Assert the rejection and its text.
- **Queue with a fake `startParse`:** one parse at a time, the next demo runs after a failure, delete during a parse, delete and re-upload during a parse, a double upload of a failed file, and re-queue after a restart followed by no re-queue after `error`.
- **Real crash:** embed the 1,331-byte file from BUG-1 as base64 and run it through the real entry point, as an upload and as a stored `parsing` demo. The existing BUG-1 test must keep passing.
- **Account switch (FR-27):** seed all fields for A, then sign in as B, as A again, and with a rejected assertion. With the Valve seams, hold a check and a download open, switch, release them, and assert that nothing of A is stored and `data/tmp/` is empty.
- **Sign-out round trip (A-4, A-11, ADR-12), added 2026-12-22:** seed A with an `available`, a `skipped` and a `downloading` match, a token, codes, `lastCheckAt` and `lastError`. Sign out: identity, token, codes and `lastError` are gone, `listOwner` is A, the matches and `lastCheckAt` remain, and `downloading` is `available` with its `demoUrl`. Sign in as A: the same list, `listOwner` null, and the `available` match downloads. Sign out and sign in as B instead: the list and `lastCheckAt` are empty. A sign-out during a held download leaves no part file and no late write. A failing sign-out write changes nothing. UI: `e2e/valve.spec.ts` shows the list and Download with all setup flags false.

- **GC session with fake clients:** tokens in these tests must be JWT-shaped, because the token check runs first. Cases:
  - no `playingState` at all, and `playingState(true)` before and after the 3 s wait
  - malformed and expired tokens, which never reach `createUser`
  - the constructor options, and no `refreshToken` or `debug` listener
  - after cleanup: `logOn` does nothing, a late `loggedOn` logs off again, and a late `error` on either object doesn't throw
  - `gamesPlayed([])` comes before `logOff()`, and listeners registered by others stay
- **Mode (ADR-7, ADR-11):**
  - `sharedRankType`: all 11; 11 mixed with 0, null and -1 → 11; 11 and 12 → `null`; no rows → `null`; rows without a side are ignored.
  - `classifyMatch`: 10 players → `available` with no mode, 4 players → `skipped` and `wingman`, no URL → `expired`. `gameType` has no effect.
  - Status view: a linked demo with rank type 11, 12, 7, an unknown value and none; a demo with `source: 'upload'`; a demo being parsed (`parsing: true`); a match stored without `rankTypes`.
  - GC data: `rankings` missing, empty, with null values, and with 11 for everyone. In all four the match has no mode before the download.
  - Queue: a stored version 1 demo is re-parsed once and then has its `rankType`; a second start doesn't parse it again.
  - UI: the page polls while a match has `parsing: true`, then shows "Premier" and stops.
  - Real demo in a throwaway `DATA_DIR`: `b613b969282fd665` gives rank type 11, and the TS-57 baseline for `1bdc6da8df585b41` is unchanged.
- **GC session with the real `steam-user` class, offline:** stub the connection, leave the logon unanswered, clean up, and advance the timers past the 5 s retry. No second logon may start. A fake client can't prove this.

**Checks that need a running backend (throwaway `DATA_DIR`):**
- The crash file under `npm run dev` and under `node dist/main.js`, with the backend's process ID unchanged.
- `GET /api/demos` answers within 1 second during a real parse, and the demo being parsed can be deleted.
- Stopping the backend mid-parse with Ctrl+C, a hard kill and a ts-node-dev restart leaves no `parse-child` process, and the demo is retried on the next start.
- `parsed/<id>.json` for a real demo is byte-identical before and after the FR-29 change (done at version 1, before ADR-11).

**UI (Playwright, `frontend/e2e/`).** The user's suite fakes the API in the browser, needs no backend and uses the installed Chrome on port 4311. `npm run e2e` and `npm run e2e:typecheck` must pass after every frontend task. Requirements that a faked API can cover get a spec there, and the manual list keeps only what needs real Steam, a phone or Valve servers.
- **`match.spec.ts` (FR-28):** viewing as Bob, check all three tabs, the no-deaths state and the tooltips. Check that a clicked suggestion sends the reworded question. Check that the signed-in user's own match keeps today's wording. The "YOU" label is drawn on a canvas, so record `CanvasRenderingContext2D.fillText` calls with `page.addInitScript`. This needs a snapshot with players in `support/data.ts`, which is empty today.
- **`library.spec.ts`:** the "Parse failed" row, the Valve badge, the date and the download line.
- **`valve.spec.ts` (new):** checklist, config errors, the acknowledgement, each connect state, Cancel, every match status, Retry, and no polling when idle.
- **Shared fixture:** a call without a fake answer fails the test. Once the Library calls `GET /api/valve/status`, every spec that opens it needs an answer, so add an idle default to `FakeApi` in the same task.
- The BUG-2 test is marked `test.fail` and stays that way, because the user accepted that bug.

## Implementation outline
M1 is done: steps 1 to 6 of this list. Steps 7 to 9 come next, before the Valve work, in this order: parser isolation, account switch, wording.

1. Types and storage: `backend/src/types.ts` + `frontend/src/app/types.ts` (new API shapes, `DemoMeta` fields), `DemoMeta`/`add(extra)`/`list()` sort/`has()` in `demos.service.ts`, `steam/steam-store.ts`.
2. Network exposure: `main.ts` host binding and warning, `frontend/proxy.conf.json` target `127.0.0.1`. New env vars are read lazily (see Risks).
3. Sign-in backend: `steam/openid.ts`, `steam/steam-web-api.ts` (`playerName`), `steam/auth.service.ts`, `steam/auth.controller.ts`, `SettingsController.put` → 400.
4. Guard: `steam/auth.guard.ts` (sign-in check plus Host/Origin allowlist, DQ-1) registered as `APP_GUARD` in `app.module.ts`.
5. Frontend auth: `Api.auth`/`me`/`logout`, `authInterceptor` in `app.config.ts`, the wall and topbar in `app.ts`. Replace `settings()` uses in `library.ts`, `insights.ts` and `match.ts`.
6. Match "View as" and Insights empty state: `pages/match.ts`, `pages/insights.ts`.
7. Parser isolation (FR-29): `parser/parse-child.ts`, `parser/parse-runner.ts`, `demos/demos.service.ts`, `test/demos.test.ts` and the fake children. Measure the time limit.
8. Account switch (FR-27): `clearAccount()` and the comparison in `steam/auth.service.ts`, plus tests. Steps 10, 11 and 13 extend it.
9. "View as" wording (FR-28): `pages/match.ts`, `components/coach-tab.ts`, `components/deaths-tab.ts`, `components/snapshot.ts`, `types.ts`, `e2e/match.spec.ts`.
10. Fetch setup: `steam/share-code.ts`, `nextShareCode` in `steam-web-api.ts`, `steam/redact.ts`, `steam/valve.service.ts` (config + status view), `steam/valve.controller.ts`.
11. QR connect: `steam/qr-login.service.ts` plus the connect endpoints, with `cancel()` wired into `clearAccount()`.
12. Check: the `protobufjs` override in `backend/package.json`, `steam/gc-session.ts` (token check, 3 s `playingState` wait, cleanup), and the check job in `valve.service.ts` (walk, GC resolve, classify, error mapping).
13. Download: `steam/download.ts`, the queue, the download endpoint, startup recovery and reconciliation in `valve.service.ts`, and download cleanup in `reset()`. Depends on step 7.
14. Valve UI: `pages/valve.ts`, `components/valve-connect.ts`, the route in `app.routes.ts`, the nav link, the Library badge and download line in `pages/library.ts`, `e2e/valve.spec.ts` and the `FakeApi` default.
    - **Mode labels (ADR-7, ADR-11), before step 15:** `rankType` in both `types.ts` files, `parser/parse-demo.ts` (prop, `sharedRankType`, version 2) and `demos/demos.service.ts` with its frontend `DemoMeta` copy. Then `steam/steam-store.ts` and `steam/valve.service.ts` (`rankTypes`, `RANK_TYPE_MODES`, status view, log line), and the polling in `pages/valve/valve.component.ts`. Tests: `demos.test.ts`, `valve.test.ts`, `e2e/valve.spec.ts`. The Library work in step 14 doesn't depend on it.
15. Docs: the README (setup, `.env` keys `STEAM_API_KEY`, `APP_ORIGIN`, `HOST`) and CLAUDE.md. In CLAUDE.md, the "synchronous and CPU-heavy" parsing note becomes one child process per demo, and the Playwright commands replace the "no spec files" note. Each step above adds its own tests.
16. Sign-out keeps the match list (BUG-15, ADR-12, added 2026-12-22): `listOwner`, `signedOut()` and `isInterrupted()` in `steam/steam-store.ts`; `logout()` and the owner comparison in `steam/auth.service.ts`; the constructor in `steam/valve.service.ts` uses `isInterrupted()`; the list moves out of `@if (setupDone())` in `pages/valve/valve.component.html`. Tests: `test/steam.test.ts` or `test/valve.test.ts`, and `e2e/valve.spec.ts`. CLAUDE.md's "A switch to another account clears `steam.json`" stays true, but add that sign-out keeps the match list.

## Risks and mitigations
- **R-1, interrupting the user's CS2 or desktop Steam.** The session exists only during a check. It waits up to 3 s for `playingState` before `gamesPlayed([730])`, never uses `force`, uses a unique stored `logonID` (avoids `LogonSessionReplaced` on desktop Steam), and has a 3-minute hard cap. Cleanup stops the library's own logon retry, so no session is left behind. Remaining risk: if Steam reports the running game later than 3 s, the headless game session has already started. The check then still aborts, and the spec accepts best-effort detection.
- **R-2, unencrypted token.** Status views are built from an allowlist (the store is never spread into a response). `redact()` runs on every error and log path. Web API URLs that carry the key or auth code are never logged. There are no `debug` listeners. Loopback-only binding, and logout wipes the token. The app never renews the token (DQ-3, reversed), so a copied `steam.json` stays useful only until the token expires or is revoked. One limit: renewing needs only the token itself, so someone who copied it could try to renew it. "Deauthorize all other devices" on Steam is the answer to a suspected copy.
- **R-3, retention.** The "Last checked" hint fires after more than 7 days. `expired` is shown honestly.
- **R-4, unofficial GC and libraries.** The GC code is isolated in `gc-session.ts`, so a library swap touches one file. GC timeouts leave matches `pending` instead of losing them. The known ways these libraries can end the backend are closed ("GC session lifecycle"), but the session runs in the backend process, so an unknown one still could.
- **Outdated `protobufjs` in `steam-appticket`.** Mitigation: the npm override. It forces a major version the package wasn't released for, so it is kept only if the checks in "Frameworks and libraries" pass. Practical exposure is low either way: `steam-user` loads `steam-appticket` at startup, but only its app-ticket functions decode anything with it, and the design calls none of them.
- **R-5, metadata.** ADR-7. The mode comes from the demo, so it is unknown before the download unless the GC values are confirmed. If Valve renames or renumbers the rank type, labels fall back to "mode unknown" and nothing else breaks. A wrong label is possible only if Valve reuses a number. `playedAt` comes from `matchtime`; the map is filled from `DemoMeta.map` after parsing.
- **R-6 and IPv6 `localhost`.** `APP_ORIGIN` env, and the proxy pinned to `127.0.0.1`.
- **R-7, local gate.** Host/Origin checks in the guard (DQ-1, decided) block DNS-rebinding and cross-site form POSTs to `127.0.0.1:3100`, such as a drive-by logout or check.
- **Env loading order.** `main.ts` calls `process.loadEnvFile` after the compiled `require` of `AppModule`. That already means `storage.ts` reads `DATA_DIR` before `.env` loads. All new env reads (`STEAM_API_KEY`, `APP_ORIGIN`, `HOST`) must happen inside functions at call time, never as module-level constants.
- **QR challenge rotation.** `steam-session` doesn't refresh `qrChallengeUrl` during polling. Mitigation: a 120 s window per code, an explicit `expired` state and "Show new code". If approvals fail in practice (for example, on a VPN Steam may reject QR logins), the error is shown and the user retries.
- **Event-loop blocking during decompression.** Accepted (ADR-5). Downloads are one at a time.
- **Orphaned parser processes.** The Windows protection comes from libuv's source and has not been tested here. The stop-mid-parse checks in "Testing approach" are therefore required, not optional.
- **Deleting a file the child is still reading.** Windows may refuse or delay the delete, or the re-upload of the same file. Killing the child first makes this unlikely, but process exit isn't instant. Test a delete right after an upload. If it fails, wait for the child's `close` before deleting.
- **Late results after an account switch.** The `epoch` check has to be repeated after every `await` in `ValveService`, which is easy to miss. The FR-27 tests hold each kind of work open across a switch.
- **A kept list shown to the wrong account (ADR-12).** The owner comparison is the only guard, and a sign-in path that writes `identity` without it would show A's list to B. Mitigation: both sign-in branches stay in `handleReturn`, and the round-trip test signs in as B after A's sign-out.
- **Disk usage.** Each download peaks at roughly one `.dem` (150–400 MB) in `data/tmp`, which is renamed in place by `DemosService.add`.

## Performance
- Parsing no longer blocks the server. Each parse adds one process start (ADR-9), and the demo's memory is freed when the child exits. Fetched demos join the same queue.
- `GET /valve/status` is a few KB, built in memory with no file reads apart from `DemosService.has` (in memory).
- Downloads stream with no full-file buffers. Decompression is a pure-JS cost, estimated at about 10–30 s for a 300 MB demo (verify on real data). Progress is computed from the compressed bytes against `content-length`.
- The guard is O(1) (in-memory store).
- Frontend: the match list is a plain `@for` over dozens of rows. `lean-qr` adds under 4 kB to the lazy `valve` chunk only.

## Spec feedback
1. **Missing statuses.** FR-15 keeps "unresolved" matches, and FR-17 queues downloads, but the status list in behavior 6 covers neither. The design adds `pending` and `queued` (DQ-2, decided by the user).
2. **FR-13 "returns 400" for a different account.** The QR result arrives asynchronously, so no request is in flight to answer with 400. It is surfaced as `state: 'rejected'` with the spec's message in `GET /valve/connect/:flowId`. The token is discarded as required.
3. **FR-13 "GC client logs off right after the token is obtained".** A `steam-session` QR login never creates a Steam client or GC session, so there is nothing to log off. The requirement is met trivially, and the token isn't test-logged-on at connect time.
4. **FR-2 is under-specified for safe OpenID.** Besides the three listed checks, the design also requires `openid.mode === 'id_res'`, the exact `op_endpoint`, an exact `return_to` match, `identity === claimed_id` and a `signed` list that covers the key fields.
5. **FR-20** suggests `remove()` notifies the fetcher. The design reconciles on read instead (ADR-6), with the same observable behavior.
6. **FR-24 side effect.** The dev proxy target must change to `127.0.0.1` (a `frontend/proxy.conf.json` change not listed in the affected areas).
7. **FR-25 vs library defaults.** steam-user writes to a per-user data directory by default. The design disables this (`dataDirectory: null`).
8. **FR-14** "409 or status payload": the design picks the status payload (200 when already running, 202 when started).
9. **FR-23** "QR URL returned only to the frontend that started the flow": with no sessions, this is implemented with a random `flowId` returned by the POST and required on GET and DELETE.
10. **FR-28's table misses one text.** The coach input placeholder says "what should I have done in round 14?", where "I" is the viewed player. The design changes it too, in the spirit of the rule.
11. **FR-29 and BUG-3.** Answering requests during a parse should make the "Queued" and "Parsing…" rows appear. This is a side effect, and the tester should re-check BUG-3.
12. **R-2 wording.** The spec says a copied token works "until the token is revoked". It should say "until it expires or is revoked". No requirement changes: the spec never asked for renewal, and FR-16 and the edge case for an expired token already describe the new behavior.
13. **Mode from the demo (ADR-7).** Several places in the spec no longer fit:
    - A-6 says that guessing the mode from a parsed demo is unreliable. The rank type is a stored value, not a guess. The rest of A-6 stays: unknown modes can be downloaded, and nothing is deleted after parsing.
    - Behavior 6, FR-14 step 2, R-5 and the edge case "Mode unknown from the GC" should say that Premier and Competitive are shown once the demo is parsed.
    - FR-14 step 3 skips every known mode other than Premier and Competitive. In practice only Wingman is recognized before the download.
    - FR-26 should list `rankType`.
14. **`MATCH_DATA_VERSION` (ADR-11, DQ-5 decided by the user).** "Out of scope: changes to what the parser extracts" needs an exception for the rank type. The "no bump" note under "Data model changes" must change. The one in FR-29 should say that it is about FR-29 only.
15. **Kept list without setup (BUG-15, 2026-12-22).** Behavior 8 and the A-4/A-11 acceptance criterion expect the kept list, and a download from it, right after signing in again, while FR-7 has deleted the codes and token. The spec never says that the Valve page shows matches while setup is incomplete, and the design's earlier empty state ("Setup incomplete: the checklist only") contradicted it. The design now shows the list whenever it has matches. A spec note under behavior 6 or A-11 would make this explicit. No requirement changes.

## Design questions
None are open. DQ-1 to DQ-5 were resolved on 2026-12-21. The user first chose option a for each of DQ-1 to DQ-4, and later the same day reversed DQ-3 to option b. DQ-5 came from the redesign of ADR-7, and the user chose option a. FR-27 to FR-29 raised no new questions. The 2026-12-22 revision for BUG-15 (ADR-12) raised none either: the spec fixed the behavior and left only the owner mechanism to the design.

DQ-1 [decided by user: a] Host/Origin hardening in `SteamAuthGuard`. Only `Host` values in {`localhost:<port>`, `127.0.0.1:<port>`, `APP_ORIGIN` host} are allowed. Non-GET requests must carry an `Origin` (when present) equal to `APP_ORIGIN` or the backend origin, otherwise they get 403. This blocks DNS-rebinding reads and drive-by cross-site POSTs against an install that holds the main account's token. The OpenID return is a top-level GET and is unaffected. (Rejected: b, no extra checks.)

DQ-2 [decided by user: a] The explicit match statuses `pending` (found, not yet resolved through the GC) and `queued` (download waiting) are part of `ValveMatchStatus`. (Rejected: b, folding `pending` into `failed` and showing queued as `downloading` at 0%.)

DQ-3 [decided by user: b, reverses the earlier decision a] The GC refresh token is not renewed: `renewRefreshTokens: false`, no `refreshToken` listener, and a check never writes the token. When it expires, the check fails with "Reconnect your Steam account" (FR-16) and the user scans a new QR code.
- **Reason:** in `steam-user` 5.3.0 a refused renewal is an unhandled rejection that ends the backend. A renewed token can also be lost when the session ends early, and the old one is then no longer valid.
- **Superseded decision (a):** renew on each check with `renewRefreshTokens: true` and store the new token from the `refreshToken` event through `SteamStore`. Its accepted trade-off was that a copied `steam.json` stayed useful for as long as the user kept checking.

DQ-4 [decided by user: a] v1 has no GC recent-games fallback. Discovery uses only the Web API share-code chain. Revisit if the chain turns out to miss matches. (Rejected: b, fallback inside the GC session.)

DQ-5 [decided by user: a] The update may re-parse every demo in the library once. `rankType` is added to `MatchData`, and `MATCH_DATA_VERSION` goes from 1 to 2 (ADR-11). This replaces the plan's promise of no re-parse (Definition of Done, TS-57). (Rejected: b, no bump, with the rank type kept outside `MatchData` and only demos linked to a Valve match re-parsed; c, no re-parse, which leaves the existing match at "mode unknown".)
