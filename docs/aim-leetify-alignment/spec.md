# Aim stats aligned with Leetify (line of sight from map geometry, Leetify filters, spray and headshot accuracy)

Status: Ready
Last updated: 2026-12-23 (update pass 4: T-16b gate, V-2/V-3 lower bounds relaxed, see D-15. Update pass 3: Q-5..Q-7 answered, see D-12..D-14. Before that, update pass 2: spike GATE
failed, user chose "Add map line of sight now", see D-5; spike facts folded in as D-6..D-10)

## Request
"After the current task, I think we need to recalculate aim stats since it quite not correct. Maybe you can research
how leetify aim calculated and apply it to our application?"

History of answers (coordinator session):
- The stats that look wrong are crosshair placement, time to damage / time to first hit, accuracy and counter-strafing.
- First approach: "Leetify filters + better spotting" without map collision data (radar flag plus a view cone). Q-1..Q-4
  answered (D-1..D-4). Design DQ-1..DQ-3 and plan PQ-1..PQ-3 answered (D-6..D-11).
- The validation spike (dev-log T-1..T-3, `spike/t3-output.txt`) ended `GATE: fail`: first-sight coverage 77.9 / 84.6 /
  67.9 % (inferno / anubis / dust2), because 16-30 % of eligible kills have no radar-flag span for the killer-victim
  pair at all, and the view cone without walls runs to the lookback cap. Everything else passed.
- User decision after the gate: **"Add map line of sight now"** (D-5). Rejected: accept about 65 % flag-only coverage;
  ship only the shot stats; stop.
- Q-5..Q-7 answered (D-12..D-14): unsupported maps show "–" for the five sight-based stats; geometry may come from the
  CS2 install, a one-time community dataset download or a one-time manual conversion with an external tool; smoke
  blocks sight with an approximate cloud.

## Problem and goal
The v3 aim stats (`docs/aim-mechanics-stats/`) don't match Leetify, because "first sight" comes from the
`approximate_spotted_by` radar flag. The spike proved that the flag can't be repaired with parameters: it is missing
for 16-30 % of kills, and lags real sight when present. A cone test without walls can't tell an enemy behind a wall
from a visible one.

Goal: decide "P can see E" the way Leetify does, with a **line-of-sight test against the map's geometry** (line of
sight to any part of the enemy's body or gun, while the enemy is in the player's field of view). From that, compute
Leetify's six aim stats with Leetify's rules: crosshair placement, time to damage, accuracy (enemy spotted), spray
accuracy, headshot accuracy, counter-strafing. Time to kill is gone (D-4). Success: first sight exists for at least
90 % of eligible kills on each library demo, the medians land in Leetify-like ranges, and on the match the user also
has on Leetify the differences per stat are reported (D-3).

Leetify sources (glossary 2021, spotting post 2020, benchmarks 2024, details may have changed since):
https://leetify.com/blog/leetify-stats-glossary , https://leetify.com/blog/enemy-actually-spotted/ ,
https://leetify.com/blog/cs2-benchmarks/

## Scope
In scope:
- **Map geometry**: a per-map collision mesh, obtained by a method the architect picks within the constraints in
  FR-1..FR-6 and D-13, stored locally outside git, loaded in the parse child.
- **Line-of-sight (LOS) sightings** computed in the parser for every opposite-side pair, on the `VIS_STEP` grid of live
  rounds. First sight (FS) = the start of a LOS span. The radar flag is no longer the source of sight (D-5, A-2).
- Smoke clouds as occluders, approximate cloud from pop to fade (D-14, A-9).
- Redefined stats per Leetify (crosshair placement, time to damage, accuracy while an enemy is in sight,
  counter-strafing) and the new stats spray accuracy and headshot accuracy.
- Removal of time to kill end to end (D-4).
- Parser changes and `MATCH_DATA_VERSION` 3 -> 4 (v4 never shipped, so the number stays 4).
- A **new validation spike** with new pass criteria (FR-20), gating all product code again (D-2 carried over).
- Aim tab, Insights Aim section, comparison tables and digest line for the six stats.
- Behaviour for demos on maps without geometry (D-12).

Out of scope:
- Any radar-flag fallback for maps without geometry (rejected in D-12), and storing radar-flag spans in v4 (A-17).
- The flag-plus-cone first-sight estimate from update pass 1 (retired by D-5; its constants `CONE_YAW_DEG`,
  `LOOKBACK_SEC` and `FLAG_LATE_SEC` are not used).
- Doors, breakable glass and other moving or breakable props, beyond what the static collision mesh contains (R-4).
- Molotov fire, flashbang whiteout and other non-smoke effects as occluders (flash is handled by the blind skip rule).
- Scoped field of view (AWP/Scout zoom) and per-player FOV or resolution settings (A-5).
- Leetify's Aim Rating, reference bands or colouring, pass/fail thresholds for the Leetify comparison (V-8), reaction
  time, lists of individual engagements.
- A map viewer or 3D display of the geometry.
- Committing or redistributing map geometry files (FR-4).

