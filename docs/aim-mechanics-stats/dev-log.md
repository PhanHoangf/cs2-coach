# aim-mechanics-stats — dev log

## Decisions at the approval gate (2026-12-22)
- PQ-1: a) the "Re-analysing: <maps>" line also shows under the Insights empty state (as the plan assumes).
- PQ-2: a) use a full-length competitive/Premier demo for the spike and the baseline.

## T-1: Spike R-1/R-6 visibility gate and v2 baseline — DONE (gate result: FAIL on S-3)
Date: 2026-12-22
Changed: `docs/aim-mechanics-stats/dev-log.md` (new), `docs/aim-mechanics-stats/design.md` ("Spike results" section only). No file outside `docs/aim-mechanics-stats/` changed. Spike scripts are in the session scratch directory (not committed).

Demo choice: `data/demos/` has two demos. The backend was not running, so the round counts came from the parse itself.
- `1bdc6da8df585b41.dem` (338 MB): de_inferno, Premier (rankType 11), 24 rounds, 11-13, 160 kills.
- `b613b969282fd665.dem` (285 MB): de_anubis, Premier (rankType 11), 24 rounds, 13-11, 175 kills. **Used for everything below.**
- Neither has 30 rounds. Both are complete 24-round Premier matches (MR12 regulation, no overtime), which is the full length of a normal match. The 30-round figure in FR-12/FR-13 is the budget reference, so I scaled the size estimate by 30/24. The user should decide whether this is accepted as "roughly 30 rounds" (see Deviations).

### v2 baseline (before any parser change)
- Parse time of `parseDemo` for `b613b969282fd665.dem`: runs 1153, 1197, 1212 ms, **median 1197 ms**.
- `JSON.stringify(result).length`: **554,295 bytes**.
- `rounds.length`: **24**.
- The other demo, one run: 1465 ms, 522,261 bytes, 24 rounds.
- Note: `parseTicks` on the whole file is cheap here. A single-tick `parseTicks` call costs about 1.4 s because the demo has to be read through once.

### Spike results
| S | Result | Numbers | Verdict |
|---|---|---|---|
| S-1 | `approximate_spotted_by` is a **list of steamid strings** (a decimal string per observer, `[]` when nobody sees the player). It lists the observers that see this row's player. No slot or bitmask mapping is needed. Duck props: `duck_amount` (float 0..1, 1 = fully ducked) and `ducking` (bool, only true during the transition: a row with `duck_amount` 1 had `ducking` false), so the rule is `duck_amount > 0.5`. Pitch: **positive = looking down**, confirmed on 13 of 13 kills with the victim clearly below (horizontal distance ≥ 300, dz ≥ 100), 0 disagreeing | n/a | PASS |
| S-2 | Per viewer, not team-wide. Across 8,250 alive-player samples (every 100th tick), enemies that see the player: none 8,098, a subset of the enemies 144, all enemies 8. In 6 hand-checked kills at `kill.tick - 2`, the killer was in the victim's list in 5 of 6, and in 0 of 6 cases was the killer in a teammate's list (victim teammates alive 2 to 4). Wall geometry was not checked by hand, only the per-viewer subset behaviour | see left | PASS |
| S-3 | Direction: "killer sees victim" is `killer ∈ list(victim)` (75 % vs 63 % for the reverse). 166 eligible kills (non-wallbang, non-smoke, with a hurt by the killer on the victim). Killer visible at or before the first damage in **75.3 %** at `VIS_STEP` 2 (79.5 % with +2 ticks tolerance), 74.1 % at `VIS_STEP` 4, and **77.7 % when sampling every tick**. Median sighting start to first damage: **250 ms** at step 2 (p25 172, p75 422), 250 ms at step 4. The timing criterion (100 to 1500 ms) passes, but the coverage criterion (≥ 90 %) fails | 75.3 % (step 2) | **FAIL** |
| S-4 | 686 of 686 attacker→enemy firearm hurts (**100 %**) have a same-weapon shot 0 ticks earlier (delta distribution: 0 ticks 686, 1 tick 0, 2 ticks 0). Without aliases only 243 of 294 matched (82.7 %). The hurt weapon names differ from the fire names (see the alias map), and `hitWindowTicks` of 2 is more than needed (all deltas are 0) | 100 % | PASS (with aliases) |
| S-5 | Rifle accuracy with the A-9 rule (ak47, m4a1, m4a1_silencer, galilar, famas, aug, sg556): 2,258 shots, 452 hits, **20.0 %**. Per player 14.4 % to 32.1 % | 20.0 % | PASS (with aliases; 7.8 % without them) |
| S-6 | Cost at `VIS_STEP` 2: visibility pass over 62,740 ticks (627,400 rows) took 1.6 to 2.0 s, plus a detail pass at 10,000 ticks (100,000 rows) 1.7 to 2.2 s, so **about 4 s added** (budget 60 s). At `VIS_STEP` 4 the visibility pass took 0.8 s. Size: 3,254 firearm shots × 85 B = 277 KB, 391 sighting spans (3 s gap-merge, including teammates and dead players, so an upper bound) × 200 B = 78 KB, about **355 KB** for 24 rounds, about **0.44 MB** scaled to 30 rounds (budget 2 MB). The prop-count estimate ignores the per-tick snapshot data, which is not stored | ~4 s, ~0.44 MB | PASS |

