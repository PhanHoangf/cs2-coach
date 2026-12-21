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

Open http://localhost:4310 and drag in `.dem` files. To download your Premier or matchmaking demos, go to CS2 → Watch → Your Matches → Download. They are saved in `...\Counter-Strike Global Offensive\game\csgo\replays`.

### AI coach setup
Create `backend/.env`:
```
ANTHROPIC_API_KEY=sk-ant-...
```
Then restart the backend. The coach uses `claude-opus-5-5`. A review costs a few cents, and follow-up questions reuse the cached match summary.

No API key? In the AI coach tab, click **Copy prompt for Claude.ai** and paste it into a new chat at claude.ai. It contains the same instructions and match summary the app would send (`GET /api/demos/:id/coach/prompt`).

## Layout
- `backend/src/parser/parse-demo.ts` parses a `.dem` (via `@laihoe/demoparser2`) into `MatchData`, cached in `data/parsed/`.
- `backend/src/analysis/` holds the death tagging rules (`THRESHOLDS` in `death-analyzer.ts`) and the stats. Tests: `npm test`.
- `backend/src/coach/` builds the match summary for Claude (`digest.ts`) and handles the review and chat streaming.
- `frontend/` is the Angular app (Library, Match: Overview / My deaths / AI coach, Insights).
- `data/` holds uploaded demos, the parse cache, reports and settings. It is gitignored.
