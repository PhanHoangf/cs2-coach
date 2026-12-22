# Aim and mechanics stats (crosshair placement, TTD, TTK, accuracy, counter-strafing)

Status: Ready
Last updated: 2026-12-22

## Request
"I want to get more details on the demo parser for example my cross hair placement? time to kill, time to damage and so on"

## Problem and goal
Today the app explains *why* a player died (positioning, trades, utility, economy), but says nothing about
*how well they aim and shoot*. The demo holds the data for this (view angles, positions, shots, damage). The user wants
mechanical stats like the ones Leetify or Scope.gg show, so they can see whether lost duels come from bad crosshair
placement, slow reactions, slow kills, missed shots or shooting while moving.

Success: for any parsed demo, and across all demos they appear in, the user sees five aim metrics for themselves (or
the player picked in the per-view override), broken down by weapon class, and can compare them with the other players
in the match. The AI coach gets one summary line with the same numbers.

## Scope
In scope:
- Five metrics per player, per match (D-1): crosshair placement, time to damage (TTD), time to kill (TTK), shooting
  accuracy (hits / shots) and counter-strafing (speed when firing).
- Breakdown by weapon class: rifle, AWP/Scout, pistol, SMG, other (D-5).
- Parser changes that pull the needed raw data from the demo for every player (A-1).
- A new **Aim** tab on the match page and an Aim section on the Insights page (D-3).
- One summary line in the coach digest (D-4).

Out of scope:
- New death tags or changes to `THRESHOLDS` heuristics (could come later, e.g. a "bad crosshair placement" tag).
- A list of individual engagements or links into the Deaths tab (D-7, possible follow-up).
- Reference bands such as "good < 5 degrees" (D-6).
- A 2D replay or a per-tick view-angle chart.
- Comparisons against outside data (Leetify, Faceit, rank averages).
- Spray-pattern visualisation, recoil analysis, reaction time as a separate metric, utility stats.

