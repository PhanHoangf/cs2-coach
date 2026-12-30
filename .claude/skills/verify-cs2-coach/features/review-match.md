# Review a match

The user opens a match to see the score, rounds, scoreboard, each death with its tags and map, and aim stats.

## Sub-features

- `match-overview` shows the score, round tiles and scoreboard.
- `match-deaths` lists deaths, filters them by tag and draws each on the map.
- `match-heatmap` shows where the player spent their time alive.
- `match-replay` plays a round back from above.
- `match-stats` shows aim and mechanics figures.
- `match-rounds-won` shows the round win report on the overview.
- `match-utility` shows the utility tiles and where the grenades landed.
- `match-team-play` shows trades, clutches and callouts.
- `match-view-as` picks a player when the signed-in one is not in the match.

## How to get to it (user POV)

- `Open` on a match row (Matches or Today).
- A round tile with a ✕ on the overview opens that death.

## Driving it with Playwright

Preconditions: one parsed demo.

- **Overview.** Click the link `Open <map>, <date>`. Headings `Rounds`, `Scoreboard` and `Rounds won` appear.
- **Deaths.** Click the button `My deaths`. The list `Deaths in this match` appears and the heading reads `<n> deaths — what they have in common`.
- **Tag filter.** Click a tag bar, then `Show all`. The list shrinks and returns.
- **Heat map.** Click the button `Heat map`. The radar `Where you play` appears, with `Time alive` next to it.
- **2D breakdown.** Click the button `2D breakdown`, then `Play`. The players move on the map and the time counts up.
- **Stats.** Click the button `Stats` (exact). A table appears.
- **Utility.** Click the button `Utility`. The radar `Where your grenades land` appears.
- **Team play.** Click the button `Team play`. The heading `Kills and deaths by callout` appears.
- **View as.** For a run without your player, the heading `You're not in this match` lists players as buttons.

## Gotchas

- The tabs are buttons, not ARIA tabs.
- The death map is a canvas. Only a screenshot proves what it draws.
- A map with no mesh in `data/maps` shows `–` for five aim stats.
