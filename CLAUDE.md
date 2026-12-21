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
- `npm test` runs the analyzer tests with Node's built-in runner (`node:test`, not Jest).
- To run one test: `node --test --test-name-pattern="crossfire" -r ts-node/register/transpile-only test/analyzer.test.ts`
- `npm run build` runs a `tsc` typecheck/build. ts-node uses `--transpile-only`, so this is the only place type errors show up.

Frontend (Angular 22, run from `frontend/`):
- `npm start` starts `ng serve` on http://localhost:4310 and proxies `/api` to `:3100` via `proxy.conf.json`.
- `npm run build` runs a production build.
- `npm run e2e` runs the Playwright UI tests in `e2e/`. It starts its own dev server on port 4311 and uses the installed Chrome. One test: `npm run e2e -- -g "TS-42"`. `npm run e2e:typecheck` typechecks them.
- `angular.json` has no test target, so `npm test` won't work.
- Prettier config: `.prettierrc` (100 cols, single quotes).

Environment: the AI coach needs `ANTHROPIC_API_KEY` in `backend/.env`, loaded by `main.ts` through `process.loadEnvFile`. `DATA_DIR` and `PORT` can override the defaults.

## Architecture

**Data flow:** upload → `DemosService` → `parseDemo` → `MatchData` JSON cache → analysis computed on request → frontend.

- **Storage is plain files in `data/`** (gitignored, at the repo root, resolved from `backend/src/storage.ts`). There is no database. `index.json` maps demo id to `DemoMeta`. `demos/<id>.dem` holds the raw file, `parsed/<id>.json` the `MatchData`, `reports/<id>.md` and `reports/<id>.chat.json` the coach output, and `settings.json` the chosen player (`steamId`). Write files with `writeJson`, which writes to a temp file and renames it.
- **Demo id** = the first 16 hex characters of the file's SHA-1, so uploading the same file twice is deduplicated.
- **Parsing** (`backend/src/parser/parse-demo.ts`, using `@laihoe/demoparser2`) is synchronous and CPU-heavy. `DemosService` runs parses one at a time through a promise queue. On startup it re-queues any interrupted parses, plus any `ready` demo whose cached `version` differs from `MATCH_DATA_VERSION`. **If you change the `MatchData` shape or parser output, bump `MATCH_DATA_VERSION`** so existing caches get re-parsed. An in-memory LRU keeps the last 5 parsed matches.
- **Analysis is never persisted.** `analysis/death-analyzer.ts` (`analyzeDeaths`, plus every threshold in `THRESHOLDS` and `TAG_LABELS`) and `analysis/aggregate.ts` (`playerStats`, `summarizeDeaths`) run on every request from cached `MatchData`. Changing a heuristic takes effect without re-parsing.
- **Coach** (`backend/src/coach/`):
  - `digest.ts` turns a match into a text summary from one player's point of view. It is the only match data Claude sees, so the system prompt's rule to "only use facts from the match data" depends on it. If you add a new death tag, also update the tag-definitions line in the digest.
  - `coach.service.ts` streams from `claude-opus-5-5` through the beta Messages API, with adaptive thinking, an `effort` setting (high for the report, medium for chat) and server-side fallback. The digest is the cached (`cache_control`) system block.
  - Chat replays the original report request plus the full stored assistant content, thinking blocks included (`reportContent`), so later turns hit the prompt cache and keep the thinking blocks valid.
  - The responses are sent as SSE over POST (`data: {type: 'text'|'done'|'error'}`). The frontend reads them with `fetch` in `ApiService.stream()`, not `EventSource`.
- **"Me" resolution:** `deaths`, `insights` and the coach endpoints take an optional `steamId` and otherwise fall back to `settings.json`. They return 400 "Pick your player first" if neither is set.

**Shared types are duplicated by hand.** `backend/src/types.ts` is the source of truth, and `frontend/src/app/types.ts` is a manual copy. Update both together.

**Frontend conventions:** standalone components, each in its own folder with separate `x.component.ts`, `x.component.html` and `x.component.scss` files (never inline templates or styles). Naming is the classic Angular style: `XComponent`, `x.service.ts` with `XService`, `x.interceptor.ts`. `angular.json` sets `ng generate` to match. The app uses zoneless change detection (`provideZonelessChangeDetection`), so state must live in signals for the UI to update. Routes are lazy (`pages/library/`, `pages/match/`, `pages/insights/`), and shared components are in `components/`. `withComponentInputBinding` binds route params to component `input()`s. All HTTP calls go through `api.service.ts` (`ApiService`). Markdown from the coach is rendered with `marked`.

## Testing approach

`backend/test/analyzer.test.ts` builds small synthetic `MatchData` objects with the helpers `kill()`, `snap()` and `match()` and checks which tags result. To test a new heuristic, add a case built with those helpers. Tests don't need real demo files.

`frontend/e2e/` tests the UI with every `/api` call faked in the browser, so no backend runs and `data/` is never touched. Import `test` from `e2e/support/fixtures.ts`: it fails on console errors, unexpected HTTP errors and API calls with no fake answer. Sample data is in `e2e/support/data.ts`. Prefer these tests over driving Chrome by hand, which uses far more tokens.
