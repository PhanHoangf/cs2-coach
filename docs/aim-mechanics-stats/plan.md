# Aim and mechanics stats — Implementation plan

Status: Ready to implement
Spec: ./spec.md · Design: ./design.md
Last updated: 2026-12-22 (update pass after the T-1 gate result and spec D-8..D-13, design ADR-7/ADR-8, DQ-2 a)

## Overview
This feature adds `shots` (with speed and view angles) and slimmed `sightings` to `MatchData` (parser, version 2 → 3)
and a pure analysis module, `backend/src/analysis/aim.ts`, that computes five metrics: crosshair placement
(approximate, D-12), time to first hit (D-13), TTK, accuracy and counter-strafing. It also adds
`GET /api/demos/:id/aim`, an `aim` block on `GET /api/insights`, one digest line, an Aim tab and an Insights Aim section.

There are 16 tasks (5 S, 11 M, 0 L), about 26 h in total, of which T-1 (about 2 h) is done, so about 24 h remain. The
old L task T-9 is split: T-9 keeps engagements, TTK, time to first hit and `matchAim`, and the new **T-16** (listed
directly after T-9) adds crosshair placement. Critical path: T-2 → T-4 → T-5 → T-6 → T-7 → T-8 → T-9 → T-16 → T-10 →
T-12 → T-13 → T-14 → T-15. T-3 and T-11 run beside it.

**Gate outcome.** T-1 recorded `GATE: FAIL (S-3)`: the spotted flag is on at or before the first damage in only 77.7 %
of kills. The verdict stands. The user then chose to build placement anyway as a user-accepted approximate metric
(spec D-12). T-6 (parser sightings) is therefore in and **not gated**, and there is no gate branching left in this plan.
Visibility is used only as the placement start. Time to first hit never reads sightings (D-10, D-13). The internal field
is `firstHit` (ADR-8), and no UI, Insights or digest text says "time to damage" or "TTD".

Spike contract values used throughout (from `dev-log.md` T-1): `approximate_spotted_by` is a `string[]` of observer
steamids on the observed player's row, so "P sees E" ⇔ P ∈ list(E). `structOfArrays` is the 5th `parseTicks` argument.
`VIS_STEP` = 2 (4 is the measured fallback), on a tick grid aligned to multiples of `VIS_STEP`. `HURT_TO_FIRE` =
`{ m4a1: ['m4a1_silencer'], hkp2000: ['usp_silencer'], deagle: ['revolver'] }`. `hitWindowTicks` = 2. Blind comes from
`player_blind` (`MatchData.blinds`), never from `flash_duration`. v2 baseline: 1197 ms, 554,295 bytes, 24 rounds.

DQ-1 a: while a demo re-parses after the bump, the whole match page shows "This demo is queued/parsing", and
`DemosService` does not change. The Aim tab's "re-analysing" state stays as a defensive fallback (e2e-covered). Insights
lists the player's queued, parsing and outdated demos as "Re-analysing: <maps>", also under the empty state (PQ-1 a).
DQ-2 a: a second engagement inside one continuous sighting span measures placement from the original span start, with
no re-engagement skip check.

Test scenario IDs start at **TS-110**. Older features already use TS-39..TS-104 in test names, and
`npm run e2e -- -g` / `--test-name-pattern` match by name, so each ID must be unique across the repo. Put the ID in
every test name as `[TS-1xx]` or `TS-1xx:`, and grep with the full ID, for example `-g "TS-132"`.

## Milestones
- M0 Gate: T-1 (done). Gate verdict `FAIL (S-3)` and the spike contract are in `dev-log.md`.
- M1 Parser data: T-2..T-7. Real demos re-parse to v3 with `shots` and `sightings`, measured against FR-12/FR-13.
- M2 Analysis + API + digest: T-8, T-9, T-16, T-10, T-11. `curl /api/demos/<id>/aim` returns real numbers for all five
  metrics, and the coach digest has the aim line.
- M3 UI: T-12..T-14. The Aim tab and the Insights Aim section work, covered by e2e.
- M4 Wrap-up: T-15. Docs, full verification, manual walkthrough.

## Tasks

### T-1: Spike R-1/R-6 visibility gate and v2 baseline  [M]
- Refs: R-1, R-2, R-6, ADR-1, ADR-2, FR-12, FR-13
- Depends on: none
- Files: `docs/aim-mechanics-stats/dev-log.md` (new). The design asks for the "Spike results" section of `design.md` to be filled in. The developer fills that section in only, as the design says. Spike scripts go in the session scratch directory and are not committed.
- Steps:
  1. Pick the demo(s). `data/demos/b613b969282fd665.dem` is the only demo in the repo. Check its round count with `GET /api/demos` (`rounds`). If it is not a roughly 30-round competitive match, see PQ-2. Open `data/` read-only and never write to it.
  2. **v2 baseline (before any parser change).** From `backend/`, run a scratch script with `node -r ts-node/register/transpile-only <scratch>/baseline.ts <demo path>`. The script calls `parseDemo(fs.readFileSync(path), 'x')` from `src/parser/parse-demo.ts`, then prints the wall-clock ms (median of 3 runs), `JSON.stringify(result).length` and `result.rounds.length`. Record the three numbers in the dev-log.
  3. **Spike script** (plain JS, load demoparser2 with `require(require.resolve('@laihoe/demoparser2', { paths: ['<repo>/backend'] }))`):
     - S-1: run `parseTicks(buf, ['approximate_spotted_by','spotted','team_num','is_alive','pitch','yaw','duck_amount','ducking','flash_duration'], <a few ticks>)` and dump the raw values. Find out whether the spotted-by value is a list of steamids, slots or a bitmask, and how it maps to a steamid (for example the `player_slot` / `user_id` prop). Choose the duck prop and its "ducked" rule (for example `duck_amount > 0.5`). To find the pitch sign, sample one kill where the victim is clearly below the killer. Positive pitch means looking down.
     - S-2: pick 5 kills by hand. At `kill.tick - 2`, check that the killer is in the victim's spotted-by list and that a teammate behind a wall is not.
     - S-3: for every non-wallbang, non-smoke kill (`penetrated == 0`, `!thrusmoke`), sample visibility every 2 ticks for 3 s before the killer's first damage on the victim. Report the % of kills where the killer is visible at or before the first damage (pass ≥ 90 %), and the median ms from the sighting start to the first damage (pass 100–1500).
     - S-4: from `parseEvents(['weapon_fire','player_hurt'])`, report the % of attacker→enemy firearm hurts that have a shot by the same player with the same weapon 0–2 ticks earlier (pass ≥ 95 %). Print every weapon name pair that doesn't match (for example `m4a1_silencer` vs `m4a1_silencer_off`, `usp_silencer`). These become the alias map.
     - S-5: rifle accuracy over all players with the A-9 rule (pass 10–35 %).
     - S-6: time a `parseTicks` call with `structOfArrays: true` over every 2nd tick of each round's live window `[startTick, endTick]` (round windows built like `roundSkeleton`, or taken from the parsed v2 `rounds`), plus a detail call at about 10k ticks. Pass: under 60 s added in total. Otherwise repeat at `VIS_STEP` 4. Estimate the extra JSON size from the counts (sightings × ~200 B + shots × ~85 B), under 2 MB.
     - Also note whether `flash_duration` stays above 0 after the flash wears off. This is information only (design spec feedback 2).
  4. Write the dev-log entry. Give every S-n with its numbers and PASS or FAIL, then the **spike contract**: visibility prop and mapping, duck prop and rule, pitch sign, chosen `VIS_STEP`, `hitWindowTicks`, weapon alias map, baseline ms and size. End with `GATE: PASS` or `GATE: FAIL (S-n)`.
- Tests: none (throwaway). Its numbers feed TS-141.
- Verify: the dev-log entry exists and has all six S-rows with measured numbers.
- Done when: (1) `dev-log.md` has S-1..S-6 with numbers and a GATE line; (2) the spike contract values are recorded; (3) no file outside `docs/aim-mechanics-stats/` changed (`git status`).
- [x] Done

### T-2: Shared types and parser constants  [S]
- Refs: FR-1, FR-2, FR-7, FR-8, ADR-3, ADR-4, ADR-7, ADR-8
- Depends on: T-1
- Files: `backend/src/types.ts`, `frontend/src/app/types.ts`, `backend/src/parser/constants.ts` (new), `backend/src/parser/parse-demo.ts`
- Steps:
  1. Add `Sighting` (slimmed: `round, player, enemy, start, end, pitch, yaw, weapon`), `Shot` (`tick, round, shooter, weapon, speed, pitch, yaw`), `WeaponClass`, `AimMetrics` (`placement {deg, n}`, `firstHit {ms, n}`, `ttk {ms, n}`, `accuracy {pct, hits, shots}`, `counterStrafe {pct, medianSpeed, n}`), `AimBreakdown` and `AimResponse` to both `types.ts` files, exactly as in the design's "Data model", with its doc comments. Add `sightings: Sighting[]` and `shots: Shot[]` to `MatchData` in both. There is no `ttd`, `yawDeg`, `pitchDeg`, `pos`, `enemyPos`, `ducked` or `enemyDucked` field anywhere.
  2. Create `backend/src/parser/constants.ts`. It imports nothing and exports `MATCH_DATA_VERSION = 2` (moved from `parse-demo.ts`), `VIS_STEP = 2` and `SIGHTING_GAP_SEC = 3`. Put the ADR-3 comment on the last two: "changing either needs a MATCH_DATA_VERSION bump; analysis reads SIGHTING_GAP_SEC for the placement 'still running' check".
  3. In `parse-demo.ts`, replace `export const MATCH_DATA_VERSION = 2;` with `import { MATCH_DATA_VERSION } from './constants';` plus `export { MATCH_DATA_VERSION } from './constants';`, so `demos.service.ts` and `parse-runner.ts` keep importing it from `./parse-demo` unchanged.
  4. In `parseDemo`'s return object, add `sightings: []` and `shots: []` so `npm run build` passes. T-5 and T-6 fill them.
  5. **Do not bump `MATCH_DATA_VERSION` yet.** T-7 bumps it after the parser output is complete. If it were bumped now, a running dev backend would re-parse the local library into v3 caches with empty arrays, and those caches would never re-parse again.
- Tests: none new. The existing suite must still pass.
- Verify: `cd backend && npm run build` · `cd backend && npm test` · `cd frontend && npm run build`
- Done when: (1) both `types.ts` files contain the six new types with identical fields, including `firstHit`; (2) all three commands pass; (3) `MATCH_DATA_VERSION` is 2 and is defined only in `parser/constants.ts`.
- [x] Done