## User-facing behavior
1. The user opens a parsed match and goes to the **Aim** tab (Overview / Deaths / Aim / Coach, as now).
2. The summary card shows six values with sample counts (example values):
   - Crosshair placement: median degrees ("8.1°, 24 duels"). Tooltip: "Angle the player's aim moved between first
     seeing the enemy and the first hit. Lower is better. First sight comes from line of sight on the map, so it is
     close to but not exactly what the player saw."
   - Time to damage: median ms ("560 ms, 21 duels"). Tooltip: "Time from first seeing the enemy to the first damage.
     Values of 1 s or more are left out (held angles, trigger discipline). Not reaction time: it combines placement,
     reaction, accuracy and fire rate."
   - Accuracy (enemy spotted): percent ("31 %, 70 / 226 shots"). Tooltip: "Hits divided by shots fired while an enemy
     was in sight. Shots with no enemy in sight (spam, prefires through walls or smoke) are left out."
   - Spray accuracy: percent ("24 %, 30 / 125 spray shots"). Tooltip: "Rifles only. Hits divided by shots in sprays of
     3 or more shots, while an enemy was in sight."
   - Headshot accuracy: percent ("18 %, 13 / 71 hits"). Tooltip: "Share of hits that hit the head. AWP hits are left
     out."
   - Counter-strafing: percent plus median speed ("78 %, median 21 u/s, 180 shots"). Tooltip: "Rifles only. Share of
     shots fired while an enemy was in sight at under 34 % of the weapon's top speed. Crouched shots are left out."
   - The muted note stays: "Approximate values from the demo."
   - No "Time to first hit" and no "Time to kill" value.
3. The weapon-class table has the same six columns in that order; the time-to-damage header is `TTD ms` with the hover
   title "Time to damage" (D-10). Rifle-only stats show "–" in non-rifle rows. The "TTK ms" column is gone.
4. The comparison table (every player plus the "match" row) has the same six columns.
5. Insights: the pooled card, the pooled class table and the per-demo table show the same six values.
6. **Map without geometry** (D-12): the five sight-based stats (crosshair placement, time to damage, accuracy, spray
   accuracy, counter-strafing) show "–" in the summary card, the weapon-class table and the comparison table (every
   player and the "match" row), and the summary card shows the muted note "Not available on this map (no map data)".
   Headshot accuracy is still shown everywhere. In Insights, those demos add only to headshot accuracy in the pooled
   card and the pooled class table; their per-demo row shows "–" for the five values; and a muted line says
   "Sight-based aim stats leave out N demos on maps without map data: <maps>". The digest writes `n/a` for the five
   values. No rough estimate from the radar flag is shown.
7. **Geometry missing at parse time but added later** (e.g. the user finishes the geometry setup): the affected demos
   re-parse once (FR-9) and show the existing queued/parsing state meanwhile.
8. States otherwise unchanged (queued/parsing, re-analysing, "not enough data" under 3 samples, the Insights
   "Re-analysing: <maps>" line). After the upgrade every demo re-parses once (version 4).

## Functional requirements
Definitions (everything not listed keeps its definition from `docs/aim-mechanics-stats/spec.md`: weapon class, shot,
hit with the alias map, engagement, first-hit shot). "Time to first hit" and "time to kill" are retired (D-1, D-4).

- **Eye point** of P: P's position + 64 units up, 46 when ducked (`duck_amount > 0.5`) (A-4).
- **Target points** of E (A-4): a small fixed set of points approximating E's body and gun, built from E's position,
  duck state and view direction, at least head, upper chest, pelvis, both feet level and the gun muzzle area. Exact
  offsets left to design and checked in the spike.
- **In field of view**: the direction from P's eye to a target point is within `FOV_HALF_YAW_DEG` horizontally and
  `FOV_HALF_PITCH_DEG` vertically of P's view direction, yaw wrap handled (A-5).
- **Visible at tick t**: both alive, opposite teams, and at least one target point is in P's field of view with a
  segment from P's eye to it that hits no map geometry and no active smoke cloud (A-9).
- **LOS span**: consecutive visible grid ticks of a (P, E) pair, samples merged across gaps up to `LOS_MERGE_SEC`
  (A-7), never across a round boundary. Span start = **first sight (FS)**.
- **Sighting window**: from FS to span end + `RECENT_SEC` (1 s, analysis-side).
- **Enemy in sight at tick t**: P has a sighting window on any enemy containing t.
- **First sight of an engagement** (rule A, D-6): FS of the latest LOS span of E by P with FS before P's first-hit tick
  and end + `SIGHTING_GAP_SEC` (3 s, analysis-side) >= the first-hit tick. A re-entered engagement keeps the original
  first sight. No late-flag rule.
- **Skip rules** for placement and time to damage: no first sight; P's active weapon at FS is not a firearm; P is blind
  at FS (`MatchData.blinds`); the engagement ends in P's kill flagged `wallbang` or `throughSmoke`.
