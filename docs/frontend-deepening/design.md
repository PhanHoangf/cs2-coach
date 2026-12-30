# Frontend deepening: design

Five refactors of `frontend/`, agreed on 2026-12-30. Terms (**Insights**, **Viewed Player**,
**Death Tag**) are in `GLOSSARY.md`.

Build order, one commit each: unit tests, game rules, Viewed Player, demo and Valve activity,
Insights, aim stats.

Pages must look and behave as before, except for the changes listed here.

## 0. Unit tests

Vitest through `ng test`. Calculations are tested directly; the Playwright tests stay.

## 1. Game rules

- The backend owns every Death Tag threshold, the round length and both buy rules, and sends them
  with the data. Nothing stored changes and no demo is re-parsed.
- The buy cutoffs keep their values: one player's full buy is $4,000 or more, a team average is
  full at $3,500 or more, and force starts at $1,500 for both. They sit side by side, named apart.
- The frontend keeps the explanation sentences (the "you" and neutral wordings) and fills in the
  numbers. The eco-loss explanation now names the $2,500 floor.
- `core/types.ts` stays a hand copy of the backend types. Only the rules move out of it, and its
  header comment is corrected.

## 2. Viewed Player

- One module holds who is viewed (including the unsaved "view as" pick), their team, the score with
  their team first and W/L/D.
- The match page's tabs receive one Viewed Player value in place of `subject` and `viewedName`.
- Matches and Settings use the same score rule for a demo, always for the signed-in player.
- It offers only the changing words ("you" or a name, "your" or "Kim's"). Sentences stay in the
  templates.
- It chooses between the "you" and neutral Death Tag explanation.

## 3. Demo and Valve activity

- Keyed loads (Insights, match, deaths, aim) use Angular's `resource()`. No loading module of our
  own.
- One module loads the demo list and Valve status and polls while the backend is busy. Busy means a
  demo is queued or parsing, or a Valve check, download or parse is in progress. Matches and
  Settings use it, so Matches now also refreshes during a check.
- The QR login and coach streaming stay as they are.
- Fixes, each with a test (drop one that doesn't reproduce): Matches leaks its timer when left
  early; "Backend not reachable" never clears; the Stats tab doesn't refresh after a re-analysis;
  the latest match score in Settings stays empty after a download; a failed delete shows nothing.

## 4. Insights

- One module loads Insights for the signed-in player, with loading, failed and reload, and does the
  calculations: worst spot, weaker side, deaths by time, recent against earlier, per map.
- It returns facts. Pages keep names, rounding, colours and sentences. No cache between pages.
- Aim numbers and the "re-analysing" and "no map data" lists pass through unchanged.
- `shared/verdict.ts` keeps the verdict sentences and holds the one ranking of bad Death Tags, used
  by the verdict and Overview. The Deaths tab lists every tag, not only the bad ones, so it keeps
  its own list.
- Fixes: the verdict never names `Unknown`, Overview shows an error instead of loading forever, and
  a late answer for a previous player is ignored.

## 5. Aim stats

- Delete the unused options of the summary and table, including the player comparison rails,
  sorting, links, team marks and the pinned row.
- One module describes each stat once: name, short column name, help text, value, unit, sample
  count, whether it needs map data. Tiles, table and summary read from it and keep their layouts.
- Percentages are written "31%", with no space.

## Not covered

The exploration also found two candidates that were not designed: one owner for the Coach Review on
screen, and one for the match page's selected death and filter.
