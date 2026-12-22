# Aim and mechanics stats (crosshair placement, time to first hit, time to kill, accuracy, counter-strafing)

Status: Ready
Last updated: 2026-12-22 (second update pass: Q-8 and Q-9 answered, see D-12 and D-13)

## Request
"I want to get more details on the demo parser for example my cross hair placement? time to kill, time to damage and so on"

## Problem and goal
Today the app explains *why* a player died (positioning, trades, utility, economy), but says nothing about
*how well they aim and shoot*. The demo holds the data for this (shots, damage, kills, positions, view angles). The
user wants mechanical stats like the ones Leetify or Scope.gg show, so they can see whether lost duels come from poor
crosshair placement, slow first hits, slow kills, missed shots or shooting while moving.

Success: for any parsed demo, and across all demos they appear in, the user sees five aim metrics for themselves (or
the player picked in the per-view override), broken down by weapon class, and can compare them with the other players
in the match. The AI coach gets one summary line with the same numbers.

Crosshair placement is back in v1 with the Leetify-style definition the user gave (D-12). It is an **approximate**
metric: the demo's visibility signal failed the T-1 gate (D-8), and the user accepted that placement starts from that
signal anyway and skips the engagements where the signal comes too late.

## Scope
In scope:
- Five metrics per player, per match (D-1 as revised by D-9, D-10, D-12, D-13): crosshair placement (approximate), time
  to first hit (from the first shot of the opening burst), time to kill (TTK), shooting accuracy (hits / shots) and
  counter-strafing (speed when firing).
- Breakdown by weapon class: rifle, AWP/Scout, pistol, SMG, other (D-5).
- Parser changes that pull the needed raw data from the demo for every player (A-1): firearm shots with shooter speed
  and view angles, and sighting spans (when an enemy is flagged as spotted by a player) with the player's view angles
  and active weapon at the span start.
- A new **Aim** tab on the match page and an Aim section on the Insights page (D-3).
- One summary line in the coach digest (D-4).

Out of scope:
- Time to first hit or any other metric measured from the moment the enemy becomes visible, and reaction time as a
  metric (D-8, D-10, D-13). Visibility is used **only** for crosshair placement.
- Placement measured against the enemy's head position (needs eye/head heights and enemy positions; not part of the
  user's definition, D-12).
- New death tags or changes to `THRESHOLDS` heuristics.
- A list of individual engagements or links into the Deaths tab (D-7, possible follow-up).
- Reference bands such as "good < 5°" (D-6).
- A 2D replay or a per-tick view-angle chart.
- Comparisons against outside data (Leetify, Faceit, rank averages).
- Spray-pattern visualisation, recoil analysis, utility stats.