## User-facing behavior
1. The user opens a parsed match. The tabs are Overview / Deaths / **Aim** / Coach.
2. The Aim tab shows a summary card for the viewed player with five values, each with its sample count:
   - Crosshair placement: median degrees off target, plus median horizontal and vertical error (e.g. "6.2°, 41 duels").
   - TTD: median ms (e.g. "312 ms, 14 duels").
   - TTK: median ms (e.g. "180 ms, 9 kills").
   - Accuracy: percent (e.g. "21 %, 87 / 412 shots").
   - Counter-strafing: percent of counted shots fired while slow enough, plus median speed at the shot (e.g. "64 %,
     median 52 u/s, 140 shots").
3. Below the card, a weapon-class table for the viewed player: one row per class (rifle, AWP/Scout, pistol, SMG, other),
   the same five columns. Classes with no samples at all are hidden.
4. Below that, a comparison table with the five overall values for every player in the match, the viewed player
   highlighted, plus a "match" row (A-7).
5. The Insights page gets an Aim section for the viewed player: the five values pooled over all ready demos they are in,
   the same pooled weapon-class table, and a per-demo table (one row per demo: map, date, five overall values) so trends
   are visible.
6. No "good/bad" colouring or reference bands; only raw values and comparisons (D-6).
7. States:
   - Demo still parsing or queued: the tab shows the existing "parsing" state, same as the other tabs.
   - Demo parsed with an older `MATCH_DATA_VERSION` and waiting for re-parse: the tab shows "Re-analysing this demo for
     aim stats" instead of numbers. Insights leaves such demos out of the pooled values and lists them as "re-analysing".
   - Fewer than 3 samples for a metric (overall or in a weapon-class row): the value is shown as "–" with "not enough
     data" (A-4).
   - Viewed player not in the match: the existing "player not in this match" behavior of the deaths endpoint applies.
   - No ready demos with the player on Insights: the Aim section shows the existing Insights empty state.

## Functional requirements
Definitions:
- **Weapon class** (A-8): from the cleaned weapon name (`cleanWeapon` in `parse-demo.ts`).
  rifle = ak47, m4a1, m4a1_silencer, famas, galilar, aug, sg556; AWP/Scout = awp, ssg08; pistol = glock, hkp2000,
  usp_silencer, p250, fiveseven, tec9, cz75a, deagle, revolver, elite; SMG = mac10, mp9, mp7, mp5sd, ump45, p90, bizon;
  other = every remaining firearm (shotguns, machine guns, auto-snipers). Knife, grenades, C4 and zeus are never counted.
- **Engagement**: one player (P) against one enemy (E) within one round. It starts at the first tick E becomes visible to
  P (D-2) or the first tick P damages E, whichever is earlier, and ends at the kill of either one, or after 3 s with no
  visibility and no damage between them (A-3). A new visibility after that starts a new engagement.
- **Crosshair placement**: at the engagement start tick (visibility based), the angle in degrees between P's view
  direction (pitch, yaw) and the line from P's eye position to E's head position. Reported as the median over
  engagements, also split into horizontal (yaw) and vertical (pitch) error. Weapon class = P's active weapon at that tick.
- **Time to damage (TTD)**: ms from the engagement start (E first visible to P) to P's first weapon damage on E in that
  engagement. Engagements without damage by P are not counted. Weapon class = weapon of that first damage.
- **Time to kill (TTK)**: ms from P's first weapon damage on E in an engagement to P killing E in that engagement. Only
  engagements that end in P's kill count. One-tap kills give TTK 0 and are counted. Weapon class = kill weapon.
- **Shot**: a `weapon_fire` event by P with a firearm (see weapon class), outside warmup and inside a round (`roundOf`).
- **Hit** (A-9): a shot is a hit if there is at least one `player_hurt` by P on an enemy with the same weapon at the shot
  tick or up to 2 ticks after it. Each shot counts as at most one hit (a shotgun blast with several pellets = one hit).
  Team damage does not make a hit.
- **Accuracy**: hits / shots, in percent, with both counts.
- **Counted shot for counter-strafing** (A-10): a shot that is the first of a burst, i.e. P fired no shot in the 300 ms
  before it. Spray follow-up shots are ignored.
- **Speed at the shot**: P's horizontal speed in units/s at the shot tick, estimated like the existing speed estimate in
  `parse-demo.ts` (positions `SPEED_DT` = 8 ticks apart, since the parser exposes no velocity prop).
- **Counter-strafed** (A-11): speed at the shot <= 34 % of that weapon's maximum running speed, from a constant table in
  the analysis module. Reported as percent of counted shots, plus the median speed.

Requirements:
- FR-1 The parser stores, for every player in the match, the raw data needed for the engagement metrics: engagement
  start tick, P and E, P's pitch, yaw and active weapon, P's and E's positions and crouch state (for eye/head height) at
  that tick. Damage and kill ticks already exist in `MatchData.hurts` and `MatchData.kills`.
- FR-2 The parser stores every shot (as defined above) for every player: tick, round, shooter, weapon, and P's
  horizontal speed at the shot (at least for counted shots). Today `weapon_fire` is read but only grenade throws are
  kept (`utility` loop in `parseDemo`).
- FR-3 All metrics are computed on request from cached `MatchData` in a new analysis function (same pattern as
  `analyzeDeaths` and `playerStats`), not persisted.
- FR-4 Only weapon damage counts for TTD, TTK and hits: grenade, molotov, fall, bomb and world damage are excluded, as
  are team damage and team kills.
- FR-5 Crosshair placement samples are skipped when P is holding a knife, grenade, C4 or zeus at the engagement start, or
  is blinded (`flash_duration` > 0).
- FR-6 Engagements where E was never visible to P before the damage (wallbang, through smoke) are excluded from crosshair
  placement and TTD, but still count for TTK.
- FR-7 Every metric is returned overall and per weapon class, each with its sample count. A median or percentage based
  on fewer than 3 samples is `null` (A-4).
- FR-8 The match API returns the five overall metrics for every player in the match, the weapon-class breakdown for the
  viewed player, and the "match" values (A-7). Endpoint shape is left to design.
- FR-9 The Insights API returns, for the viewed player, the five metrics per demo (overall) and pooled over all their
  ready, current-version demos, overall and per weapon class. Pooling combines the raw samples (median over all
  engagements, total hits / total shots), not a mean of per-demo values.
- FR-10 `buildDigest` in `backend/src/coach/digest.ts` adds exactly one line with the coached player's five overall values
  and the match values (A-7), e.g. `Aim (approximate; match value in brackets): crosshair placement 6.2° (7.8), time to
  damage 312 ms (355), time to kill 180 ms (210), accuracy 21% (19%), counter-strafed shots 64% (58%).` A `null` value
  is written as `n/a`. No weapon-class breakdown in the digest.
- FR-11 `MATCH_DATA_VERSION` in `parse-demo.ts` goes from 2 to 3, so every cached demo is re-parsed on the next backend
  start.
- FR-12 Parse time for a 30-round competitive demo grows by no more than 60 s compared with version 2 on the same
  machine, and stays well under `PARSE_TIMEOUT_MS` (5 min) (A-5).
- FR-13 The stored `MatchData` for a 30-round demo grows by no more than 2 MB (A-5).

## Technical analysis
- Affected areas:
  - `backend/src/parser/parse-demo.ts` `parseDemo`:
    - Engagements: today `parseTicks` reads only ticks just before each death and at round start, with `yaw` but not
      `pitch`. Engagement detection needs a visibility prop sampled across the round (e.g. `approximate_spotted_by` /
      `spotted` in demoparser2, to be confirmed in the spike, R-1) plus `pitch`, `yaw`, `X`/`Y`/`Z`, ducking state and
      `active_weapon_name` at the detected start ticks. `parseTicks` accepts a `wantedPlayers` filter and a tick list.
    - Shots: the `weapon_fire` loop that builds `utility` currently drops non-grenade shots. The event already carries
      `user_X`/`user_Y` (extra props `X`, `Y` in the `parseEvents` call); speed needs a second position sample
      `SPEED_DT` ticks earlier, so the shot ticks join a `parseTicks` read.
    - `MATCH_DATA_VERSION` 2 -> 3.
  - New analysis module, e.g. `backend/src/analysis/aim.ts` (name left to design), alongside
    `backend/src/analysis/aggregate.ts` `playerStats`. Holds the weapon-class map and the max-speed table.
  - `backend/src/demos/demos.controller.ts` `get` (match overview) and `insights`, or a new endpoint.
  - `backend/src/coach/digest.ts` `buildDigest`: one new line after the scoreboard or death-pattern block. The
    tag-definitions line is unchanged (no new tag).
  - `backend/src/types.ts` and `frontend/src/app/types.ts` (hand-synced).
  - `frontend/src/app/pages/match/match.component.ts` `Tab` type (`'overview' | 'deaths' | 'coach'`) gains `'aim'`, and
    a new tab component next to `components/deaths-tab/` and `components/coach-tab/`.
  - `frontend/src/app/pages/insights/insights.component.ts` (signals `data`, `computed` rows): new Aim section.
- Data model changes: yes. New player-agnostic collections on `MatchData` (e.g. `engagements` and `shots`) with the raw
  values from FR-1 and FR-2. New response types for the metrics (overall, per class, per player, match values).
  `MATCH_DATA_VERSION` bump: **yes**.
- API changes: metrics on `GET /api/demos/:id` and `GET /api/insights`, or a new `GET /api/demos/:id/aim?steamId=`;
  shape left to design. Both honour the existing `steamId` override.
- Frontend changes: new Aim tab, new Insights section, state in signals (zoneless app). e2e tests under `frontend/e2e/`
  with fake data in `e2e/support/data.ts`.
- Coach/digest impact: yes, one line (FR-10), roughly 50 extra tokens per review and chat turn (cached system block).
- Storage: no new files under `data/`; the data lives in the existing `parsed_matches` jsonb row. No change to
  `DemosService.remove`.
- Tests: unit tests in a new `backend/test/` file (or `analyzer.test.ts`) with synthetic `MatchData` built with the
  existing `kill()` / `snap()` / `match()` helpers, extended for engagements and shots. No real demo needed.

## Edge cases
- Viewed player not in the match, or a bot: no metrics; same handling as the deaths endpoint.
- Player who joins late, disconnects or is replaced mid-match: only engagements and shots while they are present count.
- Enemy visible but P never shoots: counts for crosshair placement, not for TTD or TTK.
- P damages E, E escapes, P kills E 10 s later: two engagements; TTK only for the one that ends in the kill.
- Two enemies visible at once: one engagement per enemy, each measured on its own.
- One bullet damages two enemies (penetration): one shot, one hit.
- Shots into the air or at no one (e.g. prefire, spam through smoke): count as shots and misses, and for counter-strafing.
- AWP or Scout scoped: view angle is valid, so it counts. Noscopes count too. Counter-strafing uses the unscoped max
  speed (A-11).
- Jumping shots: high horizontal speed, so they count as not counter-strafed. That is intended.
- Weapon switched between the engagement start and the damage: placement uses the start weapon, TTD the damage weapon.
- Overtime and Wingman (2v2): no special handling; the rounds already exist in `MatchData.rounds`.
- Warmup and freeze time: excluded, consistent with `roundOf` in `parse-demo.ts`.
- Old cached demos: after the bump every `ready` demo is queued again (one at a time). Until then, the aim view of an old
  demo shows the re-analysing state; other tabs keep working from the old data.
- `TICK_RATE` is hard-coded to 64 in `parse-demo.ts`; ms values use `MatchData.tickRate`, so a fix there carries over.

## Risks and unknowns
- R-1 Visibility data. Crosshair placement and TTD depend on knowing when E became visible to P. demoparser2 exposes a
  spotted mask (the game's radar "spotted" state), which is approximate: it can lag a few ticks and may be set by
  teammates' sight. A short spike on a real demo must confirm the prop name and behavior before the design is fixed;
  the architect records the result. Per D-2, if the data proves unusable, TTD falls back to "from P's first shot at E".
  That fallback leaves crosshair placement without a good start tick (placement at the first shot is ~0 by
  definition), so if the fallback is needed, send the spec back for a short update pass before implementing placement.
- R-2 Parse cost. Visibility needs sampling across whole rounds, not just at death ticks: 30 rounds x ~90 s x 64 ticks
  x 10 players is about 1.7M rows if every tick is read. Shot speed adds roughly one extra tick read per counted shot.
  Sampling every 2-4 ticks or using `wantedPlayers` may be needed. FR-12 sets the budget.
- R-3 `MatchData` size in jsonb and in the 5-entry LRU in `DemosService`. A 30-round match has a few thousand shots;
  storing them compactly should stay well under FR-13.
- R-4 Re-parse on upgrade: all existing demos re-parse at startup, sequentially. With many demos the library shows
  "parsing" for a while.
- R-5 Eye and head height are approximations (standing about 64 units, crouched about 46). Placement errors of 1-2
  degrees at close range come from this alone; medians over many engagements soften it.
- R-6 Shot/hurt matching (A-9) and the max-speed table (A-11) are approximations; the spike should sanity-check that
  accuracy on a real demo is in a plausible range (roughly 10-35 % for rifles) and that the hurt event lands within the
  2-tick window.

## Assumptions
A-1 Metrics are computed for all players at parse time, not just the signed-in one (default because `MatchData` is
player-agnostic and the deaths, insights and coach endpoints accept a `steamId` override at request time).
A-3 The engagement gap is 3 s (default because it matches the 3 s window already used for `attackersLast3s` and the
crossfire tag in `death-analyzer.ts`).
A-4 A metric needs at least 3 samples to be shown, overall and per weapon class (default because a median of 1-2 duels
is noise).
A-5 The FR-12/FR-13 budgets (60 s extra parse time, 2 MB extra data) are reasonable for a local tool (default chosen to
make the requirement testable; the architect can adjust after the spike in R-1/R-2).
A-7 The "match" value for a metric is computed by pooling the raw samples of all players in the match, the viewed player
included (default because it matches the pooling rule in FR-9 and is not skewed by players with very few samples).
A-8 The weapon-class list in Functional requirements (default because it follows the in-game buy menu; auto-snipers go
to "other" since they play nothing like AWP/Scout).
A-9 A hit is a `player_hurt` by the shooter on an enemy with the same weapon within 0-2 ticks of the shot (default
because demoparser2 events carry no shot id; the window absorbs same-tick ordering and is short enough not to match the
next shot of a spray at 64 tick).
A-10 Only the first shot of a burst (no shot in the previous 300 ms) counts for counter-strafing (default because
follow-up spray shots are fired standing still anyway and would inflate the number).
A-11 "Counter-strafed" = speed <= 34 % of the weapon's max running speed (default because that is the game's threshold
for full standing accuracy; unscoped speed is used for AWP/Scout to keep the table simple).

## Open questions
None.

## Decisions
D-1 (Q-1) Metrics in v1: crosshair placement, time to damage, time to kill, plus shooting accuracy (hits / shots) and
counter-strafing (speed when firing). Answer: b.
D-2 (Q-2) TTD starts when the enemy first becomes visible to the player (spotted). Fall back to "from first shot at that
enemy" only if the spike shows the visibility data is unusable (see R-1). Answer: a.
D-3 (Q-3) Stats appear in a new Aim tab on the match page plus a section on the Insights page. Answer: a.
D-4 (Q-4) The coach digest gets one summary line with the player's values vs the match values (FR-10). Answer: a.
D-5 (Q-5) Breakdown by weapon class: rifle, AWP/Scout, pistol, SMG, other. Answer: a.
D-6 (Q-6) No reference bands; raw values and comparisons only. Answer: a.
D-7 (Q-7) Summary only in v1, no list of individual engagements. Answer: a.

## Acceptance criteria
- [ ] After upgrading, every previously ready demo is re-parsed once and its stored `version` is 3.
- [ ] For a parsed demo, the Aim tab shows crosshair placement (degrees, with horizontal and vertical split), TTD (ms),
      TTK (ms), accuracy (% with hits/shots) and counter-strafing (% and median speed), each with sample counts, for the
      viewed player; the weapon-class table; and the comparison table for every player plus the match row.
- [ ] Unit tests with synthetic `MatchData` cover: a one-tap kill (TTK 0), a multi-hit kill (TTK = kill tick minus
      first-damage tick in ms), an engagement with no damage (placement only), a wallbang kill (excluded from placement
      and TTD), grenade damage (ignored), team damage (ignored), fewer than 3 samples (`null`).
- [ ] A unit test checks the placement angle for a known geometry (enemy straight ahead = 0 degrees, enemy 10 degrees to
      the side at eye level = 10 degrees).
- [ ] Unit tests cover accuracy: a hit at the same tick, a hit 2 ticks later, a miss, a shotgun shot with several hurt
      events (one hit), a team hit (miss).
- [ ] Unit tests cover counter-strafing: a slow first shot (counted, strafed), a fast first shot (counted, not strafed),
      a spray follow-up within 300 ms (not counted).
- [ ] A unit test checks the weapon-class mapping, including that knife, grenade, C4 and zeus are excluded.
- [ ] A coach test checks that `buildDigest` contains exactly one aim line with the five values and `n/a` for a `null`.
- [ ] The Insights page shows the pooled values, the pooled weapon-class table and per-demo values for the viewed player;
      pooled values are computed from raw samples (a test with two demos of different sample counts proves it).
- [ ] Parse time and data size for a 30-round demo stay within FR-12 and FR-13 (measured once on a real demo, result
      noted in the dev log).
- [ ] `backend/src/types.ts` and `frontend/src/app/types.ts` contain matching new types; `npm run build` passes in
      both projects.
- [ ] e2e tests under `frontend/e2e/` cover the Aim tab with fake data (including the "not enough data" and
      "re-analysing" states) and the Insights Aim section.