- **Crosshair placement**: angle between P's view at FS and at the first-hit shot (`viewAngleDeg`), median, 0.1°.
- **Time to damage** (D-1, D-6): ms from FS to P's first firearm damage on E in the engagement; samples >= 1000 ms
  dropped (not in `n`); median, whole ms; weapon class = weapon on the first damage.
- **Accuracy (enemy spotted)**: hits ÷ shots over P's firearm shots fired while an enemy is in sight (pooled ratio).
- **Spray**: 3+ consecutive rifle shots by P, same weapon, same round, each <= `SPRAY_GAP_MS` (200 ms) after the
  previous one.
- **Spray accuracy**: hits ÷ shots over spray shots fired while an enemy is in sight. Rifles only.
- **Headshot accuracy** (D-7): head hits ÷ hits, over P's hit shots with any firearm except the AWP, in sight or not. A
  hit shot is a head hit when a linked `player_hurt` has `hitgroup === 'head'`. Neck is not head.
- **Counter-strafing**: every rifle shot by P fired while an enemy is in sight and not ducked counts. Strafed = speed
  <= 34 % of the weapon's top speed (`STRAFE_FRACTION`, `MAX_SPEED`); shots above `MAX_PLAUSIBLE_SPEED_FACTOR` x top
  speed excluded. Percent plus median speed.
- **Speed at the shot** (D-8): horizontal length of `velocity_X` / `velocity_Y` at the shot tick.

Map geometry:
- FR-1 Supported maps: at least `de_inferno`, `de_anubis` and `de_dust2` (the three library maps). Every other current
  Active Duty map the chosen source provides is supported too (A-11). Maps are matched by `MatchData.map`.
- FR-2 Geometry source (D-13): the architect picks one or a combination of (a) files read from the user's own CS2
  install, (b) a one-time download of a public community dataset, (c) a one-time manual conversion step the user runs
  with an external tool. The design must state the source, its license or terms, the one-time setup steps (who runs
  them, how long, which tool and version if (c)), and how a CS2 map update is detected. An external conversion tool is
  not committed to the repo (A-18).
- FR-3 Local only at runtime: parsing never needs network access. Any download or conversion is a one-time setup step
  that the user starts (A-12).
- FR-4 Geometry files are never committed to git and never shipped in the repo; the storage path is gitignored. Agents
  (spike, implementation, tests) never write to `data/`. The spike reads geometry from a path given on its command line
  (outside `data/`, gitignored or outside the repo). Tests use small synthetic geometry built in code.
- FR-5 Storage location: decided in design (A-13 default: `data/maps/`, written only by the app's own setup step or by
  the user). Demo removal (`DemosService.remove`) does not touch geometry (shared per map).
- FR-6 Size limits (A-14): at most 100 MB on disk per map and 1 GB for all maps together; the loaded geometry plus any
  acceleration structure (e.g. a BVH) adds at most 700 MB to the parse child, peak child RSS at most 2 GB.
- FR-7 Every v4 `MatchData` records which geometry was used: map plus a geometry id (e.g. a content hash), or `null`
  when no geometry was available. Field name left to design.

Parser and data:
- FR-8 The parser computes LOS spans in the parse child from the existing visibility `parseTicks` read on the
  `VIS_STEP` grid of live rounds, widened with `X`, `Y`, `Z`, `pitch`, `yaw`, `duck_amount`, `is_alive`, `team_num`
  (`structOfArrays: true`), plus smoke detonation and expiry events (D-14). Per-tick data is not stored.
- FR-9 At startup, a ready demo re-parses when its `version` differs from `MATCH_DATA_VERSION` (as today), **or** when
  its recorded geometry id (FR-7) differs from the geometry now available for its map (including `null` -> available,
  and a changed id after a map update).
- FR-10 The parser stores, per LOS span: round, player, enemy, FS tick, end tick, P's pitch and yaw at FS, P's active
  weapon at FS. Field names and layout left to design. Radar-flag spans are not stored in v4 (D-12, A-17). On a map
  without geometry, no LOS spans are stored and the geometry id is `null`.
- FR-11 Every stored shot gains `ducked` (`duck_amount > 0.5`), and `speed` comes from velocity (D-8).
- FR-12 Every stored hurt gains its hitgroup (field `hitgroup`, normalised to a small string set including `head` and
  `neck`) (D-9).
- FR-13 `MATCH_DATA_VERSION` in `backend/src/parser/constants.ts` goes from 3 to 4. Changing `VIS_STEP`,
  `LOS_MERGE_SEC`, the FOV, eye or target-point constants or the smoke model needs a further bump.
- FR-14 Cost (A-15): on a 24-round demo, median parse time grows by at most 30 s over v3 on the same machine (v3
  median 2900 ms on `b613b969282fd665.dem`, dev-log T-1), including geometry load and any acceleration-structure
  build. Stored `MatchData` grows by at most 1 MB over v3, scaled to 30 rounds. Parse stays far under
  `PARSE_TIMEOUT_MS` (5 min).

