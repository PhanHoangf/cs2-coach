# New UI: implementation brief

Implement the design in this folder in `frontend/` (Angular 22, Tailwind v4). Follow `CLAUDE.md` and `frontend/CLAUDE.md`.

## Design files

The `.dc.html` files are design-canvas sources. Read the markup and Tailwind classes; don't copy their runtime or script tags into the app. All numbers in them are sample data.

| File | Screen |
|---|---|
| `Main.dc.html` | Today (home): weekly focus, drills, recent matches |
| `Matches.dc.html` | Matches: Valve check, drop zone, processing queue, match history |
| `Match.dc.html` | Match details, Overview tab |
| `Stats.dc.html` | Match details, Stats tab |
| `Film.dc.html` | Match details, 2D breakdown tab |
| `Leaks.dc.html` | Leak map (page deleted, its reports moved to the match page) |
| `Card.dc.html` | Player overview |
| `Settings.dc.html` | Settings (replaces the Valve page) |

Canvas: https://claude.ai/artifact/GDN8cwsx1VSXDBiCesjJZi

## Look

- Accent `orange-400` (hover `orange-300`), page `stone-950`, cards `stone-900`, raised `stone-800`.
- Text `slate-100/300/400`, borders `white/10` and `white/15`.
- Wins and good scores `emerald-400`, bad `rose-400`, your team `sky-400`, middle scores `amber-300`.
- Headings Space Grotesk, body Inter (Google Fonts).
- Left sidebar: Today, Player overview, Matches, Settings (above the user box). The 2D breakdown is a match tab, not a sidebar item.

## Things to watch

- Update the existing `@theme inline` tokens in `frontend/src/styles.css` to these colors.
- The mockups assume Tailwind preflight. The app deliberately does not load it, so check spacing and base element styles.
- Keep what the mockups leave out: sign-in gate, sign out, coach report and chat, deaths analysis, aim tab, delete demo, the "view as" player picker, QR connect flow and error states.
- Keep the e2e hook classes (`.me`, `.on`, `.sel`, `.rd`, `.item`, and the rest). Update e2e specs where routes or text change.
- The working tree has uncommitted changes. Don't discard them.

## No backend support yet

Ask before building any of these, and don't show made-up data in the app:

- 2D replay movement (the parser stores positions only at deaths; needs a parser change and a `MATCH_DATA_VERSION` bump)
- Skill scores out of 100 (need formulas)
- Drills and goals (need storage and checking)
- Per-death coach notes (more Claude usage)
- Trade kills (new calculation)
- Real map images
- Parsing progress for the processing queue

## Order

1. Theme tokens and app shell with the sidebar
2. Match details (Overview, Stats, 2D)
3. Matches and Settings
4. Today, Player overview

Verify each step with `npm run build`, `npm run e2e` and `npm run e2e:typecheck` in `frontend/`, and look at the running app.
