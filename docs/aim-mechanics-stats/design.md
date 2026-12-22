# Aim and mechanics stats — Technical design

Status: Approved-ready (DQ-1 answered a; DQ-2 answered a. The T-1 gate failed on S-3. That result stands, and placement is built anyway as the user-accepted approximate metric, spec D-12)
Spec: ./spec.md
Last updated: 2026-12-22 (update pass after T-1 and spec decisions D-8..D-13)

## Summary
The parser adds two player-agnostic collections to `MatchData` and bumps `MATCH_DATA_VERSION` from 2 to 3:
- `shots`: every firearm `weapon_fire`, with the shooter's horizontal speed and view angles (`pitch`/`yaw`).
- `sightings`: slimmed spans in which an enemy is flagged in demoparser2's `approximate_spotted_by`, with the viewer's
  view angles and active weapon at the start of the span.

A new pure module, `backend/src/analysis/aim.ts`, runs on every request. It assigns hurts to shots (accuracy), builds
engagements from firearm damage and kills only, and takes four samples from each engagement:
- crosshair placement: the angle between P's own view at the start of the running sighting span and P's view at the
  first-hit shot (D-12, approximate);
- time to first hit: from the start of the opening burst to the first hit (D-13, no visibility);
- TTK;
- counter-strafing, from burst-first shots.

Samples are pooled raw, so the same functions serve the match view, the "match" row, Insights and the digest. A new
`GET /api/demos/:id/aim` feeds a new Aim tab, `GET /api/insights` gains an `aim` block, and the digest gets one line.
No new dependencies.

**Gate outcome (T-1).** S-1, S-2, S-4 (with the alias map), S-5 and S-6 passed. S-3 failed: the spotted flag is on at
or before the first damage in only 77.7 % of kills (see "Spike results"). Under spec D-8, D-10 and D-12:
- visibility is used **only** as the placement start;
- an engagement where the flag isn't running before the first hit gives no placement sample;
- time to first hit never touches visibility.

## Architecture

```mermaid
flowchart LR
  DEM[.dem file] --> PC[parse-child.ts<br/>parseDemo]
  subgraph parseDemo [parse-demo.ts]
    EV[parseEvents<br/>weapon_fire, player_hurt, player_blind, ...] --> SH[shots: firearm filter]
    VIS[visibility pass new<br/>parseTicks approximate_spotted_by<br/>structOfArrays, VIS_STEP grid, live rounds] --> SP[sighting spans<br/>merged when gap < 3 s]
    SP --> DET
    SH --> DET[aim detail pass new<br/>parseTicks X,Y,pitch,yaw,active_weapon_name<br/>at span starts, shot ticks, shot ticks - SPEED_DT]
    DET --> OUT[MatchData v3<br/>+ shots + sightings]
  end
  PC --> PM[(parsed_matches jsonb)]
  PM --> DS[DemosService.match<br/>LRU 5]
  DS --> AIM[analysis/aim.ts new<br/>collectAimSamples / summarizeAim / matchAim]
  AIM --> C1[GET /api/demos/:id/aim new]
  AIM --> C2[GET /api/insights +aim]
  AIM --> DG[coach/digest.ts<br/>one Aim line]
  C1 --> TAB[components/aim-tab new]
  C2 --> INS[pages/insights Aim section]
```

Where logic lives:
- **Parser constants (`backend/src/parser/constants.ts`, new)**: `MATCH_DATA_VERSION` (moved here and re-exported from
  `parse-demo.ts`, so every existing import keeps working), `VIS_STEP` and `SIGHTING_GAP_SEC`. This module imports
  nothing. Both `aim.ts` and the parser can import it, which avoids two problems:
  - a cycle: `parse-demo.ts` imports `weaponClass` from `aim.ts`, so `aim.ts` must not import `parse-demo.ts`;
  - loading the native demoparser2 module in the analysis tests.
- **Parser (`backend/src/parser/parse-demo.ts`, `parseDemo`)** extracts raw facts only (FR-1, FR-2): shots with speed and
  angles, sighting spans with P's start view and weapon. It computes no metrics.
- **Analysis (`backend/src/analysis/aim.ts`, new)** holds every rule in the spec's definitions, and changing any of them
  needs no re-parse (FR-3):
  - the weapon-class map (A-8) and the hurt-to-fire alias map (A-9);
  - the max-speed table and the 34 % threshold (A-11);
  - the engagement gap (A-3), the hit window (A-9), the strafe burst gap (A-10) and the opening-burst gap (A-12);
  - the 3-sample minimum (A-4);
  - the placement skip rules (FR-5) and the view-angle helper.

  The exceptions are `VIS_STEP` and `SIGHTING_GAP_SEC` (ADR-3).