## User-facing behavior
1. The user opens a parsed match. The tabs are Overview / Deaths / **Aim** / Coach.
2. The Aim tab shows a summary card for the viewed player with five values, each with its sample count:
   - Crosshair placement (approximate): median degrees (e.g. "6.4°, 11 duels"). A tooltip says: "Angle your aim moved
     between first spotting the enemy and your first hit. Lower is better. Approximate: based on the demo's spotted
     flag; duels where it turned on too late are left out."
   - Time to first hit: median ms (e.g. "94 ms, 14 duels"). A tooltip says: "Time from the first shot of your opening
     burst to your first hit on that enemy. Not reaction time." (A-13).
   - Time to kill: median ms (e.g. "180 ms, 9 kills").
   - Accuracy: percent (e.g. "21 %, 87 / 412 shots").
   - Counter-strafing: percent of counted shots fired while slow enough, plus median speed at the shot (e.g. "64 %,
     median 52 u/s, 140 shots").
   - A muted note: "Approximate values from the demo."
3. Below the card, a weapon-class table for the viewed player: one row per class (rifle, AWP/Scout, pistol, SMG, other),
   the same five columns. Classes with no samples at all are hidden.
4. Below that, a comparison table with the five overall values for every player in the match, the viewed player
   highlighted, plus a "match" row (A-7).
5. The Insights page gets an Aim section for the viewed player: the five values pooled over all ready demos they are in,
   the same pooled weapon-class table, and a per-demo table (one row per demo: map, date, five overall values) so trends
   are visible.
6. No "good/bad" colouring or reference bands; only raw values and comparisons (D-6).
7. States:
   - Demo still parsing or queued: the match page shows the existing "This demo is queued/parsing." state, as for the
     other tabs.
   - Demo parsed with an older `MATCH_DATA_VERSION`: it is re-queued at backend start, so the whole match page shows
     "This demo is queued/parsing." until the re-parse finishes (D-11). If the Aim endpoint ever gets an outdated cached
     match, the tab shows "Re-analysing this demo for aim stats" instead of numbers (defensive fallback).
   - Insights leaves outdated, queued or parsing demos the player is in out of the pooled values and lists them in a
     muted line "Re-analysing: <maps>". The line also shows under the Insights empty state (D-11).
   - Fewer than 3 samples for a metric (overall or in a weapon-class row): the value is shown as "–" with "not enough
     data" (A-4). This also covers a player whose engagements were all skipped for placement.
   - Viewed player not in the match: the endpoint returns no viewed breakdown (same as the deaths endpoint, which returns
     an empty list); the UI never requests this case.
   - No ready demos with the player on Insights: the Aim section shows the existing Insights empty state.

## Functional requirements
Definitions:
- **Weapon class** (A-8): from the cleaned weapon name (`cleanWeapon` in `parse-demo.ts`).
  rifle = ak47, m4a1, m4a1_silencer, famas, galilar, aug, sg556; AWP/Scout = awp, ssg08; pistol = glock, hkp2000,
  usp_silencer, p250, fiveseven, tec9, cz75a, deagle, revolver, elite; SMG = mac10, mp9, mp7, mp5sd, ump45, p90, bizon;
  other = every remaining firearm (shotguns, machine guns, auto-snipers). Knife, grenades, C4 and zeus are never counted.
- **Engagement**: one player (P) against one enemy (E) within one round, built from weapon damage only. It starts at the
  first firearm damage between them in either direction (P on E or E on P) and ends at the kill of either one, or when
  3 s pass with no firearm damage between them (A-3). Damage after such a gap starts a new engagement. Sightings do not
  start, extend or end engagements (D-12).
- **Shot**: a `weapon_fire` event by P with a firearm (see weapon class), outside warmup and inside a round (`roundOf`).
- **Hit** (A-9): a shot is a hit if there is at least one `player_hurt` by P on an enemy with the same weapon (after the
  hurt-to-fire alias map) at the shot tick or up to 2 ticks after it. Each hurt is given to the latest matching shot at
  or before it. Each shot counts as at most one hit (a shotgun blast with several pellets = one hit). Team damage does
  not make a hit.
- **First-hit shot**: for P's first firearm damage on E in an engagement, the shot that made that hit (Hit rule). If
  there is none, the engagement gives no placement and no time-to-first-hit sample.
- **Sighting span** (A-14): a time span in which E is flagged as spotted by P, i.e. P's steamid is in E's
  `approximate_spotted_by` list (spike contract in `dev-log.md` T-1: "P sees E" ⇔ P ∈ list(E)). Sampled every
  `VIS_STEP` ticks in each round's live window, both alive, on opposite sides; visible samples less than 3 s apart
  (`SIGHTING_GAP_SEC`) are merged into one span. A span has a start tick (first visible sample) and an end tick (last
  visible sample).
- **Placement start** (D-12, "the moment an enemy first enters your field of view"): the start tick of the sighting
  span of E by P that is still running at P's first-hit tick, i.e. the latest span with `start < firstHitTick` and
  `end + SIGHTING_GAP_SEC >= firstHitTick`. If there is no such span (the flag never turned on, or first turned on at
  or after the first hit), the engagement gives **no** placement sample. It is never counted as 0°.
- **Crosshair placement** (D-12): the angle in degrees between P's view direction (yaw, pitch) at the placement start
  tick and P's view direction at the first-hit shot tick. Computed as the angle between the two 3D unit view vectors,
  so yaw wrap-around (359° vs 1° = 2°) is handled and the pitch sign does not matter. Weapon class = weapon of the
  first hit. Aggregated with the median.
- **Placement skip rules** (D-12, replaces the old FR-5): an engagement gives no placement sample if
  (a) there is no placement start (above);
  (b) P's active weapon at the placement start is not a firearm (knife, grenade, C4, zeus) (A-15);
  (c) P is blind at the placement start, taken from `MatchData.blinds` (`player_blind` tick + duration:
      `tick <= t <= tick + duration * tickRate`), not from `flash_duration`, which the spike found unreliable;
  (d) P kills E in that engagement and that kill is flagged `wallbang` or `throughSmoke` (A-16).
- **Opening burst** (A-12): starting from the first-hit shot, walk back through P's earlier shots with the same weapon
  as long as each is at most 500 ms before the next one. The earliest shot reached is the burst start ("P's first shot
  at E", D-2 fallback).
- **Time to first hit** (D-10, D-13): ms from the opening burst start to P's first firearm damage on E in that
  engagement. A first-bullet hit gives 0 and is counted. Engagements without damage by P are not counted. Weapon class
  = weapon of that first damage. It does not use sightings.
- **Time to kill (TTK)**: ms from P's first firearm damage on E in an engagement to P killing E in that engagement. Only
  engagements that end in P's kill with a firearm count. One-tap kills give TTK 0 and are counted. Weapon class = kill
  weapon.
- **Accuracy**: hits / shots, in percent, with both counts.
- **Counted shot for counter-strafing** (A-10): a shot that is the first of a burst, i.e. P fired no shot in the 300 ms
  before it. Spray follow-up shots are ignored.
- **Speed at the shot**: P's horizontal speed in units/s at the shot tick, estimated like the existing speed estimate in
  `parse-demo.ts` (positions `SPEED_DT` = 8 ticks apart, since the parser exposes no velocity prop).
- **Counter-strafed** (A-11): speed at the shot <= 34 % of that weapon's maximum running speed, from a constant table in
  the analysis module. Reported as percent of counted shots, plus the median speed.

Requirements:
- FR-1 The parser stores sighting spans (definition above) for every ordered pair (P, E) of opponents: round, player
  (P), enemy (E), start tick, end tick, P's `pitch` and `yaw` at the start tick, and P's active weapon (cleaned) at the
  start tick. It reads `approximate_spotted_by` with `structOfArrays: true`, every `VIS_STEP` = 2 ticks (fallback 4 if
  FR-12 is exceeded), on a tick grid aligned to multiples of `VIS_STEP` (spike contract). No enemy position, duck state
  or eye height is stored (D-12).
- FR-2 The parser stores every shot (as defined above) for every player: tick, round, shooter, weapon (cleaned), P's
  horizontal speed at the shot, and P's `pitch` and `yaw` at the shot tick. Today `weapon_fire` is read but only
  grenade throws are kept (`utility` loop in `parseDemo`).
- FR-3 All metrics are computed on request from cached `MatchData` in a new analysis function (same pattern as
  `analyzeDeaths` and `playerStats`), not persisted.
- FR-4 Only firearm damage counts for engagements, placement, time to first hit, TTK and hits: grenade, molotov, fall,
  bomb, world damage and hurts with an empty weapon name are excluded, as are team damage and team kills. Only firearm
  shots form an opening burst.
- FR-5 Crosshair placement follows the placement start, angle and skip rules above. Skipped engagements are left out of
  the sample, not counted as 0°. Values are rounded to 0.1°.
- FR-6 Time to first hit and TTK have no visibility filter: wallbang and through-smoke engagements count like any
  other. Only placement applies skip rule (d).
- FR-7 Every metric is returned overall and per weapon class, each with its sample count. A median or percentage based
  on fewer than 3 samples is `null` (A-4).
- FR-8 The match API returns the five overall metrics for every player in the match, the weapon-class breakdown for the
  viewed player, and the "match" values (A-7). Endpoint shape is left to design.
- FR-9 The Insights API returns, for the viewed player, the five metrics per demo (overall) and pooled over all their
  ready, current-version demos, overall and per weapon class. Pooling combines the raw samples (median over all
  samples, total hits / total shots), not a mean of per-demo values.
- FR-10 `buildDigest` in `backend/src/coach/digest.ts` adds exactly one line with the coached player's five overall values
  and the match values (A-7), e.g. `Aim (approximate; match value in brackets): crosshair placement 6.4° (7.9°), time
  to first hit 94 ms (120), time to kill 180 ms (210), accuracy 21% (19%), counter-strafed shots 64% (58%).` A `null`
  value is written as `n/a`. No weapon-class breakdown in the digest.
- FR-11 `MATCH_DATA_VERSION` in `parse-demo.ts` goes from 2 to 3, so every cached demo is re-parsed on the next backend
  start.
- FR-12 Parse time for a full-length competitive demo grows by no more than 60 s compared with version 2 on the same
  machine, and stays well under `PARSE_TIMEOUT_MS` (5 min) (A-5).
- FR-13 The stored `MatchData` for a 30-round demo grows by no more than 2 MB (A-5).

## Technical analysis
- Affected areas:
  - `backend/src/parser/parse-demo.ts` `parseDemo`:
    - Shots: the `weapon_fire` loop that builds `utility` currently drops non-grenade shots. Keep every firearm shot.
      Speed needs `X`/`Y` at the shot tick and `SPEED_DT` ticks earlier; angles need `pitch`/`yaw` at the shot tick.
    - Visibility pass (back in, design step 5 / plan T-6): one `parseTicks` call for `approximate_spotted_by`,
      `team_num`, `is_alive` over the live round windows, per the spike contract, then span building with
      `SIGHTING_GAP_SEC` = 3.
    - Aim detail pass (design ADR-2): one `parseTicks` call over span starts ∪ shot ticks ∪ (shot ticks − `SPEED_DT`)
      with `X`, `Y`, `pitch`, `yaw`, `active_weapon_name`. No `Z`, duck or enemy-position reads (the old head-position
      geometry is dropped, D-12).
    - `MATCH_DATA_VERSION` 2 -> 3.
  - New analysis module `backend/src/analysis/aim.ts`, alongside `backend/src/analysis/aggregate.ts` `playerStats`.
    Holds the weapon-class map, the hurt-to-fire alias map (spike contract in `dev-log.md` T-1), the max-speed table,
    the constants for A-3, A-4, A-9, A-10, A-11, A-12, and a view-angle helper (angle between two yaw/pitch view
    directions, unit-tested). The blind check reads the existing `MatchData.blinds`. The old `placementError(view, eye,
    head)` with `eyeStand`/`eyeDuck` is not needed.
  - `backend/src/demos/demos.controller.ts`: new aim endpoint and the extended `insights` (design ADR-4).
  - `backend/src/coach/digest.ts` `buildDigest`: one new line (FR-10). The tag-definitions line is unchanged.
  - `backend/src/types.ts` and `frontend/src/app/types.ts` (hand-synced).
  - `frontend/src/app/pages/match/match.component.ts` `Tab` type gains `'aim'`, plus a new tab component next to
    `components/deaths-tab/` and `components/coach-tab/`.
  - `frontend/src/app/pages/insights/insights.component.ts`: new Aim section.
- Data model changes: yes. `MatchData` gains `shots` (now with `pitch`, `yaw`) and `sightings` (slimmed: round, player,
  enemy, start, end, pitch, yaw, weapon; no positions or duck flags). The metrics type has five metrics: `placement`
  (`deg`, `n`; no separate yaw/pitch components), `ttd` (shown as "Time to first hit"; the internal field name is left
  to design), `ttk`, `accuracy`, `counterStrafe`. `MATCH_DATA_VERSION` bump: **yes**.
- API changes: new `GET /api/demos/:id/aim?steamId=` and an extended `GET /api/insights`, per the design. Both honour the
  existing `steamId` override.
- Frontend changes: new Aim tab, new Insights section, five columns in every aim table, state in signals (zoneless app).
  e2e tests under `frontend/e2e/` with fake data in `e2e/support/data.ts`.
- Coach/digest impact: yes, one line (FR-10), roughly 50 extra tokens per review and chat turn (cached system block).
- Storage: no new files under `data/`; the data lives in the existing `parsed_matches` jsonb row. No change to
  `DemosService.remove`.
- Tests: unit tests in `backend/test/aim.test.ts` with synthetic `MatchData` built with the existing `kill()` / `snap()`
  / `match()` helpers, extended with `shot()`, `hurt()` and `sighting()`. No real demo needed.
- Impact on the running plan (for design.md / plan.md):
  - Design step 5 / plan T-6 (parser sightings) is **back in**, with the slimmed `Sighting` (no `pos`, `enemyPos`,
    `ducked`, `enemyDucked`; no `Z` or duck prop in the detail pass). `VIS_STEP` 2 with fallback 4, grid alignment and
    `structOfArrays` per the spike contract. Shots gain `pitch`/`yaw`.
  - T-9: placement uses the new definition (sighting span running at the first hit → angle between P's own view at span
    start and at the first-hit shot; skip rules a-d), replacing the old "visibleFirst"/head-position placement. Time to
    first hit uses the from-first-shot definition (not from sighting). Engagements stay damage-only; sightings do not
    start them. Plan tests about placement (TS-110/TS-111/TS-117/TS-119/TS-121 as far as they concern placement or
    visibility) are rewritten for the new rules instead of removed; tests that assumed TTD starts at the sighting are
    removed. The blind check uses `MatchData.blinds` (design "Spec feedback" 2 stands).
  - Frontend tasks and fixtures: five columns including placement (with "approximate" tooltip); the TTD label becomes
    "Time to first hit".
  - Design R-5 (eye/head height) no longer applies.

## Edge cases
- Viewed player not in the match, or a bot: no metrics; same handling as the deaths endpoint.
- Player who joins late, disconnects or is replaced mid-match: only engagements, shots and sightings while they are
  present count.
- P shoots at E and never hits: no engagement from P's side, so no placement, time to first hit or TTK; the shots count
  as misses for accuracy.
- P damages E, E escapes, P kills E 10 s later: two engagements; TTK only for the one that ends in the kill; each
  engagement can give its own placement sample if a sighting span is running at its first hit.
- Spotted flag turns on at or after P's first hit (about 22 % of kills in the spike) or never: no placement sample for
  that engagement (skip rule a). Time to first hit, TTK and accuracy are unaffected.
- E was visible earlier, disappeared for less than 3 s and reappeared: the merged span starts at the earlier sighting,
  so placement measures from that earlier moment. Accepted, because the spotted flag flickers and the merge is needed.
- Long held angle (E spotted, P holds still for several seconds, then hits): placement is small. That is intended.
- Two enemies fought at once: one engagement per enemy, each with its own sighting span. If P sprayed at enemy A and then
  hit enemy B within the same burst, the burst start counts towards B's time to first hit; placement for B uses B's
  sighting start. Accepted approximation, since shots carry no target.
- One bullet damages two enemies (penetration): one shot, one hit; each enemy's engagement sees the same first-hit shot.
- Shots into the air or at no one (e.g. prefire, spam through smoke): count as shots and misses, and for counter-strafing.
  A prefire burst that ends in a hit within the 500 ms chain counts towards time to first hit.
- AWP or Scout: each shot is its own burst, so sniper time to first hit is almost always 0 (R-7). Placement works the
  same as for other weapons (scoping does not change `yaw`/`pitch`).
- P is holding a knife or grenade when E is spotted and switches to a gun: no placement sample (skip rule b, A-15).
- P blind at the sighting start: no placement sample (skip rule c). Blind at the first hit only does not skip.
- Weapon switched during the fight: the burst chain stops at the switch, so the burst start is the first shot with the
  damaging weapon. Placement class = weapon of the first hit.
- Jumping shots: high horizontal speed, so they count as not counter-strafed. That is intended.
- Overtime and Wingman (2v2): no special handling; the rounds already exist in `MatchData.rounds`.
- Warmup and freeze time: excluded, consistent with `roundOf` in `parse-demo.ts`; sightings are only sampled in live
  round windows.
- Old cached demos: after the bump every `ready` demo is queued again (one at a time) and shows the queued/parsing state
  until done (see States).
- `TICK_RATE` is hard-coded to 64 in `parse-demo.ts`; ms values use `MatchData.tickRate`, so a fix there carries over.

## Risks and unknowns
- R-1 Visibility data: **gate failed, accepted for placement only** (D-8, D-12). On one 24-round Premier demo,
  `approximate_spotted_by` showed the killer seeing the victim at or before the first damage in only 77.7 % of 166
  eligible kills at every-tick sampling (75.3 % at `VIS_STEP` 2; 91 % only with +0.5 s; 8 kills never visible). Time to
  first hit therefore stays from first shot; placement uses the signal knowing it is approximate.
- R-2 Parse cost: low. The spike measured about 4 s extra for the visibility pass plus the detail pass at `VIS_STEP` 2
  (0.8 s for the visibility pass at `VIS_STEP` 4). Adding `pitch`/`yaw`/`active_weapon_name` to the detail pass costs
  little. FR-12 still sets the budget and is measured once.
- R-3 `MatchData` size: the spike estimated about 0.44 MB per 30 rounds for shots plus full sightings; the slimmed
  sighting and two angle fields per shot keep it well under FR-13.
- R-4 Re-parse on upgrade: all existing demos re-parse at startup, sequentially. With many demos the library shows
  "parsing" for a while.
- R-6 Shot/hurt matching: confirmed by the spike (S-4: 100 % of hurts matched a same-weapon shot at 0 ticks, with the
  alias map; S-5: rifle accuracy 20.0 %). The alias map comes from one demo, so it must be easy to extend.
- R-7 Time to first hit measures how quickly the first hit lands once P opens fire (missed opening shots), not reaction
  time. Many samples are 0 (first-bullet hits), so medians can be 0 for good players and for snipers. The tooltip says
  so (A-13).
- R-8 Placement bias (new): because the spotted flag lags real line of sight (median 250 ms before first damage when it
  is on in time, and too late in about 1 in 5 kills), the placement start is later than the true first sight. P has
  already moved part of the way onto E by then, so measured angles are **smaller** (placement looks better) than the
  true values, and the skipped engagements may be the quick-peek duels where placement matters most. Values are not
  comparable with Leetify. Mitigation: "approximate" label in UI and digest; comparisons inside the match share the
  same bias.
- R-9 Placement sample size (new): with about 22 % of kill engagements skipped plus skip rules b-d, a player may have
  around 10 placement samples per match (estimate from the spike: about 130 visible-first kills across 10 players, plus
  non-kill engagements). Per weapon class this often falls under 3, so many class rows will show "not enough data".
  Pooled Insights values are more useful.
- R-10 View angles: `pitch`/`yaw` are the player's view angles as recorded by demoparser2; whether they include recoil
  aim punch has not been checked. A small offset at the first-hit shot is softened by the median. Not blocking.

## Assumptions
A-1 Metrics are computed for all players at parse time, not just the signed-in one (default because `MatchData` is
player-agnostic and the deaths, insights and coach endpoints accept a `steamId` override at request time).
A-3 The engagement gap is 3 s (default because it matches the 3 s window already used for `attackersLast3s` and the
crossfire tag in `death-analyzer.ts`).
A-4 A metric needs at least 3 samples to be shown, overall and per weapon class (default because a median of 1-2 duels
is noise).
A-5 The FR-12/FR-13 budgets (60 s extra parse time, 2 MB extra data) are reasonable for a local tool. A complete
24-round Premier match counts as "full-length" for FR-12 measurements; size is scaled to 30 rounds (default because
both demos available are complete MR12 matches without overtime).
A-7 The "match" value for a metric is computed by pooling the raw samples of all players in the match, the viewed player
included (default because it matches the pooling rule in FR-9 and is not skewed by players with very few samples).
A-8 The weapon-class list in Functional requirements (default because it follows the in-game buy menu; auto-snipers go
to "other" since they play nothing like AWP/Scout).
A-9 A hit is a `player_hurt` by the shooter on an enemy with the same weapon within 0-2 ticks of the shot, after mapping
hurt weapon names to fire names with the alias map from the spike (`m4a1` -> `m4a1_silencer` or `m4a1`, `hkp2000` ->
`usp_silencer`, `deagle` -> `revolver` for R8 shots; fire names lose the `weapon_` prefix) (default because demoparser2
events carry no shot id, and the spike found every matched hurt at a 0-tick delta).
A-10 Only the first shot of a burst (no shot in the previous 300 ms) counts for counter-strafing (default because
follow-up spray shots are fired standing still anyway and would inflate the number).
A-11 "Counter-strafed" = speed <= 34 % of the weapon's max running speed (default because that is the game's threshold
for full standing accuracy; unscoped speed is used for AWP/Scout to keep the table simple).
A-12 The opening-burst chain for time to first hit allows up to 500 ms between consecutive shots, as a separate analysis
constant from A-10's 300 ms (default because deliberate tapping with rifles and pistols runs at roughly 250-450 ms per
shot, while a longer pause usually means a re-peek; tunable without a re-parse).
A-13 The redefined time-to-damage metric is labelled "Time to first hit" in the UI, tooltips, Insights and digest, with
a tooltip that it runs from the first shot of the opening burst and is not reaction time (user answer to Q-9, D-13).
A-14 Sighting spans merge visible samples less than 3 s apart (`SIGHTING_GAP_SEC`, a parser constant, so changing it
needs a re-parse), and the placement start must be strictly before the first-hit tick (default because the spotted flag
flickers, 3 s matches A-3, and a flag that turns on at the hit tick would give about 0° by construction).
A-15 Placement is skipped when P's active weapon at the placement start is not a firearm (default, carried over from the
old FR-5: a player holding a knife, grenade or C4 when the enemy appears is not in an aiming situation, and the switch
flick would dominate the angle; tunable without a re-parse because the weapon is stored on the sighting).
A-16 Placement is skipped when the engagement ends in P's kill flagged `wallbang` or `throughSmoke` (default, carried
over from the old FR-5 as far as the data allows: hurts carry no wallbang/smoke flag, so a non-lethal wallbang or
through-smoke first hit cannot be detected and is counted).

