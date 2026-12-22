# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A local-only CS2 demo reviewer. A user drops `.dem` files into the app. The backend parses each one, tags every death of the chosen player with heuristic reasons, and can ask Claude for a coaching review. There are two separate npm projects (`backend/` and `frontend/`). The root package.json only holds scripts that run both; it is not an npm workspace.

## Commands

Both servers (run from the repo root):
- `npm run dev` starts the backend and frontend together with live reload, using `concurrently`. If either one exits, the other is stopped too.
- `npm run setup` installs the dependencies of both projects. The root needs its own `npm install` first.

Backend (NestJS, run from `backend/`):
- `npm run dev` starts the server with ts-node-dev on http://localhost:3100. All routes are under `/api`.
- `npm test` runs all backend tests (analyzer, coach, demos, steam, valve, storage) with Node's built-in runner (`node:test`, not Jest).
- To run one test: `node --test --test-name-pattern="crossfire" -r ts-node/register/transpile-only test/analyzer.test.ts`
- `npm run build` runs a `tsc` typecheck/build. ts-node uses `--transpile-only`, so this is the only place type errors show up.

Frontend (Angular 22, run from `frontend/`):
- `npm start` starts `ng serve` on http://localhost:4310 and proxies `/api` to `:3100` via `proxy.conf.json`.
- `npm run build` runs a production build.
- `npm run e2e` runs the Playwright UI tests in `e2e/`. It starts its own dev server on port 4311 and uses the installed Chrome. One test: `npm run e2e -- -g "TS-42"`. `npm run e2e:typecheck` typechecks them.
- `angular.json` has no test target, so `npm test` won't work.
- Prettier config: `.prettierrc` (100 cols, single quotes).

Environment: the AI coach needs `ANTHROPIC_API_KEY` in `backend/.env`, loaded by `main.ts` through `process.loadEnvFile`. `STEAM_API_KEY` is needed for Valve matches, `APP_ORIGIN` (default `http://localhost:4310`) is the browser origin the guard allows, and `HOST` (default `127.0.0.1`) is the bind address. `DATA_DIR` and `PORT` can override the defaults. **Read env vars at call time** (inside the function), never at module load, so tests and a changed `.env` behave.

## Architecture

**Data flow:** upload → `DemosService` → `parseDemo` → `MatchData` JSON cache → analysis computed on request → frontend.