- **Controller (`backend/src/demos/demos.controller.ts`, `DemosController`)** gets a new `aim` handler and an extended
  `insights` handler.
- **Digest (`backend/src/coach/digest.ts`, `buildDigest`)** gets one line (FR-10).
- **Frontend**: a container tab component, two presentational components shared by the tab and Insights, and
  `ApiService.aim()`.

### Parser detail

1. **Shots (FR-2).** In the existing `weapon_fire` loop (where `utility` is built), keep every event whose cleaned weapon
   is a firearm (`weaponClass(cleanWeapon(w.weapon)) !== null`), has a shooter, is not `is_warmup_period`, and has a
   non-null `roundOf(tick)`. Grenades still go to `utility` as today. The shot tick and `tick - SPEED_DT` (min 1) join
   the aim detail pass:
   - `speed` uses the same formula as the `speed` closure inside the `kills` map. That closure moves out to a
     module-level `horizontalSpeed(cur, prev, tickRate)` (new) with no behaviour change for kills.
   - `pitch` and `yaw` are P's angles at the shot tick, rounded to 0.1.
   - Speed is stored for every shot (ADR-5).
   - A missing detail row gives speed 0, pitch 0 and yaw 0. This is rare. The T-5 run counts it.
2. **Visibility pass (FR-1, spike contract).**
   - Call `parseTicks(buf, ['approximate_spotted_by', 'team_num', 'is_alive'], ticks, undefined, true)`. `structOfArrays`
     is the 5th argument. The result is parallel arrays keyed `tick`, `steamid`, `team_num`, `is_alive` and
     `approximate_spotted_by` (a `string[]` of observer steamids per row).
   - `ticks` = for each round in `roundSkeleton`, every `VIS_STEP`-th tick from `ceil(startTick / VIS_STEP) * VIS_STEP`
     to `endTick`. The grid must be aligned to multiples of `VIS_STEP`, because aligning it to `startTick` gave wrong
     lookups in the spike. `VIS_STEP` = 2, and 4 is the measured fallback.
   - Group the rows by tick. Within each tick, for each alive row E and each steamid P in E's list where P has an alive
     row at that tick with a different `team_num`, emit a visible sample `(tick, viewer P, target E)`. "P sees E" means
     P is in `list(E)`.
   - A pure exported `buildSightingSpans(samples, round, gapTicks)` (new) turns one round's samples into spans per
     ordered pair. A span starts at a visible sample and extends while the next visible sample is less than
     `gapTicks = SIGHTING_GAP_SEC * TICK_RATE` later. It records `start` and `end`, which are the first and last visible
     samples.
3. **Aim detail pass (new `parseTicks` call, row mode).**
   - Props: `X`, `Y`, `pitch`, `yaw`, `active_weapon_name`. There are no `Z`, duck, `team_num` or `is_alive` reads,
     because the head-position geometry is dropped (D-12).
   - Ticks: the sorted unique union of span starts, shot ticks and (shot ticks − `SPEED_DT`).
   - Index the rows by `tick` and `steamid`. Each span gets P's `pitch`/`yaw` (0.1) and
     `cleanWeapon(active_weapon_name)` at `start`. A span whose P row at `start` is missing is dropped.
   - It stays separate from the death-tick call, so every death tag is untouched (ADR-2).
4. **Blind** is not a parser field. Analysis uses the existing `MatchData.blinds` (`player_blind` tick + duration, FR-5
   (c)). The spike showed that `flash_duration` doesn't reliably drop back to 0.

### Analysis detail (`backend/src/analysis/aim.ts`, new)

Constants and tables (all new):
- `WeaponClass` type, `WEAPON_CLASS: Record<string, WeaponClass>` and `weaponClass(w): WeaponClass | null`.
  - The map is explicit and lists both the fire names and the hurt names: `m4a1`, `m4a1_silencer`, `hkp2000`,
    `usp_silencer`, `deagle` and `revolver` are all keys.
  - "other" = nova, xm1014, sawedoff, mag7, negev, m249, g3sg1, scar20.
  - Anything not in the map returns `null` and is never counted: knives, grenades, `inferno`, `planted_c4`, `c4`,
    `taser`, `world`, and `unknown` (what `cleanWeapon` makes of an empty hurt weapon name).
- `HURT_TO_FIRE: Record<string, string[]>` = `{ m4a1: ['m4a1_silencer'], hkp2000: ['usp_silencer'], deagle: ['revolver'] }`
  (spike contract). A hurt with weapon `w` matches shots whose weapon is in `[w, ...(HURT_TO_FIRE[w] ?? [])]`. The map
  comes from one demo, so it is a plain object that is easy to extend (R-6).