## Open questions
None.

## Decisions
D-1 (Q-1) Metrics in v1: crosshair placement, time to damage, time to kill, plus shooting accuracy (hits / shots) and
counter-strafing (speed when firing). Answer: b. Revised by D-9 (placement removed), D-10 (TTD redefined), D-12
(placement back with a new definition) and D-13 (TTD renamed).
D-2 (Q-2) TTD starts when the enemy first becomes visible to the player (spotted). Fall back to "from first shot at that
enemy" only if the spike shows the visibility data is unusable (see R-1). Answer: a. Fallback triggered by D-8, see D-10.
D-3 (Q-3) Stats appear in a new Aim tab on the match page plus a section on the Insights page. Answer: a.
D-4 (Q-4) The coach digest gets one summary line with the player's values vs the match values (FR-10). Answer: a.
D-5 (Q-5) Breakdown by weapon class: rifle, AWP/Scout, pistol, SMG, other. Answer: a.
D-6 (Q-6) No reference bands; raw values and comparisons only. Answer: a.
D-7 (Q-7) Summary only in v1, no list of individual engagements. Answer: a.
D-8 (T-1 gate, 2026-12-22) The visibility gate failed on S-3: killer visible at or before the first damage in 77.7 % of
166 eligible kills at every-tick sampling (75.3 % at `VIS_STEP` 2), below the 90 % criterion; 91 % only with a +0.5 s
tolerance, 8 kills never visible, median sighting-to-first-damage 250 ms. S-1, S-2, S-4 (with alias map), S-5 and S-6
passed. The user chose to **follow the gate rule** (no relaxed criterion, no tolerance). Consequence: TTD does not use
visibility (D-10); TTK, accuracy and counter-strafing go ahead as specified. The "no visibility data at all" part is
superseded for placement only by D-12.
D-9 (follows from D-8 and R-1) Crosshair placement was removed from v1 because it had no valid start tick without
visibility. **Superseded by D-12.**
D-10 (follows from D-2 and D-8) TTD is measured from P's first shot at E, defined as the start of the opening burst
(A-12), to P's first firearm damage on E. Name: see D-13.
D-11 (design DQ-1 a, plan PQ-1 a) While an outdated demo re-parses, the whole match page shows the queued/parsing state;
the Aim tab's "re-analysing" state is a defensive fallback. The Insights "Re-analysing: <maps>" line also shows under
the empty state.
D-12 (Q-8, user answer 2026-12-22) Crosshair placement is back in v1 with the user's Leetify-style definition: "the
angular difference (in degrees) between your eye angles the moment an enemy first enters your field of view and your
eye angles when you land your first damaging hit on them, aggregated with the median to filter out outliers." Since the
demo has no true line of sight, "first enters your field of view" = the start of the `approximate_spotted_by` sighting
span running at the first hit. Engagements where the flag turns on at or after the first hit, or never, are skipped (not
0°). The metric is labelled approximate (R-8). The T-1 gate result is unchanged (still FAIL); this is a user-accepted
approximate metric, not a passed gate. Parser visibility reads (FR-1, plan T-6) come back. No enemy head position or
eye height is used, so design R-5 does not return. Time to first hit stays from first shot.
D-13 (Q-9, user answer 2026-12-22) The redefined TTD metric is called "Time to first hit" everywhere (UI, Insights,
digest).