Analysis, API, UI, digest:
- FR-15 All stats are computed on request from cached `MatchData` in `backend/src/analysis/aim.ts`, overall and per
  weapon class, each with its sample count; fewer than 3 samples gives `null`.
- FR-16 `GET /api/demos/:id/aim` and `GET /api/insights` return the six stats in the existing shape. `AimMetrics`
  gains spray accuracy and headshot accuracy, `firstHit` becomes time to damage, `ttk` is removed. The aim response
  tells the client when the demo had no geometry, and the Insights response lists the demos (and maps) left out of
  the sight-based stats, so the client can render behaviour 6. On such a demo the five sight-based values are `null`
  regardless of sample count. Names left to design.
- FR-17 The digest line in `buildDigest` lists the six overall values with the match value in brackets, e.g.
  `Aim (approximate; match value in brackets): crosshair placement 8.1° (9.4°), time to damage 560 ms (610), accuracy
  while an enemy was in sight 31% (27%), spray accuracy 24% (21%), headshot accuracy 18% (15%), counter-strafed shots
  78% (74%).` `null` is `n/a`. Exactly one aim line; no "time to first hit", no "time to kill".
- FR-18 UI labels and tooltips follow "User-facing behavior". No UI text names Leetify. "Time to first hit", "time to
  kill" and "TTK" appear in no UI text, tooltip or digest line; "Time to damage" is used (D-1).
- FR-19 Time to kill is removed end to end (D-4): no `ttk` samples, no `ttk` in `AimMetrics` (both `types.ts`), no
  summary value, column, Insights value or digest phrase; TTK-only tests deleted or rewritten.

Validation:
- FR-20 Before any product code change, a new validation spike (read-only on every demo in `data/demos/`, no backend or
  database, geometry from a path outside `data/`) runs V-1..V-9 below and writes the results and a GATE line to the
  dev log. The previous spike's settled facts (D-6..D-9, V-7 cost of the non-LOS reads) are not re-measured.

## Validation spike (FR-20)
"Eligible kill" = the T-1 definition (non-wallbang, non-smoke kill by P on an opposite-side E with a firearm hurt by P
on E). Ranges come from the user's Leetify dust2 screenshot (design.md "Spike plan", a match not in the library),
widened because it is a different match (A-16).

- V-0 Geometry: obtained for the three library maps by the designed method; file size, load and build time, memory.
  Smoke events: whether detonation and expiry events with a 3D position are present in each library demo, and how
  many smokes per demo (D-14, R-6). Not gated; if they are missing, the spike reports it and V-6 runs without smoke.
- V-1 Coverage: a LOS first sight strictly before the first damage for >= 90 % of eligible kills, per demo (flag-only
  was 77.9 / 84.6 / 67.9 %).
- V-2 Time to damage: match-pooled median (rule A, fights under 1 s) between 400 and 750 ms per demo (screenshot
  500-680). Share of fights >= 1 s reported. (Lower bound lowered from 450 ms by user decision after T-16b: inferno
  gave 438 ms (rule B also 438), anubis and dust2 484 ms; the miss was 12 ms on the only failing demo while V-1, V-4,
  V-5 and V-9 passed with margin on all three maps; upper bound unchanged, see D-15.)
- V-3 Crosshair placement: match-pooled median between 4.5° and 13.0° per demo (screenshot 5.52-12.17). (Lower bound
  lowered from 5.0° by user decision after T-16b: inferno and dust2 gave 4.9°, anubis 6.6°; the miss was 0.1°, within
  measurement noise on 137 kills; upper bound unchanged, see D-15.)
- V-4 Geometry sanity: for eligible kills, the killer has LOS to the victim at the kill tick or within the 2 grid ticks
  before it in >= 90 % of cases, per demo. Wallbang kills: share with no LOS reported (expected high). (Bar lowered
  from 95 % by user decision after M0: anubis gave 92.6 % with the r 144 smoke sphere vs 97.5 % geometry only, smoke
  over-blocking being the only cause, aim stats barely moved (in-sight accuracy 21.7 vs 21.6 %, strafe 65.2 vs 64.2 %);
  the smoke model stays as designed and the on-screen sample counts remain visible.)