Information only: `flash_duration` stayed above 0 one second after the blind duration ended for 17 of 28 sampled blinds, so it does **not** reliably return to 0. Use `player_blind` timing (or `flash_duration` relative to its peak) rather than "> 0" for the blind check.

S-3 detail. Tolerance table when sampling every tick (166 kills): visible at or before first damage 77.7 %, within +2 ticks 82.5 %, +4 84.9 %, +8 86.7 %, +16 88.0 %, +32 (0.5 s) 91.0 %, +64 93.4 %. 8 kills were never visible in the window from 192 ticks before the first damage to 64 ticks after the kill. Because sampling every tick gives only 77.7 %, the shortfall is a property of the `approximate_spotted_by` signal (it lags or is sparser than line of sight), not of `VIS_STEP`, so a finer `VIS_STEP` does not fix it. The criterion as written is not met, so I did not widen it.

### Spike contract
- Visibility prop: `approximate_spotted_by` on the **observed** player's row, a `string[]` of the steamids of the observers. "A sees B" means `A ∈ list(B)`. Request it with `structOfArrays: true`, which is the 5th argument of `parseTicks(buf, props, ticks, players, structOfArrays, orderBySteamid)`. The result has the keys `tick`, `steamid`, `name`, `team_num`, `is_alive` and each prop as parallel arrays.
- Visibility ticks must lie on a grid aligned to a multiple of `VIS_STEP` (for example `ceil(startTick / VIS_STEP) * VIS_STEP`), because the lookups are by tick. Aligning to `startTick` gave wrong results in my first run.
- Duck prop and rule: `duck_amount > 0.5` is "ducked" (`ducking` is only the transition flag).
- Pitch sign: positive = looking down.
- `VIS_STEP`: 2 (cost is small: about 4 s). `VIS_STEP` 4 gives the same S-3 result, so 4 is a valid fallback.
- `hitWindowTicks`: all 686 matched hurts had a delta of 0, so 2 is safe. Keep 2.
- Weapon alias map. Hurt events use a different name from the fire event for these (hurt name → the `weapon_fire` name that matches): `m4a1` → `m4a1_silencer` (also matches plain `m4a1` fires), `hkp2000` → `usp_silencer`, `deagle` → `revolver` (hurt reports `deagle` for an R8 shot). `weapon_fire` names carry a `weapon_` prefix, hurt names do not. Knife names in fire are `knife`, `knife_t`, `knife_stiletto`; non-firearm hurt names seen: `hegrenade`, `inferno`, `smokegrenade`, `planted_c4`, and an empty string.
- Baseline: 1197 ms (median of 3), 554,295 bytes, 24 rounds.
- Hurts with an empty weapon name (2 seen) or world-style damage must be treated as non-firearm.

GATE: FAIL (S-3)

Done when:
1. `dev-log.md` has S-1..S-6 with numbers and a GATE line: met.
2. Spike contract values recorded: met.
3. No file outside `docs/aim-mechanics-stats/` changed: met (checked with `git status`).
Verification:
- `node -r ts-node/register/transpile-only baseline.ts <demo> 3` (from `backend/`) → median 1197 ms, 554,295 bytes, 24 rounds.
- Spike scripts (scratch directory) run at `VIS_STEP` 2 and 4 → numbers above.
- `git status --short` → only `docs/aim-mechanics-stats/` changes. Backend and frontend tests were not run because no source file changed.
Deviations:
- Neither demo has 30 rounds (both 24). I proceeded because both are complete Premier matches and scaled the size by 30/24. If the user wants a 30-round demo, the S-3 percentage is unlikely to change much, since the shortfall appears at every `VIS_STEP`.
- Added the "Spike results" text in `design.md` (task asks for it), nothing else.
- The weapon alias map and the `deagle`/`revolver` entry come from one demo only (3 deagle and 4 revolver fires), so T-4 should keep the map easy to extend.
Gate consequence and options (decision needed from the user):
- Per the gate rule: T-6 is dropped (`~~T-6~~ dropped: gate failed`), T-9 implements only TTK, accuracy and counter-strafing, and the spec goes back to `feature-analyst` for placement and TTD (R-1/D-2). T-2..T-5, T-7, T-8 and T-10..T-15 continue.
- Option 1 (follows the rule): accept FAIL, drop the sightings. Recommended unless the user wants the analyst to relax the criterion.
- Option 2: send the spec back to `feature-analyst` with the finding that the signal gives 77.7 % at every tick and 91 % only with a +0.5 s tolerance. A TTD defined as "time from first sighting to first damage" would then be 0 for about 1 in 5 kills, so it would need a definition that does not require visibility before the first hit (for example a clamped or "unknown" TTD). That is a spec change, not mine to make.
- Option 3: record that the S-3 numbers might differ on another demo, and rerun the spike on `1bdc6da8df585b41.dem` first (about 5 minutes) to see if 77.7 % is demo-specific. I did not do this because it was not in the task.
Manual checks pending: none
Suggested commit: "docs(aim-mechanics-stats): record T-1 visibility spike results and v2 baseline"

