# CS2 Coach

Review your CS2 demos without starting the game:

- **My deaths**: every death tagged with why it likely happened (untraded, isolated, crossfired, flashed by enemy or by your own team, opening, early/late, moving, unused utility, lost to a cheaper buy), shown with a top-down freeze frame of everyone's position.
- **AI coach**: Claude reads the match from your point of view and writes a game-sense review that cites round numbers. You can ask follow-up questions.
- **Insights**: your death patterns across every demo you've added.

Everything runs locally. Only the text summary of a match is sent to Claude, and only when you click "Generate review".

## Run

```powershell
npm install       # first time only
npm run setup     # first time only: installs backend and frontend
npm run dev       # backend on http://localhost:3100, frontend on http://localhost:4310
```

`npm run dev` runs both servers in one terminal and reloads them when the code changes. Ctrl+C stops both. Restart it after changing `backend/.env`. To run one server on its own, use `npm run dev` in `backend/` or `npm start` in `frontend/`.

Open http://localhost:4310 and sign in through Steam (see below). Then drag in `.dem` files, or fetch your matches from Valve. Downloading demos by hand from CS2 (Watch → Your Matches → Download, saved in `...\Counter-Strike Global Offensive\game\csgo\replays`) is now optional.

The backend binds to `127.0.0.1` only, so other devices on your network can't reach it. Requests with an unexpected `Host` or `Origin` header get 403.

### Steam sign-in
The app opens on a "Sign in through Steam" card. Click it and approve on Steam. You are then "Playing as <name>" and your deaths are shown for your account in every demo you are in. If you open a demo you're not in, you can pick a player for that view only. The choice is not saved.

### Valve matches (optional)
The **Valve matches** page fetches your Premier and Competitive matches and downloads their replays. It needs three steps, shown as a checklist on the page:
1. `STEAM_API_KEY` in `backend/.env`. Create one at https://steamcommunity.com/dev/apikey, then restart the backend.
2. Your match history authentication code and your latest share code. The page has a help link that says where to find them.
3. A Steam login for the GC connection: tick the warning checkbox, click Connect, and approve the QR code in the Steam mobile app.

Warnings: this uses an unofficial route to Valve's servers, so Valve could change or block it (R-1). The stored Steam login lets this app act as your account on Valve's game servers, so keep `data/steam.json` private (R-2). The login expires after a while, and then the page asks for a new QR code. If CS2 is running on your account, a check is refused and CS2 is not kicked: close the game and try again.

Switching to a different Steam account clears the Valve setup (steps 2 and 3).

### AI coach setup
Create `backend/.env`:
```
ANTHROPIC_API_KEY=sk-ant-...
STEAM_API_KEY=...                  # for Valve matches and player names
APP_ORIGIN=http://localhost:4310   # optional: the address the browser uses
HOST=127.0.0.1                     # optional: bind address, keep the default
```
Then restart the backend. The coach uses `claude-opus-5-5`. A review costs a few cents, and follow-up questions reuse the cached match summary.

No API key? In the AI coach tab, click **Copy prompt for Claude.ai** and paste it into a new chat at claude.ai. It contains the same instructions and match summary the app would send (`GET /api/demos/:id/coach/prompt`).

## Layout
- `backend/src/parser/parse-demo.ts` parses a `.dem` (via `@laihoe/demoparser2`) into `MatchData`, cached in `data/parsed/`.
- `backend/src/parser/parse-runner.ts` runs each parse in its own child process (`parse-child.ts`, one per demo). A parse that takes longer than `PARSE_TIMEOUT_MS` (5 minutes) is stopped and the demo ends as `error`.
- `backend/src/analysis/` holds the death tagging rules (`THRESHOLDS` in `death-analyzer.ts`) and the stats.
- `backend/src/coach/` builds the match summary for Claude (`digest.ts`) and handles the review and chat streaming.
- `backend/src/steam/` holds Steam sign-in, the request guard and the Valve match fetch.
- `frontend/` is the Angular app (Library, Match: Overview / My deaths / AI coach, Insights, Valve matches).
- `data/` holds uploaded demos, the parse cache, reports, settings and `steam.json` (Steam sign-in and Valve login). It is gitignored.

## Tests
- `cd backend && npm test` runs all backend tests (`test/*.test.ts`). Each test file imports `test/helpers/temp-data-dir` first, so `DATA_DIR` points to a temp folder and your real `data/` is never touched.
- `cd frontend && npm run e2e` runs the Playwright UI tests. They fake every `/api` call in the browser, so no backend runs. `npm run e2e:typecheck` typechecks them.