- V-5 Flag cross-check: share of radar-flag spans that overlap a LOS span (>= 85 % per demo), and the median and p90 of
  (flag start − LOS FS) for overlapping spans (expected 0-500 ms, Leetify's stated flag lag).
- V-6 Filters, reported against the screenshot ranges (not gated): accuracy in sight (21-46 %), spray (17-53 %),
  headshot H (5-24 %), counter-strafing (65-90 %), all-shots accuracy, share of shots kept by the in-sight filter; with
  and without smoke occlusion.
- V-7 Sensitivity: V-1..V-4 for `FOV_HALF_YAW_DEG` 45 / 53 and for target points "body only" vs "body and gun";
  chosen values recorded with the reason.
- V-8 Leetify comparison (D-3): our value, Leetify's value and the difference for each of the six stats, for the
  library match the user names (P-1, D-11). Not gated; pending until the numbers arrive.
- V-9 Cost: parse time, child peak RSS, `MatchData` size and geometry size against FR-6 and FR-14.

**Gate** (D-2 carried over to the new method):
- Pass: V-0 done, V-1 >= 90 % on each demo, V-2, V-3, V-4 and V-5 in their bars on each demo, V-9 within FR-6 and
  FR-14. Proceed.
- Fallback pass: as pass, but V-1 between 85 and 90 % on some demo. Proceed with duels without first sight skipped;
  the dev log records the coverage per demo.
- Fail: anything else, including geometry that can't be obtained for one of the three maps. Stop after the spike and
  return the numbers to the user; no parser or analysis change starts.
- V-8 never blocks the gate.

## Technical analysis
- Affected areas:
  - New geometry module(s) under `backend/src/parser/` (loading, ray or segment test, smoke occluders) and a setup path
    for obtaining geometry (script or service, decided in design). Possibly a new env value read through
    `backend/src/config/env.ts` (e.g. CS2 install path), never at module load.
  - `backend/src/parser/parse-demo.ts` `parseDemo`: widened visibility read, LOS spans instead of
    `buildSightingSpans` over the flag, smoke events, `ducked` and velocity on shots (detail pass), `hitgroup` on hurts
    (`player_hurt` loop), geometry id on the result.
  - `backend/src/parser/parse-child.ts` / `parse-runner.ts`: geometry loaded in the child; memory headroom (FR-6).
  - `backend/src/parser/constants.ts`: `MATCH_DATA_VERSION` 4, `LOS_MERGE_SEC`, FOV and body constants;
    `SIGHTING_GAP_SEC` becomes analysis-only (design ADR-5).
  - `backend/src/demos/demos.service.ts` startup re-queue (line ~100): also compare the geometry id (FR-9).
  - `backend/src/analysis/aim.ts`: `shotPass`, `collectAimSamples`, `AimSamples`, `pooled`, `metrics`, `summarizeAim`,
    constants `RECENT_SEC`, `SPRAY_GAP_MS`, `TTD_MAX_MS`; TTK block removed; no-geometry handling.
  - `backend/src/coach/digest.ts` `buildDigest` aim line.
  - `backend/src/types.ts` and `frontend/src/app/types.ts`: `Sighting` (now a LOS span), `Shot`, `Hurt`, `MatchData`
    (geometry id), `AimMetrics`, and whatever marks "no geometry" in `AimResponse` / `InsightsResponse`.
  - Frontend: `aim-format.ts`, `components/aim-summary/`, `components/aim-table/`, `aim-tab/`,
    `pages/insights/insights.component.*`.
  - Tests: `backend/test/aim.test.ts`, `aim-api.test.ts`, `parse-aim.test.ts`, `digest.test.ts`,
    `helpers/match-builders.ts`, `demos.test.ts` (TS-129 3 -> 4, plus geometry re-parse), `json-import.test.ts`, new
    geometry/LOS tests; `frontend/e2e/aim.spec.ts`, `insights.spec.ts`, `support/data.ts`.
  - `.gitignore` (geometry path), `CLAUDE.md` and `README.md` (geometry setup, constants sentence, aim stats).
- Data model changes: yes. `MATCH_DATA_VERSION` 3 -> 4. `Sighting` is a LOS span (start = FS), `Shot.ducked`,
  `Hurt.hitgroup`, `MatchData` geometry id, `AimMetrics` reshaped.
- API changes: no new endpoints for the stats; `AimMetrics` shape and a no-geometry marker change in
  `/api/demos/:id/aim` and `/api/insights`. A geometry setup or status endpoint only if the design picks an in-app setup.
- Frontend changes: six stats everywhere, new tooltips, TTK removed, no-geometry note and Insights left-out line
  (D-12). State in signals.
- Coach/digest impact: yes, one aim line, about 15-25 more tokens per review and chat turn.
- Storage: new geometry files (FR-4, FR-5); no per-demo files; `DemosService.remove` unchanged.
- Is the data in the demo? Positions, view angles, `duck_amount`, velocity and `hitgroup` are confirmed (dev-log T-1).
  Smoke detonation position and expiry in `@laihoe/demoparser2` (`smokegrenade_detonate` / `smokegrenade_expired`
  with x, y, z) are **not yet checked** (R-6, checked in V-0). Map geometry is **not** in the demo (R-1).

## Edge cases
- Enemy visible only through a gap (window, under a door, box corner): visible if any target point has a clear segment.
- Enemy behind a thin wall or a wallbangable surface: not visible (geometry blocks); a wallbang kill is skipped anyway.
- Enemy behind P or outside the FOV but with clear LOS: not visible until he enters the FOV (Leetify "first appearance
  in your field of view").
- LOS flickers while E moves past a pillar: gaps up to `LOS_MERGE_SEC` merge; longer gaps start a new span, and rule A
  then takes the later span if it starts before the first hit.
- Enemy visible through smoke edges: the smoke model decides (A-9); kills flagged `throughSmoke` are skipped.
- Both players in one smoke, or P inside a smoke: segments starting inside a cloud count as blocked (A-9).
- Maps without geometry, workshop or Wingman maps not supported: behaviour 6 (D-12).
- Smoke data missing or unreadable in a demo on a supported map: walls still block; the design states whether the
  demo is treated as supported (smoke-free LOS) and the spike reports how often it happens (R-6).
- Insights where every demo is on an unsupported map: the five pooled values are "–", headshot accuracy is shown.
- Geometry from a different map version than the demo: misaligned walls; detected only if the source carries a
  version (R-3). V-4 shows the effect on the library demos.
- LOS first sight after the first hit (geometry gap, damage through a non-flagged thin surface): no sample for that
  duel.
- Time to damage of 1 s or more: dropped.
- Two enemies at once: each engagement uses its own first sight; a shot is "in sight" if any enemy is.
- AWP and Scout: no spray or counter-strafing; AWP hits left out of headshot accuracy, Scout hits counted.
- Crouched rifle shots: out of counter-strafing, in accuracy and spray accuracy. Jumping shots: not strafed.
- Shotgun with several pellet hurts: one hit; head hit if any pellet hit the head.
- Old v3 caches, and demos parsed before geometry existed: re-parsed once at startup (FR-9).

## Risks and unknowns
- R-1 Geometry source (main unknown, for the architect): options include extracting the physics/collision mesh from
  the user's own CS2 install (VPK; Source 2 resource formats, likely needing a parser or an external converter), a
  community-published mesh dataset (for example the per-map triangle files some open-source CS2 analysis tools
  publish), or a one-time conversion step with an external tool. Each has unknowns: format support in Node, setup
  effort, how complete the mesh is (clip brushes, player-only clips that don't block sight), and whether the dataset
  is maintained for map updates.
- R-2 Licensing: map geometry is Valve's content. Reading the user's own installed files locally is the lowest risk;
  a third-party dataset needs its terms checked; nothing derived from map files is committed or redistributed (FR-4).
- R-3 Map updates: Valve changes maps; a stale mesh misplaces walls. Needs a geometry id (FR-7, FR-9) and, if possible,
  a check against the game build in the demo header.
- R-4 Static mesh only: doors, breakable vents and glass, and player-clip vs. visibility differences can give wrong
  answers in a few spots. V-4 measures the overall effect.
- R-5 Performance: about 62,700 grid ticks per 24-round demo, up to 25 opposite pairs each way per tick and several
  target points per pair. Without FOV prefiltering, early exit on the first clear point and an acceleration structure
  (BVH), this can reach tens of millions of segment tests in JavaScript. Native or WASM code would be a new dependency.
  The child is spawned per parse, so any build step is paid per demo unless cached.
- R-6 Smoke data: detonation and expiry events with a 3D position are expected but not checked; the cloud shape is an
  approximation either way.
- R-7 Leetify's exact visibility rules (FOV, body points, smoke handling, merge) are unpublished; numbers can differ.
  Leetify's definitions may also have changed since 2020-2021.
- R-8 Bigger job: new data, a new design and a new spike; the previous plan (13 tasks, about 27 h) no longer holds.
  plan.md must be redone after design.
- R-9 V-8 is one match for one player; display rounding on Leetify makes small differences meaningless.
- R-10 Smaller samples from the in-sight filter and rifle-only rules: more "not enough data" rows.

## Assumptions
A-1 LOS is computed in the parser and only spans are stored (default because per-tick poses for 10 players are
several MB per demo; cost: retuning needs a re-parse, FR-13).
A-2 LOS is the only source of sight on maps with geometry; the radar flag is not combined with it (no OR fallback)
and is used only as the V-5 cross-check (default because the flag lags and the spike showed it is missing for 16-30 %
of kills, so mixing it in would bring its bias back; Leetify itself moved from the flag to its own visibility check).
A-3 The engagement selection is rule A (D-6) applied to LOS spans; DQ-1's "switch to rule B if A is out of range and B
in range" still applies in the new spike (default because it is the same selection over better spans).
A-4 Eye 64 / 46 units; target points from E's origin with standing and ducked heights and a gun point ahead of the
chest along E's yaw (default because demos carry no bone positions; a few fixed points are close to Leetify's "any
part of the body or gun").
A-5 FOV: `FOV_HALF_YAW_DEG` 53 and `FOV_HALF_PITCH_DEG` 37, unscoped, final values by V-7 (default because CS2's
default 90° at 4:3 is about 106° x 74° at 16:9, the common aspect ratio).
A-6 LOS is tested on the `VIS_STEP` grid (2 ticks, about 31 ms at 64 tick) (default because the time-to-damage
resolution is already bounded by it, and a finer grid doubles the cost).
A-7 `LOS_MERGE_SEC` 0.25 s (default because the flag spike found gaps cluster under 0.25 s or over 0.5 s; final value
checked in the spike).
A-8 `RECENT_SEC` 1.0 s, `SPRAY_GAP_MS` 200, `TTD_MAX_MS` 1000, `SIGHTING_GAP_SEC` 3 s analysis-side (carried over).
A-9 The smoke cloud (D-14) is modelled as a simple shape (e.g. a sphere or capsule about 144 units in radius) from
detonation to expiry; exact shape and size left to design (default because demos carry no volumetric smoke data and a
fixed shape is the cheapest approximation).
A-10 Kills flagged `wallbang` or `throughSmoke` are still skipped for placement and time to damage, regardless of LOS
(default because the kill flags are the engine's own evidence).
A-11 Supported maps = the three library maps plus whatever Active Duty maps the chosen source provides (default
because the source, not the code, limits coverage; the user fetches Valve matches on any map).
A-12 Setup may need network once (if the chosen source is a download), parsing never does (default because the app is
local-only but already talks to Steam and Anthropic).
A-13 Runtime geometry lives in `data/maps/` (gitignored with the rest of `data/`), written only by the app's setup
step or the user (default because `data/` is already the private, gitignored store; the design may pick another
gitignored path).
A-14 Size limits in FR-6: 100 MB per map, 1 GB total, +700 MB child memory, 2 GB peak (default because T-1 measured a
1.36 GB peak in the same process with the widened read, and a desktop machine running the app has a few GB free).
A-15 Parse-time budget +30 s per 24-round demo (default because v3 takes about 3 s, a library re-parse of 50 demos then
takes under 30 min, and it stays far under the 5 min timeout).
A-16 Gate ranges widened from the screenshot (TTD 400-750 ms, placement 4.5-13.0°; lower bounds lowered from 450 ms
and 5.0°, see V-2, V-3 and D-15) because the screenshot is a different match on one map; V-4 >= 90 % (lowered from
95 %, see V-4) and V-5 >= 85 % catch broken or misaligned geometry.
A-17 The parser stops storing radar-flag spans (follows from D-12; default because nothing else reads `sightings`:
only `backend/src/analysis/aim.ts` does). The V-5 cross-check reads the flag inside the spike only.
A-18 If the design picks a manual conversion with an external tool (D-13 c), the tool is installed by the user outside
the repo and is not an npm dependency of the app; the docs name the tool, version and exact steps (default because
the user chose a manual one-time step, and bundling third-party tools raises licensing and size questions).

## Open questions
None blocking.

Pending input (non-blocking, needed for V-8):
- P-1 Leetify's six aim values for the user's own player in one match already in `data/demos/` (D-3, D-11).

## Decisions
D-1 (Q-1) "Time to first hit" is replaced by **time to damage**: first sight to first firearm damage, samples of 1 s or
more dropped, median. Reverses D-13 of `docs/aim-mechanics-stats/spec.md`.

D-2 (Q-2) Spike gate fallback: below 90 % but at least 85 % coverage on each demo, with the other bars met, proceeds
(duels without first sight skipped); otherwise stop and return to the user. Carried over unchanged to the LOS spike
(not re-asked: the user's intent, "stop and ask me on fail", applies equally).

D-3 (Q-3) The user will send Leetify numbers for a library match; the comparison (V-8) reports differences without a
pass threshold and doesn't block the gate.

D-4 (Q-4) **Time to kill is dropped** everywhere (FR-19). The aim set is exactly Leetify's six stats.

D-5 (gate decision, 2026-12-22) After `GATE: fail` (flag coverage 77.9 / 84.6 / 67.9 %), the user chose **"Add map line
of sight now"**: first sight and "enemy in sight" come from a line-of-sight test against map geometry. The flag-plus-cone
estimate is retired. Accepted: a larger job with new data, a new design and a new spike.

D-6 (DQ-1 = switch rules; spike T-2) Engagement first sight uses **rule A** (latest span still running at the first
hit). Rule A was in range on every demo (672 / 719 / 641 ms); rule B differed by 0-16 ms. DQ-1's switch rule still
applies in the LOS spike (A-3).

D-7 (DQ-2 = follow Leetify; spike T-3) Headshot accuracy is **H = head hits ÷ hits** (AWP excluded, neck not head).
Head ÷ shots came out 3.1-3.5 %, under Leetify's 5-24 %; H came out 13.9-17.4 %, inside. PQ-1 does not apply.

D-8 (ADR-4, spike T-1) Speed at the shot = **engine velocity** (`velocity_X` / `velocity_Y`): 95 % or more of
standing shots read under 10 u/s, median within 2.4 u/s of the 2-tick delta.

D-9 (spike T-1) The `player_hurt` hitgroup field is `hitgroup` (string), head value `head`; `neck` is separate;
`generic` is grenade-type damage.

D-10 (DQ-3) The time-to-damage table header is `TTD ms` with the hover title "Time to damage".

D-11 (PQ-2, PQ-3) The final live re-parse and walkthrough on the real database are run by the verifier only after the
user's explicit OK. The Leetify numbers (P-1) will be for a match already in `data/demos/`.

D-12 (Q-5 = a) On a demo whose map has no geometry, the five sight-based stats show "–" with "Not available on this
map"; headshot accuracy is still shown; Insights pools the five sight-based stats only over supported demos and names
the left-out maps. No radar-flag fallback (behaviour 6, FR-10, FR-16).

D-13 (Q-6 = c) Geometry may come from the user's CS2 install, a one-time download of a public community dataset, or a
one-time manual conversion step the user runs with an external tool. Parsing stays offline; geometry is never
committed to git (FR-2..FR-4).

D-14 (Q-7 = a) Smoke clouds block line of sight, with an approximate cloud from pop (detonation) to fade (expiry)
(A-9, FR-8).

D-15 (T-16b gate decision, 2026-12-23) The T-16b gate read fail only at the edge of two bars: V-2 (rule A) 438 / 484 /
484 ms and V-3 4.9 / 6.6 / 4.9° (inferno / anubis / dust2), while V-1 (96.4 / 93.8 / 94.2 %), V-4 (96.4 / 92.6 /
92.7 %), V-5 (95.3 / 95.1 / 95.0 %) and V-9 passed on all three maps. The user chose **"Relax the bars"**: V-2 lower
bound 450 -> 400 ms, V-3 lower bound 5.0 -> 4.5°, upper bounds unchanged. With these bars the T-16b numbers meet the
gate. Rejected: LOS_MERGE_SEC=0.5 for V-3 (still needs a V-2 change), re-tuning the cell on three demos (another spike
pass, overfitting risk).

## Acceptance criteria
- [ ] The dev log has the new spike's V-0..V-7 and V-9 per demo, the chosen FOV and target-point set with the reason,
      and a GATE line (pass / fallback pass / fail) per D-2; V-8 present or marked pending.
- [ ] No geometry file is in git; `git status` after setup shows none; agents wrote nothing to `data/`.
- [ ] After upgrading, every previously ready demo re-parses once and its stored `version` is 4; a demo parsed without
      geometry re-parses once after geometry for its map becomes available; a changed geometry id triggers a re-parse.
- [ ] v4 `MatchData` records the geometry id or `null`; sightings are LOS spans with FS, end, P's view and weapon at FS;
      shots carry `ducked` and velocity speed; hurts carry `hitgroup`.
- [ ] Unit tests (LOS, synthetic geometry): a wall between P and E blocks; an open line is visible; only the head above
      a low wall still counts as visible; an enemy behind P with clear LOS is not visible; yaw wrap (359° view, enemy
      at 1°) is inside the FOV; ducked P uses the lower eye; a smoke cloud blocks from detonation, does not block
      before detonation, and stops blocking at expiry; a segment starting inside a cloud is blocked.
- [ ] Unit tests (spans): gaps up to `LOS_MERGE_SEC` merge, longer gaps split, spans never cross rounds.
- [ ] Unit tests (placement and time to damage): sample from FS; rule A picks the latest running span; >= 1000 ms
      dropped and not in `n`; each skip rule drops the sample; a re-engagement keeps the original FS.
- [ ] Unit tests (accuracy, spray, headshot, counter-strafing) as in update pass 1: in-sight vs not, `RECENT_SEC` edge;
      3-shot spray vs 2, 250 ms gap splits, non-rifles never count; head vs body hit, AWP left out, Scout counted, neck
      not head, shotgun pellet; rifle slow vs fast, crouched, pistol and not-in-sight left out.
- [ ] A demo on a map without geometry (D-12): stored geometry id `null` and no sightings; the aim API marks it as
      without geometry and returns `null` for the five sight-based stats but a value for headshot accuracy; the digest
      writes `n/a` for the five; the Aim tab shows "–" and "Not available on this map (no map data)" with headshot
      accuracy shown; Insights pools the five over supported demos only and shows the "leave out N demos" line with
      the map names. Covered by backend tests and e2e tests.
- [ ] Smoke events: the spike records whether they are present (V-0); the parser reads them and smoke-blocked spans
      are tested with synthetic data.
- [ ] The design names the geometry source within D-13, its terms, the setup steps and map-update detection, and
      `CLAUDE.md`/`README.md` document the same steps.
- [ ] Parse time, child peak RSS, size and geometry size stay within FR-6 and FR-14 (measured on a real demo, recorded).
- [ ] The Aim tab, class table, comparison table and Insights show the six stats with the tooltips above; rifle-only
      stats show "–" in non-rifle rows; the header is `TTD ms`.
- [ ] A coach test checks the FR-17 aim line (six values, `n/a` for `null`, exactly one aim line).
- [ ] No UI text, tooltip or digest line says "time to first hit", "time to kill" or "TTK".
- [ ] `AimMetrics` has no `ttk` in either `types.ts`; both `types.ts` match; `npm run build` passes in both projects.
- [ ] `CLAUDE.md` and `README.md` describe the geometry setup and where the files live.