## T-2: Shared types and parser constants — DONE (backend build/test blocked by environment)
Date: 2026-12-22
Changed: backend/src/types.ts, frontend/src/app/types.ts, backend/src/parser/constants.ts (new), backend/src/parser/parse-demo.ts
Tests added: none (per task)
Verification:
- cd backend && npm run build -> 11 errors, all TS2307 missing modules (typeorm, class-validator); same 11 errors with my changes stashed, so pre-existing. No errors in changed files.
- cd backend && npm test -> pass 18, fail 8 (json-import, nest-structure, steam, valve, ...), failing on the same missing modules (not re-checked against baseline per file).
- cd frontend && npm run build -> pass
Done when: (1) both types.ts have the new types, identical fields incl. firstHit -> met; (2) three commands pass -> frontend only; backend build/test fail from uninstalled deps (run npm run setup); (3) MATCH_DATA_VERSION is 2, defined only in constants.ts -> met
Deviations: none. The plan checkbox is left unticked until backend deps are installed and build/test are rerun.
Manual checks pending: none
Suggested commit: "feat(aim): add aim shared types and parser constants"

Re-verification of T-2 (2026-12-22): deps installed and TEST_DATABASE_URL set. `cd backend && npm run build` pass, `cd backend && npm test` 294 pass / 0 fail, `cd frontend && npm run build` pass. T-2 ticked in plan.md.

## T-3: Shared test builders — DONE
Date: 2026-12-22
Changed: backend/test/helpers/match-builders.ts (new), backend/test/analyzer.test.ts
Tests added: none (refactor; existing analyzer tests reused)
Verification:
- `node --test -r ts-node/register/transpile-only test/analyzer.test.ts` -> pass 12, fail 0 (same as before)
- `cd backend && npm run build` -> pass
- `cd backend && npm test` -> 294 pass, 0 fail
Done when: (1) analyzer.test.ts declares no builders of its own -> met; (2) same pass count -> met (12)
Deviations: none. `match()` keeps `version: 1` as before (unchanged behaviour); `aimMatch()` uses MATCH_DATA_VERSION.
Manual checks pending: none
Suggested commit: "test(aim): extract shared match builders and add aim builders"

## T-4: Weapon tables and view-angle helper in `aim.ts` — DONE
Date: 2026-12-22
Changed: backend/src/analysis/aim.ts (new), backend/test/aim.test.ts (new)
Tests added: TS-110 weapon class mapping and aliases, TS-111 view-angle helper
Verification:
- `node --test --test-name-pattern="TS-11[01]" -r ts-node/register/transpile-only test/aim.test.ts` -> pass 2, fail 0
- `cd backend && npm run build` -> pass
- `cd backend && npm test` -> 296 pass, 0 fail on the first run (before prettier). Later runs: 295 pass, 1 fail, "database: concurrent startup migrates once [TS-6]" (Postgres 23505), which is flaky on its own (database.test.ts alone: 19 pass, 19 pass, then 1 fail) and does not touch aim.ts.
Done when: (1) TS-110/TS-111 pass -> met; (2) every WEAPON_CLASS key has MAX_SPEED > 0 (asserted) -> met; (3) no import from parse-demo -> met (aim.ts imports only `../types`)
Deviations: minor: `aim.ts` does not import `../parser/constants` (nothing needed from it). `weaponClass` uses hasOwnProperty so names like `toString` return null. MAX_SPEED starting values kept as planned; I could not check them against current CS2 weapon data offline, so they are unverified (T-9 strafing depends on them).
Manual checks pending: none
Suggested commit: "feat(aim): add weapon class tables and view-angle helper"

## T-5: Parser shots with speed and view angles — DONE
Date: 2026-12-22
Changed: backend/src/parser/parse-demo.ts, backend/test/parse-aim.test.ts (new)
Tests added: TS-112 horizontal speed helper
Verification:
- `node --test --test-name-pattern="TS-112" -r ts-node/register/transpile-only test/parse-aim.test.ts` -> pass
- `cd backend && npm test` -> 297 pass, 0 fail; `npm run build` -> pass
- Real demo b613b969282fd665.dem (scratch script, read-only): parse 1494 ms (v2 baseline 1197 ms, includes the new detail pass), 24 rounds, **3,352 shots** (expect 2,500-5,000). Shots with a missing detail row (pitch and yaw both 0): 0. Speed 0: 27.5 %; speed < 40: 54.8 %. Pitch range -30.5 to 61.8 (within [-90, 90]). Running shots (speed > 150, 365 of them): median speed is 0.87 x the weapon's MAX_SPEED. Weapons seen are all in WEAPON_CLASS. Sample: glock speed 0 pitch 24.7 yaw 75.9; mp9 speed 72; ak47 speed 0 pitch 3.5.
- Outlier: 1 of 3,352 shots has speed 23222 (ak47, round 23, tick 155980), a position jump between the two samples (likely a teleport/respawn artefact). Not handled here; T-9 strafing should ignore speeds far above MAX_SPEED.
Done when: (1) TS-112 and the full backend suite pass -> met; (2) real-demo numbers plausible and recorded -> met
Deviations: minor: the `weapon_fire` shot branch is a separate loop after the utility loop rather than inside it (utility and shots are mutually exclusive anyway). Grenades are excluded because weaponClass returns null for them. Yaw can come out as `-0` after rounding (cosmetic).
Manual checks pending: none
Suggested commit: "feat(aim): parse shots with speed and view angles"

