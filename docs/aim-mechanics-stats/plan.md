# Aim and mechanics stats — Implementation plan

Status: Ready to implement
Spec: ./spec.md · Design: ./design.md
Last updated: 2026-12-22

## Overview
This feature adds `shots` and `sightings` to `MatchData` (parser, version 2 → 3) and a pure analysis module
`backend/src/analysis/aim.ts`. It also adds `GET /api/demos/:id/aim`, an `aim` block on `GET /api/insights`, one digest
line, an Aim tab and an Insights Aim section. There are 15 tasks (5 S, 8 M, 2 L), about 28 h in total. T-1 is a
throwaway spike and acts as the visibility gate (R-1/R-6). T-6 and the placement/TTD parts of T-9 run only if the gate
passes. Critical path: T-1 → T-2 → T-4 → T-5 → T-6 → T-7 → T-8 → T-9 → T-10 → T-13 → T-14 → T-15.

DQ-1 is answered with option a, keep today's behaviour. While a demo re-parses after the bump, the whole match page shows
"This demo is queued/parsing". `DemosService` does not change. The Aim tab's "re-analysing" state stays as a defensive
fallback and is covered by e2e. Insights lists the player's queued and parsing demos as "re-analysing".

Test scenario IDs start at **TS-110**. Older features already use TS-39..TS-104 in test names, and
`npm run e2e -- -g` / `--test-name-pattern` match by name, so each ID must be unique across the repo. Put the ID in
every test name as `[TS-1xx]` or `TS-1xx:`, and grep with the full ID, for example `-g "TS-132"`.

**Gate rule (from the design).** After T-1, write `GATE: PASS` or `GATE: FAIL (S-n)` in `dev-log.md`.
- On a fail of S-1, S-2 or S-3: skip T-6 (mark it `~~T-6~~ dropped: gate failed`) and implement only the TTK, accuracy and counter-strafing parts of T-9. Return to the parent session, which sends the spec back to `feature-analyst` for placement and TTD (R-1/D-2). T-2..T-5, T-7, T-8 and T-10..T-15 continue.
- On a fail of S-4 or S-5: adjust `AIM.hitWindowTicks` or the alias map in T-4/T-8, and record the change.
- On a fail of S-6 at `VIS_STEP` 4, even with the ADR-2 fallbacks: stop and raise it with the user (budget A-5).

## Milestones
- M0 Gate: T-1. A written gate verdict and the "spike contract" values (prop names, duck prop, pitch sign, `VIS_STEP`, weapon aliases, v2 baseline).
- M1 Parser data: T-2..T-7. After this, real demos re-parse to v3 with `shots` and `sightings`, measured against FR-12/FR-13.
- M2 Analysis + API + digest: T-8..T-11. `curl /api/demos/<id>/aim` returns real numbers, and the coach digest has the aim line.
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
- [ ] Done

### T-2: Shared types  [S]
- Refs: FR-1, FR-2, FR-7, FR-8, ADR-4
- Depends on: T-1
- Files: `backend/src/types.ts`, `frontend/src/app/types.ts`, `backend/src/parser/parse-demo.ts`
- Steps:
  1. Add `Sighting`, `Shot`, `WeaponClass`, `AimMetrics`, `AimBreakdown` and `AimResponse` to both `types.ts` files, exactly as in the design's "Data model". Add `sightings: Sighting[]` and `shots: Shot[]` to `MatchData` in both, with the doc comments from the design.
  2. In `parseDemo`'s return object, add `sightings: []` and `shots: []` so `npm run build` passes. T-5 and T-6 fill them.
  3. **Do not bump `MATCH_DATA_VERSION` yet.** T-7 bumps it, after the parser output is complete. If it were bumped now, a running dev backend would re-parse the local library into v3 caches with empty arrays, and those caches would never re-parse again.
- Tests: none new. The existing suite must still pass.
- Verify: `cd backend && npm run build` · `cd backend && npm test` · `cd frontend && npm run build`
- Done when: (1) both `types.ts` files contain the six new types with the same fields; (2) all three commands pass; (3) `MATCH_DATA_VERSION` is still 2.
- [ ] Done

### T-3: Shared test builders  [S]
- Refs: design step 6
- Depends on: T-2
- Files: `backend/test/helpers/match-builders.ts` (new), `backend/test/analyzer.test.ts`
- Steps:
  1. Move `ME`, `MATE`, `E1`, `E2`, `START`, `sec`, `snap()`, `kill()` and `match()` from `analyzer.test.ts` into the new helper unchanged. `match()` also sets `sightings: []` and `shots: []`. Export them and import them in `analyzer.test.ts`.
  2. Add builders:
     - `hurt(p: Partial<Hurt> & Pick<Hurt,'tick'|'attacker'|'victim'>)`, default `round 1, damage 27, weapon 'ak47'`.
     - `shot(p: Partial<Shot> & Pick<Shot,'tick'|'shooter'>)`, default `round 1, weapon 'ak47', speed 0`.
     - `sighting(p: Partial<Sighting> & Pick<Sighting,'start'|'player'|'enemy'>)`, default `round 1, end = start, pitch 0, yaw 0, pos [0,0,0], enemyPos [1000,0,0], ducked false, enemyDucked false, weapon 'ak47'`.
     - `aimMatch(extra)`: like `match([])`, but round 1 `players` lists ME and MATE as `T` and E1 and E2 as `CT`, with `equipValue 4000`. This is needed because aim analysis skips players who aren't listed in the round. `match()` keeps `players: []`, so the analyzer behaviour doesn't change.
- Tests: the existing analyzer tests (unchanged, all pass).
- Verify: `cd backend && node --test -r ts-node/register/transpile-only test/analyzer.test.ts`
- Done when: (1) `analyzer.test.ts` declares no builder functions of its own; (2) the analyzer tests give the same pass count as before.
- [ ] Done

### T-4: Weapon tables in `aim.ts`  [S]
- Refs: A-8, A-11, FR-4, FR-5, ADR-3
- Depends on: T-2, T-1 (alias map)
- Files: `backend/src/analysis/aim.ts` (new), `backend/test/aim.test.ts` (new)
- Steps:
  1. Export `WEAPON_CLASS: Record<string, WeaponClass>` with the spec's lists. `sniper` = awp, ssg08. `other` = nova, xm1014, sawedoff, mag7, negev, m249, g3sg1, scar20.
  2. Export `weaponClass(w)`. It applies the T-1 alias map first, then looks the name up. Anything not in the map returns `null`.
  3. Export `MAX_SPEED`, the unscoped running speed per weapon. Starting values: ak47 215, m4a1 225, m4a1_silencer 225, famas 220, galilar 215, aug 220, sg556 210, awp 200, ssg08 230, glock/hkp2000/usp_silencer/p250/fiveseven/tec9/cz75a/elite 240, deagle 230, revolver 220, mac10/mp9/bizon 240, mp7 220, mp5sd 235, ump45/p90 230, nova 220, xm1014 215, sawedoff 210, mag7 225, negev 150, m249 195, g3sg1/scar20 215. Check these against current CS2 weapon data and note any change in the dev-log.
  4. Export `STRAFE_FRACTION = 0.34` and `AIM = { engagementGapSec: 3, hitWindowTicks: 2, burstGapMs: 300, minSamples: 3, eyeStand: 64, eyeDuck: 46 }`. On `engagementGapSec`, add the ADR-3 comment that it must stay ≥ `SIGHTING_GAP_SEC` in the parser.