### T-3: Shared test builders  [S]
- Refs: design outline step 3
- Depends on: T-2
- Files: `backend/test/helpers/match-builders.ts` (new), `backend/test/analyzer.test.ts`
- Steps:
  1. Move `ME`, `MATE`, `E1`, `E2`, `START`, `sec`, `snap()`, `kill()` and `match()` from `analyzer.test.ts` into the new helper unchanged. `match()` also sets `sightings: []` and `shots: []`. Export them and import them in `analyzer.test.ts`.
  2. Add builders:
     - `hurt(p: Partial<Hurt> & Pick<Hurt,'tick'|'attacker'|'victim'>)`, default `round 1, damage 27, weapon 'ak47'`.
     - `shot(p: Partial<Shot> & Pick<Shot,'tick'|'shooter'>)`, default `round 1, weapon 'ak47', speed 0, pitch 0, yaw 0`.
     - `sighting(p: Partial<Sighting> & Pick<Sighting,'start'|'player'|'enemy'>)`, default `round 1, end = start, pitch 0, yaw 0, weapon 'ak47'`.
     - `aimMatch(extra: Partial<MatchData> = {}, roundCount = 1)`: like `match([])`, but with `roundCount` rounds (numbers 1..n), each listing ME and MATE as `T` and E1 and E2 as `CT` in `players`, with `equipValue 4000`. Aim analysis skips players who aren't listed in the round, so this is needed. `match()` keeps `players: []`, so analyzer behaviour doesn't change. `version` is `MATCH_DATA_VERSION` from `src/parser/constants`.
- Tests: the existing analyzer tests (unchanged, all pass).
- Verify: `cd backend && node --test -r ts-node/register/transpile-only test/analyzer.test.ts`
- Done when: (1) `analyzer.test.ts` declares no builder functions of its own; (2) the analyzer tests give the same pass count as before.
- [x] Done

### T-4: Weapon tables and view-angle helper in `aim.ts`  [S]
- Refs: A-8, A-9, A-11, FR-4, FR-5, ADR-3, ADR-7
- Depends on: T-2
- Files: `backend/src/analysis/aim.ts` (new), `backend/test/aim.test.ts` (new)
- Steps:
  1. `aim.ts` imports only `../types` and `../parser/constants`, never `../parser/parse-demo` (that would be a cycle, because the parser imports `weaponClass`, and it would load demoparser2 in the analysis tests).
  2. Export `WEAPON_CLASS: Record<string, WeaponClass>`. rifle = ak47, m4a1, m4a1_silencer, famas, galilar, aug, sg556. sniper = awp, ssg08. pistol = glock, hkp2000, usp_silencer, p250, fiveseven, tec9, cz75a, deagle, revolver, elite. smg = mac10, mp9, mp7, mp5sd, ump45, p90, bizon. other = nova, xm1014, sawedoff, mag7, negev, m249, g3sg1, scar20. Fire names and hurt names are both keys.
  3. Export `weaponClass(w: string): WeaponClass | null`, a plain lookup. Anything not in the map (knives, grenades, `inferno`, `c4`, `planted_c4`, `taser`, `world`, `unknown`) returns `null`.
  4. Export `HURT_TO_FIRE: Record<string, string[]> = { m4a1: ['m4a1_silencer'], hkp2000: ['usp_silencer'], deagle: ['revolver'] }` with a comment that it comes from one demo and is meant to be extended (R-6), and `fireNamesFor(hurtWeapon) = [w, ...(HURT_TO_FIRE[w] ?? [])]`.
  5. Export `MAX_SPEED`, the unscoped running speed per weapon key of `WEAPON_CLASS`. Starting values: ak47 215, m4a1/m4a1_silencer 225, famas 220, galilar 215, aug 220, sg556 210, awp 200, ssg08 230, glock/hkp2000/usp_silencer/p250/fiveseven/tec9/cz75a/elite 240, deagle 230, revolver 220, mac10/mp9/bizon 240, mp7 220, mp5sd 235, ump45/p90 230, nova 220, xm1014 215, sawedoff 210, mag7 225, negev 150, m249 195, g3sg1/scar20 215. Check these against current CS2 weapon data and note any change in the dev-log.
  6. Export `STRAFE_FRACTION = 0.34` and `AIM = { engagementGapSec: 3, hitWindowTicks: 2, strafeBurstGapMs: 300, openingBurstGapMs: 500, minSamples: 3 }`. There are no eye-height constants.
  7. Export `viewAngleDeg(a: { pitch: number; yaw: number }, b: { pitch: number; yaw: number }): number`: unit vectors `v = (cos p · cos y, cos p · sin y, −sin p)` (degrees → radians), result `acos(clamp(a·b, −1, 1))` in degrees, no rounding.
- Tests: TS-110, TS-111
- Verify: `cd backend && node --test --test-name-pattern="TS-11[01]" -r ts-node/register/transpile-only test/aim.test.ts` · `cd backend && npm run build`
- Done when: (1) TS-110 and TS-111 pass; (2) every key of `WEAPON_CLASS` has a `MAX_SPEED` entry (asserted in TS-110); (3) `aim.ts` has no import from `parse-demo`.
- [x] Done

### T-5: Parser shots with speed and view angles  [M]
- Refs: FR-2, ADR-2, ADR-5
- Depends on: T-4
- Files: `backend/src/parser/parse-demo.ts`, `backend/test/parse-aim.test.ts` (new)
- Steps:
  1. Move the `speed` closure inside the `kills` map out to a module-level `export function horizontalSpeed(cur: Row | undefined, prev: Row | undefined, tickRate: number): number` with the same formula. Make the kills code call it. Kill speeds must not change.
  2. In the `weapon_fire` loop (where `utility` is built), keep the grenade branch as it is. Add a branch for events where `weaponClass(cleanWeapon(w.weapon))` (imported from `../analysis/aim`) is not null, the shooter is set, `is_warmup_period` is false and `roundOf(tick)` is not null. Collect `{ tick, round, shooter, weapon }`.
  3. Add the **aim detail pass**: one new `parseTicks(buf, DETAIL_PROPS, detailTicks)` call (row mode) with `DETAIL_PROPS = ['X','Y','pitch','yaw','active_weapon_name']`. `detailTicks` = the sorted unique values of shot ticks ∪ (shot tick − `SPEED_DT`, min 1). T-6 adds the span starts to the same call. Index the rows by tick and steamid (use the existing `sid()` helper). For each shot: `speed = Math.round(horizontalSpeed(rowAt(tick, shooter), rowAt(tick - SPEED_DT, shooter), TICK_RATE))`, and `pitch`/`yaw` = the shooter's row at `tick`, rounded to 0.1. A missing row gives speed 0, pitch 0 and yaw 0. Fill `shots`.
  4. Leave the existing death-tick `parseTicks` call and its props unchanged (ADR-2).
- Tests: TS-112. The existing analyzer `moving` tests cover kill speeds.
- Verify:
  - `cd backend && node --test --test-name-pattern="TS-112" -r ts-node/register/transpile-only test/parse-aim.test.ts`
  - `cd backend && npm test && npm run build`
  - Re-run the T-1 baseline script on `data/demos/b613b969282fd665.dem`. Extend it (scratch only) to print `shots.length` (the spike counted 3,254 firearm shots for 24 rounds, expect 2,500–5,000), the number of shots whose detail row was missing (expect under 1 %), the share with speed 0, and 5 sample shots.
