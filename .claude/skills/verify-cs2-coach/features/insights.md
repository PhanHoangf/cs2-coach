# Cross-match pages

Today names the focus to work on, Leak map shows where deaths happen, Player overview shows form across matches.

## Sub-features

- `today-focus` shows the focus and recent matches.
- `leaks-spot` names the worst spot.
- `overview-player` shows stats, aim and trend.

## How to get to it (user POV)

- Sidebar `Today` (`/`), `Leak map` (`/leaks`), `Player overview` (`/overview`).

## Driving it with Playwright

Preconditions: one parsed demo that contains the seeded player.

- **Today.** `page.goto('/')`. Heading `What to fix before you queue`, then `Your focus` and `Recent matches`.
- **Leak map.** Click the link `Leak map`. Heading `Where your rounds leak`.
- **Overview.** Click the link `Player overview`. Heading `Player overview`, then `How you are playing` and `Aim`.

## Gotchas

- With no demos these pages show empty states with `Add a match`.
- Trend and per-map views need several demos. One demo does not prove them.