- Tests: TS-110
- Verify: `cd backend && node --test --test-name-pattern="TS-110" -r ts-node/register/transpile-only test/aim.test.ts` · `cd backend && npm run build`
- Done when: (1) TS-110 passes; (2) every key of `WEAPON_CLASS` has a `MAX_SPEED` entry (asserted in TS-110).
- [ ] Done

### T-5: Parser shots with speed  [M]
- Refs: FR-2, ADR-2, ADR-5
- Depends on: T-4, T-1
- Files: `backend/src/parser/parse-demo.ts`, `backend/test/aim.test.ts`
- Steps:
  1. Move the `speed` closure inside the `kills` map out to a module-level `export function horizontalSpeed(cur: Row | undefined, prev: Row | undefined, tickRate: number): number`, with the same formula. Make the kills code call it. Kill speeds must not change.
  2. In the `weapon_fire` loop, keep the grenade branch as it is. Add a branch for events whose `weaponClass(cleanWeapon(w.weapon))` is not null, which have a shooter, are not `is_warmup_period`, and have `roundOf(tick)` not null. Collect `{ tick, round, shooter, weapon }`.
  3. Add the **aim detail pass**: a new `parseTicks(buf, DETAIL_PROPS, detailTicks)` call. `DETAIL_PROPS = ['X','Y','Z','pitch','yaw', <duck prop from T-1>, 'active_weapon_name','team_num','is_alive']`, and `detailTicks` = the sorted unique values of shot ticks ∪ (shot tick − `SPEED_DT`, min 1). Index the rows by tick and steamid. For each shot, set `speed = Math.round(horizontalSpeed(rowAt(tick, shooter), rowAt(tick - SPEED_DT, shooter), TICK_RATE))`. A missing row gives speed 0. Fill `shots`.
  4. Leave the existing death-tick `parseTicks` call and its props unchanged (ADR-2).
- Tests: TS-112. The existing analyzer tests cover kill speeds (`moving` tag).
- Verify:
  - `cd backend && node --test --test-name-pattern="TS-112" -r ts-node/register/transpile-only test/aim.test.ts`
  - `cd backend && npm test`
  - `cd backend && npm run build`
  - Re-run the T-1 baseline script on the real demo. It should print `shots.length` (expect thousands for 30 rounds), how many shots have speed 0 (expect under 5 %), and 5 sample shots.