- `MAX_SPEED: Record<string, number>` (unscoped running speed) and `STRAFE_FRACTION = 0.34`.
- `AIM = { engagementGapSec: 3, hitWindowTicks: 2, strafeBurstGapMs: 300, openingBurstGapMs: 500, minSamples: 3 }`.
  The old `eyeStand` and `eyeDuck` are gone.
- `viewAngleDeg(a: { pitch; yaw }, b: { pitch; yaw }): number` (new) is the angle between the two unit view vectors:
  - `v = (cos p · cos y, cos p · sin y, −sin p)`;
  - the result is `acos(clamp(a·b, −1, 1))` in degrees;
  - yaw wrap is handled by construction, and the pitch sign doesn't matter because both sides use the same convention;
  - it does no rounding.

Per player P (`collectAimSamples(m, steamId)`). Sides come from `rounds[r-1].players`. A player or enemy who isn't
listed in that round is skipped, which covers late joins and replacements.

1. **Shot pass.**
   - P's shots are in tick order.
   - Enemy firearm hurts by P are hurts with `attacker === P`, `weaponClass(h.weapon) !== null`, and a victim whose side
     in that round differs from P's.
   - Each hurt is assigned to the latest shot `s` of P where `h.tick - hitWindowTicks <= s.tick <= h.tick` and `s.weapon`
     is among the hurt's candidate names. This gives a `hurtShot: Map<Hurt, number>` (index into P's shots) and a
     `hit: boolean[]` per shot.
   - A shot is at most one hit, so shotgun pellets and penetration count once.
   - Accuracy samples are `{ hit, cls }` per shot.
   - A counted shot is one with no earlier P shot within `strafeBurstGapMs` (A-10).
     `strafed = speed <= STRAFE_FRACTION * MAX_SPEED[weapon]`.
2. **Engagements**, per round and per (P, E) pair on opposite sides (D-12: damage and kills only):
   - Points: firearm hurts P→E and E→P, plus the kill between them, if any. Sightings are **not** points.
   - Sort the points by tick. A new engagement starts at any point that comes more than `engagementGapSec · tickRate`
     after the previous one, so either direction can start one. The first kill of either player by the other closes the
     engagement.
   - `firstHurt` = the first P→E firearm hurt in the engagement. `firstShot = shots[hurtShot.get(firstHurt)]`, which can
     be missing.
3. **Time to first hit** (D-10, D-13; needs `firstHurt` and `firstShot`):
   - Walk back from `firstShot` through P's earlier shots while each one has the same weapon and is at most
     `openingBurstGapMs` before the next.
   - `burstStart` = the earliest shot reached. The sample is `(firstHurt.tick − burstStart.tick) / tickRate · 1000`.
   - Class = `weaponClass(firstShot.weapon)`.
   - Wallbangs count (FR-6). Sightings are not read.
4. **Crosshair placement** (D-12, FR-5; needs `firstHurt` and `firstShot`):
   - Span = the latest sighting with `player === P`, `enemy === E` and the same round, where `start < firstHurt.tick` and
     `end + SIGHTING_GAP_SEC · tickRate >= firstHurt.tick`.
   - Skip if:
     - (a) there is no such span;
     - (b) `weaponClass(span.weapon) === null`;
     - (c) there is any `m.blinds` entry with `victim === P` and `b.tick <= span.start <= b.tick + b.duration · tickRate`;
     - (d) the engagement ends in P's kill of E with `wallbang || throughSmoke`.
   - Otherwise the sample is `viewAngleDeg(span, firstShot)`. Class = `weaponClass(firstShot.weapon)`.
   - A span that started before an earlier engagement with the same E in that round (continuous spotting through a
     3 s+ damage lull) still counts from its original `span.start`. There is no extra skip check for this (DQ-2 a).
   - The spike found hurt and shot at a 0-tick delta in all 686 cases, so comparing against the hurt tick (spec wording)
     and comparing against the shot tick are the same thing.
5. **TTK:** when the engagement ends with P killing E with a firearm (`attackerSide !== victimSide`), the sample is
   `(kill.tick − (firstHurt?.tick ?? kill.tick)) / tickRate · 1000`. Class = `weaponClass(kill.weapon)`. Wallbangs count.

`summarizeAim(samples: AimSamples[]): AimBreakdown` concatenates the samples, then:
- takes medians (the mean of the two middle values for an even count) and percentages;
- sets a value to `null` when it has fewer than `minSamples` samples, while the counts are always filled in;
- rounds degrees to 0.1, and ms, % and u/s to integers;
- fills `byClass` only with classes that have at least one sample in any metric.