## Acceptance criteria
- [x] After upgrading, every previously ready demo is re-parsed once and its stored `version` is 3.
- [x] Parsed `MatchData` v3 contains `shots` (with `speed`, `pitch`, `yaw`) and `sightings` (round, player, enemy,
      start, end, pitch, yaw, weapon) for opponent pairs only; no enemy positions or duck flags are stored.
- [x] Sighting span starts lie on the `VIS_STEP` tick grid (multiples of `VIS_STEP`), and spans of the same pair less
      than 3 s apart are merged.
- [x] For a parsed demo, the Aim tab shows crosshair placement (° with "approximate" tooltip), time to first hit (ms),
      TTK (ms), accuracy (% with hits/shots) and counter-strafing (% and median speed), each with sample counts, for
      the viewed player; the weapon-class table; and the comparison table for every player plus the match row.
- [x] Unit tests cover the view-angle helper: identical angles give 0°, yaw 0° vs 90° gives 90°, yaw 359° vs 1° gives
      2°, a pitch-only change gives the pitch difference.
- [x] Unit tests cover placement: a sighting span starting before the first hit (sample = angle between span-start view
      and first-hit-shot view); a span starting at the first-hit tick (skipped); no span (skipped); a span that ended
      more than 3 s before the first hit (skipped); knife or grenade active at span start (skipped); P blind at span
      start per `MatchData.blinds` (skipped); a wallbang or through-smoke kill (skipped); the median over several
      samples; fewer than 3 samples (`null`).