## T-6: Parser sightings — DONE
Date: 2026-12-22
Changed: backend/src/parser/parse-demo.ts, backend/test/parse-aim.test.ts
Tests added: TS-113 visibility grid, sample mapping and span building
Verification:
- `node --test --test-name-pattern="TS-113" -r ts-node/register/transpile-only test/parse-aim.test.ts` -> pass 1, fail 0
- `cd backend && npm run build` -> pass
- `cd backend && npm test` -> 297 pass, 1 fail: the known flaky "database: concurrent startup migrates once [TS-6]" (not mine)
- Real demo b613b969282fd665.dem (scratch script, read-only): parse 2823 ms (T-5: 1494 ms, v2 baseline 1197 ms), 24 rounds, 3,352 shots, **351 sightings** (expected 150-600). Checked on all 351: opposite sides in that round (from rounds[].players), start <= end, start % 2 === 0, start inside its round window, pitch in [-90, 90], non-empty weapon: 0 violations. The dropped-span count was not printed.
- `parseTicks` 5th argument (structOfArrays) confirmed in node_modules/@laihoe/demoparser2/index.d.ts.
Done when: (1) TS-113 passes -> met; (2) real-demo invariants -> met
Deviations: minor: sighting `weapon` is `cleanWeapon(active_weapon_name)`, which gives display names ("AK-47", "USP-S", "M4A1-S", "knife"), the same as the existing kill snapshot weapon, not fire-event names like "ak47". T-16 must not compare it to `weaponClass` keys; if it needs a class, it should use the shot's weapon or a display-name lookup (a decision for T-16/T-9). `visTicks` returns only ticks; the round for each tick is mapped in `parseDemo` per skeleton window. `visibleSamples` takes a `VisCols` interface (exported).
Manual checks pending: none
Suggested commit: "feat(aim): parse sighting spans from the spotted-by signal"

