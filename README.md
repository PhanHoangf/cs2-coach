# CS2 Coach

Review your CS2 demos without starting the game:

- **My deaths**: every death tagged with why it likely happened (untraded, isolated, crossfired, flashed by enemy or by your own team, opening, early/late, moving, unused utility, lost to a cheaper buy), shown with a top-down freeze frame of everyone's position.
- **2D replay**: watch any round from above. You see positions and aim, shots, grenade flights, smokes and fires, flashes, the bomb (carrier, plant, defuse) and the kill feed. Playback runs at 0.25× to 4×, with zoom/pan and a timeline that marks every kill. From *My deaths*, "▶ Watch" opens the replay a few seconds before that death. Shortcuts: space play/pause, ←/→ skip 5 s (Shift for 1 s), `[` / `]` previous/next round, `n` toggles names.
- **AI coach**: Claude reads the match from your point of view and writes a game-sense review that cites round numbers. You can ask follow-up questions.
- **Insights**: your death patterns across every demo you've added.

Everything runs locally. Only the text summary of a match is sent to Claude, and only when you click "Generate review".

## Run

```powershell
cd backend;  npm install; npm run dev     # http://localhost:3100
cd frontend; npm install; npm start       # http://localhost:4310
```

Open http://localhost:4310 and drag in `.dem` files. To download your Premier or matchmaking demos, go to CS2 → Watch → Your Matches → Download. They are saved in `...\Counter-Strike Global Offensive\game\csgo\replays`.

### AI coach setup
Create `backend/.env`:
```
ANTHROPIC_API_KEY=sk-ant-...
```
Then restart the backend. The coach uses `claude-opus-5-5`. A review costs a few cents, and follow-up questions reuse the cached match summary.

## Layout
- `backend/src/parser/parse-demo.ts` parses a `.dem` (via `@laihoe/demoparser2`) into `MatchData`, cached in `data/parsed/`.
- `backend/src/replay/build-replay.ts` builds the 2D replay. The first time a demo's replay is opened, every round is sampled in one pass (positions every 4 ticks, events at exact ticks) and cached in `data/replays/`. It takes a few seconds per demo. The frontend renders it in `components/replay-tab.ts` + `replay-render.ts`.
- `backend/src/analysis/` holds the death tagging rules (`THRESHOLDS` in `death-analyzer.ts`) and the stats. Tests: `npm test`.
- `backend/src/coach/` builds the match summary for Claude (`digest.ts`) and handles the review and chat streaming.
- `frontend/` is the Angular app (Library, Match: Overview / My deaths / 2D replay / AI coach, Insights).
- `data/` holds uploaded demos, the parse and replay caches, reports and settings. It is gitignored.