- Done when: (1) TS-112 and the full backend suite pass; (2) the real-demo run gives 2,500–5,000 shots with plausible speeds (standing shots < 40 u/s, running shots near the weapon's `MAX_SPEED`), pitch in [−90, 90], and under 1 % missing detail rows. All numbers are recorded in the dev-log.
- [x] Done

### T-6: Parser sightings  [M]
- Refs: FR-1, ADR-1, ADR-2, ADR-3, D-12
- Depends on: T-5
- Files: `backend/src/parser/parse-demo.ts`, `backend/test/parse-aim.test.ts`
- Steps:
  1. Export a pure `visTicks(rounds: { startTick: number; endTick: number }[], step: number): number[]`: for each round, every `step`-th tick from `Math.ceil(startTick / step) * step` up to `endTick`, ascending. Aligned to multiples of `step`, never to `startTick` (the spike's first run went wrong that way). Also return, or build alongside, the round number for each tick (the same number `rounds[]` uses for that `roundSkeleton` window).
  2. Add the **visibility pass**: `parseTicks(buf, ['approximate_spotted_by', 'team_num', 'is_alive'], visTicks(roundSkeleton, VIS_STEP), undefined, true)`. Confirm the 5th-argument position against `backend/node_modules/@laihoe/demoparser2/index.d.ts`. The result is parallel arrays keyed `tick`, `steamid`, `team_num`, `is_alive`, `approximate_spotted_by`.
  3. Export a pure `visibleSamples(cols: { tick: number[]; steamid: unknown[]; team_num: number[]; is_alive: boolean[]; approximate_spotted_by: unknown[][] }): { tick: number; viewer: string; target: string }[]`. Group the rows by tick. Within each tick, for each alive row E and each steamid P in E's list where P has an alive row at that tick with a different `team_num`, emit `(tick, viewer P, target E)`. Steamids go through `sid()`.
  4. Export a pure `buildSightingSpans(samples, round: number, gapTicks: number): { round; player; enemy; start; end }[]`. Per ordered (viewer, target) pair, a span starts at a visible sample and extends while the next visible sample is less than `gapTicks` later. `start` and `end` are the first and last visible samples. Return spans sorted by `start`. Call it per round with `gapTicks = SIGHTING_GAP_SEC * TICK_RATE`.
  5. Add every span `start` to `detailTicks` of the T-5 detail pass (still one call). From P's row at `start`, fill `pitch`, `yaw` (rounded to 0.1) and `weapon = cleanWeapon(active_weapon_name)`. Drop a span whose P row at `start` is missing. Fill `sightings`. There are no `Z`, duck or enemy-position reads.
- Tests: TS-113
- Verify:
  - `cd backend && node --test --test-name-pattern="TS-113" -r ts-node/register/transpile-only test/parse-aim.test.ts`
  - `cd backend && npm test && npm run build`
  - Re-run the baseline script on `b613b969282fd665.dem`. It prints `sightings.length` (the spike's upper bound was 391 spans including teammates and the dead, so expect 150–600), the number of dropped spans, and 5 samples.
- Done when: (1) TS-113 passes; (2) on the real demo every sighting is between players on opposite sides in that round, has `start <= end`, `start % VIS_STEP === 0`, `start` inside its round window, `pitch` in [−90, 90], and a `weapon` that is a cleaned weapon name (checked by the scratch script and noted in the dev-log).
- [x] Done

### T-7: Version bump, re-parse test, FR-12/FR-13 measurement  [M]
- Refs: FR-11, FR-12, FR-13, A-5
- Depends on: T-6
- Files: `backend/src/parser/constants.ts`, `backend/test/demos.test.ts`, `docs/aim-mechanics-stats/dev-log.md`
- Steps:
  1. In `parser/constants.ts`: `export const MATCH_DATA_VERSION = 3;`
  2. In `demos.test.ts`, next to TS-82, add `demos queue: version 3 re-parses a version 2 library once [TS-129]`. Copy the TS-82 structure with `seedParsed('v2', { ...parsed('v2'), version: 2 })` and assert that only `v2` is run and that `match('v2')` rejects with 404 `Demo is queued|parsing` until the run resolves.
  3. Re-run the T-1 baseline script on `b613b969282fd665.dem` on the same machine (median of 3). Record the v3 ms, the JSON length, the deltas against the v2 baseline (1197 ms, 554,295 bytes) and the `VIS_STEP` used. FR-12: time delta ≤ 60 000 ms. FR-13: size delta × 30/24 ≤ 2 097 152 bytes (A-5 accepts the 24-round match as full length and scales size to 30 rounds). If either fails, apply the design fallbacks in order and re-measure: `VIS_STEP` 4, fold `buildWalkable` into the visibility pass, short keys or tuples for both collections. A fallback that changes the stored shape is done before this commit, so the version stays 3.
- Tests: TS-129, TS-141 (measurement part)
- Verify: `cd backend && node --test --test-name-pattern="TS-129" -r ts-node/register/transpile-only test/demos.test.ts` · `cd backend && npm test && npm run build`
- Done when: (1) `MATCH_DATA_VERSION` is 3 and TS-129 passes; (2) the dev-log has v2 and v3 parse ms and size with deltas and `VIS_STEP`, both within budget (if not even after the fallbacks, stop and raise it with the user, budget A-5).
- [x] Done

### T-8: Analysis part 1: shot pass and summarizing  [M]
- Refs: FR-2, FR-3, FR-4 (hits), FR-7, A-4, A-9, A-10, A-11
- Depends on: T-3, T-4
- Files: `backend/src/analysis/aim.ts`, `backend/test/aim.test.ts`
- Steps:
  1. Add the internal `AimSamples` type: `{ placement: {deg, cls}[]; firstHit: {ms, cls}[]; ttk: {ms, cls}[]; shots: {hit: boolean, cls}[]; counted: {speed, strafed: boolean, cls}[] }`. It is not exported to `types.ts`.
  2. Add the shot pass for one player P (internal, returns the shot samples plus `hurtShot: Map<Hurt, number>` for T-9). Sides come from `rounds[r-1].players`; a P not listed in a round has no samples for that round. P's shots in tick order. Enemy firearm hurts by P: `attacker === P`, `weaponClass(h.weapon) !== null`, victim's side in that round ≠ P's side. Each hurt goes to the latest P shot `s` with `h.tick - AIM.hitWindowTicks <= s.tick <= h.tick` and `s.weapon` in `fireNamesFor(h.weapon)`. A shot is at most one hit. Counted shot: no earlier P shot within `strafeBurstGapMs` (converted with `m.tickRate`). `strafed = speed <= STRAFE_FRACTION * MAX_SPEED[weapon]`.
  3. Export `collectAimSamples(m, steamId): AimSamples`. For now it returns the shot samples and empty `placement`, `firstHit` and `ttk`. T-9 and T-16 fill those.
  4. Export `summarizeAim(samples: AimSamples[]): AimBreakdown`. Concatenate the samples, then compute medians (mean of the two middle values for an even count) and percentages. A value with fewer than `AIM.minSamples` samples is `null`, while `n`, `hits` and `shots` are always filled. Rounding: degrees to 0.1, ms, % and u/s to integers. `byClass` holds only classes with at least one sample in any metric.
- Tests: TS-114, TS-115, TS-124
- Verify: `cd backend && node --test --test-name-pattern="TS-11[45]|TS-124" -r ts-node/register/transpile-only test/aim.test.ts` · `cd backend && npm run build`
- Done when: (1) the three listed TS pass; (2) `summarizeAim([])` returns every value `null` and every count 0 without throwing (asserted inside TS-124).
- [x] Done

### T-9: Analysis part 2: engagements, time to first hit, TTK, `matchAim`  [M]
- Refs: FR-3, FR-4, FR-6, FR-7, FR-8, A-3, A-7, A-12, D-10, D-13
- Depends on: T-8
- Files: `backend/src/analysis/aim.ts`, `backend/test/aim.test.ts`
- Steps:
  1. **Engagements** (damage and kills only, D-12). Per round and per (P, E) pair, both listed in `rounds[r-1].players` on opposite sides. Points: firearm hurts P→E and E→P (`weaponClass(h.weapon) !== null`), plus any kill between them. Sightings are **not** points. Sort by tick. A new engagement starts at a point more than `AIM.engagementGapSec * m.tickRate` after the previous point, or at the first point after a kill between them; either direction can start one. The first kill between them closes the engagement. `firstHurt` = the first P→E firearm hurt in it; `firstShot = shots[hurtShot.get(firstHurt)]`, which can be missing.
  2. **Time to first hit** (needs `firstHurt` and `firstShot`): walk back from `firstShot` through P's earlier shots while each has the same weapon and is at most `AIM.openingBurstGapMs` (in ticks via `m.tickRate`) before the next. `burstStart` = the earliest shot reached. Sample `(firstHurt.tick − burstStart.tick) / m.tickRate * 1000`, class `weaponClass(firstShot.weapon)`. Wallbangs count. Sightings are not read.
  3. **TTK**: when the engagement ends with P killing E, `weaponClass(kill.weapon) !== null` and `attackerSide !== victimSide`: sample `(kill.tick − (firstHurt?.tick ?? kill.tick)) / m.tickRate * 1000`, class `weaponClass(kill.weapon)`. Wallbangs count.
  4. Extend `collectAimSamples` with the `firstHit` and `ttk` samples. Leave `placement` empty; T-16 fills it. Keep the engagement list available internally (each with P, E, round, `firstHurt`, `firstShot`, closing kill) so T-16 can reuse it.
  5. Export `matchAim(m, steamId): AimResponse`:
     - if `m.version !== MATCH_DATA_VERSION` (from `../parser/constants`) or `!Array.isArray(m.shots)`, return `{ steamId, status: 'reanalysing', viewed: null, players: [], match: null }`;
     - otherwise collect samples once per player in `m.players`. Return `players` (`aim = summarizeAim([s]).overall`, plus `name` and `team`), `match = summarizeAim(all).overall` (A-7) and `viewed = summarizeAim([own])`, or `null` when `steamId` is not in `m.players`.
  6. Real-demo check (scratch only): extend the baseline script to call `matchAim(result, <steamId of a player>)` and to count P→enemy firearm hurts that got no shot (`hurtShot` miss; R-6, expect 0).
- Tests: TS-116, TS-120, TS-122, TS-123, TS-125, TS-142
- Verify: `cd backend && node --test --test-name-pattern="TS-116|TS-12[0235]|TS-142" -r ts-node/register/transpile-only test/aim.test.ts` · `cd backend && npm test && npm run build`
- Done when: (1) the six listed TS pass; (2) on the T-7 real-demo output, rifle accuracy over all players is 10–35 %, the match TTK median is 0–1000 ms, the match time-to-first-hit median is 0–500 ms, and unmatched P→enemy firearm hurts are 0 (or the new alias is added to `HURT_TO_FIRE`). Numbers go in the dev-log.
- [x] Done

### T-16: Analysis part 3: crosshair placement  [M]  (new in this update pass, runs after T-9)
- Refs: FR-1, FR-5, FR-6, FR-7, D-12, A-14, A-15, A-16, ADR-1, ADR-7, DQ-2 (a)
- Depends on: T-9
- Files: `backend/src/analysis/aim.ts`, `backend/test/aim.test.ts`
- Steps:
  1. For each T-9 engagement with `firstHurt` and `firstShot`, find the span: the **latest** sighting with `player === P`, `enemy === E`, the same round, `start < firstHurt.tick` and `end + SIGHTING_GAP_SEC * m.tickRate >= firstHurt.tick` (`SIGHTING_GAP_SEC` from `../parser/constants`).
  2. Skip (no sample, never 0°) when: (a) there is no such span; (b) `weaponClass(span.weapon) === null`; (c) any `m.blinds` entry has `victim === P` and `b.tick <= span.start <= b.tick + b.duration * m.tickRate`; (d) the engagement closes with P's kill of E flagged `wallbang` or `throughSmoke`.
  3. Otherwise push `{ deg: viewAngleDeg(span, firstShot), cls: weaponClass(firstShot.weapon) }`.
  4. **No re-engagement check (DQ-2 a).** A span that started before an earlier engagement with the same E still counts from its original `start`. Do not add any condition comparing `span.start` with earlier engagements or earlier hurts. Add a one-line code comment pointing to DQ-2 a.
  5. Real-demo check (scratch): print the match placement median and each player's placement `n` (R-9 expects roughly 10 per player).
- Tests: TS-117, TS-118, TS-119, TS-121, TS-143
- Verify: `cd backend && node --test --test-name-pattern="TS-11[789]|TS-121|TS-143" -r ts-node/register/transpile-only test/aim.test.ts` · `cd backend && node --test -r ts-node/register/transpile-only test/aim.test.ts` · `cd backend && npm test && npm run build`
- Done when: (1) every test in `aim.test.ts` passes; (2) on the real demo the match placement median is between 1° and 20° and the per-player `n` values are recorded in the dev-log.
- [x] Done

### T-10: API: `/aim` endpoint and Insights extension  [M]
- Refs: FR-8, FR-9, ADR-4, D-11
- Depends on: T-9 (T-16 listed before it, so placement values are already real)
- Files: `backend/src/demos/demos.controller.ts`, `backend/src/types.ts`, `frontend/src/app/types.ts`, `frontend/e2e/support/data.ts`, `backend/test/aim-api.test.ts` (new)
- Steps:
  1. `@Get('demos/:id/aim') async aim(@Param('id', DemoIdPipe) id, @Query('steamId', ResolvePlayerPipe) sid)` returns `matchAim(await this.demos.match(id), sid)`. Errors come from the existing pipes and `DemosService.match`.
  2. Add `export interface InsightsResponse` to `backend/src/types.ts` and extend the existing frontend copy. Each `demos[]` item gains `playedAt: string` and `aim: AimMetrics`. New top-level fields: `aim: AimBreakdown | null` and `reanalysing: { id: string; map: string | null }[]`. Type the `insights` handler's return value with it.
  3. In `insights`: in the existing loop, for a demo with the player in it, call `collectAimSamples(m, sid)` once when `m.version === MATCH_DATA_VERSION && Array.isArray(m.shots)`. Push the samples to a `pool`, and set `aim = summarizeAim([s]).overall` and `playedAt = meta.playedAt ?? meta.uploadedAt` (from `this.demos.meta(id)`). An outdated ready demo goes to `reanalysing` and is left out of `demos` and `pool` (defensive under D-11). After the loop, add every `this.demos.list()` entry with status `queued` or `parsing` and `sid` in `teamA`/`teamB` to `reanalysing` as `{ id, map: meta.map ?? null }`. Set `aim = pool.length ? summarizeAim(pool) : null`.
  4. In `frontend/e2e/support/data.ts`, update `insights()` so it still typechecks: each demo gets `playedAt: '2026-12-01T10:00:00.000Z'` and `aim: emptyMetrics()`, plus top-level `aim: null` and `reanalysing: []`. Export `emptyMetrics()` (every value `null`, every count 0, keys `placement`, `firstHit`, `ttk`, `accuracy`, `counterStrafe`).
- Tests: TS-126, TS-127, TS-128
- Verify:
  - `cd backend && node --test -r ts-node/register/transpile-only test/aim-api.test.ts`
  - `cd backend && npm test && npm run build`
  - `cd frontend && npm run build && npm run e2e:typecheck && npm run e2e -- -g "TS-43"`
  - TS-128 by curl.
- Done when: (1) TS-126, TS-127 and TS-128 pass; (2) the existing TS-43 e2e still passes and the frontend builds.
- [x] Done

### T-11: Digest aim line  [S]
- Refs: FR-10, D-4, D-13
- Depends on: T-16
- Files: `backend/src/coach/digest.ts`, `backend/test/digest.test.ts` (new, no DB)
- Steps:
  1. In `buildDigest`, after the scoreboard rows and the blank line, before the `## Death patterns of …` line, add one line when `Array.isArray(m.shots)`. `own = summarizeAim([collectAimSamples(m, steamId)]).overall`, `match = summarizeAim(m.players.map(p => collectAimSamples(m, p.steamId))).overall`. Format exactly: `Aim (approximate; match value in brackets): crosshair placement 6.4° (7.9°), time to first hit 94 ms (120), time to kill 180 ms (210), accuracy 21% (19%), counter-strafed shots 64% (58%).` Degrees use one decimal (`toFixed(1)`). A `null` value is `n/a`, for own values and bracketed match values alike (no unit after `n/a`).
  2. Leave the tag-definitions line unchanged. No "time to damage" or "TTD" text.
- Tests: TS-131
- Verify: `cd backend && node --test -r ts-node/register/transpile-only test/digest.test.ts` · `cd backend && npm test && npm run build`
- Done when: (1) TS-131 passes; (2) the existing coach tests pass unchanged.
- [x] Done

### T-12: Frontend shared pieces  [M]
- Refs: FR-7, FR-8, D-6, D-13, ADR-6, ADR-8
- Depends on: T-10
- Files: `frontend/src/app/api.service.ts`, `frontend/src/app/aim-format.ts` (new), `frontend/src/app/components/aim-summary/aim-summary.component.{ts,html,scss}` (new), `frontend/src/app/components/aim-table/aim-table.component.{ts,html,scss}` (new)
- Steps:
  1. `ApiService.aim(id, steamId)` → `firstValueFrom(this.http.get<AimResponse>(`/api/demos/${id}/aim`, { params: { steamId } }))`, the same shape as `deaths()`.
  2. `aim-format.ts` holds pure formatters for the spec strings: `fmtPlacement` → `6.4°, 11 duels` (one decimal), `fmtFirstHit` → `94 ms, 14 duels`, `fmtTtk` → `180 ms, 9 kills`, `fmtAccuracy` → `21 %, 87 / 412 shots`, `fmtStrafe` → `64 %, median 52 u/s, 140 shots`. A `null` main value gives `{ value: '–', note: 'not enough data' }`. Cell formatters return the number only (the header carries the unit: placement one decimal, the rest integers) or `–`. Export the two tooltip constants with the spec text verbatim: `PLACEMENT_TIP` = "Angle your aim moved between first spotting the enemy and your first hit. Lower is better. Approximate: based on the demo's spotted flag; duels where it turned on too late are left out." and `FIRST_HIT_TIP` = "Time from the first shot of your opening burst to your first hit on that enemy. Not reaction time."
  3. `AimSummaryComponent` (standalone, separate html and scss, signal `input()`s `metrics` (required) and `label`) shows five rows: "Crosshair placement (approximate)" (`title` = `PLACEMENT_TIP`), "Time to first hit" (`title` = `FIRST_HIT_TIP`), "Time to kill", "Accuracy", "Counter-strafing". Visible copy is neutral (no "you"/"your"). A muted note reads "Approximate values from the demo." No colouring (D-6).
  4. `AimTableComponent` (input `rows: { label; metrics; highlight?; link? }[]`, optional `extraCol` header for the Insights date) shows columns Player/label, "Placement °" (header `title` "Approximate"), "First hit ms", "TTK ms", "Accuracy %", "Strafed %", with `–` for `null`. Each cell's `title` holds the sample count (for example "11 duels", "87 / 412 shots"). A highlighted row gets class `me`; `link` renders an "Open" `routerLink`.
  5. No string in these files contains "time to damage" or "TTD".
- Tests: none at this point. TS-132..TS-137 use these components.
- Verify: `cd frontend && npm run build` (no new warnings)
- Done when: (1) the frontend builds with no new warnings; (2) the formatters give the exact strings above for the T-13 fixture values (checked in TS-132).
- [x] Done

### T-13: Aim tab on the match page  [M]
- Refs: FR-8, D-3, D-11, spec behaviour 1–4 and 7
- Depends on: T-12
- Files: `frontend/src/app/components/aim-tab/aim-tab.component.{ts,html,scss}` (new), `frontend/src/app/pages/match/match.component.ts`, `frontend/src/app/pages/match/match.component.html`, `frontend/e2e/support/data.ts`, `frontend/e2e/aim.spec.ts` (new)
- Steps:
  1. `type Tab = 'overview' | 'deaths' | 'aim' | 'coach'`. In the template, add `<button [class.on]="tab() === 'aim'" (click)="openTab('aim')">Aim</button>` between the Deaths and AI coach buttons, and `@case ('aim') { <app-aim-tab [demoId]="id()" [subject]="subject()!" [viewedName]="viewedName()" /> }`. Add `AimTabComponent` to `imports`.
  2. `AimTabComponent` has signals `data`, `error`, `loading`. An `effect` on (`demoId`, `subject`) resets the state and calls `api.aim`, ignoring stale answers (`this.subject() === sid`) like the deaths effect. Computeds: `classRows` in fixed order rifle, sniper ("AWP/Scout"), pistol, SMG, other, present classes only; `compareRows` with players sorted by team then name, the viewed player highlighted, and a final "Match" row.
  3. Template states:
     - `loading` → "Loading aim stats…"
     - `error` → "Could not load aim stats."
     - `status === 'reanalysing'` → "Re-analysing this demo for aim stats"
     - ready → summary card (`viewed.overall`), class table, comparison table
     - `viewed === null` on a ready answer → "No aim stats for this player in this match."
  4. In e2e `data.ts`, add `aimMetrics(over)` with the spec example defaults: `placement { deg: 6.4, n: 11 }`, `firstHit { ms: 94, n: 14 }`, `ttk { ms: 180, n: 9 }`, `accuracy { pct: 21, hits: 87, shots: 412 }`, `counterStrafe { pct: 64, medianSpeed: 52, n: 140 }`. Add `aim(steamId, over)` returning an `AimResponse` with `byClass: { rifle: aimMetrics(), pistol: aimMetrics({ firstHit: { ms: null, n: 2 } }) }`, all 4 `players`, and `match: aimMetrics({ placement: { deg: 7.9, n: 60 } })`.
  5. Write `e2e/aim.spec.ts` with TS-132..TS-136 and TS-139.
- Tests: TS-132, TS-133, TS-134, TS-135, TS-136, TS-139
- Verify: `cd frontend && npm run build && npm run e2e:typecheck` · `cd frontend && npm run e2e -- -g "TS-13[2-69]"` · `cd frontend && npm run e2e` (TS-42, TS-69 and TS-70 still pass)
- Done when: (1) TS-132..TS-136 and TS-139 pass; (2) the whole e2e suite passes.
- [x] Done

### T-14: Insights Aim section  [M]
- Refs: FR-9, D-3, D-11, spec behaviour 5 and 7
- Depends on: T-12
- Files: `frontend/src/app/pages/insights/insights.component.{ts,html,scss}`, `frontend/e2e/support/data.ts`, `frontend/e2e/insights.spec.ts`
- Steps:
  1. Import `AimSummaryComponent` and `AimTableComponent`. Add computeds `aimClassRows` (same order as the tab) and `aimDemoRows` (label = `prettyMap(map)`, date = `playedAt` as `yyyy-MM-dd`, metrics = `aim`, `link: ['/match', id]`).
  2. Below the "Per match" card, add a card `<h2>Aim</h2>` with the summary (`d.aim.overall`), "By weapon class" (`aimClassRows`) and "Per match" (`aimDemoRows`). Show it only when `d.aim` is set.
  3. Add a muted line `Re-analysing: <map>, <map>` when `d.reanalysing.length`, in the normal view **and under the empty-state text** (PQ-1 a, spec D-11).
  4. In `insights.spec.ts`, scope the existing TS-43 `tbody tr` count to the "Per match" death card, for example `page.locator('.card', { has: page.getByRole('heading', { name: 'Per match', exact: true }) }).first().locator('tbody tr')`, because the new tables add rows. Add `insightsWithAim()` to `data.ts`.
- Tests: TS-137, TS-138, TS-43 (kept green)
- Verify: `cd frontend && npm run build && npm run e2e:typecheck` · `cd frontend && npm run e2e -- -g "TS-43|TS-137|TS-138"` · `cd frontend && npm run e2e`
- Done when: (1) TS-137 and TS-138 pass and TS-43 still passes; (2) the whole e2e suite passes.
- [x] Done

### T-15: Docs, full verification, manual walkthrough  [S]
- Refs: all, DoD
- Depends on: T-1..T-14, T-16
- Files: `CLAUDE.md`, `README.md`, `docs/aim-mechanics-stats/dev-log.md`
- Steps:
  1. `CLAUDE.md` Architecture:
     - in "Analysis is never persisted", add `analysis/aim.ts` (`collectAimSamples`, `summarizeAim`, `matchAim`, `viewAngleDeg`, `AIM`, `WEAPON_CLASS`, `HURT_TO_FIRE`, `MAX_SPEED`);
     - in Parsing, say that `MATCH_DATA_VERSION` now lives in `backend/src/parser/constants.ts` (re-exported from `parse-demo.ts`), that `MatchData` holds `shots` and `sightings`, and that changing `VIS_STEP` or `SIGHTING_GAP_SEC` needs a version bump;
     - in "Me resolution", add `/aim`.
  2. `README.md` feature list (line 7): add the Aim stats. Match tabs line (line 94): "Match: Overview / My deaths / Aim / AI coach".
  3. Run the full feature verification (below) and the manual walkthrough (TS-140). Record the results in the dev-log.
- Tests: TS-130, TS-140, TS-141 (final check)
- Verify: see "Full feature" and "Manual end-to-end walkthrough"
- Done when: (1) every DoD item is ticked; (2) the dev-log has the walkthrough result and the FR-12/FR-13 numbers.
- [x] Done

## Test scenarios

Backend unit scenarios live in `backend/test/aim.test.ts` unless another file is named. Parser helpers (TS-112, TS-113)
live in `backend/test/parse-aim.test.ts`, so `aim.test.ts` never loads demoparser2. Data is built with the
`match-builders.ts` helpers (`aimMatch`, `kill`, `hurt`, `shot`, `sighting`, `sec`). Unless a scenario says otherwise,
P = `ME` (T) and E = `E1`/`E2` (CT), the tick rate is 64 (32 ticks = 500 ms, 16 ticks = 250 ms), `START` = 1000, every
event is in round 1, every weapon is `ak47`, and "a first-bullet hit at t" means `shot({tick: t, shooter: ME})` plus
`hurt({tick: t, attacker: ME, victim: E})`. Sample lists are compared sorted, because the order across (P, E) pairs is
not specified.

### TS-110: Weapon class mapping and aliases  [unit]
- Covers: A-8, A-9, FR-4, FR-5
- Given `weaponClass`, `HURT_TO_FIRE`, `fireNamesFor` and `MAX_SPEED`.
- When `weaponClass` is called for `ak47, m4a1, m4a1_silencer, awp, ssg08, usp_silencer, hkp2000, deagle, revolver, mp9, nova, negev, scar20`, then for `knife, knife_t, knife_stiletto, hegrenade, flashbang, smokegrenade, molotov, inferno, c4, planted_c4, taser, world, unknown`.
- Then the first list gives `rifle, rifle, rifle, sniper, sniper, pistol, pistol, pistol, pistol, smg, other, other, other` and every name in the second list gives `null`. `fireNamesFor('m4a1')` deep-equals `['m4a1', 'm4a1_silencer']`, `fireNamesFor('hkp2000')` `['hkp2000', 'usp_silencer']`, `fireNamesFor('deagle')` `['deagle', 'revolver']`, `fireNamesFor('ak47')` `['ak47']`. Every key of `WEAPON_CLASS` has a numeric `MAX_SPEED` > 0.

### TS-111: View-angle helper  [unit]
- Covers: FR-5 (angle), acceptance "view-angle helper"
- Given `viewAngleDeg`.
- When it is called with (a) `{0,0}` vs `{0,0}`; (b) `{pitch 0, yaw 0}` vs `{0, 90}`; (c) `{0, 359}` vs `{0, 1}`; (d) `{0, −179}` vs `{0, 179}`; (e) `{pitch 10, yaw 30}` vs `{pitch −5, yaw 30}`; (f) `{0, 0}` vs `{0, 180}`; (g) (b) with the arguments swapped.
- Then the results are (±0.001): (a) 0, (b) 90, (c) 2, (d) 2, (e) 15, (f) 180, (g) 90.

### TS-112: Horizontal speed helper  [unit] (`backend/test/parse-aim.test.ts`)
- Covers: FR-2
- Given rows `prev {tick 100, X 0, Y 0}`, `cur {tick 108, X 30, Y 40}`.
- When `horizontalSpeed(cur, prev, 64)` is called, and again with `prev` undefined and with `prev` at the same tick as `cur`.
- Then it returns `400`, `0` and `0`. The existing analyzer `moving` tests still pass, so kill speeds are unchanged.

### TS-113: Visibility grid, sample mapping and span building  [unit] (`backend/test/parse-aim.test.ts`)
- Covers: FR-1, ADR-1, ADR-3, acceptance "span starts on the VIS_STEP grid", "spans less than 3 s apart merged"
- Given:
  - (a) round windows `[{startTick 101, endTick 111}, {startTick 200, endTick 205}]`;
  - (b) struct-of-arrays columns for tick 100 with four rows: ME (team 2, alive, list `[E1]`), MATE (team 2, alive, list `[ME, E2]`), E1 (team 3, alive, list `[ME, MATE, E2]`), E2 (team 3, dead, list `[ME]`);
  - (c) visible samples of (ME sees E1) at ticks 100, 102, …, 140 and 300, 302, …, 310, and again at 600 and 602, plus (ME sees E2) at 200 only.
- When (a) `visTicks(windows, 2)` and `visTicks(windows, 4)`, (b) `visibleSamples(cols)`, (c) `buildSightingSpans(samples, 1, 192)` are called.
- Then:
  - (a) gives `[102, 104, 106, 108, 110, 200, 202, 204]` and `[104, 108, 200, 204]` (every tick a multiple of the step, none equal to the odd `startTick` 101);
  - (b) gives exactly three samples, in any order: `{100, viewer ME, target E1}`, `{100, viewer MATE, target E1}`, `{100, viewer E1, target ME}` (teammate observers and the dead E2 are dropped; "P sees E" ⇔ P ∈ list(E));
  - (c) gives `{ME, E1, start 100, end 310}`, `{ME, E2, start 200, end 200}`, `{ME, E1, start 600, end 602}` in `start` order (the 300–310 samples merge into the first span because 300 − 140 = 160 < 192; 600 − 310 = 290 ≥ 192 starts a new span).

### TS-114: Accuracy and hits  [unit]
- Covers: FR-2, FR-4, A-9, acceptance "accuracy"
- Given ME's shots: ak47 at 100, 120, 140, 400, 500; nova at 200; m4a1_silencer at 700. Hurts by ME:
  - E1 ak47 @100 (same tick);
  - E1 ak47 @122 (+2);
  - E1 ak47 @143 (+3, outside the window);
  - nova on E1 @200 three times (pellets);
  - E1 and E2 ak47 @400 (penetration);
  - MATE ak47 @500 (team hit);
  - hegrenade on E2 @600 with no shot;
  - E1 `m4a1` @700 (hurt name aliased to the `m4a1_silencer` fire name).
- When `summarizeAim([collectAimSamples(m, ME)])` is called.
- Then `overall.accuracy = { hits: 5, shots: 7, pct: 71 }` (hits at 100, 120, 200, 400, 700; misses at 140 and 500), `byClass.rifle.accuracy = { hits: 4, shots: 6, pct: 67 }` and `byClass.other.accuracy = { hits: 1, shots: 1, pct: null }` (fewer than 3).

### TS-115: Counter-strafing  [unit]
- Covers: FR-2, A-10, A-11, acceptance "counter-strafing"
- Given ME's ak47 shots (threshold 0.34 × 215 = 73.1 u/s): `sec(1)` speed 20, `sec(2)` speed 200, `sec(2)+10` ticks (156 ms later) speed 10, and `sec(5)` speed 50.
- When summarized.
- Then `counterStrafe = { n: 3, pct: 67, medianSpeed: 50 }`. The shot at `sec(2)+10` is not counted, and the counted ones are slow-strafed, fast-not and slow-strafed.

### TS-116: TTK one-tap and multi-hit  [unit]
- Covers: FR-3, FR-4, acceptance "one-tap", "multi-hit"
- Given `aimMatch({...}, 2)` with three separate engagements:
  - (a) ME hurts E1 @`sec(1)` and kills E1 @`sec(1)`;
  - (b) ME hurts E2 @`sec(10)` and @`sec(10)+16`, then kills E2 @`sec(10)+32`;
  - (c) in round 2, ME hurts E1 @`sec(1)` and kills E1 @`sec(1)+64`.
- When `collectAimSamples(m, ME)` is called.
- Then the `ttk` sample ms are `[0, 500, 1000]`, and `summarizeAim` gives `ttk = { ms: 500, n: 3 }`, class rifle.

### TS-117: Placement from a running span, and re-engagement inside one span  [unit]
- Covers: FR-1, FR-5, D-12, DQ-2 (a), acceptance "span starting before the first hit"
- Given:
  - (a) `sighting({ start: sec(1), end: sec(1)+30, player: ME, enemy: E1, pitch: 0, yaw: 0 })`, `shot({ tick: sec(1)+32, shooter: ME, pitch: 0, yaw: 10 })`, a hurt by ME on E1 @`sec(1)+32` and a kill of E1 by ME @`sec(1)+40`;
  - (b) a separate match: `sighting({ start: sec(70), end: sec(80), player: ME, enemy: E2, yaw: 0 })`; a first-bullet hit on E2 @`sec(71)` with shot yaw 5; no damage between them for 5 s; a first-bullet hit on E2 @`sec(76)` with shot yaw 20.
- When samples are collected.
- Then (a) gives `placement = [{ deg ≈ 10 (±0.01), cls: 'rifle' }]`, `firstHit = [0]` and `ttk = [125]`. (b) gives two engagements and `placement` degrees `[5, 20]` (±0.01): the second one is measured from the original span start at `sec(70)` and is **not** skipped.

### TS-118: Placement skipped without a running span  [unit]
- Covers: FR-5 (a), A-14, acceptance "span at the first-hit tick", "no span", "span ended more than 3 s before"
- Given four engagements of ME vs E1, each a first-bullet hit with shot yaw 10 and no kills:
  - (a) hit @`sec(1)`, no sighting;
  - (b) hit @`sec(10)`, sighting `start sec(10), end sec(10)+20` (starts at the hit tick);
  - (c) hit @`sec(20)`, sighting `start sec(14), end sec(16)` (end + 192 ticks = `sec(19)` < hit);
  - (d) hit @`sec(30)`, sighting `start sec(25), end sec(27)` (end + 192 = `sec(30)`, boundary, still running).
- When samples are collected.
- Then `placement` has exactly one sample, `deg ≈ 10`, from (d). `firstHit` has 4 samples (all 0), so the other metrics are unaffected.

### TS-119: Wallbang and through-smoke kills  [unit]
- Covers: FR-5 (d), FR-6, A-16, acceptance "wallbang kill"
- Given `aimMatch({...}, 2)`:
  - (a) sighting of E1 `start sec(1)-64, end sec(1)-10`; shots by ME @`sec(1)` and @`sec(1)+16` (yaw 5); a hurt on E1 @`sec(1)+16`; kill of E1 by ME @`sec(1)+32` with `wallbang: true`;
  - (b) the same against E2 at `sec(10)`, with `throughSmoke: true` instead;
  - (c) in round 2, a sighting of E1 64 ticks before a first-bullet hit @`sec(1)` with shot yaw 5, no kill (a non-lethal hit that might be a wallbang can't be detected, A-16).
- When samples are collected.
- Then `placement` has one sample (`deg ≈ 5`, from (c)); `firstHit = [0, 250, 250]` and `ttk = [250, 250]` (wallbangs and smokes count for both, FR-6).

### TS-120: Non-weapon and team damage ignored  [unit]
- Covers: FR-4, acceptance "grenade damage", "team damage"
- Given:
  - ME hurts E1 with `hegrenade` @`sec(1)` and with `inferno` @`sec(1)+5`;
  - world damage (`attacker: null`) on E1 @`sec(1)+10`;
  - a first-bullet hit on E1 @`sec(1)+64` and a kill of E1 by ME @`sec(1)+64`;
  - a shot by ME @`sec(10)`, a hurt by ME on MATE @`sec(10)`, and a team kill of MATE by ME @`sec(10)+10` (`attackerSide = victimSide = 'T'`).
- When samples are collected.
- Then `ttk = [0]` (the first weapon damage is the ak47 hurt, so the grenade does not make it 1000 ms), `firstHit = [0]`, overall accuracy is `{ hits: 1, shots: 2 }` (the team hit is a miss), and no sample involves MATE.

### TS-121: Placement skipped for non-firearms and blind  [unit]
- Covers: FR-5 (b), FR-5 (c), A-15, acceptance "knife or grenade active", "P blind at span start"
- Given five engagements of ME vs E1, each more than 3 s apart, each a first-bullet hit with shot yaw 10 and a sighting that starts 64 ticks before the hit (`end` = hit tick − 2):
  - (1) sighting weapon `knife`;
  - (2) sighting weapon `hegrenade`;
  - (3) `ak47`, `blinds` entry `{ victim: ME, tick: start − 10, duration: 1 }` (covers the start);
  - (4) `ak47`, blind `{ victim: ME, tick: start − 64, duration: 0.5 }` (ended 32 ticks before the start);
  - (5) `ak47`, blind `{ victim: ME, tick: hit − 5, duration: 2 }` (blind at the first hit only).
- When samples are collected.
- Then `placement` has exactly two samples, from (4) and (5). `firstHit` has 5 samples.

### TS-122: Engagement splitting, both directions, multiple enemies, late joiner  [unit]
- Covers: A-3, edges "escape and kill 10 s later", "two enemies at once", "late join", engagement definition
- Given `aimMatch({...}, 2)`:
  - ME hurts E1 @`sec(1)`, then ME hurts E1 @`sec(11)` and kills E1 @`sec(11)+16`;
  - ME hurts E1 @`sec(30)` and E2 @`sec(30)+4`, and kills each 32 ticks after its first hurt;
  - E2 hurts ME @`sec(50)`, ME hurts E2 @`sec(51)` and kills E2 @`sec(51)+32` (one engagement, started by E's damage);
  - E1 hurts ME @`sec(60)` and ME never replies;
  - in round 2, `rounds[1].players` has no E2, and ME hurts and kills E2.
- When samples are collected.
- Then the TTK samples are `[250, 500, 500, 500]`: the `sec(1)` engagement gives none, the `sec(51)` kill counts from P's first damage (not E's), the `sec(60)` engagement gives nothing, and round 2 vs E2 gives nothing.

### TS-123: Minimum samples and class filtering  [unit]
- Covers: FR-7, A-4, acceptance "fewer than 3 samples"
- Given ME with 2 ak47 one-tap kills and 3 glock one-tap kills (each a first-bullet hit plus a kill at the same tick, more than 3 s apart), no sightings and no awp activity.
- When summarized.
- Then:
  - `overall.ttk = { ms: 0, n: 5 }` and `overall.firstHit = { ms: 0, n: 5 }`;
  - `byClass.rifle.ttk = { ms: null, n: 2 }` and `byClass.pistol.ttk = { ms: 0, n: 3 }`;
  - `byClass.sniper` is undefined;
  - `overall.placement = { deg: null, n: 0 }`.

### TS-124: Pooling uses raw samples  [unit]
- Covers: FR-9, A-7, acceptance "pooled from raw samples"
- Given two hand-built `AimSamples`: demo A with TTK `[100, 100, 100]` and accuracy 1/10; demo B with TTK `[500, 500, 500, 500, 500]` and accuracy 30/100 (all rifle).
- When `summarizeAim([A, B])` and `summarizeAim([])` are called.
- Then the first gives `ttk.ms = 500` (a mean of medians would be 300) and `accuracy = { hits: 31, shots: 110, pct: 28 }` (a mean of percentages would be 20). The second gives every value `null`, every count 0 and `byClass` `{}`.

### TS-125: `matchAim` shape and states  [unit]
- Covers: FR-8, A-7, ADR-8
- Given an `aimMatch` with 3 shots each for ME, MATE, E1 and E2 (ME's all hits on E1, the others all misses), and `version = MATCH_DATA_VERSION`.
- When `matchAim(m, ME)` is called, then `matchAim(m, 'nobody')`, then `matchAim({ ...m, version: 2 }, ME)` and `matchAim({ ...m, shots: undefined }, ME)`.
- Then:
  - the first gives `status 'ready'`, 4 `players` entries (ME `accuracy.pct 100`), `match.accuracy = { hits: 3, shots: 12, pct: 25 }`, and `viewed.overall.accuracy.pct 100`; `Object.keys(viewed.overall)` is exactly `['placement', 'firstHit', 'ttk', 'accuracy', 'counterStrafe']` (no `ttd`);
  - the second gives `viewed: null`, 4 players and the same match values;
  - the last two give `{ steamId: ME, status: 'reanalysing', viewed: null, players: [], match: null }`.

### TS-126: `/aim` controller  [unit] (`backend/test/aim-api.test.ts`)
- Covers: FR-8, ADR-4
- Given `new DemosController(fakeService)`, where `match` returns the TS-125 match, plus a second fake whose `match` throws `new NotFoundException('Demo is parsing')`.
- When `aim('d', ME)` is called, then `aim('d', BOB_OUTSIDE)`, then `aim` on the parsing fake.
- Then the first returns the TS-125 response, the second returns `viewed: null`, and the third rejects with status 404 and the message `Demo is parsing`. The 400 "Pick your player first" for a missing player comes from `ResolvePlayerPipe` and stays covered by TS-101.

### TS-127: Insights aim block  [unit] (`backend/test/aim-api.test.ts`)
- Covers: FR-9, D-11
- Given a fake service with:
  - `readyIds() = ['a', 'b', 'c']`;
  - `match('a')`: ME with 3 one-tap kills (TTK `[0, 0, 0]`), shots 3/10, `playedAt` 2026-12-01;
  - `match('b')`: ME with 5 multi-hit kills of 500 ms each, shots 30/100, no `playedAt`, `uploadedAt` 2026-12-02;
  - `match('c')`: ME not in it;
  - `list()` also has demo `q`, status `queued`, map `de_inferno`, `teamB` containing ME.
- When `insights(ME)` is called.
- Then:
  - `demos` has 2 items with `aim.ttk.ms` 0 and 500 and `playedAt` starting `2026-12-01` and `2026-12-02`;
  - `aim.overall.ttk.ms = 500` (pooled median of `[0,0,0,500,500,500,500,500]`) and `aim.overall.accuracy = { hits: 33, shots: 110, pct: 30 }`;
  - `reanalysing = [{ id: 'q', map: 'de_inferno' }]`;
  - the existing `summary` is still present.
- With no ready demos, `aim` is `null` and `demos` is `[]`.

### TS-128: `/aim` against the running backend  [api]
- Covers: FR-8
- Given the dev backend (`cd backend && npm run dev`) after T-7, signed in, and the real demo re-parsed (status `ready`).
- When the following run (`$ID` = `b613b969282fd665`):
  - `curl -s http://127.0.0.1:3100/api/demos/$ID/aim`
  - `curl -s "http://127.0.0.1:3100/api/demos/$ID/aim?steamId=<another player's steamId from /api/demos/$ID>"`
  - `curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:3100/api/demos/zzzz/aim`
- Then:
  - the first returns JSON with `status:"ready"`, `players` holding every player, `match` set, `viewed.overall.accuracy.shots > 0`, `viewed.overall.placement.n > 0`, a `firstHit` key and no `ttd` key;
  - the second returns that player's breakdown;
  - the third prints `404`.

### TS-129: Version 3 re-parses a version 2 library once  [unit] (`backend/test/demos.test.ts`)
- Covers: FR-11, acceptance "re-parsed once, version 3"
- Given seeded demos `v2` (ready, parsed version 2), `current` (ready, version 3) and `failed` (error).
- When the service starts.
- Then only `v2` is queued. `match('v2')` rejects with 404 `Demo is queued|parsing`. After the run resolves, `meta('v2').status === 'ready'`, and a second restart queues nothing.

### TS-130: Upgrade re-parses the real library  [api]
- Covers: FR-11, acceptance "every previously ready demo re-parsed once"
- Given the local library parsed at v2, and the backend restarted with v3 code.
- When `curl -s http://127.0.0.1:3100/api/demos` is polled until no demo is `queued` or `parsing`, then `psql "$DATABASE_URL" -c "select demo_id, version from <schema>.parsed_matches"` runs.
- Then every previously `ready` demo is `ready` again, every row has `version = 3`, and a second restart re-queues none of them (the backend log shows no parse).

### TS-131: Digest aim line  [unit] (`backend/test/digest.test.ts`)
- Covers: FR-10, D-13, acceptance "coach test"
- Given `aimMatch({...}, 3)` (current version) where, in each round r, there is a sighting of E1 by ME `start sec(10)-64, end sec(10)-2, yaw 0, weapon ak47`, a shot by ME @`sec(10)` (`yaw 6, speed 0`), a hurt on E1 @`sec(10)` and a kill of E1 by ME @`sec(10)`, all with `round: r`. MATE, E1 and E2 have no shots. Also a copy with only round 1's events, and a copy without `shots`.
- When `buildDigest` is called for ME on each.
- Then:
  - the first output has exactly one line matching `/^Aim \(approximate; match value in brackets\): /`, equal to `Aim (approximate; match value in brackets): crosshair placement 6.0° (6.0°), time to first hit 0 ms (0), time to kill 0 ms (0), accuracy 100% (100%), counter-strafed shots 100% (100%).`, and it comes before the line starting `## Death patterns`;
  - the round-1-only copy's aim line contains `crosshair placement n/a (n/a)`, `time to first hit n/a (n/a)` and `time to kill n/a (n/a)` (n = 1 each);
  - the copy without `shots` has no `Aim (` line and doesn't throw;
  - no output matches `/time to damage|\bTTD\b/i`.

### TS-132: Aim tab shows the viewed player's stats  [ui] (`frontend/e2e/aim.spec.ts`)
- Covers: FR-8, D-13, spec behaviour 1–4, acceptance "Aim tab", "placement column and tooltip"
- Given the user is signed in as ME, `GET /api/demos/<DEMO_ID>` = `match()`, deaths = `deaths(ME)` and `GET /api/demos/<DEMO_ID>/aim` = `aim(ME)`.
- When `/match/<DEMO_ID>` opens, `api.calls` is checked for an `/aim` request, and then the "Aim" button is clicked.
- Then:
  - before the click there is no `/aim` call;
  - the tab buttons read `Overview`, `My deaths`, `Aim`, `AI coach`;
  - after the click, `api.calls` contains `GET /api/demos/<DEMO_ID>/aim?steamId=<ME>`;
  - the summary labels are `Crosshair placement (approximate)`, `Time to first hit`, `Time to kill`, `Accuracy`, `Counter-strafing`, and the values are `6.4°, 11 duels`, `94 ms, 14 duels`, `180 ms, 9 kills`, `21 %, 87 / 412 shots` and `64 %, median 52 u/s, 140 shots`;
  - the placement label's `title` contains `Approximate: based on the demo's spotted flag`, and the time-to-first-hit label's `title` contains `Not reaction time.`;
  - the table headers include `Placement °` (with `title` containing `Approximate`) and `First hit ms`;
  - the class table has exactly 2 body rows, `Rifle` and `Pistol` (no AWP/Scout, SMG or Other);
  - the comparison table has 5 body rows (4 players + `Match`), and exactly one `tr.me`, which contains `Me`;
  - the text of `app-aim-tab` doesn't match `/time to damage|\bTTD\b/i`.

### TS-133: "Not enough data"  [ui]
- Covers: FR-7, A-4, spec state "fewer than 3", acceptance "not enough data"
- Given `aim(ME)` with `viewed.overall.firstHit = { ms: null, n: 2 }` and `viewed.overall.placement = { deg: null, n: 1 }` (the pistol class time to first hit is `null` from the fixture).
- When the Aim tab opens.
- Then the "Crosshair placement (approximate)" and "Time to first hit" rows each show `–` and `not enough data`, and the Pistol row's "First hit ms" cell shows `–`.

### TS-134: Re-analysing state  [ui]
- Covers: spec state "older version", D-11 fallback, acceptance "re-analysing"
- Given `/aim` answers `{ steamId: ME, status: 'reanalysing', viewed: null, players: [], match: null }`.
- When the Aim tab opens.
- Then `Re-analysing this demo for aim stats` is visible and no `table` is inside `app-aim-tab`.

### TS-135: Viewed as another player  [ui]
- Covers: FR-8, steamId override
- Given the signed-in OUTSIDER views as Bob (the `viewAsBob` flow from `match.spec.ts`), with `/aim` = `aim(BOB)`.
- When the Aim tab opens.
- Then `api.calls` contains `.../aim?steamId=<BOB>`, the one `tr.me` row contains `Bob`, and the visible text of `app-aim-tab` has no `you`/`your` (the `expectNoYou` regex, scoped to `app-aim-tab`; `title` tooltips are not visible text, see upstream feedback 2).

### TS-136: Aim load error  [ui]
- Covers: spec states (error)
- Given `/aim` answers 500 and `api.expectStatus(500)` is set.
- When the Aim tab opens.
- Then `Could not load aim stats.` is visible.

### TS-137: Insights Aim section  [ui] (`frontend/e2e/insights.spec.ts`)
- Covers: FR-9, D-13, spec behaviour 5
- Given `insightsWithAim()`:
  - 2 demos (`de_mirage` 2026-12-01, `de_inferno` 2026-12-02), each with its own `aim`;
  - pooled `aim` with `byClass` rifle and pistol, overall = `aimMetrics()`;
  - `reanalysing: [{ id: 'q', map: 'de_nuke' }]`.
- When `/insights` opens.
- Then:
  - an `Aim` heading is visible, and the pooled summary shows `6.4°, 11 duels` and `94 ms, 14 duels`;
  - the "By weapon class" table has 2 rows and a `First hit ms` header;
  - the aim "Per match" table has 2 rows, one containing `Mirage` and `2026-12-01`, with an `Open` link to `/match/demo0`;
  - `Re-analysing: Nuke` is visible;
  - TS-43 still shows `26 deaths over 2 matches.`;
  - the page text doesn't match `/time to damage|\bTTD\b/i`.

### TS-138: Insights with no ready demos but some re-analysing  [ui]
- Covers: spec state "no ready demos", D-11, PQ-1 (a), acceptance "Re-analysing line under the empty state"
- Given `insights(0)` with `aim: null` and `reanalysing: [{ id: 'q', map: 'de_nuke' }]`.
- When `/insights` opens.
- Then `No parsed demos with you in them yet` and `Re-analysing: Nuke` are both visible, and there is no `Aim` heading.

### TS-139: Parsing demo has no Aim tab  [ui]
- Covers: spec state "still parsing or queued"
- Given `GET /api/demos/<DEMO_ID>` = `{ meta: match({ status: 'queued' }).meta }`.
- When the page opens.
- Then `This demo is queued.` is visible, there is no `Aim` button, and there is no `/aim` call.

### TS-140: Real-demo walkthrough  [manual-ui]
- Covers: FR-1, FR-2, FR-8, FR-9, R-1, R-6, R-8, R-9 (plausibility)
- Why manual: it needs the real parser and backend on a real demo. The e2e tests fake the API, and plausibility needs judgement.
- Steps: see "Manual end-to-end walkthrough".

### TS-141: Parse cost and size budget  [api]
- Covers: FR-12, FR-13, A-5, acceptance "parse time and data size"
- Given the v2 baseline from T-1 (1197 ms, 554,295 bytes, `b613b969282fd665.dem`, 24 rounds, same machine).
- When the T-7 measurement runs, and after TS-130 `curl -s http://127.0.0.1:3100/api/demos` gives `parseMs` and `psql "$DATABASE_URL" -c "select demo_id, octet_length(data::text) from <schema>.parsed_matches"` gives the size.
- Then the v3 − v2 parse time is ≤ 60 000 ms, v3 `parseMs` < 300 000, and (v3 − v2 size) × 30/24 ≤ 2 097 152 bytes. These and the `VIS_STEP` used are recorded in `dev-log.md`.

### TS-142: Time to first hit  [unit]
- Covers: FR-3, FR-4, FR-6, A-12, D-10, D-13, acceptance "time to first hit"
- Given engagements of ME, each more than 3 s from the next, no kills unless stated:
  - (a) vs E1: a first-bullet hit @`sec(1)`;
  - (b) vs E1: shots @`sec(10)`, `+16`, `+32`; hurt @`sec(10)+32`;
  - (c) vs E1: shots @`sec(20)`, `+40` (625 ms gap), `+56`; hurt @`sec(20)+56`;
  - (d) vs E1: `glock` shot @`sec(30)`, `ak47` shots @`+16` and `+32`; `ak47` hurt @`sec(30)+32`;
  - (e) vs E1: shots @`sec(40)` and `+16`, no hurt by ME; E1 hurts ME @`sec(40)+20`;
  - (f) vs E2: shots @`sec(50)` and `+16`; hurt @`sec(50)+16`; kill of E2 by ME @`sec(50)+16` with `wallbang: true`;
  - (g) vs E1: sighting of E1 by ME `start sec(55), end sec(59)`; a first-bullet hit @`sec(60)`.
- When samples are collected and summarized.
- Then the `firstHit` samples are (a) 0, (b) 500, (c) 250, (d) 250, (f) 250 and (g) 0, sorted `[0, 0, 250, 250, 250, 500]`: (c) starts after the 625 ms gap, (d) stops at the weapon switch, (e) gives no sample, (f) counts despite the wallbang, and (g) is 0, not 5000 (sightings are not read). `summarizeAim` gives `firstHit = { ms: 250, n: 6 }`, and every sample's class is rifle.

### TS-143: Placement median, minimum samples and rounding  [unit]
- Covers: FR-5, FR-7, A-4, D-12, acceptance "median over several samples", "fewer than 3 samples (null)"
- Given seven placement engagements of ME, each more than 3 s apart, each with a sighting (`yaw 0`, sighting weapon the same as the shot weapon) 64 ticks before a first-bullet hit:
  - five with `ak47` and shot yaw `2, 4, 6.24, 8, 30`;
  - two with a `usp_silencer` shot and an `hkp2000` hurt (alias) and shot yaw `1, 3`.
- When summarized.
- Then `overall.placement = { deg: 4, n: 7 }` (median of `[1, 2, 3, 4, 6.24, 8, 30]`), `byClass.rifle.placement = { deg: 6.2, n: 5 }` (rounded to 0.1) and `byClass.pistol.placement = { deg: null, n: 2 }`.

## Verification

### Per task
Each task lists its own Verify commands.

### Full feature
```
cd backend && npm test
cd backend && npm run build
cd frontend && npm run build
cd frontend && npm run e2e:typecheck
cd frontend && npm run e2e
git grep -n -i -E "time to damage|\bttd\b" -- backend/src frontend/src     # expect no output
cd backend && npm run dev   +   cd frontend && npm start   # manual walkthrough at http://localhost:4310
```
Backend tests that touch the database need `TEST_DATABASE_URL`. The new `aim.test.ts`, `parse-aim.test.ts`,
`aim-api.test.ts` and `digest.test.ts` don't need a database.

### Manual end-to-end walkthrough
1. Note the current library state (`curl -s http://127.0.0.1:3100/api/demos`, statuses and `parseMs`). Stop the backend, check out the finished branch, then run `npm run dev` from the repo root. → Expect the library to show the existing demos as queued/parsing, re-parsed one at a time.
2. Open http://localhost:4310 while one demo is still queued and click it. → Expect "This demo is queued." (or parsing), and no Aim tab (D-11).
3. Open Insights while a demo of yours is still queued. → Expect a "Re-analysing: <map>" line.
4. Wait until every demo is `ready` (TS-130). Open the demo `b613b969282fd665`. → Expect the tabs Overview / My deaths / Aim / AI coach.
5. Click **Aim**. → Expect "Loading aim stats…" briefly, then the summary card with five rows ("Crosshair placement (approximate)", "Time to first hit", "Time to kill", "Accuracy", "Counter-strafing") and their counts, the weapon-class table without empty classes, and the comparison table with every player, your row highlighted, plus "Match".
6. Hover "Crosshair placement (approximate)" and "Time to first hit". → Expect the spec tooltips. No text anywhere on the tab says "time to damage" or "TTD".
7. Check plausibility. → Rifle accuracy 10–35 %, placement median 1–20° (biased low, R-8), time to first hit median 0–500 ms with many 0s, TTK 0–1000 ms, counter-strafing between 20 and 95 %. Several class rows show "–" / "not enough data" for placement (R-9). Note the numbers in the dev-log.
8. On a demo you aren't in, pick another player in the picker, then click Aim. → Expect that player's row highlighted, and numbers equal to that player's comparison row on your own view of the same demo.
9. Open **Insights**. → Expect the Aim card with pooled values, the "By weapon class" table and a per-demo table with map, date and an Open link. Click Open. → It leads to that match.
10. Open **AI coach** on your demo and generate a review. Optionally ask in chat "What was my time to first hit?". → The answer quotes the digest numbers and calls it time to first hit (the digest line itself is covered by TS-131).
11. Restart the backend once more. → No demo is re-queued.

## Traceability
| FR | Tasks | Tests |
|---|---|---|
| FR-1 sighting spans in the parser | T-2, T-6 | TS-113, TS-117, TS-140 |
| FR-2 shots with speed and angles | T-2, T-5, T-8 | TS-112, TS-114, TS-115, TS-140 |
| FR-3 computed on request | T-8, T-9, T-16 | TS-114..TS-125, TS-142, TS-143 |
| FR-4 firearm damage only | T-4, T-8, T-9 | TS-110, TS-114, TS-120, TS-142 |
| FR-5 placement start, angle, skip rules a–d | T-4, T-16 | TS-111, TS-117, TS-118, TS-119, TS-121, TS-143 |
| FR-6 no visibility filter for first hit / TTK | T-9, T-16 | TS-119, TS-142 |
| FR-7 overall + per class, min 3 | T-8, T-9, T-16, T-12 | TS-114, TS-123, TS-143, TS-133 |
| FR-8 match API + UI | T-9, T-10, T-12, T-13 | TS-125, TS-126, TS-128, TS-132..TS-136, TS-139 |
| FR-9 Insights API + UI, raw pooling | T-8, T-10, T-14 | TS-124, TS-127, TS-137, TS-138 |
| FR-10 digest line | T-11 | TS-131 |
| FR-11 version 3 | T-2, T-7 | TS-129, TS-130 |
| FR-12 parse time budget | T-1, T-7 | TS-141 |
| FR-13 size budget | T-1, T-7 | TS-141 |
| Definitions: weapon class (A-8), hit + aliases (A-9), opening burst (A-12) | T-4, T-8, T-9 | TS-110, TS-114, TS-142 |
| D-13 "Time to first hit" naming, no "time to damage" | T-2, T-11, T-12, T-13, T-14 | TS-125, TS-131, TS-132, TS-137 |
| D-11 re-analysing states | T-10, T-13, T-14 | TS-127, TS-134, TS-138, TS-139 |

## Definition of Done
- [x] Every task's "Done when" is met (T-1 already done: `GATE: FAIL (S-3)` and the spike contract are in `dev-log.md`).
- [ ] TS-110..TS-139, TS-142 and TS-143 pass (unit, api and ui), and TS-140 and TS-141 have been walked through or measured, with the results in `dev-log.md`.
- [x] `cd backend && npm test` and `npm run build` pass. `cd frontend && npm run build` passes with no new warnings, and `npm run e2e:typecheck` and `npm run e2e` pass.
- [x] `Sighting`, `Shot`, `WeaponClass`, `AimMetrics` (with `firstHit`), `AimBreakdown`, `AimResponse` and `InsightsResponse` match in `backend/src/types.ts` and `frontend/src/app/types.ts`.
- [x] `MATCH_DATA_VERSION` is 3 in `backend/src/parser/constants.ts`. Existing demos re-parse once on restart without errors, and every `parsed_matches.version` is 3 (TS-130).
- [x] FR-12/FR-13: the parse-time delta is ≤ 60 s and the size delta (scaled to 30 rounds) ≤ 2 MB on a real demo, both noted in the dev-log with the `VIS_STEP` used.
- [x] Stored sightings have no positions or duck flags, start on the `VIS_STEP` grid, and are between opponents only (T-6 real-demo check).
- [x] `git grep -i -E "time to damage|\bttd\b" -- backend/src frontend/src` prints nothing. The label is "Time to first hit" in the UI, tooltips, Insights and the digest.
- [x] Crosshair placement is labelled approximate in the summary, the table header and the digest line.
- [x] No death tag or `THRESHOLDS` change. The digest tag-definitions line is unchanged, and the digest has exactly one aim line.
- [x] No new files under `data/`, and `DemosService.remove` is unchanged (data lives in `parsed_matches`).
- [x] The Aim tab and the Insights section handle the loading, error, re-analysing, "not enough data" and empty states (including the "Re-analysing" line under the Insights empty state). All state lives in signals, and the components follow `frontend/CLAUDE.md` (separate html and scss, `XComponent`).
- [x] No good/bad colouring or reference bands (D-6), and no engagement list (D-7).
- [x] `CLAUDE.md` (aim analysis, `parser/constants.ts`, new `MatchData` collections, `/aim`) and `README.md` (feature list, Match tabs) are updated.
- [x] Every spec acceptance criterion is checked off in `spec.md` by the developer.

## Risks during implementation
- **Placement is biased and sparse (R-8, R-9).** Accepted by the user (D-12). The UI and digest say "approximate", and many class rows will show "not enough data". T-16 records the real-demo median and per-player `n`. If the median falls outside 1–20°, check the pitch/yaw rounding and the span lookup before suspecting the signal.
- **A missing detail row gives a shot pitch 0 / yaw 0**, which would produce a wrong placement angle if that shot is a first-hit shot. T-5 counts missing rows on the real demo (must be under 1 %). If higher, stop and raise it (see upstream feedback 3).
- **Visibility tick grid misaligned.** The spike's first run gave wrong lookups when the grid was aligned to `startTick`. `visTicks` is pure and covered by TS-113, and T-6 checks `start % VIS_STEP === 0` on the real demo.
- **The `parseTicks` struct-of-arrays argument position.** Confirmed in the spike as the 5th argument. T-6 still checks `index.d.ts` before relying on it.
- **Import cycle or native module in analysis tests.** `parse-demo.ts` imports `weaponClass` from `aim.ts`, so `aim.ts` imports only `parser/constants.ts` (T-2, T-4 done-when). Parser helper tests live in `parse-aim.test.ts`.
- **Parser changes are invisible locally until T-7.** The version stays at 2 through T-5 and T-6 on purpose. Check the parser output with the baseline script on the real demo, not through the running app.
- **Memory in the parse child during the visibility pass (R-2).** Use struct-of-arrays, live windows only and three props. If the child crashes or comes near `PARSE_TIMEOUT_MS`, apply `VIS_STEP` 4, then the ADR-2 fallbacks (T-7 step 3).
- **Weapon aliases come from one demo (R-6).** T-9's real-demo run counts P→enemy firearm hurts with no matched shot; add any new pair to `HURT_TO_FIRE`.
- **The existing TS-43 e2e breaks because of the new Insights tables** (`tbody tr` count). T-14 step 4 scopes the selector.
- **"you"/"your" leaks into the Aim tab's visible text when viewing as another player.** Keep visible copy neutral. TS-135 checks it.
- **Both repo demos are 24-round matches.** A-5 accepts this as full length; size is scaled by 30/24 in T-7 and TS-141.

## Upstream feedback
1. Resolved since the last plan pass: the version-bump timing (design now keeps `MATCH_DATA_VERSION` at 2 until outline step 7, matching T-7), and the spec's "other tabs keep working" edge (replaced by D-11).
2. **Spec tooltips say "your".** The verbatim tooltip text in spec behaviour 2 ("Angle your aim moved…", "your opening burst…") conflicts with the neutral-copy rule when viewing as another player. The plan follows the design (tooltips verbatim as `title` attributes) and TS-135 checks visible text only. Non-blocking; `feature-analyst` may want neutral tooltip wording in a later pass.
3. **Design "Parser detail" 1: a missing detail row stores pitch 0 / yaw 0** with no way for analysis to tell it apart from a real 0/0 view, so a rare missing row on a first-hit shot gives a wrong placement sample. T-5 gates this on the real demo (< 1 %). If it turns out to be common, a shape change (for example omitting angles or a flag) would need a design decision before T-7.
4. Spec "Technical analysis" still names the metric field `ttd` ("internal field name is left to design"); the design chose `firstHit` (ADR-8) and the plan uses `firstHit` throughout. No action needed.

## Planning questions
None open.

Answered:
- PQ-1 [answered: a] The "Re-analysing: <maps>" line also shows under the Insights empty state (T-14 step 3, TS-138; spec D-11).
- PQ-2 [answered: a] Use a full-length demo. Both repo demos (`b613b969282fd665.dem`, `1bdc6da8df585b41.dem`) are complete 24-round Premier matches, which spec A-5 now accepts as full length; size is scaled to 30 rounds (T-7, TS-141).