## T-7: Version bump, re-parse test, FR-12/FR-13 measurement — DONE
Date: 2026-12-22
Changed: backend/src/parser/constants.ts, backend/test/demos.test.ts, backend/test/json-import.test.ts (unlisted, see Deviations)
Tests added: `demos queue: version 3 re-parses a version 2 library once [TS-129]`; TS-141 measurement part recorded below
Measurement (scratch script, read-only on data/demos/b613b969282fd665.dem, 24 rounds, no backend or real DB used):
- v3 parse: runs 2747 / 2809 / 2815 ms, median 2809 ms. v2 baseline 1197 ms. Delta +1612 ms. FR-12 (<= 60000 ms) -> met.
- v3 JSON size 965,979 bytes. v2 baseline 554,295. Delta +411,684 bytes; x 30/24 = 514,605 bytes. FR-13 (<= 2,097,152) -> met.
- VIS_STEP = 2 (no fallback needed). Stored shape unchanged, version stays 3.
Verification:
- `node --test --test-name-pattern="TS-129" ... test/demos.test.ts` -> pass 1, fail 0
- `cd backend && npm test` -> 299 pass, 0 fail (the flaky TS-6 passed this run)
- `cd backend && npm run build` -> pass
Done when: (1) version 3 and TS-129 pass -> met; (2) v2/v3 ms and size, deltas, VIS_STEP recorded, within budget -> met
Deviations: minor: (a) the TS-82 line `assert.equal(MATCH_DATA_VERSION, 2)` would fail after the bump, so I removed it (the version-equals-MATCH_DATA_VERSION check above it stays); TS-129 asserts 3. (b) `test/json-import.test.ts` (not in the task's Files) TS-74 failed because its fixture parsed row A has version 2 and is now correctly requeued. I added an import of MATCH_DATA_VERSION and one line setting A's row version to current before `Stub.open`, so the test keeps its intent (A not re-parsed, B parsed). Real library: the next backend start will re-parse all existing demos (not triggered here).
Manual checks pending: none
Suggested commit: "feat(aim): bump MATCH_DATA_VERSION to 3 and measure parse cost"

## T-8: Analysis part 1: shot pass and summarizing — DONE
Date: 2026-12-22
Changed: backend/src/analysis/aim.ts, backend/test/aim.test.ts
Tests added: TS-114 accuracy and hits, TS-115 counter-strafing, TS-124 pooling and empty summary
Verification:
- `node --test --test-name-pattern="TS-11[45]|TS-124" ... test/aim.test.ts` → pass 3, fail 0
- `npm run build` → pass
- `npm test` → pass 302, fail 0
Done when: (1) three TS pass → met; (2) `summarizeAim([])` all null/0, byClass {} → met (asserted in TS-124)
Deviations: none. Added exported helper `shotPass` (returns samples, P's shots, `hurtShot` map for T-9) and `emptySamples`; `collectAimSamples` returns the shot pass samples. Shots whose weapon has no `MAX_SPEED` entry are not counted for counter-strafing. Burst gap uses `<=`.
Manual checks pending: none
Suggested commit: "Add aim shot pass and summarizing"

## T-8 bookkeeping — box ticked
Date: 2026-12-22
Changed: docs/aim-mechanics-stats/plan.md (T-8 checkbox only)
Verification: `node --test --test-name-pattern="TS-11[45]|TS-124" ... test/aim.test.ts` -> pass; full `npm test` and `npm run build` re-run with T-9 (below) -> pass. No T-8 code change.

## T-9: Analysis part 2: engagements, time to first hit, TTK, matchAim — DONE
Date: 2026-12-22
Changed: backend/src/analysis/aim.ts, backend/test/aim.test.ts
Tests added: TS-116, TS-120, TS-122, TS-123, TS-125, TS-142
Verification:
- `node --test --test-name-pattern="TS-116|TS-12[0235]|TS-142" -r ts-node/register/transpile-only test/aim.test.ts` -> pass 6, fail 0
- `cd backend && npm test` -> pass 308, fail 0; `npm run build` -> pass
- Real demo b613b969282fd665.dem (scratch scripts t9.ts, t9b.ts, read-only): match accuracy 20 % (682/3352); rifle accuracy over all players 19 % (456/2341), within 10-35. Match TTK median 203 ms (n 171), within 0-1000. Match time-to-first-hit median 94 ms (n 299), within 0-500. P->enemy firearm hurts 690, unmatched to a shot 0 (R-6 met, no new alias needed). Match counter-strafe 56 % (median speed 66, n 628). Placement is empty (T-16).
Done when: (1) six TS pass -> met; (2) real-demo ranges and unmatched = 0 -> met
Deviations: none. Exported `engagements(m, steamId, pass)` and the `Engagement` type ({player, enemy, round, firstHurt?, firstShot?, kill?}) for T-16. A kill sorts after damage on the same tick. Opening-burst walk-back also stops at a round change.
Open notes for the code review:
- T-5 speed outlier (one shot with speed 23222): T-8 counter-strafing does NOT ignore speeds far above MAX_SPEED. It counts as one non-strafed sample (and could move `medianSpeed` only negligibly). T-9 does not touch that path, so it is left as is.
- Flaky TS-6 did not fail this run.
Manual checks pending: none
Suggested commit: "feat(aim): engagements, time to first hit, TTK and matchAim"

## T-16: Analysis part 3: crosshair placement — DONE
Date: 2026-12-22
Changed: backend/src/analysis/aim.ts, backend/test/aim.test.ts
Tests added: TS-117, TS-118, TS-119, TS-121, TS-143, plus TS-121b (display-name sighting weapons)
Verification:
- `node --test -r ts-node/register/transpile-only test/aim.test.ts` -> pass 17, fail 0
- `cd backend && npm test` -> pass 314, fail 0 (flaky TS-6 did not fail this run); `npm run build` -> pass
- Real demo b613b969282fd665.dem (scratch t16.ts, read-only): match placement median 2.7 deg (n 219), within 1-20. By class: rifle 2.6 (n 142), sniper null (n 1), pistol 2.9 (n 39), smg 4.7 (n 33), other 0.5 (n 4). Per-player placement n (10 players): 28, 20, 18, 14, 24, 25, 18, 26, 22, 24 (more than the ~10 R-9 expected).
Done when: (1) every test in aim.test.ts passes -> met; (2) median 1-20 and per-player n recorded -> met
Deviations: minor:
- Skip rule (b) and display names: `sighting.weapon` holds display names ("AK-47", "USP-S", "M4A1-S", "knife_t", "High Explosive Grenade" in the real demo). I added an exported `weaponClassByLabel(w)` in aim.ts: it tries `weaponClass(w)` first (so test fixtures using fire names like `ak47`, `knife` work), then looks up a table `LABEL_TO_FIRE` keyed by the display name lowercased with non-alphanumerics removed ("M4A1-S" -> m4a1s -> m4a1_silencer, "Galil AR" -> galilar). Unknown labels (knives, grenades, Flashbang) return null, so those spans are skipped. The placement sample class still comes from the shot's weapon.
- TS-119 (c): the plan puts the round 2 hit at `sec(1)`, the same tick as round 1's first shot. The T-9 opening-burst walk-back stops at a round change, so the interleaved shots made one first-hit sample 0 instead of 250. In the test I moved round 2's events to `sec(1) + 100000` (the round 2 timeline in `aimMatch`). Expected values are unchanged.
- Span choice uses the latest `start` among matching sightings; blind check and wallbang/smoke skip (only P's own kill of E) as in the plan. No re-engagement check (DQ-2 a), with a code comment.
Manual checks pending: none
Suggested commit: "feat(aim): crosshair placement from sighting spans"

## T-10: API: `/aim` endpoint and Insights extension — DONE (manual pending)
Date: 2026-12-22
Changed: backend/src/demos/demos.controller.ts, backend/src/types.ts, frontend/src/app/types.ts, frontend/e2e/support/data.ts, backend/test/aim-api.test.ts (new)
Tests added: TS-126 /aim controller, TS-127 insights aim block (plus the no-ready-demos case)
Verification:
- `node --test -r ts-node/register/transpile-only test/aim-api.test.ts` -> pass 2, fail 0
- `cd backend && npm test` -> pass 315, fail 1 (the known flaky "database: concurrent startup migrates once [TS-6]", unrelated); `npm run build` -> pass
- `cd frontend && npm run build` -> pass; `npm run e2e:typecheck` -> pass; `npm run e2e` -> 67 passed (includes TS-43)
Done when: (1) TS-126, TS-127 pass; TS-128 not run (see below) -> partly met; (2) TS-43 e2e passes, frontend builds -> met
Deviations: none. `InsightsResponse` added to backend types.ts (frontend copy extended), `insights()` typed with it, `emptyMetrics()` exported from e2e data.ts. Outdated ready demos (version != MATCH_DATA_VERSION or no `shots`) go to `reanalysing` and are skipped from `demos`/pool. The reanalysing branch for outdated ready demos has no dedicated unit test (the plan's TS-127 does not cover it).
Manual checks pending: TS-128 (api, left for the verifier). It needs the dev backend against the real DATABASE_URL, where MATCH_DATA_VERSION 3 would re-parse the whole library. Steps: start the backend, wait for b613b969282fd665 to be `ready`, run the three curl commands from TS-128, expect status ready with `firstHit` and no `ttd`, the other player's breakdown, and 404 for `zzzz`.
Suggested commit: "feat(aim): add /aim endpoint and aim block in insights"

## T-11: Digest aim line — DONE
Date: 2026-12-22
Changed: backend/src/coach/digest.ts, backend/test/digest.test.ts (new)
Tests added: "TS-131: digest has exactly one aim line in the FR-10 format", "TS-131: null values are written as n/a", "TS-131: no shots means no aim line and no throw" → TS-131
Verification:
- `node --test -r ts-node/register/transpile-only test/digest.test.ts` → pass (3/3)
- `cd backend && npm test` → pass (319 tests, 0 fail)
- `cd backend && npm run build` → pass
Done when: (1) TS-131 passes → met; (2) existing coach tests pass unchanged → met
Deviations: none. Tag-definitions line unchanged. Minor: the aim line is followed by a blank line before `## Death patterns`; values are rounded to whole numbers (ms, %) and one decimal for degrees. Bracketed match values for ms metrics have no unit, per FR-10.
Manual checks pending: none (coach walkthrough step 10 stays in the final manual list)
Suggested commit: "Add aim summary line to the coach digest"

## T-12: Frontend shared pieces — DONE
Date: 2026-12-22
Changed: frontend/src/app/api.service.ts, frontend/src/app/aim-format.ts (new), frontend/src/app/components/aim-summary/aim-summary.component.{ts,html,scss} (new), frontend/src/app/components/aim-table/aim-table.component.{ts,html,scss} (new)
Tests added: none (per plan; TS-132..TS-137 use these components)
Verification:
- `cd frontend && npm run build` -> pass, 0 warnings
- `cd frontend && npm run e2e:typecheck` -> pass
Done when: (1) builds with no new warnings -> met; (2) exact strings checked in TS-132 (T-13) -> pending there
Deviations: minor:
- Formatters return `{ value, note }` (for example `{ '6.4°', '11 duels' }`); the summary template renders "value, note" and for null "– not enough data". Singular forms ("1 duel", "1 kill", "1 shot") are used when n is 1.
- `AimTableComponent` has extra optional inputs `firstCol` (default "Player", so Insights and the class table can rename it) and a per-row optional `extra` string for the `extraCol` cell; the "Open" column only appears when some row has a `link`. Cell tooltip helpers (`tipPlacement` etc.) are in aim-format.ts.
- Upstream-feedback note: the spec tooltips (PLACEMENT_TIP, FIRST_HIT_TIP) say "your", copied verbatim as the plan says. They read oddly when viewing another player; the row labels and notes stay neutral.
Manual checks pending: none
Suggested commit: "feat(aim): shared aim summary and table components"

## T-13: Aim tab on the match page — DONE
Date: 2026-12-22
Changed: frontend/src/app/components/aim-tab/aim-tab.component.{ts,html,scss} (new), frontend/src/app/pages/match/match.component.ts, frontend/src/app/pages/match/match.component.html, frontend/e2e/support/data.ts (aimMetrics, aim), frontend/e2e/aim.spec.ts (new)
Tests added: TS-132, TS-133, TS-134, TS-135, TS-136, TS-139 (frontend/e2e/aim.spec.ts)
Verification:
- `cd frontend && npm run build` -> pass
- `cd frontend && npm run e2e:typecheck` -> pass
- `cd frontend && npm run e2e -- -g "TS-13[2-69]"` -> 6 passed (after two test-side fixes below)
- `cd frontend && npm run e2e` -> 73 passed (TS-42, TS-69, TS-70 included)
Done when: (1) TS-132..136, TS-139 pass -> met; (2) whole e2e suite passes -> met
Deviations: minor:
- Summary card label is "Overall" (or "<name> overall" when viewing another player); class table first column is "Weapon"; section headings "By weapon class" and "Players". Plan did not fix these texts.
- TS-133 asserts `/^–\s*not enough data$/` because the value and note are separate spans (no space in textContent-based toHaveText); TS-135 also fakes the deaths call, which the match page makes anyway.
Manual checks pending: none
Suggested commit: "feat(aim): Aim tab on the match page"

## T-14: Insights Aim section — DONE
Date: 2026-12-22
Changed: frontend/src/app/pages/insights/insights.component.{ts,html}, frontend/e2e/support/data.ts (insightsWithAim), frontend/e2e/insights.spec.ts
Tests added: TS-137, TS-138 (frontend/e2e/insights.spec.ts); TS-43 scoped to the death Per match card
Verification:
- `cd frontend && npm run build` -> pass, 0 warnings
- `cd frontend && npm run e2e:typecheck` -> pass
- `cd frontend && npm run e2e -- -g "TS-43|TS-137|TS-138"` -> 4 passed
- `cd frontend && npm run e2e` -> 75 passed
Done when: (1) TS-137, TS-138 pass, TS-43 passes -> met; (2) whole e2e suite -> met
Deviations: minor: insights.component.scss not touched (existing global styles suffice). The Per match aim table uses firstCol "Map" and extraCol "Date"; the Re-analysing line falls back to the demo id when map is null.
Manual checks pending: none
Suggested commit: "feat(aim): Aim section on Insights"

## T-10 (TS-128 check): `/aim` against the running backend — DONE
Date: 2026-12-22
Verification (dev backend on :3100 against the real DATABASE_URL, started and stopped by me):
- `GET /api/demos/b613b969282fd665/aim` -> status ready, 10 players, `match` set, `viewed.overall.accuracy.shots` 289, `placement.n` 28, `firstHit` key present, 0 occurrences of `"ttd"`.
- `GET .../aim?steamId=76561199523420622` -> that player's breakdown; `viewed.overall` equals that player's row in the first answer (also covers walkthrough step 8 at API level).
- `GET /api/demos/zzzz/aim` -> 404.
Done when: TS-128 passes -> met. T-10 ticked.

## T-15: Docs, full verification, manual walkthrough — DONE (manual pending: browser parts of TS-140)
Date: 2026-12-22
Changed: CLAUDE.md, README.md, docs/aim-mechanics-stats/{plan.md, spec.md, dev-log.md}
Verification (full feature):
- `cd backend && npm test` -> pass (319 tests, 0 fail; the flaky TS-6 test did not show up)
- `cd backend && npm run build` -> pass
- `cd frontend && npm run build` -> pass, no warnings
- `cd frontend && npm run e2e:typecheck` -> pass
- `cd frontend && npm run e2e` -> 75 passed
- `git grep -n -i -E "time to damage|\bttd\b" -- backend/src frontend/src` -> no output
Walkthrough (API level, real DB, no browser used):
- TS-130: at start both demos were already `ready` with `parsed_matches.version = 3` (the library had been re-parsed earlier in this feature run; the one-time re-parse itself was therefore not observed live, it is covered by TS-129). Restarting the backend a second time: log shows no parse, statuses/`parseMs` unchanged (3070 / 3719 ms), both rows still version 3. (Walkthrough step 11 met.)
- Stored sightings (real data, both demos: 351 and 319): keys only round, player, enemy, start, end, pitch, yaw, weapon; 0 starts off the VIS_STEP 2 grid; 0 same-team pairs. Shots carry shooter, tick, round, weapon, speed, pitch, yaw.
- Plausibility, demo b613b969282fd665, viewed player LoremIpsum: placement 2.3 deg (n 28), time to first hit 94 ms (n 35), TTK 109 ms (n 24), accuracy 25 % (71/289), counter-strafe 55 % (median 68 u/s, n 58); rifle accuracy 25 %; pistol ttk null (n 1). Match row: placement 2.7 deg (n 219), first hit 94 ms (n 299), TTK 203 ms (n 171), accuracy 20 % (682/3352), counter-strafe 56 % (n 628). Across the 10 players: placement 2.1-4.8 deg (n 14-28), first hit 31-188 ms, TTK 94-625 ms, accuracy 14-30 %, counter-strafe 46-89 %. All inside the plan's plausibility ranges (placement 1-20 deg, accuracy 10-35 %, TTK 0-1000 ms, strafe 20-95 %).
- Insights (`GET /api/insights`): `aim.overall` pooled over both demos (placement 2.7 deg n 39, first hit 94 ms n 52, accuracy 20 % 109/551), `reanalysing: []`.
FR-12 / FR-13 numbers (from T-7, TS-141, `VIS_STEP` = 2, 24-round demo scaled 30/24):
- Parse: v3 median 2809 ms vs v2 baseline 1197 ms, delta +1612 ms (limit 60000). Live `parseMs` after re-parse: 3070 ms (limit 300000).
- Size: live `octet_length(data::text)` 1,088,182 bytes for b613b969282fd665 (v2 baseline 554,295; delta 533,887; x 30/24 = 667,359 bytes, limit 2,097,152). The T-7 measurement was 965,979 bytes (delta 514,605 scaled); the DB text size differs a little from the file measure.
Done when: (1) every DoD item ticked except the TS-140 browser walkthrough line -> mostly met; (2) walkthrough result and FR-12/FR-13 numbers recorded -> met. spec.md acceptance criteria all checked off.
Deviations: none. README feature list got an "Aim stats" bullet in addition to the Match tabs line; the new line uses LF in a file that already mixes CRLF and LF.
Manual checks pending (browser, TS-140): (2) open a demo while it is queued, expect "This demo is queued." and no Aim tab; (3) Insights while queued, expect "Re-analysing: <map>" (both need a library re-parse, e.g. after a future version bump); (4)-(6) open demo b613b969282fd665 at http://localhost:4310, tabs Overview / My deaths / Aim / AI coach, Aim tab summary card with five rows, class table, comparison table with own row highlighted plus Match, hover tooltips; (8) other player in the picker; (9) Insights Aim card and Open link; (10) AI coach report and chat "What was my time to first hit?" (needs ANTHROPIC_API_KEY, not run).
Suggested commit: "docs: aim stats in CLAUDE.md and README; feature verification"

## FEATURE COMPLETE (pending manual checks)
Date: 2026-12-22
All 16 tasks ticked. Full-feature commands pass. DoD ticked except the "TS-140 walked through" line, which waits for the browser steps listed under T-15. Open code-review notes: T-5 speed outlier in counter-strafing; spec tooltips say "your"; the pre-existing flaky test "database: concurrent startup migrates once [TS-6]" is not ours.

## Code review (2026-12-22, round 1)

Files reviewed: all files in the feature change set (backend analysis/parser/controller/digest/types, frontend aim components, insights/match pages, tests, CLAUDE.md, README.md)
Findings: 0 high, 2 medium, 5 low
- [medium] best practice: counter-strafing counts position-jump speeds (`backend/src/analysis/aim.ts:253`)
- [medium] duplicate: "has current aim data" check repeated in three places (`aim.ts:470`, `demos.controller.ts:95`, `digest.ts:41`)
- [low] duplicate: `CLASS_ORDER` and `prettyMap` copied in insights and aim-tab (`insights.component.ts:11`, `aim-tab.component.ts:7`)
- [low] readability: `placeCls` repeats `cls` (`aim.ts:361,382`)
- [low] best practice: kill without a matched first hurt records 0 ms TTK (`aim.ts:397`)
- [low] readability: tooltips say "your" when viewing another player (`aim-format.ts:3-6`)
- [low] best practice: `aim.ts` uses double quotes, `.prettierrc` says single (`aim.ts`)
Verdict: fixes needed (medium items), otherwise clear to commit

## Review fixes (round 1) — DONE
Date: 2026-12-22
Fixed (all 7 findings, approved by the user beyond the plan):
1. [medium] Counter-strafing skips shots faster than `MAX_PLAUSIBLE_SPEED_FACTOR` (1.5) x the weapon's `MAX_SPEED`; constant sits next to `STRAFE_FRACTION`. Test `TS-115b`.
2. [medium] New exported `hasAimData(m)` in `aim.ts`, used by `matchAim`, `demos.controller.ts` and `digest.ts`. Digest behaviour change: it now also requires `version === MATCH_DATA_VERSION`, not just `Array.isArray(m.shots)`. TS-131 (no `shots` means no aim line) still holds; the digest tests' fixtures use the current version, so they are unchanged.
3. [low] `CLASS_ORDER` and a new `classRows()` helper moved to `frontend/src/app/aim-format.ts`; insights and aim-tab use it. (`prettyMap` exists only in insights, so nothing to share.)
4. [low] `placeCls` removed; placement reuses `cls`.
5. [low] TTK sample only added when the kill has a matched `firstHurt` (no more 0 ms). Test `TS-116b`.
6. [low] Tooltips reworded to "the player's" / "the first hit". This deviates from the spec's verbatim tooltip text by user approval. No e2e asserted the tooltip text.
7. [low] Prettier run on `aim.ts` (single quotes, 100 cols).
Files touched: backend/src/analysis/aim.ts, backend/src/coach/digest.ts, backend/src/demos/demos.controller.ts, backend/test/aim.test.ts, frontend/src/app/aim-format.ts, frontend/src/app/components/aim-tab/aim-tab.component.ts, frontend/src/app/pages/insights/insights.component.ts, docs/aim-mechanics-stats/dev-log.md.
Verification:
- `cd backend && npm run build` -> pass
- `cd backend && npm test` -> 320 pass, 1 fail (known flaky "database: concurrent startup migrates once [TS-6]", not ours)
- `cd frontend && npm run build` -> pass; `npm run e2e:typecheck` -> pass; `npm run e2e` -> 75 passed
Suggested commit: "fix: aim review round 1 (speed outliers, shared hasAimData, TTK, neutral tooltips)"

## Code review (2026-12-22, round 2)

Files reviewed: backend/src/analysis/aim.ts, backend/src/coach/digest.ts, backend/src/demos/demos.controller.ts, backend/test/aim.test.ts, frontend/src/app/aim-format.ts, aim-tab.component.ts, insights.component.ts
Findings: 0 high, 0 medium, 1 low
- [low] best practice: `backend/test/aim.test.ts` uses double quotes (`.prettierrc` says single); not formatted like `aim.ts`
All 7 round-1 findings confirmed fixed. `hasAimData` (version check) is consistent with the controller's re-analysing logic and with TS-131.
Verdict: clear to commit