- **Storage is plain files in `data/`** (gitignored, at the repo root, resolved from `backend/src/storage.ts`). There is no database. `index.json` maps demo id to `DemoMeta`. `demos/<id>.dem` holds the raw file, `parsed/<id>.json` the `MatchData`, `reports/<id>.md` and `reports/<id>.chat.json` the coach output, and `settings.json` the signed-in player (`steamId`, mirrors the account). `steam.json` holds the Steam identity, the Valve GC login and the match-fetch state (`backend/src/steam/steam-store.ts`). Write files with `writeJson`, which writes to a temp file and renames it. If the file is locked, `writeJson` retries for about 100 ms and then throws. `readJson` returns the default only for a missing file and otherwise throws `UnreadableFileError`, which must not be turned into a default (that would erase the user's data on the next write). `SteamStore.update()` replaces the state object, so don't keep a reference to the old one.
- **Steam** (`backend/src/steam/`): `auth.service.ts`/`openid.ts` do the Steam OpenID sign-in. `auth.guard.ts` is a global guard: it allows only a listed Host and Origin (127.0.0.1/localhost on `PORT`, plus `APP_ORIGIN`) and, apart from the auth routes, requires a signed-in account. `valve.service.ts` checks for new matches and downloads the replays, `qr-login.service.ts` does the QR approval, and `gc-session.ts` talks to the game coordinator. A switch to another account clears `steam.json` through `AuthService.clearAccount()`. Sign-out keeps the match list and `lastCheckAt` and records their owner in `listOwner` (`signedOut()` in `steam-store.ts`). The next sign-in by a different account clears them. `gc-session.ts` relies on internals of `steam-user` and `globaloffensive`, and `backend/package.json` overrides `protobufjs` for `steam-appticket`. Recheck both when one of these packages is upgraded.
- **Demo id** = the first 16 hex characters of the file's SHA-1, so uploading the same file twice is deduplicated.
- **Parsing** (`backend/src/parser/parse-demo.ts`, using `@laihoe/demoparser2`) is CPU-heavy, so each demo is parsed in its own child process: `parse-runner.ts` starts `parse-child.ts` and stops it after `PARSE_TIMEOUT_MS` (5 minutes). A crash or timeout marks that demo as failed and the backend keeps running. The runner uses `spawn`, not `fork`, because ts-node-dev replaces `fork` and an error in a forked child would stop the backend. `DemosService` runs parses one at a time through a promise queue. On startup it re-queues any interrupted parses, plus any `ready` demo whose cached `version` differs from `MATCH_DATA_VERSION`. **If you change the `MatchData` shape or parser output, bump `MATCH_DATA_VERSION`** so existing caches get re-parsed. An in-memory LRU keeps the last 5 parsed matches.
- **Analysis is never persisted.** `analysis/death-analyzer.ts` (`analyzeDeaths`, plus every threshold in `THRESHOLDS` and `TAG_LABELS`) and `analysis/aggregate.ts` (`playerStats`, `summarizeDeaths`) run on every request from cached `MatchData`. Changing a heuristic takes effect without re-parsing.
- **Coach** (`backend/src/coach/`):
  - `digest.ts` turns a match into a text summary from one player's point of view. It is the only match data Claude sees, so the system prompt's rule to "only use facts from the match data" depends on it. If you add a new death tag, also update the tag-definitions line in the digest.
  - `coach.service.ts` streams from `claude-haiku-5-5` through the beta Messages API, with adaptive thinking, an `effort` setting (medium for both the report and chat) and server-side fallback. The digest is the cached (`cache_control`) system block.
  - Chat replays the original report request plus the full stored assistant content, thinking blocks included (`reportContent`), so later turns hit the prompt cache and keep the thinking blocks valid.
  - The responses are sent as SSE over POST (`data: {type: 'text'|'done'|'error'}`). The frontend reads them with `fetch` in `ApiService.stream()`, not `EventSource`.
- **"Me" resolution:** `deaths`, `insights` and the coach endpoints take an optional `steamId` (a per-view override for a demo the user isn't in) and otherwise use the signed-in account, which `settings.json` mirrors. Without a sign-in the guard answers 401.
- **Frontend auth:** `ApiService.auth` (signal) and `me` (computed) hold the signed-in account, and `authInterceptor` handles 401 answers. Lazy routes: library, match, insights and `pages/valve/`.

**Shared types are duplicated by hand.** `backend/src/types.ts` is the source of truth, and `frontend/src/app/types.ts` is a manual copy. Update both together.

## Testing approach

`backend/test/analyzer.test.ts` builds small synthetic `MatchData` objects with the helpers `kill()`, `snap()` and `match()` and checks which tags result. To test a new heuristic, add a case built with those helpers. Tests don't need real demo files. The other files (`coach`, `demos`, `steam`, `valve`, `storage`) cover the rest of the backend. Any test that touches storage must use `test/helpers/temp-data-dir.ts` so `data/` is never touched.

`frontend/e2e/` tests the UI with every `/api` call faked in the browser, so no backend runs and `data/` is never touched. Import `test` from `e2e/support/fixtures.ts`: it fails on console errors, unexpected HTTP errors and API calls with no fake answer. `FakeApi` answers `GET /api/valve/status` by default, and a spec can replace it with `api.on`. Sample data is in `e2e/support/data.ts`. Prefer these tests over driving Chrome by hand, which uses far more tokens.

## Large files

- Don't read `docs/steam-login-match-fetch/plan.md` whole: it is about 42k tokens. Search it with Grep, or read only the line ranges you need.
