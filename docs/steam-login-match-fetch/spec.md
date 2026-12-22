# Steam login and Valve match fetch

Status: Ready
Last updated: 2026-12-22

## Request
"add feature to login with steam and auto fetch valve matches"

## Problem and goal
Today the user has to (1) launch CS2, go to Watch → Your Matches, download each demo, find it in
`game\csgo\replays` and drag it into the app, and (2) pick "which player are you?" from the
scoreboard of a demo (`frontend/src/app/pages/match.ts` `pickMe`).

Goal: the user signs in with Steam (required), so "me" is always their own account. After a
one-time setup, a "Check now" button lists their new Premier and Competitive matches from Valve,
and one click per match downloads the demo and queues it for parsing. No game client, no file
browsing, no player picking.

Background the design relies on: Steam sign-in (OpenID) only proves who the user is. Finding
matches needs the Steam Web API plus a user-generated match-history authentication code and a
known share code. The demo download URL can only be obtained from the CS2 Game Coordinator (GC)
through a Steam client session. The user chose a headless Steam client signed in with **their own
Steam account** for that (see Decisions).

## Scope
In scope:
- Required Steam sign-in (OpenID 2.0) with a sign-in wall in front of the whole app.
- Sign-out.
- One-time fetch setup: match-history auth code, most recent share code, and connecting the user's
  own Steam account to the headless GC client.
- "Check now": discover new share codes, resolve match info and demo URLs through the GC, list them.
- Per-match "Download": download `.dem.bz2`, decompress, and hand it to `DemosService.add`.
- Binding the backend to `127.0.0.1` by default (follows from storing the user's Steam token).
- Manual `.dem` upload stays available after sign-in.
- Clearing the previous account's fetch data when a different account signs in (FR-27).
- Correct wording on the match page while using "View as" (FR-28).
- Keeping the backend alive when a demo crashes the parser (FR-29).

Out of scope:
- Automatic downloads, a "download all" button, startup checks, or background polling.
- Wingman and other non-Premier/Competitive modes.
- Backfilling matches older than the share code the user enters (the Valve API only walks forward).
- Multiple simultaneous users or per-browser sessions (the app stays single-user and local).
- Encrypting the token at rest (e.g. Windows DPAPI). Noted as a possible follow-up.
- FACEIT, ESEA, third-party sources.
- Changes to what the parser extracts, death analysis, insights, or the coach's prompts and digest.
  (*Where* parsing runs does change, see FR-29. Coach tab labels do change, see FR-28.)
- BUG-2 (upload progress stays at 0%) and BUG-3 (Queued/Parsing rows never show), accepted by the
  user for now. FR-29 may fix BUG-3 as a side effect, but that is not required.
- Extra saving or recovery of coach reviews and chat answers that can't be saved (BUG-5, see Edge
  cases).

## User-facing behavior
1. **Sign-in wall.** When no Steam identity is stored, every route (`/`, `/match/:id`, `/insights`,
   the new Valve page) shows a full-page "Sign in through Steam" screen instead of its content. The
   topbar nav is hidden. Nothing else is reachable.
2. **Sign in.** Clicking the button takes the browser to Steam's login page. After approval, Steam
   redirects back, the backend verifies the response, stores the identity, and the browser lands on
   the Library. The topbar shows "Playing as <name>" and a "Sign out" link. If the user cancels or
   verification fails, the wall is shown again with an error ("Steam sign-in failed, try again").
   The sign-in persists across backend restarts until the user signs out. Once signed in, the app
   works offline except for fetching.
3. **Library and manual upload.** Same as today: drag-and-drop or pick `.dem` files. Scores and W/L
   are shown from the signed-in account's perspective.