- Done when: (1) TS-112 and the full backend suite pass; (2) the real-demo run gives non-empty `shots` with plausible speeds (standing shots < 40 u/s, running shots near the weapon's `MAX_SPEED`).
- [ ] Done

### T-6: Parser sightings  [L]  (gated: needs GATE PASS on S-1..S-3)
- Refs: FR-1, ADR-1, ADR-2, ADR-3
- Depends on: T-5, T-1
- Files: `backend/src/parser/parse-demo.ts`, `backend/test/aim.test.ts`
- Steps:
  1. Add constants: `VIS_STEP` (the T-1 value, default 2) and `SIGHTING_GAP_SEC = 3`, with the ADR-3 comment ("changing either needs a MATCH_DATA_VERSION bump; must stay ≤ AIM.engagementGapSec").
  2. Add the **visibility pass**: `parseTicks(buf, ['approximate_spotted_by' (T-1 name), 'team_num', 'is_alive', <mapping prop from T-1>], ticks, /* structOfArrays */ true)`. Here `ticks` = every `VIS_STEP`-th tick in each round's `[startTick, endTick]`. Check the exact argument position against `node_modules/@laihoe/demoparser2/index.d.ts`.
  3. Write a pure, exported `buildSightingSpans(samples: { tick: number; viewer: string; target: string }[], round: number, gapTicks: number): { round; player; enemy; start; end }[]`. It takes the visible (viewer, target) samples of one round, only for pairs on opposite sides where both are alive. A span starts at the first visible sample and extends while the gap to the next visible sample is under `gapTicks` (`SIGHTING_GAP_SEC * TICK_RATE`). It stores `start` and `end`. Turn the struct-of-arrays columns into these samples with the T-1 mapping.
  4. Add every span `start` to `detailTicks` in the T-5 detail pass (one call, more ticks). From the rows at `start`, fill `pitch`, `yaw` (rounded to 0.1), `pos` and `enemyPos` (feet X/Y/Z, rounded), `ducked` and `enemyDucked` (T-1 rule), and `weapon` (`cleanWeapon(active_weapon_name)` of P). Drop a span if either row is missing. Fill `sightings`.
- Tests: TS-113
- Verify:
  - `cd backend && node --test --test-name-pattern="TS-113" -r ts-node/register/transpile-only test/aim.test.ts`
  - `cd backend && npm test && npm run build`
  - Re-run the baseline script on the real demo. It prints `sightings.length` (expect 1,500–4,000 for 30 rounds) and 5 samples. Check that `weapon` is a firearm or knife name and that `pitch` is in [-90, 90].
- Done when: (1) TS-113 passes; (2) the real-demo run gives sightings only between opposite sides, with `start <= end` and every `start` inside a round window.
- [ ] Done

### T-7: Version bump, re-parse test, FR-12/FR-13 measurement  [M]
- Refs: FR-11, FR-12, FR-13, A-5
- Depends on: T-6 (or T-5 if T-6 was dropped by the gate)
- Files: `backend/src/parser/parse-demo.ts`, `backend/test/demos.test.ts`, `docs/aim-mechanics-stats/dev-log.md`
- Steps:
  1. `export const MATCH_DATA_VERSION = 3;`
  2. In `demos.test.ts`, next to TS-82, add `demos queue: version 3 re-parses a version 2 library once [TS-129]`. Copy the TS-82 structure with `seedParsed('v2', { ...parsed('v2'), version: 2 })` and assert that only `v2` is run and that `match('v2')` rejects with 404 `Demo is queued|parsing` until the run resolves.
  3. Re-run the T-1 baseline script on the same demo and machine, with the median of 3 runs. Record the v3 ms, the JSON length and the deltas against the v2 baseline in the dev-log. FR-12: delta ≤ 60 000 ms. FR-13: delta ≤ 2 097 152 bytes. If either fails, apply the design fallbacks in order and re-measure: `VIS_STEP` 4, fold `buildWalkable` into the visibility pass, short keys or tuples for both collections. Each fallback that changes the stored shape is done before this commit, so the version stays 3.
- Tests: TS-129, TS-141 (measurement part)
- Verify: `cd backend && node --test --test-name-pattern="TS-129" -r ts-node/register/transpile-only test/demos.test.ts` · `cd backend && npm test && npm run build`
- Done when: (1) `MATCH_DATA_VERSION` is 3 and TS-129 passes; (2) the dev-log has v2 and v3 parse ms and size with deltas, both within budget (or the user has been asked, per the gate rule).
- [ ] Done

### T-8: Analysis part 1: geometry, shots, summarizing  [M]
- Refs: FR-3, FR-4 (hits), FR-7, A-4, A-9, A-10, A-11, R-5
- Depends on: T-3, T-4
- Files: `backend/src/analysis/aim.ts`, `backend/test/aim.test.ts`
- Steps:
  1. Add `placementError(view: { pitch; yaw }, eye: [x,y,z], head: [x,y,z]): { deg; yawDeg; pitchDeg }`. Target yaw = `atan2(dy, dx)` in degrees. Target pitch = `-atan2(dz, hypot(dx, dy))`, with the sign confirmed in T-1. `yawDeg` = |the yaw difference wrapped to [-180, 180]|. `pitchDeg` = |the pitch difference|. `deg` = the angle between the two unit vectors. Do no rounding here.
  2. Add the internal `AimSamples` type: `{ placement: {deg,yawDeg,pitchDeg,cls}[]; ttd: {ms,cls}[]; ttk: {ms,cls}[]; shots: {hit: boolean, cls}[]; counted: {speed, strafed: boolean, cls}[] }`.
  3. Add a shot sample builder for one player. Hits follow the A-9 rule as the design describes it: hurts by P on an enemy are firearm hurts with `attacker === P` and the victim's side in that round ≠ P's side. Each hurt goes to the latest same-weapon shot by P with `shot.tick <= hurt.tick <= shot.tick + AIM.hitWindowTicks`, and a shot counts as at most one hit. Counted shots: no earlier shot by P within `burstGapMs` (`tickRate`-based). `strafed = speed <= STRAFE_FRACTION * MAX_SPEED[weapon]`.
  4. Add `summarizeAim(samples: AimSamples[]): AimBreakdown`. It concatenates the samples, then computes the median (mean of the two middle values for an even count) and the %. Any value with fewer than `AIM.minSamples` samples is `null`, while `n`, `hits` and `shots` are always filled in. Rounding: degrees to 0.1, and ms, %, u/s to integers. `byClass` holds only classes with at least one sample in any metric.
  5. Leave the placement/TTD/TTK arrays empty. T-9 fills them.
- Tests: TS-111, TS-114, TS-115, TS-123, TS-124
- Verify: `cd backend && node --test --test-name-pattern="TS-11[1-5]|TS-12[34]" -r ts-node/register/transpile-only test/aim.test.ts` · `cd backend && npm run build`
- Done when: (1) the five listed TS pass; (2) `summarizeAim([])` returns every value `null` and every count 0 without throwing.
- [ ] Done

### T-9: Analysis part 2: engagements, `collectAimSamples`, `matchAim`  [L]  (placement/TTD parts gated)
- Refs: FR-3, FR-4, FR-5, FR-6, FR-7, FR-8, A-3, A-7
- Depends on: T-8
- Files: `backend/src/analysis/aim.ts`, `backend/test/aim.test.ts`
- Steps:
  1. Engagements. For each round, and each (P, E) pair where both are listed in `rounds[r-1].players` on opposite sides, collect the activity points: E's sighting spans by P (`start` and `end`), P→E firearm hurts, and E→P firearm hurts (these keep an engagement alive but never start one). Sort them by tick. A new engagement starts when the gap is over `AIM.engagementGapSec * tickRate` and there is a P→E point (a sighting or P's damage). It ends at the first kill between P and E (either direction) inside it.
  2. For each engagement: `start` = min(first sighting start, P's first damage tick). `visibleFirst` = there is a sighting whose start is ≤ P's first damage tick, or there is a sighting and no damage.
     - **Placement** (gated): when `visibleFirst`, `weaponClass(sighting.weapon) !== null` and P is not blind at `sighting.start` (any `m.blinds` entry with `victim === P` and `tick <= t <= tick + duration * tickRate`). Eye = P's `pos[2]` + (`ducked` ? `eyeDuck` : `eyeStand`), head = E's `enemyPos[2]` + the same rule. Class = the class of `sighting.weapon`.
     - **TTD** (gated): when `visibleFirst` and P damaged E, `(firstDamage - start) / tickRate * 1000`. Class = the weapon of the first damage.
     - **TTK**: when the engagement ends with a kill by P of E with a firearm and `attackerSide !== victimSide`, `(kill.tick - firstDamage) / tickRate * 1000`. Class = the kill weapon. If no P→E damage was recorded, use `kill.tick` as the first damage, which gives TTK 0.
  3. Export `collectAimSamples(m, steamId): AimSamples`: the engagement samples plus the T-8 shot samples.
  4. Export `matchAim(m, steamId): AimResponse`.
     - If `m.version !== MATCH_DATA_VERSION` or `!Array.isArray(m.shots)`, return `{ steamId, status: 'reanalysing', viewed: null, players: [], match: null }`.
     - Otherwise collect the samples once per player in `m.players`. Return `players` (with `aim = summarizeAim([s]).overall`), `match = summarizeAim(all).overall` (A-7) and `viewed = summarizeAim([own]).overall/byClass`, or `null` if `steamId` is not in `m.players`.
     - Import `MATCH_DATA_VERSION` from `parser/parse-demo`. It's a plain constant, so no cycle with the native module at load time matters for tests. Check that the import doesn't load demoparser2 in the tests. If it does, move the constant to `src/parser/version.ts` (new) and re-export it from `parse-demo.ts`.
  5. If the gate failed: leave the placement and TTD arrays empty, and add a code comment that points to the spec update pass.
- Tests: TS-116, TS-117, TS-118, TS-119, TS-120, TS-121, TS-122, TS-125
- Verify: `cd backend && node --test -r ts-node/register/transpile-only test/aim.test.ts` · `cd backend && npm test && npm run build`
- Done when: (1) every test in `aim.test.ts` passes; (2) `matchAim` on the T-7 real-demo output (run with the baseline script) returns plausible values: rifle accuracy 10–35 %, TTK median 0–1000 ms, placement median 2–20°, and these numbers are noted in the dev-log.
- [ ] Done

### T-10: API: `/aim` endpoint and Insights extension  [M]
- Refs: FR-8, FR-9, ADR-4, DQ-1 (a)
- Depends on: T-9
- Files: `backend/src/demos/demos.controller.ts`, `backend/src/types.ts`, `frontend/src/app/types.ts`, `frontend/e2e/support/data.ts`, `backend/test/aim-api.test.ts` (new)
- Steps:
  1. `@Get('demos/:id/aim') async aim(@Param('id', DemoIdPipe) id, @Query('steamId', ResolvePlayerPipe) sid)` returns `matchAim(await this.demos.match(id), sid)`. Errors come from the existing pipes and `DemosService.match`.
  2. Add `export interface InsightsResponse` to `backend/src/types.ts`, and extend the frontend copy. Each `demos[]` item gains `playedAt: string` and `aim: AimMetrics`. New top-level fields: `aim: AimBreakdown | null` and `reanalysing: { id: string; map: string | null }[]`. Type the `insights` handler's return value with it.
  3. In `insights`: in the existing loop, for a demo with the player in it, call `collectAimSamples(m, sid)` once when `m.version === MATCH_DATA_VERSION && Array.isArray(m.shots)`. Push the samples to `pool` and set `aim = summarizeAim([s]).overall` and `playedAt = meta.playedAt ?? meta.uploadedAt` (from `this.demos.meta(id)`). An outdated ready demo is pushed to `reanalysing` and left out of `demos` and `pool`. This is defensive, because under DQ-1a it shouldn't happen. After the loop, add every `this.demos.list()` entry with status `queued` or `parsing` and `sid` in `teamA`/`teamB` to `reanalysing` as `{ id, map: meta.map ?? null }`. Set `aim = pool.length ? summarizeAim(pool) : null`.
  4. In `frontend/e2e/support/data.ts`, update `insights()` so it still typechecks: each demo gets `playedAt: '2026-12-01T10:00:00.000Z'` and `aim: emptyMetrics()`, plus top-level `aim: null` and `reanalysing: []`. Export `emptyMetrics()`, which returns every value `null` and every count 0.
- Tests: TS-126, TS-127, TS-128
- Verify:
  - `cd backend && node --test -r ts-node/register/transpile-only test/aim-api.test.ts`
  - `cd backend && npm test && npm run build`
  - `cd frontend && npm run build && npm run e2e:typecheck && npm run e2e -- -g "TS-43"`
  - TS-128 by curl.
- Done when: (1) TS-126, TS-127 and TS-128 pass; (2) the existing TS-43 e2e still passes and the frontend builds.
- [ ] Done

### T-11: Digest aim line  [S]
- Refs: FR-10, D-4
- Depends on: T-9
- Files: `backend/src/coach/digest.ts`, `backend/test/digest.test.ts` (new, no DB)
- Steps:
  1. In `buildDigest`, after the scoreboard rows and the blank line, before `## Death patterns`, add one line when `Array.isArray(m.shots)`. Take `own = summarizeAim([collectAimSamples(m, steamId)]).overall` and `match = summarizeAim(m.players.map(p => collectAimSamples(m, p.steamId))).overall`. Format: `Aim (approximate; match value in brackets): crosshair placement 6.2° (7.8), time to damage 312 ms (355), time to kill 180 ms (210), accuracy 21% (19%), counter-strafed shots 64% (58%).` A `null` value is written as `n/a`, both for own values and for match values in brackets.
  2. Leave the tag-definitions line unchanged.
- Tests: TS-131
- Verify: `cd backend && node --test -r ts-node/register/transpile-only test/digest.test.ts` · `cd backend && npm test && npm run build`
- Done when: (1) TS-131 passes; (2) the existing coach tests pass unchanged.
- [ ] Done

### T-12: Frontend shared pieces  [M]
- Refs: FR-7, FR-8, D-6, ADR-6
- Depends on: T-2, T-10
- Files: `frontend/src/app/api.service.ts`, `frontend/src/app/aim-format.ts` (new), `frontend/src/app/components/aim-summary/aim-summary.component.{ts,html,scss}` (new), `frontend/src/app/components/aim-table/aim-table.component.{ts,html,scss}` (new)
- Steps:
  1. `ApiService.aim(id, steamId)` → `firstValueFrom(this.http.get<AimResponse>(`/api/demos/${id}/aim`, { params: { steamId } }))`, the same shape as `deaths()`.
  2. `aim-format.ts` holds pure formatters that give the spec's strings. `fmtPlacement(p)` → `6.2° (H 4.1° / V 2.0°), 41 duels`. `fmtTtd` → `312 ms, 14 duels`. `fmtTtk` → `180 ms, 9 kills`. `fmtAccuracy` → `21 %, 87 / 412 shots`. `fmtStrafe` → `64 %, median 52 u/s, 140 shots`. A `null` main value gives the parts `{ value: '–', note: 'not enough data' }`. Table cell formatters return just the number with its unit, or `–`.
  3. `AimSummaryComponent` (standalone, separate html and scss, signal `input()`s `metrics` (required) and `label`) shows five rows: Crosshair placement, Time to damage, Time to kill, Accuracy, Counter-strafing. The copy is neutral and uses no "you" or "your". Add a muted note: "Approximate values from the demo." There is no colouring (D-6).
  4. `AimTableComponent` (input `rows: { label; metrics; highlight?; link? }[]`, plus an optional `extraCol` header for the date on Insights) shows the columns Player/label, Placement °, TTD ms, TTK ms, Accuracy %, Strafed %, with `–` for `null`. The `title` tooltip on each cell holds the sample count (for example "41 duels"). A highlighted row gets the class `me`, and `link` renders an "Open" `routerLink`.
- Tests: none at this point. TS-132..TS-137 use these components.
- Verify: `cd frontend && npm run build` (no new warnings)
- Done when: (1) the frontend builds with no new warnings; (2) the formatters give the exact strings above for the T-13 fixture values (checked in TS-132).
- [ ] Done

### T-13: Aim tab on the match page  [M]
- Refs: FR-8, D-3, spec behaviour 1–4 and 7
- Depends on: T-12
- Files: `frontend/src/app/components/aim-tab/aim-tab.component.{ts,html,scss}` (new), `frontend/src/app/pages/match/match.component.ts`, `frontend/src/app/pages/match/match.component.html`, `frontend/e2e/support/data.ts`, `frontend/e2e/aim.spec.ts` (new)
- Steps:
  1. `type Tab = 'overview' | 'deaths' | 'aim' | 'coach'`. In the template, add `<button [class.on]="tab() === 'aim'" (click)="openTab('aim')">Aim</button>` between the Deaths and AI coach buttons, and `@case ('aim') { <app-aim-tab [demoId]="id()" [subject]="subject()!" [viewedName]="viewedName()" /> }`. Add `AimTabComponent` to `imports`.
  2. `AimTabComponent` has the signals `data`, `error` and `loading`. An `effect` on (`demoId`, `subject`) resets the state and calls `api.aim`, and ignores stale answers (`this.subject() === sid`) like the deaths effect. Its `computed`s are `classRows`, in the fixed order rifle, sniper ("AWP/Scout"), pistol, SMG, other, present classes only, and `compareRows`, with players sorted by team then name, the viewed player highlighted, and a final "Match" row.
  3. Template states:
     - `loading` → "Loading aim stats…"
     - `error` → "Could not load aim stats."
     - `status === 'reanalysing'` → "Re-analysing this demo for aim stats"
     - ready → the summary card (`viewed.overall`), the class table, the comparison table
     - `viewed === null` on a ready answer → "No aim stats for this player in this match."
  4. In e2e `data.ts`, add `aimMetrics(over)`, whose defaults are the spec example values (placement 6.2/4.1/2.0 n41, ttd 312 n14, ttk 180 n9, accuracy 21 87/412, strafe 64 52 n140), and `aim(steamId, over)`, which returns `AimResponse` with `byClass: { rifle: aimMetrics(), pistol: aimMetrics({ ttd: { ms: null, n: 2 } }) }`, all 4 `players` and `match: aimMetrics({ placement: { deg: 7.8, ... } })`.
  5. Write `e2e/aim.spec.ts` with TS-132..TS-136 and TS-139.
- Tests: TS-132, TS-133, TS-134, TS-135, TS-136, TS-139
- Verify: `cd frontend && npm run build && npm run e2e:typecheck` · `cd frontend && npm run e2e -- -g "TS-13[2-69]"` · `cd frontend && npm run e2e` (TS-42, TS-69 and TS-70 still pass)
- Done when: (1) TS-132..TS-136 and TS-139 pass; (2) the whole e2e suite passes.
- [ ] Done

### T-14: Insights Aim section  [M]
- Refs: FR-9, D-3, spec behaviour 5 and 7
- Depends on: T-12
- Files: `frontend/src/app/pages/insights/insights.component.{ts,html,scss}`, `frontend/e2e/support/data.ts`, `frontend/e2e/insights.spec.ts`
- Steps:
  1. Import `AimSummaryComponent` and `AimTableComponent`. Add the computeds `aimClassRows` (same order as the tab) and `aimDemoRows` (label = `prettyMap(map)`, date = `playedAt` formatted as `yyyy-MM-dd`, metrics = `aim`, `link: ['/match', id]`).
  2. Below the "Per match" card, add a card `<h2>Aim</h2>` that holds the summary (`d.aim.overall`), "By weapon class" (`aimClassRows`) and "Per match" (`aimDemoRows`). Show it only when `d.aim` is set.
  3. Add a muted line `Re-analysing: <map>, <map>` when `d.reanalysing.length`. Show it both in the normal view and **under the empty-state text** (PQ-1, recommended default).
  4. In `insights.spec.ts`, scope the existing TS-43 `tbody tr` count to the "Per match" death card, for example `page.locator('.card', { has: page.getByRole('heading', { name: 'Per match', exact: true }) }).first().locator('tbody tr')`, because the new tables add rows. Add `insightsWithAim()` to `data.ts`.
- Tests: TS-137, TS-138, TS-43 (kept green)
- Verify: `cd frontend && npm run build && npm run e2e:typecheck` · `cd frontend && npm run e2e -- -g "TS-43|TS-137|TS-138"` · `cd frontend && npm run e2e`
- Done when: (1) TS-137 and TS-138 pass and TS-43 still passes; (2) the whole e2e suite passes.
- [ ] Done

### T-15: Docs, full verification, manual walkthrough  [S]
- Refs: all, DoD
- Depends on: T-1..T-14
- Files: `CLAUDE.md`, `README.md`, `docs/aim-mechanics-stats/dev-log.md`
- Steps:
  1. `CLAUDE.md` Architecture:
     - in "Analysis is never persisted", add `analysis/aim.ts` (`collectAimSamples`, `summarizeAim`, `matchAim`, `AIM`, `WEAPON_CLASS`, `MAX_SPEED`);
     - in Parsing, add that `MatchData` holds `shots` and `sightings` and that `VIS_STEP`/`SIGHTING_GAP_SEC` need a version bump;
     - in "Me resolution", add `/aim`.
  2. `README.md` line 7 feature list: add the Aim stats. Line 94: "Match: Overview / My deaths / Aim / AI coach".
  3. Run the full feature verification (below) and the manual walkthrough (TS-140). Record the results in the dev-log.
- Tests: TS-130, TS-140, TS-141 (final check)
- Verify: see "Full feature" and "Manual end-to-end walkthrough"
- Done when: (1) every DoD item is ticked; (2) the dev-log has the walkthrough result and the FR-12/FR-13 numbers.
- [ ] Done

## Test scenarios

Backend unit scenarios live in `backend/test/aim.test.ts` unless another file is named. They build data with the
`match-builders.ts` helpers (`aimMatch`, `kill`, `hurt`, `shot`, `sighting`, `sec`). Unless a scenario says otherwise,
P = `ME` (T) and E = `E1`/`E2` (CT), the tick rate is 64, and `START` = 1000.

### TS-110: Weapon class mapping  [unit]
- Covers: A-8, FR-4, FR-5
- Given `weaponClass` and `MAX_SPEED`.
- When it is called for `ak47, m4a1_silencer, awp, ssg08, usp_silencer, deagle, mp9, nova, negev, scar20, knife, knife_t, hegrenade, flashbang, smokegrenade, molotov, inferno, c4, taser, world, unknown`, and for each T-1 alias.
- Then it returns `rifle, rifle, sniper, sniper, pistol, pistol, smg, other, other, other`, then `null` for every remaining name, and each alias maps to its target's class. Every key of `WEAPON_CLASS` has a numeric `MAX_SPEED` > 0.

### TS-111: Placement geometry  [unit]
- Covers: FR-1 (geometry), acceptance "known geometry"
- Given eye `[0,0,64]`.
- When `placementError` is called with:
  - (a) view `{pitch 0, yaw 0}`, head `[1000,0,64]`;
  - (b) view `{0,0}`, head at `[1000·cos10°, 1000·sin10°, 64]`;
  - (c) view `{0, 179}`, head at yaw −179°;
  - (d) view `{pitch 45, yaw 0}`, head `[100,0,-36]` (100 u below eye level, 100 u away).
- Then:
  - (a) gives `deg 0`, `yawDeg 0`, `pitchDeg 0`;
  - (b) gives `deg ≈ 10` (±0.01), `yawDeg ≈ 10`, `pitchDeg 0`;
  - (c) gives `yawDeg ≈ 2`;
  - (d) gives `deg ≈ 0` (positive pitch = looking down, the sign from T-1).

### TS-112: Horizontal speed helper  [unit]
- Covers: FR-2
- Given rows `prev {tick 100, X 0, Y 0}`, `cur {tick 108, X 30, Y 40}`.
- When `horizontalSpeed(cur, prev, 64)` is called, and again with `prev` undefined and with the same tick.
- Then it returns `400`, `0` and `0`. The existing analyzer `moving` tests still pass, so kill speeds are unchanged.

### TS-113: Sighting span building  [unit] (gated)
- Covers: FR-1, ADR-3
- Given visible samples of (ME sees E1) at ticks 100,102,…,140 and 300,302,…,310, and again at 600 and 602, with gapTicks 192. ME also sees E2 at 200 only.
- When `buildSightingSpans(samples, 1, 192)` is called.
- Then it returns `{ME,E1,start 100,end 310}`, `{ME,E1,start 600,end 602}` and `{ME,E2,start 200,end 200}`, in tick order. The caller-side filter drops samples where viewer and target are on the same side or either is dead, so a teammate pair gives no span (assert with one teammate sample).

### TS-114: Accuracy and hits  [unit]
- Covers: FR-2, FR-4, A-9, acceptance "accuracy"
- Given ME's shots: ak47 at 100, 120, 140, 400, 500, and nova at 200. The hurts by ME:
  - E1 ak47 @100 (same tick);
  - E1 ak47 @122 (+2);
  - E1 ak47 @143 (+3, outside the window);
  - nova on E1 @200 three times (pellets);
  - E1 and E2 ak47 @400 (penetration);
  - MATE ak47 @500 (team hit);
  - hegrenade on E2 @600 with no shot.
- When `summarizeAim([collectAimSamples(m, ME)])` is called.
- Then `accuracy = { hits: 4, shots: 6, pct: 67 }`: hits at 100, 120, 200 and 400, misses at 140 and 500. `byClass.rifle.accuracy = { hits 3, shots 5, pct 60 }` and `byClass.other.accuracy = { hits 1, shots 1, pct null }` (fewer than 3).

### TS-115: Counter-strafing  [unit]
- Covers: FR-2, A-10, A-11, acceptance "counter-strafing"
- Given ME's ak47 shots (threshold 0.34 × 215 = 73.1 u/s): `sec(1)` speed 20, `sec(2)` speed 200, `sec(2)+10` ticks (156 ms later) speed 10, and `sec(5)` speed 50.
- When summarized.
- Then `counterStrafe = { n: 3, pct: 67, medianSpeed: 50 }`. The shot at `sec(2)+10` is not counted, and the counted ones are slow-strafed, fast-not and slow-strafed.

### TS-116: TTK one-tap and multi-hit  [unit]
- Covers: FR-3, FR-4, acceptance "one-tap", "multi-hit"
- Given three separate engagements in round 1, each more than 3 s apart:
  - (a) ME hurts E1 with an ak47 @`sec(1)` and kills E1 @`sec(1)`;
  - (b) ME hurts E2 @`sec(10)` and @`sec(10)+16`, then kills E2 @`sec(10)+32`;
  - (c) a second round, `aimMatch` with round 2, where ME hurts E1 @t and kills E1 @t+64.
- When `collectAimSamples(m, ME)` is called.
- Then the `ttk` sample ms are `[0, 500, 1000]` and `summarizeAim` gives `ttk = { ms: 500, n: 3 }`, class rifle.

### TS-117: TTD and placement from a sighting  [unit] (gated)
- Covers: FR-1, FR-3, D-2
- Given `sighting({ start: sec(1), player: ME, enemy: E1, yaw: 0, pitch: 0, pos: [0,0,0], enemyPos: [1000,0,0] })`, a hurt by ME on E1 @`sec(1)+32` and a kill @`sec(1)+40`.
- When samples are collected.
- Then `ttd = [500 ms]`, `placement = [{deg 0}]` and `ttk = [125 ms]`, with class rifle for all three.

### TS-118: Engagement without damage  [unit] (gated)
- Covers: FR-3, edge "visible but never shoots"
- Given only a sighting of E1 by ME at `sec(1)` with yaw 10 and E1 straight ahead.
- When samples are collected.
- Then there is one placement sample with `deg ≈ 10`, and `ttd` and `ttk` are empty.

### TS-119: Wallbang kill  [unit]
- Covers: FR-6, acceptance "wallbang"
- Given a hurt by ME on E1 @`sec(1)` and a kill @`sec(1)+16` with `wallbang: true`, with no sighting before `sec(1)` (a sighting starts at `sec(1)+8`).
- When samples are collected.
- Then `placement` and `ttd` are empty and `ttk = [250 ms]`.

### TS-120: Non-weapon and team damage ignored  [unit]
- Covers: FR-4, acceptance "grenade damage", "team damage"
- Given:
  - ME hurts E1 with `hegrenade` @`sec(1)` and with `inferno` @`sec(1)+5`;
  - world damage (`attacker: null`) on E1;
  - ME hurts MATE with an ak47 @`sec(2)`, and a team kill of MATE by ME @`sec(2)+10` (attackerSide = victimSide);
  - a sighting of E1 @`sec(1)` (gated part) and an ak47 hurt by ME on E1 @`sec(1)+64` with a kill @`sec(1)+64`.
- When samples are collected.
- Then `ttk = [0]`, because the first weapon damage is the ak47 hurt and the grenade does not count. TTD = 1000 ms (gated). There are no samples involving MATE.

### TS-121: Placement skipped for non-firearms and blind  [unit] (gated)
- Covers: FR-5
- Given four sightings by ME, each more than 3 s apart:
  - weapon `knife`;
  - weapon `hegrenade`;
  - weapon `ak47` with `blinds` `{victim ME, tick start-10, duration 1}`;
  - weapon `ak47` with a blind `{tick start-64, duration 0.5}` that has already ended.
- When samples are collected.
- Then there is exactly one placement sample, from the fourth sighting.

### TS-122: Engagement splitting, multiple enemies, late joiner  [unit]
- Covers: A-3, edges "escape and kill 10 s later", "two enemies at once", "late join"
- Given:
  - ME hurts E1 @`sec(1)`, then ME hurts E1 @`sec(11)` and kills @`sec(11)+16`;
  - ME hurts E1 and E2 in the same second, @`sec(30)` and @`sec(30)+4`, and kills each 32 ticks after its first hurt;
  - in round 2, E2 is missing from `rounds[1].players`, and ME hurts and kills E2.
- When samples are collected.
- Then the TTK samples are `[250, 500, 500]`. The `sec(1)` engagement gives no TTK, and round 2 vs E2 gives nothing.

### TS-123: Minimum samples and class filtering  [unit]
- Covers: FR-7, A-4, acceptance "fewer than 3 samples"
- Given ME with 2 ak47 one-tap kills, 3 glock one-tap kills and no awp activity.
- When summarized.
- Then:
  - `overall.ttk = { ms: 0, n: 5 }`;
  - `byClass.rifle.ttk = { ms: null, n: 2 }` and `byClass.pistol.ttk = { ms: 0, n: 3 }`;
  - `byClass.sniper` is undefined;
  - `overall.placement.deg` is `null` with `n: 0`.

### TS-124: Pooling uses raw samples  [unit]
- Covers: FR-9, A-7, acceptance "pooled from raw samples"
- Given demo A: ME has TTK samples `[100,100,100]` and accuracy 1/10. Demo B: TTK `[500,500,500,500,500]` and accuracy 30/100.
- When `summarizeAim([samplesA, samplesB])` is called.
- Then `ttk.ms = 500` (a mean of medians would be 300) and `accuracy = { hits 31, shots 110, pct 28 }` (a mean of percentages would be 20).

### TS-125: `matchAim` shape and states  [unit]
- Covers: FR-8, A-7
- Given an `aimMatch` with shots for ME, MATE, E1 and E2 (3 each, ME's all hits, the others all misses), and `version = MATCH_DATA_VERSION`.
- When `matchAim(m, ME)` is called, then `matchAim(m, 'nobody')`, then `matchAim({ ...m, version: 2 }, ME)` and `matchAim({ ...m, shots: undefined }, ME)`.
- Then:
  - the first call gives `status 'ready'`, 4 `players` entries (ME `accuracy.pct 100`), `match.accuracy = { hits 3, shots 12, pct 25 }`, and `viewed.overall.accuracy.pct 100`;
  - the second call gives `viewed: null`, 4 players and the same match values;
  - the last two give `{ status: 'reanalysing', viewed: null, players: [], match: null }`.

### TS-126: `/aim` controller  [unit] (`backend/test/aim-api.test.ts`)
- Covers: FR-8, ADR-4
- Given `new DemosController(fakeService)`, where `match` returns the TS-125 match, plus a second fake whose `match` throws `new NotFoundException('Demo is parsing')`.
- When `aim('d', ME)` is called, then `aim('d', BOB_OUTSIDE)`, then `aim` on the parsing fake.
- Then the first call returns the TS-125 response, the second returns `viewed: null`, and the third rejects with status 404 and the message `Demo is parsing`. The 400 "Pick your player first" for a missing player comes from `ResolvePlayerPipe` and stays covered by TS-101.

### TS-127: Insights aim block  [unit] (`backend/test/aim-api.test.ts`)
- Covers: FR-9, DQ-1 (a)
- Given a fake service with:
  - `readyIds() = ['a','b','c']`;
  - `match('a')`: ME with TTK `[100,100,100]`, shots 1/10, `playedAt` 2026-12-01;
  - `match('b')`: ME with TTK `[500×5]`, shots 30/100, no `playedAt`, `uploadedAt` 2026-12-02;
  - `match('c')`: ME not in it;
  - `list()` also has demo `q`, status `queued`, map `de_inferno`, `teamB` containing ME.
- When `insights(ME)` is called.
- Then:
  - `demos` has 2 items with `aim.ttk.ms` 100 and 500 and `playedAt` `2026-12-01...` and `2026-12-02...`;
  - `aim.overall.ttk.ms = 500` and `aim.overall.accuracy = { 31, 110, 28 }`;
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
  - the first call returns JSON with `status:"ready"`, `players` holding every player, `match` set, and `viewed.overall.accuracy.shots > 0`;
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
- Covers: FR-10, acceptance "coach test"
- Given an `aimMatch` (version current) where ME has 3 one-tap kills (TTK 0) and shots, and no sightings (placement and TTD `null`), plus a copy of it without `shots`.
- When `buildDigest(m, ME)` is called, and again on the copy.
- Then the first output has exactly one line matching `/^Aim \(approximate; match value in brackets\): /`. That line contains `crosshair placement n/a (n/a)`, `time to damage n/a (n/a)`, `time to kill 0 ms (0)`, `accuracy ` and `counter-strafed shots `, and it comes before the `## Death patterns` line. The copy without `shots` has no `Aim (` line and doesn't throw.

### TS-132: Aim tab shows the viewed player's stats  [ui] (`frontend/e2e/aim.spec.ts`)
- Covers: FR-8, spec behaviour 1–4
- Given the user is signed in as ME, `GET /api/demos/<DEMO_ID>` = `match()`, deaths = `deaths(ME)` and `GET /api/demos/<DEMO_ID>/aim` = `aim(ME)`.
- When `/match/<DEMO_ID>` opens, `api.calls` is checked for an `/aim` request, and then the "Aim" button is clicked.
- Then:
  - before the click there is no `/aim` call;
  - the tab buttons read `Overview`, `My deaths`, `Aim`, `AI coach`;
  - after the click, `api.calls` contains `GET /api/demos/<DEMO_ID>/aim?steamId=<ME>`;
  - the summary shows `6.2° (H 4.1° / V 2.0°), 41 duels`, `312 ms, 14 duels`, `180 ms, 9 kills`, `21 %, 87 / 412 shots` and `64 %, median 52 u/s, 140 shots`;
  - the class table has exactly 2 body rows, `Rifle` and `Pistol` (no AWP/Scout, SMG or Other);
  - the comparison table has 5 body rows (4 players + `Match`), and exactly one `tr.me`, which contains `Me`.

### TS-133: "Not enough data"  [ui]
- Covers: FR-7, A-4, spec state "fewer than 3"
- Given `aim(ME)` with `viewed.overall.ttd = { ms: null, n: 2 }` (and the pistol class TTD `null`, from the fixture).
- When the Aim tab opens.
- Then the TTD row shows `–` and `not enough data`, and the Pistol row's TTD cell shows `–`.

### TS-134: Re-analysing state  [ui]
- Covers: spec state "older version", DQ-1 (a) fallback
- Given `/aim` answers `{ steamId: ME, status: 'reanalysing', viewed: null, players: [], match: null }`.
- When the Aim tab opens.
- Then `Re-analysing this demo for aim stats` is visible and no `table` is inside `app-aim-tab`.

### TS-135: Viewed as another player  [ui]
- Covers: FR-8, steamId override
- Given the signed-in OUTSIDER views as Bob (the `viewAsBob` flow from `match.spec.ts`), with `/aim` = `aim(BOB)`.
- When the Aim tab opens.
- Then `api.calls` contains `.../aim?steamId=<BOB>`, the one `tr.me` row contains `Bob`, and the Aim tab text has no `you`/`your`. Use the same regex as `expectNoYou`, scoped to `app-aim-tab`.

### TS-136: Aim load error  [ui]
- Covers: spec states (error)
- Given `/aim` answers 500 and `api.expectStatus(500)` is set.
- When the Aim tab opens.
- Then `Could not load aim stats.` is visible.

### TS-137: Insights Aim section  [ui] (`frontend/e2e/insights.spec.ts`)
- Covers: FR-9, spec behaviour 5
- Given `insightsWithAim()`:
  - 2 demos (`de_mirage` 2026-12-01, `de_inferno` 2026-12-02), each with its own `aim`;
  - pooled `aim` with `byClass` rifle and pistol;
  - `reanalysing: [{ id: 'q', map: 'de_nuke' }]`.
- When `/insights` opens.
- Then:
  - an `Aim` heading is visible, and the pooled summary shows the fixture's placement string;
  - the "By weapon class" table has 2 rows;
  - the aim "Per match" table has 2 rows containing `Mirage` and `2026-12-01` and an `Open` link to `/match/demo0`;
  - `Re-analysing: Nuke` is visible;
  - TS-43 still shows `26 deaths over 2 matches.`.

### TS-138: Insights with no ready demos but some re-analysing  [ui]
- Covers: spec state "no ready demos", DQ-1 (a), PQ-1
- Given `insights(0)` with `aim: null` and `reanalysing: [{ id: 'q', map: 'de_nuke' }]`.
- When `/insights` opens.
- Then `No parsed demos with you in them yet` and `Re-analysing: Nuke` are both visible, and there is no `Aim` heading.

### TS-139: Parsing demo has no Aim tab  [ui]
- Covers: spec state "still parsing or queued"
- Given `GET /api/demos/<DEMO_ID>` = `{ meta: match({ status: 'queued' }).meta }`.
- When the page opens.
- Then `This demo is queued.` is visible, there is no `Aim` button, and there is no `/aim` call.

### TS-140: Real-demo walkthrough  [manual-ui]
- Covers: FR-1, FR-2, FR-8, FR-9, R-1, R-5, R-6 (plausibility)
- Why manual: it needs the real parser and backend on a real demo. The e2e tests fake the API, and plausibility needs judgement.
- Steps: see "Manual end-to-end walkthrough".

### TS-141: Parse cost and size budget  [api]
- Covers: FR-12, FR-13, acceptance "parse time and data size"
- Given the v2 baseline from T-1 (ms and JSON length of the same demo on the same machine).
- When the T-7 measurement runs, and after TS-130 `curl -s http://127.0.0.1:3100/api/demos` gives `parseMs` and `psql "$DATABASE_URL" -c "select demo_id, octet_length(data::text) from <schema>.parsed_matches"` gives the size.
- Then the v3 − v2 parse time is ≤ 60 000 ms, v3 `parseMs` < 300 000, and the v3 − v2 size is ≤ 2 097 152 bytes. All of these are recorded in `dev-log.md`.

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
cd backend && npm run dev   +   cd frontend && npm start   # manual walkthrough at http://localhost:4310
```
Backend tests that touch the database need `TEST_DATABASE_URL`. The new `aim.test.ts`, `aim-api.test.ts` and
`digest.test.ts` don't need a database.

### Manual end-to-end walkthrough
1. Note the current library state (`curl -s http://127.0.0.1:3100/api/demos`, statuses and `parseMs`). Stop the backend, check out the finished branch, then run `npm run dev` from the repo root. → Expect the library to show the existing demos as queued/parsing, re-parsed one at a time.
2. Open http://localhost:4310 while one demo is still queued and click it. → Expect "This demo is queued." (or parsing), and no Aim tab (DQ-1 a).
3. Open Insights while a demo of yours is still queued. → Expect a "Re-analysing: <map>" line.
4. Wait until every demo is `ready` (TS-130). Open the demo `b613b969282fd665`. → Expect the tabs Overview / My deaths / Aim / AI coach.
5. Click **Aim**. → Expect "Loading aim stats…" briefly, then the summary card with five values and counts, the weapon-class table without empty classes, and the comparison table with every player, your row highlighted, plus "Match".
6. Check plausibility. → Rifle accuracy 10–35 %, placement median 2–20°, TTD in the hundreds of ms, TTK 0–1000 ms, counter-strafing between 20 and 95 %. Values from players with few duels show "–" / "not enough data". Note the numbers in the dev-log.
7. On a demo you aren't in, pick another player in the picker, then click Aim. → Expect that player's row highlighted, and the numbers equal that player's comparison row on your own view of the same demo.
8. Open **Insights**. → Expect the Aim card with pooled values, the "By weapon class" table and a per-demo table with map, date and an Open link. Click Open. → It leads to that match.
9. Open **AI coach** on your demo and generate a review. Optionally ask in chat "What was my accuracy?". → The answer quotes the digest numbers (the digest line itself is covered by TS-131).
10. Restart the backend once more. → No demo is re-queued.

## Traceability
| FR | Tasks | Tests |
|---|---|---|
| FR-1 parser engagement data | T-1, T-2, T-6 | TS-113, TS-117, TS-140 |
| FR-2 shots | T-2, T-5 | TS-112, TS-114, TS-115, TS-140 |
| FR-3 computed on request | T-8, T-9 | TS-114..TS-125 |
| FR-4 weapon damage only | T-4, T-8, T-9 | TS-110, TS-114, TS-120 |
| FR-5 placement skip (non-firearm, blind) | T-4, T-9 | TS-110, TS-121 |
| FR-6 wallbang excluded from placement/TTD | T-9 | TS-119 |
| FR-7 overall + per class, min 3 | T-8, T-9, T-12 | TS-114, TS-123, TS-133 |
| FR-8 match API + UI | T-9, T-10, T-12, T-13 | TS-125, TS-126, TS-128, TS-132..TS-136, TS-139 |
| FR-9 Insights API + UI, raw pooling | T-8, T-10, T-14 | TS-124, TS-127, TS-137, TS-138 |
| FR-10 digest line | T-11 | TS-131 |
| FR-11 version 3 | T-7 | TS-129, TS-130 |
| FR-12 parse time budget | T-1, T-7 | TS-141 |
| FR-13 size budget | T-1, T-7 | TS-141 |
| Definitions: weapon class (A-8), placement geometry | T-4, T-8 | TS-110, TS-111 |

## Definition of Done
- [ ] Every task's "Done when" is met, including T-1's GATE line and spike contract in `dev-log.md`.
- [ ] TS-110..TS-139 pass (unit, api and ui), and TS-140 and TS-141 have been walked through or measured, with the results in `dev-log.md`.
- [ ] `cd backend && npm test` and `npm run build` pass. `cd frontend && npm run build` passes with no new warnings, and `npm run e2e:typecheck` and `npm run e2e` pass.
- [ ] `Sighting`, `Shot`, `WeaponClass`, `AimMetrics`, `AimBreakdown`, `AimResponse` and `InsightsResponse` match in `backend/src/types.ts` and `frontend/src/app/types.ts`.
- [ ] `MATCH_DATA_VERSION` is 3. Existing demos re-parse once on restart without errors, and every `parsed_matches.version` is 3 (TS-130).
- [ ] FR-12/FR-13: the parse-time delta is ≤ 60 s and the size delta ≤ 2 MB on a real demo, both noted in the dev-log.
- [ ] No death tag or `THRESHOLDS` change. The digest tag-definitions line is unchanged, and the digest has exactly one aim line.
- [ ] No new files under `data/`, and `DemosService.remove` is unchanged (spec: data lives in `parsed_matches`).
- [ ] The Aim tab and the Insights section handle the loading, error, re-analysing, "not enough data" and empty states. All state lives in signals, and the components follow `frontend/CLAUDE.md` (separate html and scss, `XComponent`).
- [ ] No good/bad colouring or reference bands (D-6), and no engagement list (D-7).
- [ ] `CLAUDE.md` (aim analysis, new `MatchData` collections, `/aim`) and `README.md` (feature list, Match tabs) are updated.
- [ ] Every spec acceptance criterion is checked off in `spec.md` by the developer.

## Risks during implementation
- **The gate fails (R-1).** T-6 is dropped, and T-9 builds TTK only for engagements. Return to the parent session for a spec update. The UI already renders `null` placement/TTD as "–", so it needs no rework.
- **Parser changes are invisible locally until T-7.** The version stays at 2 through T-5 and T-6 on purpose. Check the parser output with the T-1 baseline script on the real demo, not through the running app.
- **The `parseTicks` struct-of-arrays argument position or the visibility format differs from the design's reading.** T-1 confirms both against `node_modules/@laihoe/demoparser2/index.d.ts` and a real demo before T-6.
- **Memory in the parse child during the visibility pass (R-2).** Use struct-of-arrays and live windows only. If the child crashes or comes near `PARSE_TIMEOUT_MS`, apply `VIS_STEP` 4, then the ADR-2 fallbacks (T-7 step 3).
- **Importing `MATCH_DATA_VERSION` into `aim.ts` loads the native demoparser2 module in unit tests.** Move the constant to `src/parser/version.ts` (T-9 step 4).
- **The existing TS-43 e2e breaks because of the new Insights tables** (`tbody tr` count). T-14 step 4 scopes the selector.
- **The words "you" or "your" leak into the Aim tab when viewing as another player.** Keep all aim copy neutral. TS-135 checks it.
- **There is only one real demo, and it may not be a 30-round match** (PQ-2). Extrapolate by round count, and note that in the dev-log.

## Upstream feedback
1. **Version bump timing (plan deviation from design outline step 2).** The design bumps `MATCH_DATA_VERSION` together with the types. The plan bumps it in T-7, after the parser output is complete. Bumping it early would let a running dev backend re-parse the user's library into v3 caches with empty `shots`/`sightings`, and those caches would never re-parse again. No design change is needed.
2. **Spec acceptance "player not in this match"** is resolved by design spec feedback 3 (`viewed: null`). The plan follows the design.
3. **The spec says "other tabs keep working" during the re-parse.** Under DQ-1 a, the whole page shows queued/parsing instead. The developer should mark that spec edge case as superseded by DQ-1 when checking the acceptance criteria. Other than that: none.

## Planning questions
PQ-1 [non-blocking] If every demo the player is in is being re-parsed, Insights shows the empty state. Should the "Re-analysing: <maps>" line also show under that empty state? (options: a) yes, show it under the empty-state text / b) no, the empty state only, as the design says. Recommended: a, because the spec says Insights lists such demos as "re-analysing", it costs one template line, and right after the upgrade this is exactly the state the user sees. The plan assumes a, in T-14 and TS-138.)

PQ-2 [non-blocking] The repo has one real demo (`data/demos/b613b969282fd665.dem`). The spike gate and the FR-12/FR-13 measurement ask for a 30-round competitive demo, and a Premier demo if one is available. (options: a) the user adds a full-length competitive or Premier demo before T-1 / b) use the one demo there is, and scale the time and size numbers linearly by round count. Recommended: a if it is easy to fetch, through the Valve matches page, because S-3's ≥ 90 % needs enough kills to mean something. Otherwise b, with the extrapolation noted in the dev-log.)