`matchAim(m, steamId): AimResponse` collects the samples once per player in `m.players`. It returns `players`, `match`
(all players pooled, A-7) and `viewed` (`null` when P isn't in `m.players`).

Request cost: roughly 4k shots, 700 hurts and 500 spans per match, linear passes plus per-pair filtering. That is well
under 10 ms per player. Insights does it once per demo.

## Data model

New in `backend/src/types.ts`, copied by hand into `frontend/src/app/types.ts`:

```ts
/** A span in which `enemy` is flagged as spotted by `player` (approximate_spotted_by), samples < 3 s apart merged. */
export interface Sighting {
  round: number;
  player: string;   // P (viewer)
  enemy: string;    // E
  start: number;    // first visible sampled tick (on the VIS_STEP grid)
  end: number;      // last visible sampled tick of the span
  pitch: number;    // P's view at `start`, 0.1°
  yaw: number;
  weapon: string;   // P's active weapon at `start`, cleaned
}

/** One firearm weapon_fire. */
export interface Shot {
  tick: number;
  round: number;
  shooter: string;
  weapon: string;   // cleaned fire name
  speed: number;    // horizontal u/s at the shot, rounded
  pitch: number;    // shooter's view at the shot, 0.1°
  yaw: number;
}

// MatchData gains:
//   shots: Shot[];
//   sightings: Sighting[];

export type WeaponClass = 'rifle' | 'sniper' | 'pistol' | 'smg' | 'other'; // 'sniper' = AWP/Scout

export interface AimMetrics {
  placement: { deg: number | null; n: number };        // crosshair placement, approximate (D-12)
  firstHit: { ms: number | null; n: number };          // "Time to first hit" (D-13)
  ttk: { ms: number | null; n: number };
  accuracy: { pct: number | null; hits: number; shots: number };
  counterStrafe: { pct: number | null; medianSpeed: number | null; n: number }; // n = counted shots
}

export interface AimBreakdown {
  overall: AimMetrics;
  /** Only classes with at least one sample in any metric (spec: empty classes hidden). */
  byClass: Partial<Record<WeaponClass, AimMetrics>>;
}

export interface AimResponse {
  steamId: string;
  status: 'ready' | 'reanalysing';
  viewed: AimBreakdown | null;  // null when the player is not in the match
  players: { steamId: string; name: string; team: 'A' | 'B'; aim: AimMetrics }[];
  match: AimMetrics | null;     // pooled raw samples of all players (A-7)
}
```

Removed from the previous draft: `Sighting.pos`, `enemyPos`, `ducked` and `enemyDucked`; `placement.yawDeg` and
`pitchDeg`; the field `ttd`, renamed `firstHit` (ADR-8).

`AimSamples` (raw arrays `placement {deg, cls}`, `firstHit {ms, cls}`, `ttk {ms, cls}`, `shots {hit, cls}` and
`counted {speed, strafed, cls}`) is internal to `aim.ts` and doesn't go into `types.ts`.

`InsightsResponse` (new named type in both copies; the controller returns it untyped today):
- each `demos[]` item gains `playedAt: string` (`meta.playedAt ?? meta.uploadedAt`) and `aim: AimMetrics`;
- new top-level `aim: AimBreakdown | null` (pooled, `null` when no demo qualifies);
- new top-level `reanalysing: { id: string; map: string | null }[]` (D-11).

Version and size:
- **`MATCH_DATA_VERSION` 2 → 3: yes (FR-11).** `DemosService.load` already re-queues every `ready` demo with an older
  version.
- **Size (FR-13).** From the spike counts, scaled to 30 rounds:
  - about 4,100 shots × about 110 B (two extra angle fields) ≈ 0.45 MB;
  - about 500 spans × about 145 B (slimmed) ≈ 0.07 MB;
  - total about **0.5 MB**, against the 2 MB budget.

  The v2 baseline is 554,295 B for 24 rounds. The fallback (short keys or tuples) is unlikely to be needed. The 5-entry
  LRU grows by the same amount per entry.
- No new files under `data/` and no DB migration. The data lives in `parsed_matches.data` (jsonb).

## API

| Method | Path | Params | Response | Errors |
|---|---|---|---|---|
| GET | `/api/demos/:id/aim` (new) | `steamId?` (through `ResolvePlayerPipe`) | `AimResponse` | 400 "Pick your player first" (pipe), 404 "Demo not found" (`DemoIdPipe` / `meta`), 404 "Demo is queued/parsing/error" (`DemosService.match`) |
| GET | `/api/insights` (extended) | `steamId?` | `InsightsResponse` with `aim`, `reanalysing`, per-demo `aim` and `playedAt` | 400 "Pick your player first" |

- `/aim` for a player who isn't in the match returns 200 with `viewed: null`, and still includes `players` and `match`.
  This is consistent with the deaths endpoint.
- It returns `status: 'reanalysing'` with `viewed: null, players: [], match: null` when the cached `MatchData` has
  `version !== MATCH_DATA_VERSION` or no `shots` array. This is the defensive fallback (D-11).
- Insights works per demo:
  - For each demo in `readyIds()` with the player in it and the current version: collect the samples once, add them to
    the pool, and set the per-demo `aim = summarizeAim([s]).overall`.
  - An outdated ready demo, and every queued or parsing demo with the player in `meta.teamA`/`meta.teamB`, goes into
    `reanalysing`.
  - Pooled = `summarizeAim(pool)` (FR-9).
- `GET /api/demos/:id` (overview) is unchanged (ADR-4).

## Frontend

- **`ApiService.aim(id, steamId)`** (new) in `frontend/src/app/api.service.ts`, with the same shape as `deaths()`.
- **`pages/match/match.component.ts`**: `Tab` gains `'aim'`. The tabs become Overview / Deaths / **Aim** / AI coach, and
  the `@switch` renders `<app-aim-tab>`.
- **`components/aim-tab/` (new)** `AimTabComponent`:
  - Inputs: `demoId`, `subject`, `viewedName`.
  - Signals: `data`, `error`, `loading`. An `effect` on (`demoId`, `subject`) ignores stale answers, the same as
    `MatchComponent`'s deaths effect. It loads only when the tab is opened.
  - Computeds: `classRows` (fixed order, present classes only) and `compareRows` (by team, then name; the viewed player
    flagged; plus a "Match" row).
  - States: loading, error, `reanalysing` ("Re-analysing this demo for aim stats"), ready, and ready with
    `viewed === null`.
- **`components/aim-summary/` (new)** shows five rows: "Crosshair placement (approximate)", "Time to first hit", "Time to
  kill", "Accuracy", "Counter-strafing".
  - Spec formats: "6.4°, 11 duels", "94 ms, 14 duels", "180 ms, 9 kills", "21 %, 87 / 412 shots" and "64 %, median
    52 u/s, 140 shots".
  - The tooltips use the spec text verbatim (placement and time to first hit), as `title` attributes.
  - A muted note reads "Approximate values from the demo."
  - `null` shows "–" with "not enough data". The copy is neutral, with no "you".
- **`components/aim-table/` (new)** has five columns: "Placement °" (header `title` with "Approximate"), "First hit ms",
  "TTK ms", "Accuracy %", "Strafed %". `null` shows "–", and each cell's `title` holds the sample count. It is used for
  the tab's class table and comparison table, and for Insights' pooled class table and per-demo table.
- **`aim-format.ts` (new)** holds the pure formatters `fmtPlacement`, `fmtFirstHit`, `fmtTtk`, `fmtAccuracy` and
  `fmtStrafe`, plus the cell formatters. No string anywhere contains "time to damage" or "TTD".
- **`pages/insights/`** gets an "Aim" card (summary, pooled class table, and a per-demo table with map, date, five values
  and an Open link). The muted line "Re-analysing: <maps>" shows in the normal view and under the empty state (D-11).
- **e2e:** fake `GET /api/demos/:id/aim` answers and an extended insights sample in `e2e/support/data.ts`.

## Coach / digest impact

`buildDigest` adds one line after the scoreboard and before "## Death patterns". It uses
`summarizeAim([collectAimSamples(m, steamId)]).overall` and the pooled match values, in exactly the FR-10 format:
`Aim (approximate; match value in brackets): crosshair placement 6.4° (7.9°), time to first hit 94 ms (120), time to
kill 180 ms (210), accuracy 21% (19%), counter-strafed shots 64% (58%).`
- `null` is written as `n/a`, both for P's own values and for the bracketed match values.
- The line is left out when `m.shots` is missing.
- The tag-definitions line is unchanged.
- Cost: about 50 tokens in the cached system block. The digest of an existing demo changes once, so the first chat turn
  after the upgrade misses the prompt cache. That is a one-off.

## Decisions (ADRs)

### ADR-1: Source of "E entered P's view"
- Context: placement (D-12) needs the moment E entered P's view. The demo has no line of sight. demoparser2 has
  `approximate_spotted_by` (a per-viewer mask, a list of steamids) and `spotted` (team radar).
- Options:
  - A: `approximate_spotted_by`.
  - B: `spotted`, which a teammate's sight would trigger.
  - C: our own line of sight, which needs map geometry the app doesn't have.
  - D: no visibility at all (placement dropped, the D-9 state).
- Decision: A, for **placement only**. T-1 found it per viewer (S-1, S-2 passed) but late. It is on before the first
  damage in 77.7 % of kills (S-3 FAIL, D-8). The user accepted it as an approximate start (D-12). Time to first hit uses
  the D-2 fallback and starts from the first shot (D-10).
- Consequences:
  - Engagements without a running span before the first hit give no placement sample (about 22 % of kills, R-9).
  - Placement is biased low (R-8). The UI and the digest say "approximate".
  - `VIS_STEP` 2 adds 0–1 ticks of extra lag, which is negligible next to the signal's own lag.

### ADR-2: Extra `parseTicks` passes vs. widening the existing death-tick call
- Context: the parser needs visibility across whole rounds, plus angles, positions and weapons at span starts and shot
  ticks. Every `parseTicks` call decodes the demo again.
- Options:
  - A: two new passes (visibility in `structOfArrays` mode, then a narrow detail pass), with the death-tick call left
    alone.
  - B: merge the detail ticks into the death-tick call.
  - C: one every-tick pass that reads everything.
- Decision: A.
- Consequences: the spike measured about 4 s added in total at `VIS_STEP` 2 (budget 60 s), with no regression risk to
  the death tags. Fallbacks, in order: `VIS_STEP` 4 (0.8 s for the visibility pass, same S-3 result), then fold
  `buildWalkable`'s read into the visibility pass, then B.

### ADR-3: Where engagement logic lives (parser vs. analysis)
- Options:
  - A: the parser stores only raw shots and spans, and analysis builds engagements and samples.
  - B: the parser computes the metrics.
  - C: the parser stores per-tick visibility.
- Decision: A.
- Consequences:
  - Every rule can be tuned without a re-parse except `VIS_STEP` and `SIGHTING_GAP_SEC`, which need a version bump.
  - Both constants live in `parser/constants.ts` (new). Analysis imports `SIGHTING_GAP_SEC` for the placement
    "still running" check (A-14), so the parser merge and the analysis check can't drift apart.
  - `aim.ts` imports only `parser/constants.ts`, never `parse-demo.ts`. That avoids a cycle (`parse-demo.ts` imports
    `weaponClass`) and keeps demoparser2 out of the analysis tests.
  - Because engagements no longer use sightings, the old constraint "`engagementGapSec` ≥ `SIGHTING_GAP_SEC`" is gone.

### ADR-4: New `/aim` endpoint vs. extending `GET /api/demos/:id`
- Options:
  - A: a new `GET /api/demos/:id/aim?steamId=`.
  - B: add the data to the overview, which takes no `steamId` and is loaded on every page open.
- Decision: A, the same pattern as `/deaths`. Insights is extended in place, because it already loads each `MatchData`.
- Consequences: the aim cost is paid only when the tab opens.

### ADR-5: Speed for every shot vs. only counted shots
- Options:
  - A: store speed for every shot.
  - B: decide burst starts in the parser and store speed only for those.
- Decision: A.
- Consequences: about 2x the shot ticks in the detail pass. The burst rules (A-10, A-12) stay tunable.

### ADR-6: Hand-built tables vs. a charting or table library
- Options:
  - A: plain HTML tables and cards.
  - B: a charting library.
- Decision: A. The spec asks for numbers and tables only.
- Consequences: no dependency and no bundle growth.

### ADR-7: Placement as view-to-view angle vs. view-to-enemy-head error
- Context: the first draft measured the angle between P's view and E's head at first visibility. That needed `Z`, duck
  state, both positions and eye heights (old R-5). D-12 defines placement as P's view change between the first sighting
  and the first hit.
- Options:
  - A: view-to-view (D-12).
  - B: view-to-head at the span start.
  - C: store both.
- Decision: A.
- Consequences:
  - The `Z`, duck and enemy-position reads are dropped, along with `pos`, `enemyPos`, `ducked` and `enemyDucked`
    (smaller sightings, a narrower detail pass), `placementError` and the eye-height constants. Old R-5 is gone.
  - The metric is the net angle moved, not the error to the target. A flick away and back counts only its net
    difference. That matches the Leetify definition the user gave.

### ADR-8: Internal name for "Time to first hit"
- Context: the spec leaves the field name to the design (technical analysis). The metric is no longer "time to
  damage".
- Options:
  - A: keep `ttd`.
  - B: rename it to `firstHit`.
- Decision: B. The name matches the label, so "time to damage" can't creep back into the UI, the digest or the fixtures.
- Consequences: the plan's T-2, T-8, T-11..T-14 and the fixtures use `firstHit`. This costs nothing, because no code
  exists yet.

## Frameworks and libraries

No new dependencies.

| Need | Choice | Why | Alternatives considered |
|---|---|---|---|
| Visibility, angles, positions | `@laihoe/demoparser2` ^0.42.3 (installed): `parseTicks` with `structOfArrays` (5th argument) | Verified in T-1: `approximate_spotted_by` is a list of steamids, about 4 s cost | Own line of sight (no map geometry) |
| UI tables | Plain Angular templates | No charts in the spec | Charting libraries: not needed |

## Implementation outline
1. ~~Spike R-1/R-6~~ done (T-1). The results are in `dev-log.md` and "Spike results" below.
2. **Types and constants:**
   - `Shot` (with `pitch`/`yaw`), slimmed `Sighting`, `WeaponClass`, `AimMetrics` (`placement {deg,n}`, `firstHit`),
     `AimBreakdown` and `AimResponse` in both `types.ts` files;
   - `backend/src/parser/constants.ts` (new) with `MATCH_DATA_VERSION` (still 2), `VIS_STEP` and `SIGHTING_GAP_SEC`,
     re-exported from `parse-demo.ts`.
3. **Test builders:** `backend/test/helpers/match-builders.ts` (new), with `shot()` (pitch/yaw default 0), `hurt()`,
   slimmed `sighting()` and `aimMatch()`.
4. **Weapon tables:** `WEAPON_CLASS` (including the hurt names), `weaponClass`, `HURT_TO_FIRE`, `MAX_SPEED`, `AIM` and
   `viewAngleDeg` in `backend/src/analysis/aim.ts` (new).
5. **Parser shots:** the `horizontalSpeed` helper, the firearm shots, and the aim detail pass with `X`, `Y`, `pitch`,
   `yaw` and `active_weapon_name` (`parse-demo.ts`).
6. **Parser sightings** (no longer gated, D-12): the visibility pass (`structOfArrays`, aligned grid, "P ∈ list(E)"),
   `buildSightingSpans`, and the start details from the detail pass (`parse-demo.ts`).
7. **Version bump to 3**, a re-parse test in `demos.test.ts`, and the FR-12/FR-13 measurement.
8. **Analysis part 1:** the shot pass (alias-aware hits, counted shots), `AimSamples` and `summarizeAim` (`aim.ts`).
9. **Analysis part 2:** damage-only engagements, time to first hit (opening burst), placement (running span plus skip
   rules a–d), TTK, `collectAimSamples` and `matchAim` (`aim.ts`, `backend/test/aim.test.ts`).
10. **API:** the `aim` handler, the extended `insights` and `InsightsResponse` (`demos.controller.ts`, both `types.ts`).
11. **Digest:** the FR-10 line (`coach/digest.ts`, `backend/test/digest.test.ts`).
12. **Frontend shared pieces:** `ApiService.aim`, `aim-format.ts`, `aim-summary` and `aim-table`.
13. **Aim tab:** `components/aim-tab/`, `pages/match/`, and e2e.
14. **Insights Aim section:** `pages/insights/`, and e2e.
15. **Docs and wrap-up:** `CLAUDE.md` (`aim.ts`, `parser/constants.ts`, the version-bump rule for `VIS_STEP` and
    `SIGHTING_GAP_SEC`), `README.md`, and the walkthrough.

## Spike R-1/R-6: verification gate (historical record)

Run on at least one 30-round competitive demo (and one Premier demo if available). Pass criteria:

| # | Check | Pass when |
|---|---|---|
| S-1 | Prop name and format of `approximate_spotted_by` (steamids, slots or a raw mask) and of the duck prop, plus the `pitch` sign | Can be mapped to steamids for every player |
| S-2 | Per viewer, not team-wide | In a sample of kills, the spotted-by list often holds a **subset** of the enemy team (not always all alive teammates at once). Pick 5 kills by hand and check that the killer is listed and that a teammate behind a wall is not |
| S-3 | Usable timing | For non-wallbang, non-smoke kills, the killer is in the victim's list at or before the killer's first damage in that engagement in **≥ 90 %** of cases. Median sighting-start-to-first-damage is between 100 and 1500 ms |
| S-4 | Hit window (R-6) | ≥ 95 % of P→enemy firearm hurts have a same-weapon shot by P 0–2 ticks earlier (also confirms that `weapon_fire` and `player_hurt` use the same weapon names, e.g. `m4a1_silencer`, `usp_silencer`) |
| S-5 | Plausible accuracy | Rifle accuracy across all players is 10–35 % |
| S-6 | Cost | The visibility pass at `VIS_STEP` 2 plus the detail pass add ≤ 60 s and the new collections ≤ 2 MB. Otherwise try `VIS_STEP` 4, then the ADR-2 fallbacks |

Outcome rules (as written before the spike): if S-1..S-3 fail, stop before step 5 and send the spec back to
`feature-analyst` (R-1 / D-2). Steps 2–4 and the shot-based parts of 6–12 can still go ahead, with placement and TTD left
out. If S-4 or S-5 fail, adjust `hitWindowTicks` or the weapon-name normalisation in `aim.ts` and record the change. If
S-6 fails at `VIS_STEP` 4 even with the ADR-2 fallbacks, raise it with the user (budget A-5).

Spike results (2026-12-22, one 24-round Premier demo, full table and spike contract in `dev-log.md` T-1): S-1 PASS
(`approximate_spotted_by` is a list of steamid strings on the observed player's row, duck rule `duck_amount > 0.5`,
positive pitch = looking down), S-2 PASS, **S-3 FAIL** (killer visible at or before the first damage in 75.3 % at
`VIS_STEP` 2 and 77.7 % at every tick, below 90 %; median 250 ms passes), S-4 PASS with a hurt-to-fire alias map
(100 %), S-5 PASS (20.0 %), S-6 PASS (about 4 s extra, about 0.44 MB scaled to 30 rounds). `GATE: FAIL (S-3)`.

What happened after the gate:
- The rule was followed: the spec went back to `feature-analyst` (D-8).
- The analyst redefined TTD as time to first hit from the first shot (D-10, D-13).
- Placement came back with the Leetify-style, view-to-view definition on top of the same signal, labelled approximate
  (D-12).
- The gate verdict is unchanged. The duck-prop and pitch-sign findings are no longer needed, since there is no head
  geometry.

## Risks and mitigations
- **R-1 / R-8 placement bias:** the spotted flag lags line of sight (median 250 ms), so the placement start is late and
  angles come out smaller than the true values. The most relevant quick-peek duels may be the ones that get skipped.
  Mitigations:
  - the "approximate" label in the summary, the table header and the digest;
  - comparisons within a match share the same bias;
  - no outside comparisons (spec out of scope).
- **R-9 small placement samples:** about 22 % of kill engagements are skipped, plus rules b–d, so many weapon-class rows
  will show "not enough data". The pooled Insights values carry the signal. This is accepted, and the A-4 minimum
  stays.
- **R-2 parse cost / child memory:** `structOfArrays`, live windows only and narrow props. The spike measured about 4 s.
  Measured again in step 7.
- **R-3 size:** estimated at about 0.5 MB per 30 rounds. Fallback: short keys or tuples.
- **R-4 re-parse on upgrade:** every ready demo is queued one at a time. The match page shows queued/parsing meanwhile
  (D-11).
- **R-6 weapon-name aliases from one demo:** `HURT_TO_FIRE` is a plain extendable map. The T-5/T-9 real-demo runs report
  unmatched P→enemy firearm hurts (expected about 0) so new aliases show up.
- **R-7 time to first hit is often 0** (first-bullet hits, snipers): the tooltip says it isn't reaction time.
- **R-10 view angles may include aim punch:** a small offset at the first-hit shot, softened by the median. Not blocking.
  T-9's real-demo check notes the placement median.
- **Re-engagement reusing a span** (see DQ-2): rare, and handled per the spec by default.
- **Digest change invalidates the prompt cache once:** accepted.

## Spec feedback
1. Resolved: the re-analysing state now matches the real behaviour (D-11, from DQ-1 a).
2. Resolved: blind from `MatchData.blinds` is now spec FR-5 (c).
3. Still applies: "player not in this match" gives `viewed: null` with 200, consistent with the deaths endpoint. The
   coach endpoints are the ones that answer 400.
4. Still applies: Insights per-demo "date" is `playedAt = meta.playedAt ?? meta.uploadedAt`, which is new on the insights
   response.
5. New: the internal field for time to first hit is `firstHit` (ADR-8). The spec left the name to the design.
6. New: the placement "still running" check (A-14) uses the same `SIGHTING_GAP_SEC` as the parser merge, so changing it
   needs a re-parse (spec A-14 already says so for the parser side).
7. New: re-engagement with E inside one continuous span. The spec's literal rule ("the span running at the first hit")
   lets a second engagement in the same round reuse the span start of the first. The spec's edge case "each engagement
   can give its own placement sample" doesn't say whether that is intended. See DQ-2.
8. New, minor: FR-4's "hurts with an empty weapon name" arrive as `unknown` through `cleanWeapon` and map to `null`.
   There is no behaviour difference.

## Design questions
DQ-1 [resolved: a] Behaviour while a demo re-parses after the version bump. Answered a, now spec D-11:
- the whole match page shows "This demo is queued/parsing";
- the Aim tab's "re-analysing" state stays as a defensive fallback;
- Insights lists the player's queued, parsing or outdated demos as "Re-analysing: <maps>", also under the empty state
  (PQ-1 a).

DQ-2 [resolved: a] Re-engagement inside one continuous span (P damages E, a 3 s+ lull with no damage while E stays
flagged, then P hits E again). Answered a: the second engagement's placement counts from the **original** span start,
per the spec's literal rule. No skip check is added (Analysis detail, step 4). Options b (skip) and c (previous
engagement's last hit as the start) were rejected. The case is rare and the median absorbs it.
