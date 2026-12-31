# Cross-match pages

Today names the focus to work on, Player overview shows form across matches.

## Sub-features

- `today-focus` shows the focus and recent matches.
- `overview-player` shows stats, aim and trend.
- `overview-form` shows win rate, recent results and opening duels.
- `overview-lobby` compares the player with the other players in the same matches.
- `overview-map-filter` narrows the page to one map.

## How to get to it (user POV)

- Sidebar `Today` (`/`), `Player overview` (`/overview`).

## Driving it with Playwright

Preconditions: one parsed demo that contains the seeded player.

- **Today.** `page.goto('/')`. Heading `What to fix before you queue`, then `Your focus` and `Recent matches`.
- **Overview.** Click the link `Player overview`. Heading `Player overview`, then `How you are playing`, `You vs your lobbies` and `Aim`.
- **All of it, with the 2D breakdown.** `journeys/overview-and-replay.cjs`, launched with two demos of different maps: `--demo <a.dem> --demo <b.dem>`. It checks the win rate and result count against `/api/insights`, picks a map chip, then plays a round.

## Gotchas

- With no demos these pages show empty states with `Add a match`.
- Trend and per-map views need several demos. One demo does not prove them.
