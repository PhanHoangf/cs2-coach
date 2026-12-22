# Aim and mechanics stats — Technical design

Status: Approved-ready (one non-blocking design question, DQ-1, has a recommended default; the R-1 spike gate in step 1 must pass before step 4)
Spec: ./spec.md
Last updated: 2026-12-22

## Summary
The parser gets two new player-agnostic collections in `MatchData`: `shots` (every firearm `weapon_fire` with the shooter's
horizontal speed) and `sightings` (spans when an enemy is visible to a player, taken from demoparser2's
`approximate_spotted_by` prop, with the viewer's view angles and both positions at the first visible tick). It adds two
`parseTicks` passes and bumps `MATCH_DATA_VERSION` from 2 to 3. A new pure module, `backend/src/analysis/aim.ts`, builds
engagements from sightings, hurts and kills on every request. It collects raw samples per player and turns them into
medians and percentages, overall and per weapon class. Because pooling works on raw samples, the same two functions
serve the match view, the "match" row, Insights and the digest. A new `GET /api/demos/:id/aim` endpoint feeds a new
Aim tab, `GET /api/insights` gains an `aim` block, and the digest gets one line. No new dependencies.

**Gate first (R-1, R-6).** Step 1 of the implementation is a throwaway spike on real demos. It confirms the visibility
prop, its format, whether it is per-viewer, how much it lags, and how well shots and hurts line up. It has written
pass/fail criteria (see "Spike R-1/R-6: verification gate"). If visibility fails, crosshair placement and the
visibility-based TTD are **not** built: the spec goes back to `feature-analyst` (as the spec requires). Shots, accuracy,
counter-strafing and TTK don't depend on visibility and can go ahead.

## Architecture

```mermaid
flowchart LR
  DEM[.dem file] --> PC[parse-child.ts<br/>parseDemo]
  subgraph parseDemo [parse-demo.ts]
    EV[parseEvents<br/>weapon_fire, player_hurt, ...] --> SH[shots: firearm filter]
    VIS[visibility pass (new)<br/>parseTicks approximate_spotted_by<br/>every VIS_STEP ticks in live rounds] --> SP[sighting spans<br/>gap-merged 3 s]
    SP --> DET
    SH --> DET[aim detail pass (new)<br/>parseTicks at sighting starts,<br/>shot ticks, shot ticks - SPEED_DT]
    DET --> OUT[MatchData v3<br/>+ sightings + shots]
  end
  PC --> PM[(parsed_matches jsonb)]
  PM --> DS[DemosService.match<br/>LRU 5]
  DS --> AIM[analysis/aim.ts (new)<br/>collectAimSamples / summarizeAim]
  AIM --> C1[GET /api/demos/:id/aim (new)]
  AIM --> C2[GET /api/insights (+aim)]
  AIM --> DG[coach/digest.ts<br/>one Aim line]
  C1 --> TAB[components/aim-tab (new)]
  C2 --> INS[pages/insights Aim section]
```

Where logic lives:
- **Parser (`backend/src/parser/parse-demo.ts`, `parseDemo`)** extracts raw facts only: which shots happened, how fast the
  shooter was moving, when E was visible to P, and where both were looking or standing at that moment (FR-1, FR-2). It
  computes no metrics.
- **Analysis (`backend/src/analysis/aim.ts`, new)** holds every rule from the spec's definitions: the weapon-class map
  (A-8), the max-speed table and the 34 % threshold (A-11), the engagement gap (A-3), the hit window (A-9), the burst gap
  (A-10), the 3-sample minimum (A-4), the eye and head heights (R-5) and the team/grenade/world filters (FR-4..FR-6).
  Like `analyzeDeaths`, this code runs on every request, so tuning a threshold needs no re-parse (FR-3). The one
  exception is the sighting gap used by the parser, see ADR-3.
- **Controller (`backend/src/demos/demos.controller.ts`, `DemosController`)** has a new `aim` handler and an extended
  `insights` handler.
- **Digest (`backend/src/coach/digest.ts`, `buildDigest`)** adds one line (FR-10).
- **Frontend** has a container tab component, two presentational components shared by the tab and Insights, and an
  `ApiService.aim()` method.

### Parser detail

1. **Shots (FR-2).** In the existing `weapon_fire` loop (where `utility` is built), keep every event whose cleaned
   weapon is a firearm (`weaponClass(...) !== null`, imported from `analysis/aim.ts` so there is one weapon list).
   The event must not be in warmup and must fall in a round (`roundOf`). Grenades still go to `utility` as today.
   Speed: the shot tick and the tick `SPEED_DT` (8) earlier join the aim detail pass, and speed is the horizontal
   distance between the two `X`/`Y` samples divided by the time between them. This is the same formula as the `speed`
   helper inside the `kills` map. Extract that helper to a module-level function so both places use it (no behaviour
   change for kills). Speed is stored for **every** shot, not only counted ones, so the burst rule (A-10) stays in
   analysis and can be tuned without a re-parse.
2. **Visibility pass (new `parseTicks` call).** Props: `approximate_spotted_by`, `team_num`, `is_alive` (exact names
   confirmed in the spike). Ticks: every `VIS_STEP` ticks inside each round's live window `[startTick, endTick]`,
   where `VIS_STEP` = 2 by default (31 ms resolution). Pass `structOfArrays: true` (supported by the installed
   `parseTicks` signature in `@laihoe/demoparser2` `index.d.ts`) so the result is a few column arrays instead of
   about 700k row objects. For each round and each (P, E) pair on opposite sides, both alive, walk the samples in tick
   order and build **spans**: a span starts at the first sample where P is in E's spotted-by list. It extends while
   the gaps between visible samples are shorter than `SIGHTING_GAP_SEC` (3 s), and it stores `start` and `end` (the
   last visible sample).
3. **Aim detail pass (new `parseTicks` call).** Props: `X`, `Y`, `Z`, `pitch`, `yaw`, a duck prop (`duck_amount` or
   `ducking`, to be confirmed), `active_weapon_name`, `team_num`, `is_alive`. Ticks: all span starts ∪ shot ticks ∪
   (shot ticks − `SPEED_DT`). Each span start becomes a `Sighting` with P's angles, P's and E's feet positions, both
   duck states and P's weapon. This is a separate call so the existing death-tick call (and with it every death tag)
   is left untouched (ADR-2).
4. **Blinded check (FR-5)** is **not** a parser field. Analysis gets it from the existing `MatchData.blinds`: P counts
   as blind at tick t if a blind on P has `tick <= t <= tick + duration * tickRate`. See "Spec feedback".

### Analysis detail (`backend/src/analysis/aim.ts`, new)

Exports (all new):
- `WeaponClass` type, `WEAPON_CLASS: Record<string, WeaponClass>`, and `weaponClass(w: string): WeaponClass | null`.
  The map is explicit and includes "other" (nova, xm1014, sawedoff, mag7, negev, m249, g3sg1, scar20). Anything not
  in the map (knives, grenades, `inferno`, `c4`, `taser`, `world`, ...) returns `null` and is never counted. An explicit
  "other" list keeps unknown or renamed items out of the stats.
- `MAX_SPEED: Record<string, number>` (unscoped running speed per weapon, values to be checked against current CS2
  weapon data during implementation) and `STRAFE_FRACTION = 0.34`.
- `AIM` constants: `engagementGapSec: 3`, `hitWindowTicks: 2`, `burstGapMs: 300`, `minSamples: 3`, `eyeStand: 64`,
  `eyeDuck: 46`.
- `collectAimSamples(m: MatchData, steamId: string): AimSamples` returns the raw samples of one player.
- `summarizeAim(samples: AimSamples[]): AimBreakdown` concatenates the samples, then computes the medians and
  percentages, overall and per class.
- `matchAim(m: MatchData, steamId: string): AimResponse` builds everything the match endpoint returns.
- `placementError(view, eye, head)` returns `{ deg, yawDeg, pitchDeg }` (unit-tested geometry).

Engagements, per round and per (P, E) pair on opposite sides in `rounds[r-1].players` (players not listed in that round
are skipped, which handles late joins and replacements):
- Activity points: sighting spans of E by P, P→E weapon hurts (firearm, not team), and E→P weapon hurts. E→P hurts only
  keep an engagement alive. Per the spec, they don't start one.
- Merge the points in time order. A new engagement starts when the gap since the previous activity is longer than
  `engagementGapSec`. The first kill of P by E or of E by P inside the engagement ends it.
- Start = the earlier of the first sighting start and P's first weapon damage. `visibleFirst` = a sighting start
  ≤ P's first damage tick, or a sighting and no damage at all.
- Placement sample: only if `visibleFirst`, P's weapon at the sighting start is a firearm, and P is not blind. It uses
  the `Sighting` record that opened the engagement. Class = the weapon at the start.
- TTD sample: only if `visibleFirst` and P damaged E: `(firstDamage - start) / tickRate * 1000`. Class = the weapon of
  the first damage.
- TTK sample: only if the engagement ends with P killing E with a firearm (`kill.attackerSide !== kill.victimSide`):
  `(killTick - firstDamage) / tickRate * 1000`, so a one-tap gives 0. Class = the kill weapon. Wallbangs count (FR-6).

Shots:
- Hit (A-9): a P→enemy hurt with the same cleaned weapon and `shot.tick <= hurt.tick <= shot.tick + 2`. Each hurt is
  given to the latest shot at or before it, so one hurt never makes two hits. Each shot is at most one hit, so shotgun
  pellets and penetration count once.
- Counted shot (A-10): no earlier shot by P within `burstGapMs`. Strafed = `speed <= 0.34 * MAX_SPEED[weapon]`.

Placement geometry: eye = P's feet `z` plus `eyeDuck` or `eyeStand`, and head = E's feet `z` plus the same heights.
Target yaw = `atan2(dy, dx)`. Target pitch = `-atan2(dz, hypot(dx, dy))` (Source pitch is positive when looking down;
the spike confirms the sign). `yawDeg` = the absolute wrapped yaw difference, `pitchDeg` = the absolute pitch
difference, and `deg` = the angle between the view vector and the target vector. Rounding: degrees to 0.1, ms, % and
u/s to integers.

## Data model

New in `backend/src/types.ts`, copied by hand into `frontend/src/app/types.ts`:

```ts
/** One span in which `enemy` was visible to `player` (approximate_spotted_by), gaps < 3 s merged. */
export interface Sighting {
  round: number;
  player: string;               // P (viewer)
  enemy: string;                // E
  start: number;                // first visible sampled tick
  end: number;                  // last visible sampled tick of the span
  pitch: number;                // P's view at `start`, 0.1°
  yaw: number;
  pos: [number, number, number];      // P's feet, rounded
  enemyPos: [number, number, number]; // E's feet, rounded
  ducked: boolean;
  enemyDucked: boolean;
  weapon: string;               // P's active weapon at `start`, cleaned
}

/** One firearm weapon_fire. */
export interface Shot {
  tick: number;
  round: number;
  shooter: string;
  weapon: string;               // cleaned
  speed: number;                // horizontal u/s at the shot, rounded
}

// MatchData gains:
//   sightings: Sighting[];
//   shots: Shot[];

export type WeaponClass = 'rifle' | 'sniper' | 'pistol' | 'smg' | 'other'; // 'sniper' = AWP/Scout

export interface AimMetrics {
  placement: { deg: number | null; yawDeg: number | null; pitchDeg: number | null; n: number };
  ttd: { ms: number | null; n: number };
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

`AimSamples` (raw sample arrays with a class per sample) is internal to `aim.ts` and is not in `types.ts`.

`InsightsResponse` (both copies; the backend returns it from the controller without a named type today):
- each `demos[]` item gains `playedAt: string` (`meta.playedAt ?? meta.uploadedAt`) and `aim: AimMetrics`;
- new top-level `aim: AimBreakdown | null` (pooled, null when no demo qualifies);
- new top-level `reanalysing: { id: string; map: string | null }[]` (see DQ-1).

- **`MATCH_DATA_VERSION` 2 → 3: yes (FR-11).** `DemosService.load` already re-queues every `ready` demo with an older
  version, so the code needs no other change for this.
- **Size (FR-13).** Rough estimate for a 30-round 5v5: 1,500–4,000 sightings at about 200 B of JSON each
  (0.3–0.8 MB), plus 4,000–7,000 shots at about 85 B each (0.35–0.6 MB), so about 0.7–1.4 MB extra. If the spike measures
  more than 2 MB, switch both collections to short keys or tuples (a local change in the parser and `aim.ts`). The
  5-entry LRU in `DemosService` grows by the same amount per entry, which is fine.
- No new files under `data/`, no DB migration: the data lives in the existing `parsed_matches.data` jsonb column.

## API

| Method | Path | Params | Response | Errors |
|---|---|---|---|---|
| GET | `/api/demos/:id/aim` (new) | `steamId?` (through `ResolvePlayerPipe`) | `AimResponse` | 400 "Pick your player first" (pipe), 404 "Demo not found" (`DemoIdPipe` / `meta`), 404 "Demo is queued/parsing/error" (`DemosService.match`) |
| GET | `/api/insights` (extended) | `steamId?` | `InsightsResponse` + `aim`, `reanalysing`, per-demo `aim` and `playedAt` | 400 "Pick your player first" |

- `/aim` with a player who is not in the match returns 200 with `viewed: null` and still includes `players` and
  `match`. This matches the deaths endpoint, which answers an empty list rather than an error. The UI never asks for
  it, because the match page only gets a subject once the player is in the match or picked from it.
- `status: 'reanalysing'` with `viewed: null, players: [], match: null` when the cached `MatchData` has
  `version !== MATCH_DATA_VERSION` or no `shots` array. This is a defensive path (see DQ-1).
- Insights: for each `readyIds()` demo with the player in it, if the version is current, collect the samples once,
  add them to the pool and compute the per-demo `summarizeAim([samples]).overall`. Outdated or queued/parsing demos
  where the player is in `meta.teamA`/`meta.teamB` are listed in `reanalysing`. Pooled = `summarizeAim(allSamples)`
  (FR-9: raw samples, not a mean of per-demo values).
- `GET /api/demos/:id` (overview) is unchanged (ADR-4).

## Frontend

- **`ApiService.aim(id, steamId)`** (new) in `frontend/src/app/api.service.ts`, the same shape as `deaths()`.
- **`pages/match/match.component.ts`**: `Tab` gains `'aim'`. In `match.component.html` the tab buttons become
  Overview / Deaths / **Aim** / AI coach, and the `@switch` gets an `aim` case that renders `<app-aim-tab>`.
- **`components/aim-tab/` (new)** `AimTabComponent` (`.ts/.html/.scss`): inputs `demoId`, `subject` (steamId),
  `viewedName`. Signals: `data = signal<AimResponse | null>`, `error = signal<string | null>`, `loading`. An `effect`
  on (`demoId`, `subject`) loads `api.aim` and ignores stale answers, the same guard as `MatchComponent`'s deaths effect.
  Loading happens only when the tab is opened, so the other tabs pay nothing for it. `computed`: `classRows`
  (non-empty classes in a fixed order), `compareRows` (players sorted by team then name, the viewed player flagged,
  plus the "Match" row).
  - States: loading ("Loading aim stats…"), error, `status === 'reanalysing'` ("Re-analysing this demo for aim
    stats"), ready. A queued or parsing demo never reaches the tab: the match page already shows "This demo is
    <status>."
- **`components/aim-summary/` (new)** `AimSummaryComponent`: input `metrics: AimMetrics`, plus an optional `label`.
  It shows the five values with their sample counts, in the spec's formats ("6.2° (H 4.1° / V 2.0°), 41 duels",
  "312 ms, 14 duels", "180 ms, 9 kills", "21 %, 87 / 412 shots", "64 %, median 52 u/s, 140 shots"). A `null` shows
  "–" with "not enough data" (A-4).
- **`components/aim-table/` (new)** `AimTableComponent`: input `rows: { label: string; metrics: AimMetrics;
  highlight?: boolean; link?: string[] }[]`. It renders a five-column compact table (placement °, TTD ms, TTK ms,
  accuracy %, strafed %), with "–" for null and a title tooltip with the sample counts. It is used four times: the
  class table and the comparison table in the tab, and the pooled class table and the per-demo table on Insights.
- **`aim-format.ts` (new, `frontend/src/app/`)**: the pure formatters (`fmtDeg`, `fmtMs`, `fmtPct`, ...) shared by both
  components. There is no colouring and there are no bands (D-6).
- **`pages/insights/`**: a new "Aim" card below "Per match": `<app-aim-summary [metrics]="d.aim.overall">`, the pooled
  class table, and a per-demo table (map, date, five values, Open link). Below it, a muted line "Re-analysing: <maps>"
  when `reanalysing` is not empty. If `d.demos` is empty, the existing empty state covers this section too.
- **e2e:** fake answers for `GET /api/demos/:id/aim` and an extended insights sample in `e2e/support/data.ts`.

## Coach / digest impact

`buildDigest` adds one line right after the scoreboard table (before the "Death patterns" heading). It is built from
`summarizeAim([collectAimSamples(m, steamId)]).overall` and the match pool, in exactly the FR-10 format, with `n/a`
for `null`. The tag-definitions line is unchanged. Cost: about 50 tokens in the cached system block. Side effect: the
digest text of an existing demo changes once, so the first chat turn after the upgrade misses the prompt cache. That
is a one-off cost, and stored reports stay valid text.

If the digest is built for a `MatchData` without `shots` (defensive), the line is left out instead of throwing.

## Decisions (ADRs)

### ADR-1: Source of "E became visible to P"
- Context: D-2 starts TTD and placement at first visibility. demoparser2 maps `spotted` to `m_bSpotted` (the radar
  state, set for the whole team) and `approximate_spotted_by` to `m_bSpottedByMask` (a per-viewer mask).
- Options: A `approximate_spotted_by` (per viewer, approximate) / B `spotted` (team radar: a teammate's sight would start
  P's engagement, which is wrong for placement) / C compute line of sight ourselves (needs map geometry the app
  doesn't have) / D the fallback from D-2, "first shot at E" (makes placement about 0 by definition).
- Decision: A, subject to the spike gate. If A fails the gate, the spec goes back to the analyst. Don't
  silently switch to D.
- Consequences: the start ticks carry the game's own approximation (a few ticks of lag, see R-1). The sample step adds
  0 to `VIS_STEP - 1` ticks of bias towards a later start, which makes TTD slightly shorter. That is documented, not
  corrected.

### ADR-2: Extra `parseTicks` passes vs. widening the existing death-tick call
- Context: the parser needs (a) visibility across whole rounds and (b) angles and positions at sighting starts and
  shot ticks. Every `parseTicks` call decodes the whole demo again.
- Options: A two new passes (visibility, then aim detail) and leave the death-tick call alone / B one visibility pass
  plus merging the detail ticks into the existing death-tick call (adds `pitch` and the duck prop, and adds about 10k
  ticks with the `inventory` prop to rows the death code iterates) / C one big every-tick pass that reads everything
  (about 1.7M wide rows, R-2).
- Decision: A.
- Consequences: one extra decode pass (a few seconds), in return for no regression risk to the death tags and a
  narrow prop set on the big reads. If FR-12 is tight, there are two fallbacks, in this order: fold `buildWalkable`'s
  every-32-ticks read into the visibility pass (its ticks are a subset when they line up with `VIS_STEP`), then use B.

### ADR-3: Where engagement logic lives (parser vs. analysis)
- Context: FR-3 wants metrics computed per request, but the parser has to decide which ticks to sample angles at.
- Options: A the parser stores only visibility spans (gap-merged at 3 s) with start details, and analysis builds
  engagements from spans, hurts and kills / B the parser builds full engagements and their metrics (fast requests, but
  any rule change needs a re-parse) / C the parser stores raw per-tick visibility (too large, FR-13).
- Decision: A.
- Consequences: every metric rule can be tuned without a re-parse, **except** `SIGHTING_GAP_SEC` in the parser and the
  sample step. Changing those needs a version bump. The analysis constant `engagementGapSec` must stay ≥
  `SIGHTING_GAP_SEC`, and a comment on both says so.

### ADR-4: New `/aim` endpoint vs. extending `GET /api/demos/:id`
- Context: FR-8 leaves the shape open. The overview has no `steamId` and is loaded on every match page open.
- Options: A a new `GET /api/demos/:id/aim?steamId=` / B add `aim` to the overview response (all players' metrics, plus
  the viewed breakdown, which would need a `steamId` the overview doesn't take today).
- Decision: A, the same pattern as `/deaths`.
- Consequences: the overview stays small and fast. The aim cost is paid only when the Aim tab opens. Insights is
  extended in place (one loop over demos that already loads each `MatchData`), because a separate insights endpoint
  would loop and load everything twice.

### ADR-5: Speed for every shot vs. only counted shots
- Options: A store speed for every shot / B decide burst starts in the parser and store speed only for those.
- Decision: A.
- Consequences: about 2x the shot-related ticks in the detail pass and about 6 B more per shot. The burst rule
  (A-10) stays tunable in analysis.

### ADR-6: Hand-built tables vs. a charting or table library
- Options: A plain HTML tables and cards with the existing styles / B a charting library.
- Decision: A. The spec asks only for numbers and tables (no charts, no bands).
- Consequences: no new dependency and no bundle growth.

## Frameworks and libraries

No new dependencies.

| Need | Choice | Why | Alternatives considered |
|---|---|---|---|
| Visibility, angles, positions | `@laihoe/demoparser2` ^0.42.3 (installed): `parseTicks` with `structOfArrays` | It already exposes `approximate_spotted_by` (alias of `m_bSpottedByMask`) and `spotted` per the project README | Own line-of-sight computation (no map geometry) |
| UI tables | Plain Angular templates | Spec has no charts | Charting libraries: not needed |

## Implementation outline
1. **Spike R-1/R-6 (gate, throwaway, not committed):** a script in the session scratch dir that runs demoparser2 on 1–2
   real demos and checks the criteria in "Spike R-1/R-6: verification gate". Record the results in
   `docs/aim-mechanics-stats/dev-log.md` and in the "Spike results" section of this file.
2. **Types and version:** `Sighting`, `Shot`, `WeaponClass`, `AimMetrics`, `AimBreakdown`, `AimResponse` in
   `backend/src/types.ts` and `frontend/src/app/types.ts`. `MATCH_DATA_VERSION = 3` in `parse-demo.ts`.
3. **Weapon tables:** `weaponClass`, `WEAPON_CLASS`, `MAX_SPEED` in `backend/src/analysis/aim.ts` (new), plus unit tests.
4. **Parser shots:** firearm shots from the `weapon_fire` loop, the aim detail pass for speed, and the shared speed
   helper in `parse-demo.ts`.
5. **Parser sightings** (only if the gate passed): the visibility pass, span building, and start details in the aim
   detail pass, in `parse-demo.ts`.
6. **Analysis:** `collectAimSamples`, `summarizeAim`, `matchAim`, `placementError` in `aim.ts`. Tests in
   `backend/test/aim.test.ts` (new). Move `kill()`/`snap()`/`match()` from `analyzer.test.ts` into
   `backend/test/helpers/match-builders.ts` (new) and add `shot()`, `sighting()`, `hurt()`.
7. **API:** the `aim` handler and the extended `insights` in `demos.controller.ts`, plus controller tests next to the
   existing demos tests.
8. **Digest:** the aim line in `coach/digest.ts`, plus a coach test.
9. **Frontend shared pieces:** `ApiService.aim`, `aim-format.ts`, `components/aim-summary/`, `components/aim-table/`.
10. **Aim tab:** `components/aim-tab/`, the `Tab` type and template in `pages/match/`.
11. **Insights Aim section:** `pages/insights/insights.component.{ts,html,scss}`.
12. **e2e:** fake data in `e2e/support/data.ts`, specs for the tab (including the "not enough data" and
    "re-analysing" states) and for Insights.
13. **Measure FR-12/FR-13** on a real 30-round demo (v2 vs. v3 `parseMs`, jsonb size) and note them in the dev-log.

## Spike R-1/R-6: verification gate

Run on at least one 30-round competitive demo (and one Premier demo if available). Pass criteria:

| # | Check | Pass when |
|---|---|---|
| S-1 | Prop name and format of `approximate_spotted_by` (steamids, slots or a raw mask) and of the duck prop, plus the `pitch` sign | Can be mapped to steamids for every player |
| S-2 | Per viewer, not team-wide | In a sample of kills, the spotted-by list often holds a **subset** of the enemy team (not always all alive teammates at once). Pick 5 kills by hand and check that the killer is listed and that a teammate behind a wall is not |
| S-3 | Usable timing | For non-wallbang, non-smoke kills, the killer is in the victim's list at or before the killer's first damage in that engagement in **≥ 90 %** of cases. Median sighting-start-to-first-damage is between 100 and 1500 ms |
| S-4 | Hit window (R-6) | ≥ 95 % of P→enemy firearm hurts have a same-weapon shot by P 0–2 ticks earlier (also confirms that `weapon_fire` and `player_hurt` use the same weapon names, e.g. `m4a1_silencer`, `usp_silencer`) |
| S-5 | Plausible accuracy | Rifle accuracy across all players is 10–35 % |
| S-6 | Cost | The visibility pass at `VIS_STEP` 2 plus the detail pass add ≤ 60 s and the new collections ≤ 2 MB. Otherwise try `VIS_STEP` 4, then the ADR-2 fallbacks |

Outcome rules: if S-1..S-3 fail, stop before step 5 and send the spec back to `feature-analyst` (R-1 / D-2). Steps 2–4
and the shot-based parts of 6–12 can still go ahead, with placement and TTD left out. If S-4 or S-5 fail, adjust
`hitWindowTicks` or the weapon-name normalisation in `aim.ts` and record the change. If S-6 fails at `VIS_STEP` 4
even with the ADR-2 fallbacks, raise it with the user (budget A-5).

Spike results: _pending (filled in after step 1)_.

## Risks and mitigations
- **R-1 visibility unusable or laggy:** the step 1 gate, with explicit criteria and a route back to the analyst.
- **R-2 parse cost / child memory:** `structOfArrays`, live-round windows only, a narrow prop set, `VIS_STEP` 2→4, and
  the ADR-2 fallbacks. Measured in step 13.
- **R-3 size:** estimated at 0.7–1.4 MB. Fallback: short keys or tuples.
- **R-4 re-parse on upgrade:** inherent in the version bump. Every ready demo is queued one at a time. See DQ-1 for what
  the user sees meanwhile.
- **R-5 eye/head height:** fixed constants in `AIM`, medians soften it. Documented as approximate in the UI copy and
  in the digest line ("approximate").
- **Weapon-name mismatch between events** (for example the USP or M4A1-S reported under a different name in
  `weapon_fire` than in `player_hurt`): S-4 catches it, and a small alias map in `aim.ts` fixes it.
- **Digest change invalidates the prompt cache once:** accepted, see the digest section.

## Spec feedback
1. **The re-analysing state conflicts with current behaviour.** The spec says an old-version demo shows
   "Re-analysing this demo for aim stats" while "other tabs keep working from the old data". But
   `DemosService.load` sets every outdated `ready` demo to `queued` at startup, and `DemosService.match` refuses
   non-ready demos. So today the whole match page shows "This demo is queued." until the re-parse finishes, and Insights
   leaves the demo out. See DQ-1.
2. **FR-5 blinded check:** the design uses the existing `MatchData.blinds` (blind tick + duration) instead of the
   `flash_duration` prop. The intent is the same, it needs no extra parser field, and `flash_duration` may stay
   non-zero after the flash has worn off (the spike can confirm). This changes no behaviour the user sees.
3. **"Player not in this match" (Edge cases, states):** the deaths endpoint has no such error, it returns an empty list.
   The design returns `viewed: null` with 200, which is consistent with that. The coach endpoints are the ones that
   answer 400 "Player not in this match".
4. **FR-12/FR-13 and A-5:** the budgets stay as they are, and step 13 measures them.
5. **Insights per-demo "date":** the current insights response has no date. The design adds `playedAt`
   (`meta.playedAt ?? meta.uploadedAt`).

## Design questions
DQ-1 [non-blocking] What should a demo show while it is re-parsed after the version bump? (options: a) keep today's
behaviour: the whole match page shows "This demo is queued/parsing" until the re-parse finishes. The Aim tab's
"re-analysing" state stays as a defensive fallback (and is covered by e2e). Insights lists the player's queued or
parsing demos (from `meta.teamA`/`teamB`) as "re-analysing" / b) change `DemosService` so an outdated demo stays
`ready` with a `reanalysing` flag while it is re-parsed. The other tabs then keep working from the v2 data and only
the Aim tab shows "re-analysing", exactly as the spec says. This touches the parse queue, the error handling (what
happens if the re-parse fails) and the demo writer. Recommended: a, because the re-parse is a one-off after the
upgrade, a costs no changes to `DemosService`'s carefully serialized write path, and every earlier version bump
behaved this way.)