- [x] Unit tests cover TTK: a one-tap kill (TTK 0), a multi-hit kill (TTK = kill tick minus first-damage tick in ms), a
      wallbang kill (counted), grenade damage (ignored), team damage (ignored), fewer than 3 samples (`null`).
- [x] Unit tests cover time to first hit: a first-bullet hit (0); a burst of misses then a hit (hit tick minus
      burst-start tick in ms); a chain broken by a gap over 500 ms (burst starts after the gap); a chain broken by a
      weapon switch; an engagement with no damage by P (no sample); a wallbang first damage (counted); a sighting long
      before the burst does not change the value.
- [x] Unit tests cover accuracy: a hit at the same tick, a hit 2 ticks later, a miss, a shotgun shot with several hurt
      events (one hit), a team hit (miss), and an aliased weapon name (`m4a1` hurt matching an `m4a1_silencer` shot).
- [x] Unit tests cover counter-strafing: a slow first shot (counted, strafed), a fast first shot (counted, not strafed),
      a spray follow-up within 300 ms (not counted).
- [x] A unit test checks the weapon-class mapping, including that knife, grenade, C4 and zeus are excluded.
- [x] A coach test checks that `buildDigest` contains exactly one aim line with the five values in the FR-10 format
      (including "crosshair placement" and "time to first hit"), and `n/a` for a `null`.
- [x] The Insights page shows the pooled values, the pooled weapon-class table and per-demo values for the viewed player;
      pooled values are computed from raw samples (a test with two demos of different sample counts proves it).
- [x] Parse time and data size for a full-length demo stay within FR-12 and FR-13 (measured once on a real demo, with
      the `VIS_STEP` used noted in the dev log).
- [x] `backend/src/types.ts` and `frontend/src/app/types.ts` contain matching new types (`Shot`, slimmed `Sighting`,
      five-metric `AimMetrics`); `npm run build` passes in both projects.
- [x] No UI text, tooltip or digest line uses "time to damage"; the label is "Time to first hit".
- [x] e2e tests under `frontend/e2e/` cover the Aim tab with fake data (including the placement column and tooltip, the
      "not enough data" and "re-analysing" states) and the Insights Aim section (including the "Re-analysing" line under
      the empty state).
