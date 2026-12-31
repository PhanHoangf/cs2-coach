# Design pieces not built yet

The new UI from this folder is in place except for the pieces below. Each one needs backend work or a decision first, and the app shows no made-up data in their place. Source mockups are named in brackets.

## What was changed instead

- **Today** (`/`) shows the top death pattern as the focus card, plus recent matches. No drills, no "Ask your coach" box.
- **Leak map** has no page. It was built and then deleted, because its reports are more useful about one match: the round win report is on the match Overview tab, the callouts on Team play and the utility map on Utility. `/leaks` leads to Today.
- **Match details** keep their own tabs: Overview, Deaths, Heat map, 2D breakdown, Stats, Utility, Team play and Coach. Heat map has no mockup and reuses the look of the utility map. 2D breakdown follows `Film.dc.html`, with these differences: every round can be replayed, the round bars are equally high (the mockup gives their height no meaning), the map is the radar image, the legend also names the grenades, and there is no Coach card (see per-death coach notes below). Stats follows `Stats.dc.html`: five aim tiles (with "match avg"), Aim by weapon, Economy and Duels and trades. The old per-player aim table and the lobby rails were removed from this tab to match the mockup. Their code has since been deleted; Player overview still uses the aim summary.
- **Matches** (`/matches`) follows `Matches.dc.html`: drop zone, processing queue and match history. The queue shows a real percentage only for Valve downloads. A parse shows a pulsing bar, with no percentage.
- **Settings** (`/settings`) follows `Settings.dc.html`. The match list with Download and Retry stays below it, because the mockup has no place for those.
- **Player overview** (`/overview`) has the orange focus card, a KPI strip (K/D and ADR show "was" against the 12 matches before) and death-pattern cards. The mockup's "Matches" tile is a wider win rate card with the last 12 results, each a link to its match. Its "Headshots" tile is a row of "You vs your lobbies", a section without a mockup that reuses the table look: your stats next to the average of the other players in the same matches. The map filter is a row of chips instead of the mockup's dropdown, lists only maps with a match, and is hidden for a player with one map. It narrows the whole page, and the two by-map tables disappear while a map is picked. It has no skill scores.

## Needs backend work

| Piece | Mockup | What is missing |
|---|---|---|
| Skill scores out of 100 and the six skill cards (Aim, Trading, Utility, Openings, Impact, Economy) | `Card.dc.html` | Needs formulas. The numbers behind Aim, Trading, Utility, Openings and Impact are in the insights response, with the lobby average to compare them with. |
| Drills and goals | `Main.dc.html` | Needs storage and a check after each match. |
| Per-death coach notes | `Film.dc.html`, `Leaks.dc.html` | More Claude usage. |
| Trade kills and "Duels and trades" table | `Stats.dc.html` | New calculation. Only "deaths traded %" exists today. |
| Utility table on Stats | `Stats.dc.html` | Not available: the match endpoint has only a total of grenades thrown, not enemies hit or damage per type. |
| Trade kills column on Stats | `Stats.dc.html` | See trade kills above. |
| Parsing progress | `Matches.dc.html` | Backend reports only queued, parsing, ready or error. |

## Needs a decision

- Whether the Today "Ask your coach" box should open a chat for the latest match.