4. **Match page.** When the signed-in account is in the demo, the tabs show directly. The
   "Which player are you?" picker and the "Not you? Change player" link are gone in that case. When
   the account is **not** in the demo (e.g. a friend's uploaded demo), the page says "You're not in
   this match" and offers the player list as a temporary **"View as"** choice. The choice applies only
   to this page view, is never saved, and does not change who "me" is (A-3). While viewing as another
   player, the page names that player instead of saying "you" or "your" (FR-28).
5. **Valve matches page** (new lazy route, e.g. `/valve`, linked in the nav). Setup checklist, each
   item shown as done or missing:
   a. `STEAM_API_KEY` configured in `backend/.env` (read-only status, with instructions).
   b. Match-history auth code (`XXXX-XXXXX-XXXX`) and the most recent share code
      (`CSGO-xxxxx-xxxxx-xxxxx-xxxxx-xxxxx`), with a link to Steam's help page where they are
      generated. Saved via a form. Invalid values show an inline error.
   c. "Connect your Steam account for downloads". Before connecting, a warning box must be
      acknowledged with a checkbox. The warning text covers:
      - this signs your own Steam account into a background Steam session on this PC
      - during "Check now" it can interrupt CS2 if you are playing on this account
      - a login token for your account is saved unencrypted in the app's `data` folder, and
        anyone with access to that folder can use your account
      - you can revoke it at any time with Sign out, or on Steam via "Deauthorize all other devices"
      After acknowledging, the page shows a Steam login QR code. The user scans and approves it in
      the Steam mobile app. While it waits, the page shows "Waiting for approval in the Steam app…" and
      a Cancel button. If the code expires, it shows a "Show new code" button. There is no
      username/password option. The account must be the same one that is signed in, otherwise it is
      rejected.
6. **Check now.** Disabled until setup is complete. While it runs, the button shows "Checking…" and
   is disabled. It finds new share codes and resolves them through the GC in one short session. Then
   it lists each match with its played-at time, map and mode where known, and one of these statuses:
   - `available`, with a **Download** button
   - `downloading` (with %)
   - `added`, with a link to the match
   - `expired` (Valve no longer has the demo)
   - `skipped` (Wingman or other mode, or deleted by the user)
   - `failed`, with the error and a **Retry** button
   The page also shows "Last checked: <time>". If the last check was more than 7 days ago, it adds a
   hint: "Valve deletes replays after a few weeks. Check regularly."
   If CS2 is currently running on the account, the check stops and says "CS2 is running on your
   account. Close it and try again." It does not kick the game session (best effort, see R-1).
7. **Download.** Clicking Download fetches the demo over plain HTTP (no Steam session needed). The
   match moves to `added` when the demo is in the library and queued for parsing. Fetched demos show a
   "Valve" badge in the Library.
8. **Sign out.** Clears the Steam identity, the stored Steam token and the fetch credentials, then
   shows the sign-in wall. Demos, parses, coach reports and the fetched Valve match list are kept
   (A-4). Signing in again with the same account shows the same match list. If it fails, the user stays
   signed in and the page shows "Sign-out failed, try again" (FR-7).
9. **Switching accounts without signing out.** If a different Steam account signs in, it starts with
   an empty Valve setup and match list, as if the previous account had signed out first. Signing in
   again with the same account changes nothing in the setup or list (FR-27).
10. **Unreadable demo.** The Library shows "Parse failed" with a reason. The rest of the app keeps
    working, during the parse and after a restart (FR-29).

## Functional requirements
**Sign-in and wall**

FR-1 `GET /api/auth/steam/login` creates a single-use random `state` nonce, valid for 10 minutes
and kept in memory. It redirects (302) to `https://steamcommunity.com/openid/login` with OpenID 2.0
`checkid_setup`. `return_to` is `<APP_ORIGIN>/api/auth/steam/return?state=<nonce>` and `realm` is
`<APP_ORIGIN>`. `APP_ORIGIN` defaults to `http://localhost:4310` and can be overridden by env.

FR-2 `GET /api/auth/steam/return` accepts the assertion only if all of these hold:
- the `state` nonce is known and unused (it is consumed on use)
- the `check_authentication` POST back to Steam answers `is_valid:true`
- `claimed_id` matches `^https://steamcommunity.com/openid/id/\d{17}$`
Then it stores the SteamID64 and redirects to `/`. Otherwise it redirects to `/?signin=failed` and
changes nothing.

FR-3 The Steam identity (`steamId`, `name`, `signedInAt`) is stored in `data/steam.json`.
`settings.json` `steamId`/`name` are set to the same values via `SettingsService.set`, so existing
fallbacks in `demos.controller.ts` and `coach.controller.ts` keep working unchanged. The display
name follows A-2.

FR-4 A global backend guard returns 401 `{ message: 'Sign in with Steam first' }` for every `/api`
route except `/api/auth/*` and `GET /api/auth/status` while no Steam identity is stored. The
signed-in state is global to the local install, not per browser (A-5).

FR-5 `GET /api/auth/status` returns `{ signedIn, steamId, name }`. The frontend checks it on start.
A route guard (or a wall in `app.ts`) blocks all routes while `signedIn` is false. Any 401 from the
API flips the frontend back to the wall. State lives in signals.

FR-6 `PUT /api/settings` no longer lets the frontend change `steamId`/`name` to a different account.
It ignores them or responds 400. "Me" changes only through sign-in and sign-out.

FR-7 `POST /api/auth/steam/logout` deletes the identity, the GC refresh token, the auth code, the
latest share code and the last error from `data/steam.json`. It clears `settings.json`
`steamId`/`name`, logs off any open GC session, and keeps `index.json`, demos, parses and reports.
It keeps the fetched match list and `lastCheckAt` (A-4, A-11). It stops any running check and
download, and deletes their temp files. (List kept: revised 2026-12-22, from BUG-15.)
If sign-out fails, for example because the saved state can't be written, the user stays signed in and
the page shows "Sign-out failed, try again". The message goes away once a retry succeeds, and it does
not come back at the next sign-in. (Added 2026-12-21, from BUG-4.)

**Match page and existing flows**

FR-8 `pages/match.ts`: the saved "pick me" flow (`pickMe`, `forgetMe`, "Not you? Change player") is
removed. If the signed-in account is in the match, the tabs render for it. If not, the page shows
"You're not in this match" and a player list. Choosing one sets a component-local "view as"
signal, which is passed as the existing `steamId` input to `app-deaths-tab` and `app-coach-tab`.
It is never written to settings.

FR-9 `pages/insights.ts` uses the signed-in account. Its "pick your player" empty state is replaced by
the normal empty state ("No parsed demos with you in them yet").

FR-10 Manual upload (`POST /api/demos`, `pages/library.ts` drop zone) works unchanged once signed in.

**Fetch setup**

FR-11 Matching is enabled only when `STEAM_API_KEY` is set in `backend/.env`. Sign-in does not need
the key.

FR-12 `PUT /api/valve/config` takes the auth code and the latest share code. It validates their
format by regex, then validates them against Steam with one `GetNextMatchSharingCode` call. A
rejection returns 400 with a readable message. On success, the submitted share code is stored as the
first known match.

FR-13 Connecting the GC account uses Steam QR login only, approved in the Steam mobile app (e.g.
through a `steam-session` QR login session). There is no username/password or typed Steam Guard
code flow.
- Starting the flow requires `acknowledgedRisks: true`, or it gets a 400.
- The backend returns the QR challenge URL, which the frontend renders as a QR code. The frontend
  polls a status endpoint until the result is approved, expired, cancelled or failed.
- An expired challenge can be renewed. Cancel aborts the pending login session.
- Only one QR login can be pending at a time, and it times out after 5 minutes at most.
- Only the resulting refresh token is persisted, in `data/steam.json`.
- If the session's SteamID differs from the signed-in SteamID, the token is discarded and the
  request returns 400 "This is not the account you signed in with".
- The GC client logs off right after the token is obtained.

**Check and download**

FR-14 `POST /api/valve/check` (user-initiated only; there is no startup check, timer or polling):
1. Walks `ICSGOPlayers_730/GetNextMatchSharingCode/v1` from the newest known share code until Steam
   reports no newer match, storing each new code.
2. Opens **one** headless Steam session with the refresh token, requests full game info from the
   GC for every unresolved match, stores demo URL, played-at time, map and mode where available,
   then logs off. The session is never kept open after the check ends, on success or error.
3. Marks each match `available`, `expired` (no URL), or `skipped` (mode known and not Premier or
   Competitive).
Only one check runs at a time. A second request during a check returns the current status (409 or
the status payload, the architect's call).

FR-15 Before launching CS2 in the headless session, the client checks whether the account is
already playing on another session (e.g. `steam-user` `playingState.blocked`). If it is, the check
aborts with "CS2 is running on your account. Close it and try again." and does not force the game
session. Matches already found in step 1 are kept, unresolved.

FR-16 An expired or revoked refresh token makes the check fail with "Reconnect your Steam account".
Setup item (c) returns to "missing". A rejected auth code fails with "Re-enter your match-history
code" and item (b) returns to "missing".

FR-17 `POST /api/valve/matches/:shareCode/download` works only for `available` or `failed` matches.
It downloads the stored URL over HTTP into `data/tmp/`, decompresses bz2 to `.dem`, calls
`DemosService.add(tmpPath, 'match730_<matchId>.dem')`, records the demo id, and sets `added`.
Downloads run one at a time; further clicks queue. Progress is exposed through `GET /api/valve/status`.

FR-18 A 404 from the replay server sets `expired`. Other network or decompression errors set
`failed` with the message. There are no automatic retries; the Retry button calls the same download
endpoint. Temp files are removed on success, failure and logout.

FR-19 On backend startup, any match left in `downloading` goes back to `available` (or `failed`
with "Interrupted"), and leftover temp files are deleted. Nothing is downloaded automatically.

FR-20 Deleting a fetched demo (`DemosService.remove`) marks its match `skipped`, so it is not listed
as available again.

FR-21 Because `DemosService.add` dedups by SHA-1, a match that was already uploaded manually is not
duplicated. It is marked `added` and linked to the existing demo id.

FR-22 `GET /api/valve/status` returns the setup checklist as booleans, the last check time, the
check-in-progress flag, the current download and its progress, the last error, and all known matches
with their status and metadata. The auth code may appear only masked (e.g. `XXXX-*****-**XY`).

**Secrets and network exposure**

FR-23 No API response, log line or error message contains the refresh token, unmasked auth code or
`STEAM_API_KEY`. The QR challenge URL is returned only to the frontend that started the flow and is
never logged. Debug output of the Steam client library is disabled.

FR-24 (confirmed by user) `backend/src/main.ts` listens on `process.env.HOST ?? '127.0.0.1'` instead of all interfaces.
If `HOST` is set to anything other than a loopback address, startup logs a warning that the Steam
token is then reachable from the network.

FR-25 All persistent fetch state lives in `data/steam.json`, written with `writeJson`. No other new
files are created under `data/` besides transient files in `data/tmp/`.

**Types and Library**

FR-26 `DemoMeta` gains optional fields `source: 'upload' | 'valve'`, `shareCode` and `playedAt` (ISO).
Missing `source` means `'upload'`. `DemosService.list()` sorts by `playedAt ?? uploadedAt`, newest
first. The Library shows a "Valve" badge for `source === 'valve'`.

**Added after M1 (user decisions, 2026-12-21)**

FR-27 Account switch while signed in. When FR-2 accepts an assertion and an identity is already stored:
- **Different SteamID:** everything FR-7 removes from `data/steam.json`, plus the match list and
  `lastCheckAt` that FR-7 keeps, is cleared before the new identity is stored: the Steam token, auth code, latest share code, match list, `lastCheckAt` and
  last error. Any running check, download or pending QR login is stopped and its temp files are
  deleted. Late results from that work are never stored under the new account. `index.json`, demos,
  parses and reports are kept.
- **Same SteamID:** the token, auth code, latest share code, match list and `lastCheckAt` are kept,
  and running work continues. Only `name` and `signedInAt` are refreshed.
- **Rejected or cancelled sign-in:** nothing changes, as in FR-2.

FR-28 "View as" wording. While the match page shows another player, no app-written text on it
calls that player "you", "your", "me" or "my". It uses the player's name or neutral wording. When
the signed-in account is the subject, all wording stays exactly as it is today. Affected strings
("Bob" is the viewed player; the replacements are examples, the rule above is what counts):

| Where | Today | While viewing as Bob |
|---|---|---|
| `pages/match.ts`, rounds legend | "Green = your team won · ✕ = you died that round" | "Green = Bob's team won · ✕ = Bob died that round" |
| `pages/match.ts`, scoreboard | "Your team" ("Enemy team" can stay) | "Bob's team" |
| `components/coach-tab.ts`, intro | "from your point of view (every round, your deaths…)" | "from Bob's point of view (every round, Bob's deaths…)" |
| `components/coach-tab.ts`, progress | "Watching your match…" | "Watching the match…" |
| `components/coach-tab.ts`, `suggestions` | "Which of my deaths…", "How should I play my T side…", "Was my utility…", "Where was my positioning…" | Same questions about Bob. The button text is also the message sent to the coach |
| `components/deaths-tab.ts`, empty state | "You didn't die once this match." | "Bob didn't die once this match." |
| `components/snapshot.ts`, canvas label | "YOU" | Player name, shortened like the killer's |
| `TAG_HELP` in `frontend/src/app/types.ts`, tooltips in the Deaths tab | `untraded`, `flashed`, `team_flashed`, `moving`, `eco_loss` say "you"/"your" | Neutral or named wording. Insights keeps today's text |

The "My deaths" tab already changes to "Deaths". "You're not in this match" stays, because it is
about the signed-in user. Text written by Claude is not covered (A-9).

FR-29 Parser crash isolation (BUG-1). No demo file, however malformed, can end the backend process
or stop it from starting. This applies to uploads, Valve downloads, startup re-queues and re-parses
after a `MATCH_DATA_VERSION` change.
- Each demo is parsed in a separate child process. The design belongs to feature-architect. A worker
  thread is not enough: BUG-1 shows that the native abort still kills the main process.
- If the child crashes, is killed, exits without a valid result, or exceeds the time limit (A-10),
  the demo gets status `error` with a readable `error` text, and the next queued demo is parsed.
- Parses still run one at a time. Other API requests are answered while a parse runs.
- A demo left `parsing` by a crash or shutdown is re-queued on startup as today. If it crashes the
  parser again it ends as `error`, which is not re-queued on later starts. Uploading the same file
  again still retries it.
- A partial or failed result never becomes `ready` and leaves no temp files.
- Deleting a demo while it is being parsed discards the result. The demo does not reappear, and no
  parsed file is left behind.
- Stopping the backend leaves no parser process running.
- Demos that parse today give the same `MatchData`, so `MATCH_DATA_VERSION` is not bumped.
- This must be done before Valve downloads (FR-17), which use the same path.

## Technical analysis
- **Affected areas**
  - `backend/src/main.ts`: listen host (FR-24); `.env` gains `STEAM_API_KEY`, optional `APP_ORIGIN`
    and `HOST`.
  - `backend/src/app.module.ts`: new auth and valve controllers/services (e.g. `backend/src/steam/`)
    plus the global guard (FR-4).
  - `backend/src/settings/settings.service.ts`: `SettingsController.put` restricted (FR-6);
    `SettingsService.set` called on sign-in and sign-out.
  - `backend/src/demos/demos.service.ts`: `DemoMeta` fields, `list()` sort, `add()` as the entry
    point, `remove()` notifies the fetcher (FR-20).
  - `backend/src/demos/demos.controller.ts`, `backend/src/coach/coach.controller.ts`: no logic
    change. The `settings.steamId` fallback now always equals the signed-in account, so "Pick your
    player first" becomes unreachable behind the guard.
  - `frontend/src/app/app.ts`: wall, topbar sign-in state, nav link. `app.routes.ts`: new lazy
    route and guard. `api.service.ts`: auth and valve methods, 401 handling. `pages/match.ts`:
    picker becomes a non-persisted "view as" (FR-8). `pages/insights.ts`: empty state (FR-9).
    `pages/library.ts`: badge, and refreshing while a download is active (today `busy()` only
    covers parse states).
  - FR-27: `AuthService.handleReturn` in `backend/src/steam/auth.service.ts` replaces only
    `identity` today, so the other fields survive a switch. `SteamStore.clear` already covers the
    stored fields.
  - FR-28: `pages/match.ts`, `components/coach-tab.ts`, `components/deaths-tab.ts`,
    `components/snapshot.ts`, and `TAG_HELP` in `types.ts` (also used by `pages/insights.ts`). The
    tabs receive only `steamId` today, so they need the viewed player's name.
  - FR-29: `DemosService.parse`, `enqueue` and `remove` in `demos.service.ts`, the only caller of
    `parseDemo`. Parsing blocks the server today, so deleting mid-parse is a new case.
- **UI tests**: the user's Playwright tests in `frontend/e2e/` (faked API, `npm run e2e`) are part of
  the project from now on. UI requirements get coverage there where a faked API is enough.
- **External flow**
  1. `GetNextMatchSharingCode` (Web API key + auth code + known share code) finds new share codes.
  2. Each share code decodes locally (base-57) to `matchId`, `outcomeId` and `token`.
  3. A headless Steam client (e.g. `steam-user` plus a CS2 GC wrapper), signed in with the user's
     refresh token, sends the GC full-game-info request, which returns the replay URL and metadata.
  4. Download `http://replayNNN.valve.net/730/<matchId>_<id>.dem.bz2` and decompress it with a bzip2
     library (Node `zlib` has no bzip2).
- **Data model changes**: `DemoMeta` optional fields; new `AuthStatus` and `ValveStatus` types.
  Backend `DemoMeta`/`Settings` live in `demos.service.ts`/`settings.service.ts`; their copies are
  in `frontend/src/app/types.ts`, so update both together. **`MatchData` is unchanged, so no
  `MATCH_DATA_VERSION` bump.**
- **API changes**:
  - New: `GET /api/auth/status`, `GET /api/auth/steam/login`, `GET /api/auth/steam/return`,
    `POST /api/auth/steam/logout`, `GET /api/valve/status`, `PUT /api/valve/config`, the
    GC-account connect endpoint(s) (FR-13), `POST /api/valve/check`,
    `POST /api/valve/matches/:shareCode/download`.
  - Changed: every other route returns 401 when signed out; `PUT /api/settings` is restricted;
    `GET /api/demos` returns the new optional fields.
- **Frontend changes**: wall, Valve matches page, match page "view as", Library badge and refresh.
  Signals only (zoneless).
- **Coach/digest impact**: none on prompts, digest or token cost. Only coach tab labels and the
  suggested questions change (FR-28).
- **New dependencies**: Steam client and GC library, Steam QR-login session library (e.g.
  `steam-session`), a frontend QR-code renderer, bzip2 decompression, possibly an OpenID helper
  (can be hand-written with `fetch`).

## Edge cases
- Existing install with a manually picked `settings.steamId`: after upgrade the wall appears. If the
  user then signs in with a different account, that account becomes "me" and the old pick is
  overwritten.
- Signing in with a different account after sign-out: the library stays shared, and the new account
  sees its own perspective (W/L, deaths). Demos it isn't in use "View as".
- Signing in with a different account **without** signing out: same result, see FR-27. Switching back
  later means setting up match fetching again.
- A Valve demo that crashes the parser: its match stays `added` and the Library shows "Parse failed".
- Steam OpenID unreachable or no internet on first start: the app can't be used until sign-in
  succeeds. After that it works offline.
- CS2 running on the account during Check now: abort without kicking (FR-15). If detection fails,
  the game session may be interrupted (accepted risk R-1).
- Refresh token expired, revoked, or "Deauthorize all devices" used on Steam: FR-16. Reconnecting
  means scanning a new QR code.
- User without the Steam mobile app: sign-in, upload and analysis work, but setup item (c) stays
  "missing" and Check now stays disabled. The page says the Steam mobile app is required to fetch
  matches.
- QR code not approved in time, denied in the app, or the user leaves the page: the pending login
  is cancelled or times out (FR-13), and nothing is stored.
- The user regenerates the auth code on Steam: FR-16.
- Many new matches at once: listed after one check. The user downloads them one by one (downloads
  queue). Each is roughly 150 to 400 MB on disk.
- A long gap between checks: older matches may already be `expired` when listed (R-3).
- Mode unknown from the GC: the match is listed as `available` with "mode unknown". No filtering
  after parse (A-6).
- Logout during a check or download: both are aborted and cleaned up (FR-7). Matches left `queued` or
  `downloading` are kept in the list and handled as in FR-19 (A-11).
- Sign-out, then a **different** account signs in: the kept match list is cleared, as in FR-27
  (A-11). Sign-out, then the same account signs in: the list is shown as it was.
- Two tabs press Check now: one check (FR-14).
- A demo already uploaded by hand: deduped (FR-21).
- A coach review or chat answer can't be saved, for example because its file stays locked: the user
  sees an error. The answer is not stored, a chat answer also disappears from the page, and getting
  it again means asking (and paying) again. This is accepted behavior, not a bug. Ending without an
  error would still be a bug (BUG-5).

## Risks and unknowns
- **R-1 (accepted by user): the user's own account runs in a headless session.** During Check now
  it can disconnect or interrupt their CS2 session if they are playing on the same account. Detection
  (FR-15) is best effort. Mitigation: the session exists only during a user-initiated check and only
  after the user acknowledges the warning.
- **R-2 (accepted by user): the main account's refresh token is stored unencrypted** in
  `data/steam.json`. Anyone with the file can act as the account until the token is revoked.
  Mitigations: FR-23 (never exposed or logged), FR-24 (loopback-only by default, confirmed by the user; this also changes
  existing behavior: the API is no longer reachable from the LAN), FR-7 (sign-out deletes it), and
  the UI warning. Encryption at rest is out of scope.
- **R-3: replay retention plus manual-only checking.** Valve deletes replays after a limited time
  (about 30 days is often cited, possibly less). With no polling, matches are lost if the user
  doesn't check. Mitigation: the "last checked" hint.
- **R-4: unofficial GC access.** The GC is accessed through unofficial libraries. It can break when
  Valve changes protobufs, has terms-of-service gray areas, and carries a small risk to the
  (main) account.
- **R-5: mode and metadata availability.** It is unverified whether the share-code chain includes
  Wingman, and which fields (map, mode, time) the GC full-game-info returns in CS2.
- **R-6: OpenID `return_to` origin** must match the browser origin (`:4310` through the dev proxy).
  Other setups need `APP_ORIGIN`.
- **R-7: the wall is a local gate, not real security.** Signed-in state is global. Anyone who can
  reach the loopback port has full access, which is why FR-24 matters.
- Note for the architect: once a GC session exists, the GC's recent-games request might find matches
  without the auth code and share code. The user chose the Web API approach. Evaluate this only as a
  fallback, not as a replacement.

## Assumptions
A-1 `STEAM_API_KEY` goes in `backend/.env`, like `ANTHROPIC_API_KEY`. The auth code and share code are
entered in the UI and stored in `data/steam.json`. The key is needed only for fetching, not for sign-in.
(Unchanged; it did not depend on sign-in being optional.)

A-2 The display name comes from `ISteamUser/GetPlayerSummaries` when `STEAM_API_KEY` is set.
Otherwise it uses the public profile XML (`steamcommunity.com/profiles/<id>?xml=1`), then the name
in the newest parsed demo containing the account, then the SteamID. (Revised: with sign-in required,
a name is needed right after sign-in, before any demo exists.)

A-3 "Me" is always the signed-in account. Manual "Change player" is removed. For demos the account
isn't in, a non-persisted "view as" choice remains, using the existing `steamId` query parameters.
(Revised from "Change player keeps overwriting `settings.steamId`", which conflicted with required
sign-in. Default chosen because it keeps friends' demos usable without letting the stored identity
drift from the signed-in account.)

A-4 Sign-out deletes the identity, the GC refresh token, the fetch credentials (auth code and latest
share code), `settings.steamId`/`name` and the GC session state (any open session is logged off and a
pending QR login is cancelled), and shows the wall. Demos, parses, reports and the fetched Valve match
list are kept. (Revised: it used to keep `settings.steamId`, but with a wall there is nothing to use
it for, and a stale "me" could leak into the next account. Revised 2026-12-22, from BUG-15: the
match list is kept, by user decision.)

A-5 Signed-in state is global to the install (stored in `data/steam.json`). There are no per-browser
cookies or sessions. (New. The default was chosen because the app is single-user and local, and
sessions would add complexity without real protection, see R-7.)

A-6 The mode filter (Premier and Competitive only) applies when the GC reports the mode. Matches with an
unknown mode are listed and can be downloaded. Nothing is deleted after parsing. (New. The default
was chosen because guessing the mode from a parsed demo is unreliable and deleting data
automatically is surprising.)

A-7 Fetched demos use the same parse queue, LRU cache and analysis as uploads. (Was A-5.)

A-8 FR-28 also covers the Deaths tab (empty state, tooltips, "YOU" label). The user was asked about the
Overview and AI coach tabs only. (Default chosen because the same wrong wording appears there, and
fixing two of three tabs would be inconsistent.)

A-9 Claude's own review and chat text may still address the viewed player as "you", because the
prompts and digest are written that way. (Default chosen because the decision was about the app's
labels, and changing the prompts would affect reviews for "me" too.)

A-10 The parse time limit is 5 minutes per demo. (Default chosen so that a hanging parse can't block the
queue forever. The architect may change it after measuring a large real demo, but a limit must exist.)

A-11 Details of the kept match list after sign-out (A-4, FR-7), not asked of the user:
- `lastCheckAt` is kept with the list, so the "last checked" hint stays true. The last error is
  deleted, because it usually refers to the deleted token or codes.
- Matches left `queued` or `downloading` by the stopped download go back to `available`, as FR-19 does
  at startup. Their stored demo URL is kept, so a kept `available` match can be downloaded after the
  same account signs in again, without re-entering the codes (FR-17 needs no GC session).
- The kept list belongs to the account that fetched it. If a different account is the next to sign in,
  the list and `lastCheckAt` are cleared before its identity is stored, as in FR-27 "Different
  SteamID". The previous owner's SteamID must therefore survive sign-out in some form (design choice).
(Defaults chosen because they follow FR-19 and FR-27 and the user's wish to find the same list after
signing in again. Added 2026-12-22, from BUG-15.)

## Open questions
None.

## Decisions
- Q-1 → (a) Headless Steam client. The Web API share-code chain finds new matches, and a headless Steam
  client asks the CS2 Game Coordinator for the demo URL.
- Q-2 → (b) **The user's own Steam account** (against the recommendation of a dedicated account).
  The consequences are accepted as R-1 and R-2. Resulting requirements: FR-13, FR-15, FR-23, FR-24,
  the UI warning with acknowledgement, and a session that exists only during Check now (FR-14).
- Q-3 → (b) **Steam sign-in is required**, with a wall before the Library (against the recommendation of
  optional). Manual uploads stay available after sign-in (FR-10). "Change player" is replaced by a
  non-persisted "view as" (FR-8, A-3). `settings.steamId` follows the signed-in account (FR-3, FR-6,
  FR-7). A-2, A-3 and A-4 were revised; A-5 and A-6 are new.
- Q-4 → (b) Manual: Check now lists matches and each one downloads on click. No auto-download, no
  toggle.
- Q-5 → (a) Premier and Competitive only.
- Q-6 → (b) Checks happen only on "Check now". No startup check, no polling.
- Q-7 → (a) The GC account is connected **only** by a QR code approved in the Steam mobile app. There is
  no username/password flow (FR-13), so the app never handles the account password. Users without the
  Steam mobile app can sign in and upload, but cannot fetch matches.
- FR-24 confirmed: the backend listens on `127.0.0.1` by default, with a `HOST` override that logs a
  warning.
- 2026-12-21, account switch → signing in as a different account without signing out clears the previous
  account's fetch data (FR-27).
- 2026-12-21, "View as" wording → fix it (FR-28).
- 2026-12-21, BUG-1 → parse each demo in a separate child process (FR-29).
- 2026-12-21, BUG-2 and BUG-3 → accepted for now, out of scope.
- 2026-12-21, Playwright tests in `frontend/e2e/` → the user's own, to be used from now on.
- 2026-12-21, failed sign-out (BUG-4) → the user stays signed in and sees "Sign-out failed, try again"
  (FR-7).
- 2026-12-21, unsaved coach answers (BUG-5) → accepted: the user sees an error, and losing a chat
  answer is fine. No extra saving or recovery is built. Do not report it as a bug again.
- 2026-12-22, sign-out and the fetched match list (BUG-15) → sign-out keeps the match list. Signing in
  again with the same account shows it. Changed: behavior 8, FR-7, FR-27 (wording only), A-4, new
  A-11, edge cases, acceptance criteria. Reason: the spec did not say, the code cleared the list, and
  the user expected it to stay.

## Acceptance criteria
- [ ] With no Steam identity stored, every page shows the sign-in wall, and every `/api` route except
      `/api/auth/*` returns 401.
- [ ] Signing in through Steam stores the SteamID64, shows "Playing as <name>", and survives a backend
      restart.
- [ ] A forged `claimed_id`, a reused or missing `state`, or `is_valid:false` is rejected and changes
      nothing.
- [ ] After sign-in, manual `.dem` upload works as before.
- [ ] In a demo containing the signed-in account, no player picker is shown. In a demo without it,
      "View as" works and does not change `settings.json`.
- [ ] `PUT /api/settings` cannot switch "me" to another SteamID.
- [ ] Connecting the GC account is impossible without ticking the risk acknowledgement. Connecting a
      different account than the signed-in one is rejected.
- [ ] Check now lists new Premier and Competitive matches with a Download button and opens no Steam
      session outside the check. No check or download ever starts without a user click.
- [ ] With CS2 running on the account, Check now aborts with the "CS2 is running" message.
- [ ] Clicking Download adds the demo to the Library with a "Valve" badge and parses it. A demo
      already uploaded by hand is not duplicated.
- [ ] A 404 replay shows `expired`. A deleted fetched demo shows `skipped` and is not offered again.
- [ ] No API response and no backend log line contains the refresh token, unmasked auth code or API
      key, including during the connect, check, download and error flows.
- [ ] Connecting the account works by scanning and approving a QR code in the Steam mobile app. No
      password field exists anywhere. An expired QR code can be renewed, and Cancel stops the
      pending login.
- [ ] The backend is not reachable at the machine's LAN IP by default, and is reachable on
      `localhost:3100`.
- [ ] Sign-out removes the identity, token, auth code, latest share code and last error from
      `data/steam.json`, shows the wall, and keeps all demos, reports, the match list and `lastCheckAt`.
- [ ] A-4/A-11: with matches stored for account A (one `available`, one `skipped`, one `downloading`),
      sign out and sign in again as A: `GET /api/valve/status` lists the same matches with the same
      statuses, except `downloading`, which is now `available`. The `available` match downloads without
      re-entering the codes. Sign out and sign in as B instead: B's match list is empty.
- [ ] FR-7: when `POST /api/auth/steam/logout` fails (e.g. a 500 because `data/steam.json` is locked),
      the topbar still shows "Playing as <name>" and the page shows "Sign-out failed, try again".
      Clicking "Sign out" again with a successful answer shows the wall without the message, and the
      message is still gone after the next sign-in.
- [ ] FR-27: with a token, auth code, latest share code, matches and `lastCheckAt` stored for account A,
      signing in as B leaves only B's identity in `data/steam.json`. Demos and reports are unchanged.
- [ ] FR-27: the same setup, signing in again as A, keeps all of those values. A rejected sign-in
      changes nothing.
- [ ] FR-27: switching to B during A's check or download stops it. No match or token of A appears
      afterwards, and `data/tmp/` has no leftover file.
- [ ] FR-28: viewing as Bob, the Overview, Deaths (with and without deaths, including tooltips and the
      snapshot label) and AI coach tabs contain no "you", "your", "me" or "my" that refers to Bob.
- [ ] FR-28: in a match with the signed-in account, all of those texts are the same as before.
- [ ] FR-29: uploading files of 0 and 10 bytes, 4 KB of text, and the 1,331-byte crash file from BUG-1
      gives status `error` each time. The backend keeps the same process ID and still answers
      `GET /api/demos`.
- [ ] FR-29: a valid demo queued behind the crash file still becomes `ready`.
- [ ] FR-29: the backend starts with the crash file stored as `parsing` in `index.json`, and the demo
      ends as `error`. A second restart does not parse it again.
- [ ] FR-29: a parse that exceeds the time limit ends as `error`, and the next demo is parsed.
- [ ] FR-29: during a parse, `GET /api/demos` answers within 1 second. Deleting the demo being parsed
      leaves no entry and no parsed file.
- [ ] FR-29: a real demo gives the same `MatchData` as before the change, and stopping the backend
      mid-parse leaves no parser process.
- [ ] `npm run build` passes in `backend/` and `frontend/`, `npm test` passes in `backend/`, and
      `npm run e2e` passes in `frontend/`.
