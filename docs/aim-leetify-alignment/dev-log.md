# Dev log: aim-leetify-alignment

Plan answers (not yet in plan.md):
- PQ-1 = a: if both headshot formulas land in 5-24 %, head / shots (S) ships.
- PQ-2 = a: the verifier runs the live re-parse and walkthrough on the real DATABASE_URL after the user's explicit OK.
- PQ-3 = a: the user sends the Leetify page for a match already in `data/demos/` (P-1 still pending).

## T-1: Spike part 1: probes and v3 baseline — DONE
Date: 2026-12-22
Changed: `docs/aim-leetify-alignment/spike/spike.ts` (new), `docs/aim-leetify-alignment/spike/measure.ts` (new), `docs/aim-leetify-alignment/dev-log.md` (new), `docs/aim-leetify-alignment/plan.md` (T-1 tick only)
Tests added: none (TS-150 partial: probe results below)
`--me` = 76561198409905781 (LoremIpsum, read from the `settings` row, SELECT only).

Verification:
- `spike.ts` on the three demos with `--me` -> pass (output below)
- `measure.ts b613b969282fd665.dem --runs 3` -> pass (runs 2882, 2900, 3174 ms)
- `git status --porcelain backend frontend data` -> no change caused by this task (only the earlier-feature changes that were already there)

### Hitgroup (FR-5)
Field name on `player_hurt`: `hitgroup` (string). Values (warmup excluded):

| demo | chest | stomach | generic | head | right_arm | left_arm | right_leg | left_leg | neck |
|---|---|---|---|---|---|---|---|---|---|
| inferno 1bdc | 279 | 103 | 157 | 96 | 55 | 18 | 15 | 9 | 1 |
| anubis b613 | 311 | 151 | 119 | 96 | 60 | 19 | 32 | 22 | 2 |
| dust2 2d12 | 209 | 102 | 85 | 84 | 33 | 22 | 22 | 24 | 3 |

`head` is present on every demo. `generic` is grenade and similar damage. Neck is a separate value.

### Velocity (ADR-4): verdict A (use `velocity_X`/`velocity_Y`)
`velocity_X/Y` come back from `parseTicks` at shot ticks (all shots sampled, all but 2-3 per demo have a value).

| demo | median u/s: velocity / d2 / d4 / d8 | median abs(vel - d2) | vel < 10 where d8 < 5 | vel < 10 where d2 < 5 |
|---|---|---|---|---|
| inferno | 22.8 / 16.0 / 16.6 / 18.2 | 2.0 | 1394/1454 (95.9 %) | 94.4 % |
| anubis | 34.6 / 25.0 / 26.7 / 29.6 | 2.4 | 1093/1125 (97.2 %) | 95.5 % |
| dust2 | 30.9 / 25.5 / 25.5 / 25.5 | 2.3 | 783/817 (95.8 %) | 93.1 % |

Rule: A if a standing-still shot reads under 10 u/s and the median agrees with the 2-tick delta within about 10 u/s. Both hold (95 % or more still shots under 10, median difference 2.0-2.4). So **speed = velocity**, and the shot code needs no `tick - SPEED_DT` ticks. (The velocity median is a bit above the deltas, which fits an engine velocity vs. a smoothed position change.)

### Unlinked hurts (P -> enemy firearm hurt with no linked shot)
| demo | match | me |
|---|---|---|
| inferno | 0/573 (0.0 %) | 0/38 |
| anubis | 0/690 (0.0 %) | 0/71 |
| dust2 | 0/498 (0.0 %) | 0/47 |

Linking is complete on all three demos, so low accuracy is not caused by missing links.

### Sighting span counts (VIS_STEP 2, merge gap)
| demo | 0.25 s | 0.5 s | 3 s |
|---|---|---|---|
| inferno | 379 (me 29) | 379 (me 29) | 319 (me 25) |
| anubis | 387 (me 45) | 387 (me 45) | 351 (me 41) |
| dust2 | 339 (me 37) | 339 (me 37) | 286 (me 29) |

0.25 s and 0.5 s give identical counts (flag gaps are either under 0.25 s or over 0.5 s). Compared with 3 s the count rises by 9-19 %.

### Memory (ADR-1, widened 9-prop visibility call)
The call returns all six pose columns (X, Y, Z, pitch, yaw, duck_amount) at 10 rows per grid tick (627,400 rows on anubis). Measured in one process after `parseDemo` of the same demo, so the numbers include the earlier parse:

| demo | RSS before | RSS after | process peak (maxRSS) |
|---|---|---|---|
| inferno | 624 MB | 680 MB | 1254 MB |
| anubis | 711 MB | 835 MB | 1310 MB |
| dust2 | 682 MB | 801 MB | 1363 MB |

The widened call adds about 56-124 MB. Peak stays under the 1.5 GB limit in the plan's risks (the peak also includes the earlier `parseDemo` and the previous demos in the same process, so it is an upper bound).

### v3 baseline on this machine (anubis, `measure.ts --runs 3`)
- median ms: 2900 (runs 2882, 2900, 3174)
- bytes: 965,994 (`MATCH_DATA_VERSION` 3)
- Note for T-3/T-7: v3 is already 92 % of the 1,048,576 byte budget. The FR-7 check is on the v4 minus v3 difference scaled to 30 rounds, per TS-173.
- v3 `matchAim(match, me).viewed.overall`: placement 2.3 deg (n 28), first hit 94 ms (n 35), ttk 109 ms (n 24), accuracy 25 % (71/289), counter-strafe 55 % (n 58).

Done when: (1) hitgroup field and counts, velocity verdict with numbers, unlinked shares, span counts at 0.25/0.5/3 s, RSS, v3 baseline ms and bytes recorded -> met; (2) no file under `backend/`, `frontend/` or `data/` changed by this task -> met.
Deviations: none. Minor: `spike.ts` also imports `shotPass` and `weaponClass` from `backend/src/analysis/aim.ts` (read-only) for the unlinked-hurt probe, and it calls the real `parseDemo` to get rounds, hurts and shots instead of re-parsing events. The plan's helper list did not name these. A stray output copy `e:/tmp_spike.txt` was created outside the repo by mistake (a `tee` path) and could not be removed by the sandbox. It is safe to delete.
Manual checks pending: none
Suggested commit: "docs(aim): spike probes and v3 baseline for Leetify alignment"

## T-2: Spike part 2: first-sight estimate, V-1..V-4 and the TTD rule — DONE (finding: V-1 is far below 90 %, see GATE input)
Date: 2026-12-22
Changed: `docs/aim-leetify-alignment/spike/spike.ts` (part 2 added: `inCone`, `part2`, `--no-probes`, env `EXTRA_YAW`), `docs/aim-leetify-alignment/spike/diag.ts` (new, scratch diagnosis of V-1 misses), `docs/aim-leetify-alignment/dev-log.md`, `docs/aim-leetify-alignment/plan.md` (T-2 tick only)
Tests added: none (TS-150 partial: results below)
`--me` = 76561198409905781.

Method (as in the plan): spans merged at SPOT_MERGE_SEC 0.25; late-flag anchor with FLAG_LATE_SEC 0.5 (the grid tick before P's earliest firearm hurt on E in the 0.5 s before the flag start); walk back on the VIS_STEP 2 grid while both alive, opposite teams, in cone, capped at LOOKBACK_SEC, never across a round boundary; eye 64 (46 if duck_amount > 0.5), body centre 40, yaw wrapped, CONE_PITCH_DEG 35. Eligible kill = P kills an opposite-side E, no wallbang/smoke, P has a firearm hurt on E; first hit = `engagements()` first hurt (3 s gap). Selection rule A = latest span with FS < first hit, flag start <= first hit, end + 3 s >= first hit, else the late span with `lateHit` = first hit. Rule B = rule A's span, then chain earlier spans of the pair with gap < 3 s and take the earliest FS. V-2 below is the median of fights under 1 s (the shipped stat); the "all-fights" median is also given. V-3 = flag start - FS, over selected spans. Placement = angle at FS between P's view and the first shot's view, with the v3 skip rules (non-firearm weapon at FS, blind at FS).

Eligible kills: inferno 140 (me 13), anubis 162 (me 24), dust2 137 (me 19).

### V-1 coverage (FS strictly before first hit)
Identical in every cell, because misses come from the radar flag, not the cone.
| demo | coverage | me |
|---|---|---|
| inferno | 77.9 % (109/140) | 76.9 % |
| anubis | 84.6 % (137/162) | 91.7 % |
| dust2 | 67.9 % (93/137) | 78.9 % |

Why the misses (`diag.ts`, spans at 0.25 s): inferno 29 of 31 are "no span for this P-E pair in the round at all" and 2 have only spans that ended over 3 s before the hit; anubis 22 + 3; dust2 41 + 2 + 1 (late flag by 1.4 s). Late flags within 0.5 s (14, 14, 14) are recovered. So the flag itself is missing for 16-30 % of kills, and the 0.5 s late rule does not close it.

### Grid (CONE_PITCH_DEG 35). V-2 A/B = median ms of fights < 1 s ("in" = 300-900); V-3 = median / p90 ms of (flag start - FS), "cap" = share of spans whose FS sits exactly at the lookback cap (non-late spans); placement = match median deg (me)
**inferno 1bdc**
| yaw/look | V-2 A | V-2 B | share >= 1 s A/B | V-3 med/p90, cap | placement |
|---|---|---|---|---|---|
| 30/0.5 | 656 in | 656 in | 17/22 % | 500/531, 89.6 % | 8.0 (7.4) |
| 30/1.0 | 766 in | 766 in | 83/84 % | 1000/1000, 75.0 % | 13.9 (9.2) |
| 45/0.5 | 672 in | 672 in | 18/24 % | 500/563, 93.8 % | 8.0 (7.4) |
| 45/1.0 | 703 in | 703 in | 93/93 % | 1000/1031, 85.4 % | 13.8 (9.2) |
| 53/0.5 | 672 in | 672 in | 18/24 % | 500/563, 94.8 % | 8.0 (7.4) |
| 53/1.0 | 703 in | 703 in | 94/94 % | 1000/1031, 86.5 % | 14.9 (9.2) |

**anubis b613**
| yaw/look | V-2 A | V-2 B | share >= 1 s A/B | V-3 med/p90, cap | placement |
|---|---|---|---|---|---|
| 30/0.5 | 703 in | 703 in | 15/17 % | 500/500, 91.1 % | 8.9 (11.7) |
| 30/1.0 | 750 in | 750 in | 86/86 % | 1000/1000, 75.8 % | 16.2 (18.3) |
| 45/0.5 | 719 in | 719 in | 17/18 % | 500/531, 98.4 % | 8.9 (11.7) |
| 45/1.0 | 813 in | 813 in | 96/96 % | 1000/1000, 89.5 % | 16.2 (18.3) |
| 53/0.5 | 719 in | 719 in | 17/18 % | 500/531, 99.2 % | 8.9 (11.7) |
| 53/1.0 | 813 in | 813 in | 98/98 % | 1000/1031, 93.5 % | 16.2 (18.3) |

**dust2 2d12**
| yaw/look | V-2 A | V-2 B | share >= 1 s A/B | V-3 med/p90, cap | placement |
|---|---|---|---|---|---|
| 30/0.5 | 609 in | 625 in | 19/28 % | 500/563, 79.7 % | 11.1 (8.5) |
| 30/1.0 | 531 in | 547 in | 82/83 % | 1000/1063, 69.6 % | 20.0 (15.4) |
| 45/0.5 | 641 in | 641 in | 19/28 % | 500/594, 89.9 % | 11.2 (8.5) |
| 45/1.0 | 781 in | 797 in | 90/91 % | 1000/1063, 84.8 % | 21.4 (8.5) |
| 53/0.5 | 641 in | 641 in | 19/28 % | 500/594, 92.4 % | 11.2 (8.5) |
| 53/1.0 | 828 in | 844 in | 90/91 % | 1000/1063, 84.8 % | 21.4 (8.5) |

Extra cells, outside the plan's grid (run with `EXTRA_YAW=10,20`): 10/0.5 gives V-2 A 547/641/563, V-3 median 500, cap share 53/61/56 %; 10/1.0 gives V-3 median 688/656/594 ms, cap share 38/32/30 %, but 47-50 % of fights over 1 s; 20/0.5 gives V-2 A 641/672/609, cap 84/81/73 %.
(me V-2 A/B at 45/0.5: inferno 719/766, anubis 672/672, dust2 609/625; n is 8-22 per demo.)

### What the grid says
1. **Coverage fails V-1 on every demo** (77.9 / 84.6 / 67.9 %). No cell reaches 90 %, and only anubis reaches 85 %. Cone and lookback do not change it.
2. **The cone does not discriminate.** At every plan cell the walk-back runs to the lookback cap (V-3 median = the cap, 75-99 % of spans at the cap). The cone has no occlusion check, so an enemy behind a wall in front of the player counts as "in the cone". With LOOKBACK 1.0, 83-98 % of fights come out >= 1 s and are dropped, which leaves n of 3-19 per demo (so V-2 "in range" there is meaningless). Tight cones (10 deg) stop reaching the cap, at the cost of a lower TTD and still 47-50 % of fights over 1 s at 1.0 s.
3. **Rule A vs B:** A is in 300-900 ms on every demo at 45/0.5 (672 / 719 / 641 ms) and at 30/0.5, so per DQ-1 **rule A ships**. B differs by 0-16 ms only.
4. **Placement** rises from v3's 2.3-3.5 deg to 8-11 deg at 0.5 s and 14-21 deg at 1.0 s, so it follows the lookback cap, not the evidence. Leetify's reference is 5.5-12.2 deg.

### Parameter choice (plan step 4)
- Default 45/1.0 fails: V-3 median 1000 ms (out of 0-500), p90 over the lookback, 90-96 % of fights dropped.
- No cell meets V-1 >= 90 % or the 85 % fallback on every demo, and no cell has p90 < LOOKBACK (the 0.5 s cells have p90 500-594 ms against a cap of 500 ms). Applying the rule as written (highest minimum coverage, tie -> shorter lookback): coverage ties in all cells at 67.9 %, so the shorter lookback wins. Within it, 45 deg is the middle of the grid.
- **Provisional parameters (for T-3, if the gate does not stop the work): `CONE_YAW_DEG=45`, `CONE_PITCH_DEG=35`, `LOOKBACK_SEC=0.5`, `FLAG_LATE_SEC=0.5`, `SPOT_MERGE_SEC=0.25`.** Reason: it is the shortest lookback, it has V-2 in range on all demos under both rules, and V-3 median 500 ms sits on the 0-500 boundary. It does not meet p90 < LOOKBACK.
- **TTD rule: A** (A is in 300-900 ms on every demo at the chosen cell, so no switch to B).

### Done when
1. 6-cell V-1/V-2(A,B)/V-3/placement table for each demo -> met.
2. Chosen CONE_YAW_DEG, CONE_PITCH_DEG, LOOKBACK_SEC and the TTD rule with reasons -> met (provisional, see above).

Verification:
- `cd backend && NODE_PATH=node_modules node -r ts-node/register/transpile-only ../docs/aim-leetify-alignment/spike/spike.ts <3 demos> --me 76561198409905781 --no-probes` -> pass (output above; the full-probe run from T-1 still works, `--no-probes` only skips part 1)
- `git status --porcelain backend frontend data` -> no change from this task

Deviations: none to code. Minor: added `--no-probes`, env `EXTRA_YAW` and a scratch `spike/diag.ts` (both only under `docs/.../spike/`). Placement uses the weapon at FS fetched with an extra `parseTicks(['active_weapon_name'])` per cell, and the blind check uses `m.blinds`. `python` is not installed on this machine, so spike edits were made with the editor.
**Attention for T-3 and the gate:** T-3 will most probably give `GATE: fail` (V-1 < 85 % on inferno and dust2, and 84.6 % on anubis). The cause is the missing radar flag (16-30 % of kills have no span for the pair), which parameters cannot fix. Possible remedies for the user, none in the plan: (a) accept the flag-only coverage and compute TTD/placement only on covered kills (coverage ~68-85 %), (b) use the first hit as a fallback anchor for kills with no flag (needs the cone with an occlusion/visibility test, or it returns the lookback cap), (c) drop the 90 % bar. Recommendation: let T-3 run and write the GATE line, then take the decision to the user.
Manual checks pending: none
Suggested commit: "docs(aim): spike first-sight grid and TTD rule for Leetify alignment"

## T-3: Spike part 3: V-5..V-7, headshot formula, GATE — DONE (GATE: fail)
Date: 2026-12-22
Changed: `docs/aim-leetify-alignment/spike/spike.ts` (part 3 added: `part3`, `--part3-only`, `--no-grid`; `part2` now returns its context), `docs/aim-leetify-alignment/spike/t3-output.txt` (new, raw output, per-player lines), `docs/aim-leetify-alignment/dev-log.md`, `docs/aim-leetify-alignment/plan.md` (T-3 tick and Status line only)
Tests added: none (TS-150: the results below)
Parameters used: the T-2 provisional ones (CONE_YAW_DEG=45, CONE_PITCH_DEG=35, LOOKBACK_SEC=0.5, FLAG_LATE_SEC=0.5, SPOT_MERGE_SEC=0.25), TTD rule A, speed = `velocity_X/Y`, `--me` = 76561198409905781.

Method notes: FS comes from T-2's `fsOf` for every span of the player (not only the picked ones). In sight = shot tick in `[FS, span end + 1 s]` of any of the player's spans, windows merged per round. Accuracy and all-shots use all firearm classes (AWP included). Spray = same rifle weapon, same round, each shot <= 200 ms after the previous, run >= 3, in sight. Head: a shot is a head shot if one of its linked hurts has `hitgroup === 'head'` (hitgroup joined to `m.hurts` on tick/attacker/victim/dmg; the 93/94/80 head-hit shots are in line with the 96/96/84 head hurts counted in T-1). Counter-strafing: rifle, in sight, `duck_amount <= 0.5`, `velocity` speed, <= 0.34 x MAX_SPEED strafed, > 1.5 x MAX_SPEED dropped. Placement and TTD are the T-2 rule-A samples of that player (TTD cut at 1 s, same skip rules as T-2). The raw output with every player is in `spike/t3-output.txt`.

### V-5 / V-6 for the match (pooled over 10 players) and for me, against the Leetify reference ranges (design §Spike plan)
Reference: TTD 500-680 ms, placement 5.52-12.17 deg, accuracy (spotted) 21-46 %, spray 17-53 %, head 5-24 %, strafe 65-90 %, all-shots 14-30 %. "in"/"OUT" = inside the range or not. Reference only, except for the head formula.

| demo | | TTD ms | placement deg | accuracy % | spray % | head S % (head/shots) | head H % (head/hits) | strafe % | all-shots % | shots kept |
|---|---|---|---|---|---|---|---|---|---|---|
| inferno | match | 672 in (n88) | 8.0 in (n108) | 25.9 in (450/1739) | 28.3 in (300/1061) | 3.5 OUT (61/1724) | 16.8 in (93/555) | 65.4 in (285/436) | 14.5 in | 44.8 % |
| inferno | me | 719 OUT (n8) | 7.4 in (n10) | 21.1 in (28/133) | 23.9 in (26/109) | 5.3 in (7/133) | 23.7 in (9/38) | 73.9 in (34/46) | 14.5 in | 50.8 % |
| anubis | match | 719 OUT (n113) | 8.9 in (n136) | 25.5 in (587/2299) | 26.1 in (343/1314) | 3.2 OUT (74/2295) | 13.9 in (94/675) | 60.9 OUT (316/519) | 20.3 in | 68.6 % |
| anubis | me | 672 in (n22) | 11.7 in (n22) | 29.5 in (67/227) | 29.4 in (58/197) | 7.0 in (16/227) | 23.9 in (17/71) | 71.1 in (59/83) | 24.6 in | 78.5 % |
| dust2 | match | 641 in (n75) | 11.2 in (n93) | 20.5 OUT (359/1752) | 21.6 in (205/950) | 3.1 OUT (53/1721) | 17.4 in (80/459) | 61.1 OUT (324/530) | 15.3 in | 54.4 % |
| dust2 | me | 609 in (n11) | 8.5 in (n15) | 18.6 OUT (30/161) | 20.0 in (26/130) | 6.8 in (11/161) | 28.3 OUT (13/46) | 63.6 OUT (35/55) | 15.4 in | 53.8 % |

Per-player spread (10 players per demo, number inside the reference range, min..max):
| demo | TTD | placement | accuracy | spray | head S | head H | strafe | all-shots |
|---|---|---|---|---|---|---|---|---|
| inferno | 5/10 [531..781] | 7/10 [5.3..26.9] | 8/10 [18.7..33.7] | 10/10 [20.4..37.1] | 2/10 [0.7..8.2] | 8/10 [7.1..29.2] | 5/10 [50.0..80.8] | 6/10 [8.1..28.9] |
| anubis | 4/10 [609..766] | 7/10 [5.1..24.3] | 8/10 [17.3..31.7] | 10/10 [17.6..34.5] | 1/10 [0.9..7.0] | 10/10 [5.3..23.9] | 3/10 [43.2..74.5] | 9/10 [14.4..30.0] |
| dust2 | 5/10 [531..797] | 5/10 [3.8..32.0] | 4/10 [18.0..25.9] | 9/10 [14.8..44.4] | 2/10 [0.5..6.8] | 7/10 [8.7..33.3] | 2/10 [0.0..78.1] | 9/10 [9.7..23.0] |
(One dust2 player has only 2 counted rifle shots, strafe 0 %; the per-player samples are small, TTD n 5-15, placement n 5-19.)

Reading: the in-sight filter lifts accuracy from the all-shots 14-20 % to 20-26 % pooled (pooled 25.9 / 25.5 / 20.5 %, the dust2 value is just under Leetify's 21 % floor). Placement lands at 8.0 / 8.9 / 11.2 deg, inside 5.52-12.17 on all three, but T-2 showed this follows the 0.5 s lookback cap and not evidence. Counter-strafing is 61-65 % pooled, below 65-90 on two demos. The numbers only cover kills and shots that have a flag span (V-1 below): "shots kept" is 45-69 % because the in-sight windows are built only from flagged spans.

### Headshot formula (step 4)
| demo | S head / shots (match) | H head / hits (match) | H on in-sight hits only |
|---|---|---|---|
| inferno | 3.5 % OUT | 16.8 % in | 13.8 % |
| anubis | 3.2 % OUT | 13.9 % in | 12.6 % |
| dust2 | 3.1 % OUT | 17.4 % in | 15.4 % |

S is out of 5-24 % on every demo, H is in on every demo. **Head formula = H** (head hits / hits, AWP excluded, neck not head). PQ-1 does not apply (it only covers "both in range"). The plan is written for S, so the "Headshot formula switch" table in plan.md (S -> H column) applies to T-8/T-9/T-10/T-11/T-12 if work resumes. The design's guess that Leetify divides by shots is not borne out by our data: with 24 % of hits being headshots, per-shot is 3 %, which is under Leetify's lowest value. (Caveat: Leetify may count shots differently, e.g. all shots; here S over all shots is lower still.)
Hitgroup field: `hitgroup`, head value `head` (T-1).

### V-7 cost
| demo | v3 bytes (24/24/22 rds) | spans 0.25 s | shots | hurts | extra bytes | scaled to 30 rds | budget | vis call 3 -> 9 props | detail call (velocity, duck) vs v3 | extra time |
|---|---|---|---|---|---|---|---|---|---|---|
| inferno | 992,051 | 379 | 3883 | 733 | 160,075 | +0.19 MB | 1 MB, within | 1462 -> 1760 ms (+299) | 431 vs 433 ms | about +0.7 s |
| anubis | 965,994 | 387 | 3352 | 812 | 155,530 | +0.19 MB | within | 1325 -> 1550 ms (+225) | 321 vs 379 ms | about +0.5 s |
| dust2 | 889,931 | 339 | 3222 | 584 | 137,980 | +0.18 MB | within | 961 -> 1175 ms (+214) | 306 vs 349 ms | about +0.5 s |
Extra bytes use the plan's formula (spans x 230 + shots x 15 + hurts x 20, the existing `sightings` array is not subtracted, so this is an upper bound). Extra time is the visibility-call difference plus the new detail call; the in-memory FS walk (a few hundred ms of JS at most) is not in it and T-7 measures the real figure. Both are far under 1 MB and 30 s. 0.5 s merge gives the same span count (T-1), so no repeat is needed. Memory: T-1, +56-124 MB, peak under 1.4 GB.
**V-7 passes.**

### V-8
pending (P-1).

### GATE
`GATE: fail — V-1 inferno 77.9%, anubis 84.6%, dust2 67.9%; V-2 (rule A) 672/719/641 ms; V-7 +0.19 MB (30 rds), +0.7 s; params CONE_YAW_DEG=45 CONE_PITCH_DEG=35 LOOKBACK_SEC=0.5 FLAG_LATE_SEC=0.5 SPOT_MERGE_SEC=0.25; speed=velocity; hitgroup field=hitgroup head=head; head formula=H`

Why fail: V-1 is under 85 % on all three demos (inferno 77.9 %, anubis 84.6 %, dust2 67.9 %). Everything else passes (V-2 in 300-900 ms on every demo, V-7 within FR-7, hitgroup field present, head formula H in range). T-4 and later do not start; plan.md Status is set to `Needs answers`.

### Why V-1 is low, and what the user can decide (none of these is in the plan or design)
Cause (T-2 `diag.ts`): 16-30 % of eligible kills have no radar-flag span for the killer and victim pair in that round at all. The `approximate_spotted_by` flag is sparse (it is the engine's "spotted" bit, not line of sight), and the cone walk-back cannot fix a missing anchor. Parameters (cone, lookback) do not change coverage.

Options:
1. **Accept flag-only coverage and compute TTD and placement only on covered kills** (what the numbers above are). Keep the "approximate" label and show the sample count. Coverage 68-85 %, so TTD/placement come from the 70-85 % of duels where Leetify-like spotting exists; the uncovered duels (often fast peeks or no flag) are probably biased toward quick fights, so the median TTD will read a bit high. Cost: lowest. Needs the bar lowered to what we measure (about 65 %) in the spec (FR-1/A-15, D-2), so the user must approve it. Risk: dust2 at 67.9 % is thin, and accuracy and counter-strafing are built from the same flagged spans ("shots kept" 45-69 %), so they are biased toward flagged fights.
2. **First-hit fallback anchor** for kills with no flag: use the first-hit tick as the anchor and walk back with the cone. Without an occlusion check, T-2 showed the walk runs to the lookback cap (75-99 % of spans at the cap), so TTD would just equal the cap (about 500 ms) for those kills and placement would measure the cap, not the evidence. Only useful with option 4. Cost: low code, but it manufactures numbers; not recommended alone.
3. **Lower the bar** to 65-70 % without any other change: same as option 1 but without extra work. The user may prefer to approve the spec change explicitly. Dust2 (67.9 %) would just pass at 65 %.
4. **Add a visibility (occlusion) test**: ray cast against map geometry (needs map mesh or nav data, no such data is loaded now, a new dependency and per-map files), or use the demo's `is_spotted`/`spotted_by_mask` style props if the parser has them, or sample more flags (VIS_STEP 1 does not help since flags are missing, not sampled out). This is the only route to Leetify-like coverage at 90 %, but it is the biggest change (design ADR-2/ADR-1, size, re-design), so it needs `feature-architect` again.
5. **Narrow the cone to about 10 deg** (EXTRA_YAW run in T-2): stops the walk reaching the cap (cap share 30-60 %), but 47-50 % of fights then exceed 1 s and are dropped, and coverage is unchanged. A partial mitigation of the cone problem, not of V-1.

Recommendation: option 1 combined with option 3 (accept flag-only coverage at about 65 % and say so on the screen via sample counts), and keep option 4 as a later feature. If the user wants Leetify-grade coverage, the next step is a design change (option 4). In either case the head formula must switch to H (see above).

Done when: (1) V-5, V-6 (both head ratios), V-7 and the reference-range marks for each demo -> met; (2) GATE line present, V-8 pending -> met; (3) on fail the plan Status is `Needs answers` and no product file is changed -> met.
Verification:
- `cd backend && NODE_PATH=node_modules node -r ts-node/register/transpile-only ../docs/aim-leetify-alignment/spike/spike.ts <3 demos> --me 76561198409905781 --no-probes --part3-only` -> pass (output in `spike/t3-output.txt`; a full run without `--part3-only` also still runs parts 1 and 2)
- `git status --porcelain backend frontend data`: only the earlier-feature modifications that were already there, none from this task.
Deviations: none. Minor: added the flags `--part3-only` and `--no-grid` and made `part2` return its context; ran with `--max-old-space-size=6000`. The extra time in V-7 does not include the in-memory FS walk (measured later, T-7).
Manual checks pending: none
Suggested commit: "docs(aim): spike V-5..V-7, head formula and GATE (fail) for Leetify alignment"

## T-14: Spike: fetch and verify the geometry, V-0 probes — DONE (anubis only, user-approved reduced scope)
Date: 2026-12-23
Changed: `docs/aim-leetify-alignment/spike/fetch-geometry.ts` (new), `docs/aim-leetify-alignment/spike/los-spike.ts` (new, V-0 part), `plan.md` (T-14 checkbox), `dev-log.md`. Nothing under `backend/`, `frontend/` or `data/`.
Tests added: none (TS-180 partial is the V-0 output below)

### V-0 geometry download (release 2000955)
- Download dir `%LOCALAPPDATA%\cs2-coach-spike\download\2000955\`, meshes in `%LOCALAPPDATA%\cs2-coach-spike\maps\2000955\` (both outside the repo).
- Release assets: callouts.json, geometry.zip, images.zip, manifest.json, map_data.json, movement.zip, navs.zip.
- geometry.zip: 47,446,596 B, SHA-256 `d24bb0ec592bf188eaedbe8d6d370f034a0bf489b4648e3d4f597c5263659db1`, **matches** `manifest.artifacts['geometry.zip'].sha256` (and bytes).
- Manifest fields: `client_version` 2000955, `buildid` 27459479, `patch_version` 1.42.0.2. Manifest top-level keys: artifacts, buildid, client_version, generated_at, maps, patch_version, release_key, server_version, source_revision, version_date, version_time. The hash is NOT a top-level `sha256` field as the plan/design say; it is under `artifacts['geometry.zip']`. Design/T-20 (`maps:setup`) must read it from there.
- Zip entries: 22 `.mesh`, no skipped entries. All pass AWMH v1 header and size checks; total 121,852,024 B, largest rush_001 20,280,832 B (limit 100 MB / 1 GB OK).
- Extracted (bytes): ar_baggage 1411672, ar_pool_day 1259884, ar_shoots 4777492, ar_shoots_night 4771876, cs_italy 5403052, cs_office 1043704, de_ancient 7801756, de_ancient_night 7817812, de_anubis 6853012, de_cache 6689716, de_cbble 8996560, de_debris 4167520, de_dust2 4344292, de_eldorado 7116556, de_inferno 10005244, de_mirage 1412416, de_nuke 1626880, de_overpass 4354420, de_poseidon 2700232, de_train 7731580, de_vertigo 1285516, rush_001 20280832.

### V-0 meshes (prototype readMesh + median-split flat BVH, leaf 4)
| map | bytes | triangles | BVH nodes | load ms | build ms | RSS delta MB |
|---|---|---|---|---|---|---|
| de_inferno | 10,005,244 | 547,971 | 387,407 | 9 | 200 | 45.1 |
| de_anubis | 6,853,012 | 378,619 | 263,391 | 8 | 131 | 2.3 |
| de_dust2 | 4,344,292 | 239,917 | 159,519 | 7 | 82 | -11.3 (noise, GC; inferno ran first and its 45 MB is the realistic order) |
All three meshes present, all load and build fast. (BVH built per demo-map would be well under 0.5 s.)

### V-0 smoke events, anubis (b613b969282fd665)
- `smokegrenade_detonate` and `smokegrenade_expired` fields: entityid, event_name, is_warmup_period, tick, user_name, user_steamid, x, y, z. x/y/z and `entityid` are present on every detonation.
- Counts (warmup excluded): 122 detonations, 118 expiries. Detonations with an expiry of the same entityid: 119/122 = 97.5 %. (119 > 118 because entity ids are recycled, so a plain id match can pair a detonation with a later grenade's expiry. T-15 should pair by id and then the first expiry tick after the detonation tick, one-to-one.) The ~2.5 % unmatched should use a fallback duration (about 18 s).
- inferno and dust2 demos: not available (user-approved: only the anubis demo exists on this machine).

### V-0 parseHeader (anubis)
Fields: addons, allow_clientside_entities, allow_clientside_particles, client_name, demo_file_stamp, demo_version_guid, demo_version_name, fullpackets_version, game_directory, map_name, patch_version, server_name. **No build id field**, but `game_directory` = `/opt/srcds/cs2/csgo_v2000954/csgo` carries the server build `2000954`, and `patch_version` = 14202. The mesh release `client_version` is 2000955, so the demo's server build (2000954) is one below the mesh release (2000955): same patch family (manifest patch_version 1.42.0.2 vs header 14202), no mismatch evident.

### V-0 CS2 install (steam.inf, vpk sizes)
not available: no CS2 install on this machine (`D:\SteamLibrary` missing). The `ClientVersion` comparison with the mesh release is replaced by the demo-header comparison above.

Verification:
- `fetch-geometry.ts --release 2000955 ...` -> pass (first run failed: GitHub API needs `Accept: application/vnd.github+json`, and the hash is under `manifest.artifacts`; both fixed in the script, the partly filled download dir was deleted and the run repeated in an empty dir).
- `los-spike.ts <anubis demo> --me 76561198409905781 --maps ... --cs2 <D: path> --v0-only` (with `--expose-gc`) -> pass; inferno and dust2 demo paths were not passed (absent). Run via bash with `NODE_PATH=node_modules`, equivalent to the PowerShell form.
- `git status --porcelain` -> clean before the doc/spike edits; after, only `docs/aim-leetify-alignment/` changes (spike scripts, dev-log, plan). No `.mesh`/`.zip` in the repo, nothing under backend/frontend/data.
Done when: (1) SHA-256 match, zip bytes, extracted list, per-map numbers -> met for all three maps; (2) smoke fields/counts/match share -> met for anubis only, parseHeader finding -> met, ClientVersion comparison -> not available (no CS2 install), replaced by header `game_directory` build; (3) nothing written outside docs/ or to data/ -> met.
Deviations: user-approved: anubis demo only, no CS2 install, so inferno/dust2 smoke probes and steam.inf/vpk probes not run; final M0 GATE will be partial (one map). Minor: manifest hash read from `artifacts['geometry.zip'].sha256`; `--expose-gc` added to the run for RSS deltas.
Manual checks pending: none
Suggested commit: "docs(aim): spike fetch-geometry and V-0 probes (anubis only)"

## T-15: Spike: LOS loop, V-1..V-5 and V-7 sensitivity — DONE (anubis only, user-approved reduced scope; V-4 misses its bar with smoke on)
Date: 2026-12-23
Changed: `docs/aim-leetify-alignment/spike/los-spike.ts` (T-15 part added), `docs/aim-leetify-alignment/spike/los-output.txt` (new, raw output), `plan.md` (T-15 checkbox), `dev-log.md`. Nothing under `backend/`, `frontend/` or `data/`.
Tests added: none (TS-180 partial: the tables below)

Method: v3 `parseDemo` read-only for rounds, kills, hurts, blinds and `engagements()`; one `parseTicks` pose call on the `visTicks(rounds, 2)` grid (structOfArrays; X, Y, Z, pitch, yaw, duck_amount, is_alive, team_num, approximate_spotted_by; 62,740 grid ticks, 627,400 rows, 2.4 s). Prototype `segmentBlocked` on the T-14 BVH (any hit, two-sided Moller-Trumbore, 1 unit margin). Eye 64/46, six target points tested head, chest, gun, pelvis, feet; pitch half-angle 37 in every cell; head-to-head BVH result shared per pair per tick; spans merged per ordered pair per round. Smoke: 122 clouds, 118 paired by entityid (first expiry after the detonation, one-to-one), 0 by position, 4 with the 22 s fallback; sphere r 144, centre z+40. Eligible kill = T-1 (non-wallbang, non-smoke kill by P on an opposite-side E with a firearm hurt by P); anubis has 162 eligible kills and 3 wallbang kills. Rule A and rule B, skip rules (non-firearm weapon at FS, blind at FS) apply to V-2 and V-3, not to V-1. V-3 = angle between P's view at FS and the first shot's view. V-4 = LOS killer to victim on the kill's grid tick or the 2 grid ticks before it (ticks g, g-2, g-4, g = kill tick floored to the grid). V-5 = radar-flag spans (`approximate_spotted_by`, merged at 0.25 s, 387 spans) that overlap a LOS span of the same pair; lag = flag start minus the start of the earliest overlapping LOS span.

### V-1..V-5 and V-7 cells, anubis (merge 0.25, feet 12, smoke on)
| cell | V-1 | V-2 A / B (ms) | V-2 n A/B, share >= 1 s A/B | V-3 (deg) | V-4 | V-5 | lag med / p90 (ms) |
|---|---|---|---|---|---|---|---|
| FOV 45, body | 93.8 % ok | 477 / 477 | 114/96, 22 % / 32 % | 6.1 | 92.0 % FAIL | 94.8 % | 313 / 2656 |
| FOV 45, body+gun | 93.8 % ok | 484 / 484 | 112/94, 23 % / 34 % | 6.5 | 92.6 % FAIL | 95.1 % | 328 / 2656 |
| FOV 53, body | 93.8 % ok | 484 / 484 | 114/96, 22 % / 32 % | 6.3 | 92.0 % FAIL | 94.8 % | 313 / 2719 |
| **FOV 53, body+gun (default)** | 93.8 % ok | 484 / 484 | 112/94, 24 % / 33 % | 6.6 | 92.6 % FAIL | 95.1 % | 344 / 2719 |
Per player (`--me 76561198409905781`, default cell): V-1 95.8 %, V-2 A 586 ms / B 594 ms. Wallbang kills with no LOS: 0 % of 3 (expected high; n is only 3, so it says little).
Reported, not gated (default cell): `LOS_MERGE_SEC` 0.5: V-1 93.8, V-2 484/484 (n 108/94), V-3 6.9, V-4 92.6, V-5 95.1 (merging more only moves V-3 by +0.3 deg). Feet at 4 instead of 12: V-1 93.8, V-2 484/484, V-3 6.6, V-4 92.6, V-5 95.1 (no effect on any bar).
V-5: the lag is 313-344 ms at the median (inside Leetify's 0-500 ms), but p90 is 2.7 s, because some flag spans start long after the LOS FS.
LOS loop time, single thread, smoke on: 6.4 s (45 body) to 10.6 s (53 body+gun); 3.0 M to 3.5 M segment tests for the default cell (spike prototype, not the product code; T-16 measures V-9).

### Why V-4 misses 95 % (diagnostic, `--diag-v4`, 12 kills of 162 have no LOS)
- 8 kills (two of them with the victim already dead on the kill's own grid tick): every target point is blocked by smoke at every live tick checked. The demo did not mark these as kills through smoke (they are still in the eligible set), so the r 144 sphere over-occludes: the CS2 cloud is thinner than a full sphere at its edge.
- 2 kills: every point blocked by geometry at 800-1100 units (round 6 and round 1); a dynamic object or a mesh error, not smoke.
- 2 kills (rounds 16 and 19): no pose rows at the grid ticks near the kill (the kill is at the edge of the sampled window).
Smoke radius sensitivity, default cell (separate runs, not in the table above; also at the end of `los-output.txt`):
| smoke | V-1 | V-2 A/B (ms) | V-3 (deg) | V-4 | V-5 |
|---|---|---|---|---|---|
| radius 144 (design) | 93.8 % | 484 / 484 | 6.6 | 92.6 % FAIL | 95.1 % |
| radius 100 | 96.9 % | 484 / 484 | 6.4 | 94.4 % FAIL | 97.7 % |
| off | 98.8 % | 484 / 492 | 6.3 | 97.5 % ok | 99.7 % |
So the geometry alone passes every bar; the full-radius smoke sphere is what pulls V-4 under 95 %.

### Choice (V-7), with reasons
No cell passes every bar (V-4 fails in all four, because of smoke, not because of FOV or points). V-1, V-3 and V-5 are identical or within 0.3 % across the cells, so the cells cannot be told apart on those bars. Tie rule: keep the default.
- `FOV_HALF_YAW_DEG` = 53 (and `FOV_HALF_PITCH_DEG` = 37): 45 gives a slightly lower V-4 (92.0 / 92.6) and V-2 no better.
- Target points = body+gun: V-4 92.6 vs 92.0 %, V-5 95.1 vs 94.8 %, V-1 equal.
- `LOS_MERGE_SEC` = 0.25: 0.5 changes nothing but V-3 (+0.3 deg) and loses 4 V-2 samples.
- Feet height = 12: 4 changes nothing.
- TTD rule = A: A is 484 ms (inside 450-750) and B is the same, so DQ-1 keeps A. A is only 34 ms above the lower bar (the screenshot range was 500-680), so this is the number to watch in T-16 and on the other maps.
- Smoke: left open for T-16 and the GATE. As specified (r 144) V-4 is 92.6 % and the gate would fail; a smaller radius or smoke off would pass V-4 on this demo. The decision (which radius, or whether to treat a missing V-4 as fail) needs T-16 numbers and, if it changes the design (ADR-7), the user.

Verification:
- `los-spike.ts b613b969282fd665.dem --me 76561198409905781 --maps <spike maps> --cs2 <D: path> --fov 45,53 --points body,body+gun --diag-v4` (with `--expose-gc`, run from `backend/` with `NODE_PATH=node_modules`, output in `spike/los-output.txt`) -> pass, about 56 s. The inferno and dust2 demo paths were not passed (not available).
- `git status --porcelain backend frontend data` -> nothing. No `.mesh` or `.zip` in the repo.
Done when: (1) V-1, V-2 (A and B, share >= 1 s), V-3, V-4 (plus wallbangs) and V-5 for the chosen cell, and the 4-cell V-7 table -> met for anubis only (inferno and dust2: not available); (2) FOV, target points, merge, feet and TTD rule named with reasons -> met (smoke left open).
Deviations: user-approved: anubis only; the GATE (T-16) will be partial. Minor: added the flags `--fov`, `--points`, `--no-v0`, `--diag-v4` and `--smoke-r` (a diagnostic only, default 144) to `los-spike.ts`; V-4 window defined as grid ticks g, g-2, g-4; pitch half-angle fixed at 37 for the FOV 45 cells.
Manual checks pending: none
Suggested commit: "docs(aim): spike LOS loop V-1..V-5 and V-7 on anubis"

## T-16: Spike: V-6, V-9, GATE line — DONE (anubis only, user-approved reduced scope; GATE: fail, PARTIAL one map)
Date: 2026-12-23
Changed: `docs/aim-leetify-alignment/spike/los-spike.ts` (T-16 part: `--t16`, `--lean`), `docs/aim-leetify-alignment/spike/los-output.txt` (T-16 output appended), `plan.md` (T-16 checkbox, Status `Needs answers`), `dev-log.md`. Nothing under `backend/`, `frontend/` or `data/`.
Tests added: none (TS-180 partial: the tables below)

Method: default cell (FOV 53, pitch 37, body+gun, merge 0.25, feet 12), smoke on and off. Sight window = `[LOS span start, span end + 1 s]` per player and round, merged. Counts follow the T-3 definitions (spray = 3+ same-weapon rifle shots, gaps <= 200 ms; head H = head hits / hits, AWP excluded, `hitgroup` joined from `player_hurt`; counter-strafing = rifle, not ducked, speed <= 0.34 x `MAX_SPEED`, > 1.5x dropped). Marks are reference only.

### V-6, anubis (b613b969282fd665)
| smoke | who | in-sight acc % | spray % | head H % | strafe % | all-shots % | shots kept % |
|---|---|---|---|---|---|---|---|
| on | match | 21.7 in (644/2974) | 21.1 in (388/1842) | 13.9 in (94/675) | 65.2 in (489/750) | 20.3 in (682/3352) | 88.7 |
| on | me | 25.9 in (71/274) | 26.5 in (62/234) | 23.9 in (17/71) | 70.0 in (70/100) | 24.6 in (71/289) | 94.8 |
| off | match | 21.6 in (678/3133) | 21.2 in (419/1977) | 13.9 in (94/675) | 64.2 OUT (514/801) | 20.3 in | 93.5 |
| off | me | 25.3 in (71/281) | 25.7 in (62/241) | 23.9 in (17/71) | 70.0 in (70/100) | 24.6 in | 97.2 |
Compared with T-3 (flag spans): shots kept rose from 68.6 % to 88.7 % (match) and 78.5 % to 94.8 % (me), and the in-sight accuracy is 21.7 % (T-3: 25.5 %). Every value is inside its reference range with smoke on; with smoke off only the match strafe is just under 65 % (64.2 %). inferno and dust2: not available.

### V-9, anubis (single thread, spike prototype, not product code)
| item | value |
|---|---|
| pose read delta (3 to 9 props, median of 3) | +377 ms (1964 to 2341) |
| mesh load / BVH build | 7 ms / 160 ms |
| LOS loop (smoke on / off) | 9.2 s / 11.1 s |
| detail call delta (5 to 8 props, median of 3) | +45 ms; the `hitgroup` events call is extra and not in this delta |
| **extra parse time** | **+9.8 s** (budget +30 s), so `los=single`, no worker run needed |
| spans / span JSON | 1802 / 173,949 B |
| ducked + hitgroup bytes (shots x 15 + hurts x 20, the plan formula) | 66,520 B |
| total extra, scaled to 30 rounds | 0.29 MB (budget 1 MB), within FR-14 |
| geometry de_anubis.mesh | 6.54 MB (limit 100 MB per map). Total of all 22 meshes extracted by T-14: 121.9 MB (limit 1 GB) |
| child peak RSS | 1409 MB in a lean fresh process (one LOS pass, one detail call, no timing repeats); 2082 MB in the full instrumented run (3 + 3 repeated tick reads, two LOS passes, all kept alive in the spike). Limit 2048 MB: the lean figure, closer to what a product pass holds, is within; the instrumented figure is 34 MB over and is not a product number |
The 9.8 s extra is the sum pose delta + load + build + LOS loop + detail delta; the v3 median parse is 2900 ms, so a parse would take about 12.7 s. inferno and dust2: not available.

### V-8
pending (P-1).

### GATE
`GATE: fail — V-1 inferno n/a, anubis 93.8%, dust2 n/a; V-2 (rule A) n/a/484/n/a ms; V-3 n/a/6.6/n/a°; V-4 n/a/92.6/n/a%; V-5 n/a/95.1/n/a%; V-9 +9.8 s, +0.29 MB (30 rds), peak 1409 MB, geometry 6.54 MB (anubis; 121.9 MB total release); los=single; params FOV_HALF_YAW_DEG=53 FOV_HALF_PITCH_DEG=37 TARGET_POINTS=body+gun LOS_MERGE_SEC=0.25 FEET_Z=12 SMOKE=on`

**PARTIAL (one map):** only anubis could be measured. No CS2 install and no inferno or dust2 demo on this machine, so the other two maps' V-1..V-5, the V-0 steam.inf/vpk probes and the inferno/dust2 smoke probes are not available.

Why fail, from the gate rules:
1. **V-4 is 92.6 %, under the 95 % bar** (anubis, smoke on, the design sphere r 144). This is a failed bar on the one map measured, and it is the only fail on the numbers we have: V-1 93.8 % (>= 90), V-2 484 ms (450-750), V-3 6.6 deg (5-13), V-5 95.1 % (>= 85), V-9 within FR-6 and FR-14.
2. Geometry/demos for inferno and dust2 are missing on this machine, and the gate rule counts geometry missing for one of the three maps as a fail. This is "not measured", not a measured fail, but a complete pass cannot be written without them.

Information, not a design change (smoke sensitivity from T-15, anubis, default cell):
| smoke | V-1 | V-2 A/B (ms) | V-3 | V-4 | V-5 |
|---|---|---|---|---|---|
| sphere r 144 (design) | 93.8 | 484 / 484 | 6.6 | 92.6 FAIL | 95.1 |
| sphere r 100 | 96.9 | 484 / 484 | 6.4 | 94.4 FAIL | 97.7 |
| off | 98.8 | 484 / 492 | 6.3 | 97.5 ok | 99.7 |
With smoke off every bar on anubis passes (the geometry alone is enough). With the design sphere V-4 is under the bar because 8 of the 12 failing kills sit inside the over-wide sphere (T-15 diagnostic). I did not pick a radius or SMOKE=off, because that changes ADR-7 and needs the user.

Options for the user:
1. **Accept SMOKE=off for the gate and the product** (the plan's GATE format has `off-missing`, built for a missing smoke event, so this would need the design/plan to allow it as a choice, and the spec's through-smoke handling to be reconsidered). Anubis then passes every bar. Cost: smoke fights are counted as sight.
2. **Re-run the gate with a thinner smoke model** (a tuned radius or a flatter volume checked against the 12 kills) via `feature-architect`/`feature-planner`. V-4 at r 100 is 94.4 %, still just under, so a smaller radius or a different shape is needed.
3. **Lower the V-4 bar** to what we measure (about 92 %) in spec/design, and keep the design smoke. Needs user approval.
4. **Provide the inferno and dust2 demos and a CS2 install** (or accept anubis-only evidence) so the other maps can be measured before any of the above is decided.
Recommendation: option 4 first if the demos are available, then option 2 (thin the smoke), because option 1 drops a feature the spec wants; if only anubis is available, decide between 2 and 3.

Verification:
- `los-spike.ts <anubis demo> --me 76561198409905781 --maps <spike maps> --no-v0 --t16` (with `--expose-gc`, from `backend/` with `NODE_PATH=node_modules`) -> pass, exit 0; second run with `--lean` -> pass, peak 1409 MB. The inferno and dust2 demo paths were not passed (not available). Raw output appended to `spike/los-output.txt`.
- `git status --porcelain backend frontend data` -> nothing.
- GATE line checked against the plan format: all fields present, n/a for the two maps not available, `SMOKE=on`.
Done when: (1) V-6 with and without smoke and V-9 -> met for anubis only; (2) one GATE line, V-8 pending -> met (reads fail, PARTIAL); (3) on fail the plan Status is `Needs answers` and nothing under `backend/` or `frontend/` changed -> met.
Deviations: user-approved: anubis only. Minor: the `--lean` flag was added to `los-spike.ts` to measure a peak RSS closer to the product; the detail call delta uses velocity_X, velocity_Y and duck_amount on top of the 5 v3 props (the T-3 method); ducked/hitgroup bytes use the plan formula, not a JSON of a real v4 shape.
Manual checks pending: none
Suggested commit: "docs(aim): spike V-6, V-9 and GATE line on anubis (GATE fail)"

## T-16b: Spike: gate re-run on inferno and dust2 (PQ-4 = b) — DONE (GATE: fail on V-2 and V-3)
Date: 2026-12-23
Changed: `spike/los-output.txt` (appended), `dev-log.md`, `plan.md` (T-16b checkbox, Status). Nothing under `backend/`, `frontend/` or `data/`; `los-spike.ts` unchanged (no `--cs2` needed).
Tests added: none (spike; TS-180 re-run part)
Fixed cell (not re-chosen): FOV_HALF_YAW_DEG=53 FOV_HALF_PITCH_DEG=37 TARGET_POINTS=body+gun LOS_MERGE_SEC=0.25 FEET_Z=12 SMOKE=on, sphere r 144, TTD rule A (DQ-1: A is in range on anubis and dust2, out of range on inferno, and B is also out of range there, so no switch).

### V-0 (no CS2 install, steam.inf/vpk probe: n/a (no CS2 install, PQ-4))
Meshes present: inferno 10,005,244 B (547,971 tris, BVH 387,407 nodes, load 12 ms, build 203 ms), dust2 4,344,292 B (239,917 tris, load 7 ms, build 67 ms), anubis 6,853,012 B. nuke and cache meshes exist but were not run (gate already fails).
parseHeader (same finding on all four): `map_name` is reported (de_inferno, de_dust2, de_nuke, de_cache), `patch_version` 14201 (inferno, nuke) or 14202 (dust2, cache), game_directory csgo_v2000952 / csgo_v2000954. No build number field beyond that.
Smoke events: `smokegrenade_detonate` and `smokegrenade_expired` both carry entityid, x, y, z, user_steamid, tick, is_warmup_period on every demo, so SMOKE=on.
| demo | detonations (warmup excl.) | expiries | matched by entityid |
|---|---|---|---|
| inferno | 111 | 102 | 102/111 = 91.9% |
| dust2 | 90 | 86 | 88/90 = 97.8% |
| nuke (ref) | 76 | 70 | 74/76 = 97.4% |
| cache (ref) | 91 | 81 | 83/91 = 91.2% |

### V-1..V-5 at the fixed cell (merge 0.25, one run, `--fov 53 --points body+gun --no-v0`)
| | inferno | anubis | dust2 | bar |
|---|---|---|---|---|
| eligible kills | 137 | 162 | 137 | |
| V-1 coverage | 96.4% | 93.8% | 94.2% | >= 90 ok |
| V-2 rule A median (ms) | **438** | 484 | 484 | 450-750 |
| V-2 rule B median (ms) | 438 | 484 | 484 | |
| V-2 share >= 1 s A / B | 10% / 23% | 24% / 33% | 14% / 34% | |
| V-3 placement median | **4.9** | 6.6 | **4.9** | 5.0-13.0 |
| V-4 | 96.4% | 92.6% | 92.7% | >= 90 ok |
| V-4 wallbang no-LOS | 50.0% of 4 | 0.0% of 3 | 42.9% of 7 | reported |
| V-5 overlap | 95.3% (lag med 250, p90 594 ms) | 95.1% (344 / 2719) | 95.0% (313 / 719) | >= 85 ok |
Anubis matches T-15 exactly (V-1 93.8, V-2 484, V-3 6.6, V-4 92.6, V-5 95.1), so the spike did not change. (The spike's own "FAIL" tags still use the old 95% V-4 bar and the V-3 bar of 5.0; read against the 90% bar V-4 passes on all three.)
Reported, not gated: merge 0.5 gives V-3 5.0 (inferno), 6.9 (anubis), 5.8 (dust2) and V-2 A 438/484/484, so a longer merge fixes V-3 but not inferno V-2. FEET_Z=4 gives V-3 5.0 / 6.6 / 5.0 and V-2 438/484/477.
Smoke sensitivity (r 144 / r 100 / off): not run, because V-4 passes on every map.

### V-6 (reference only, cell above)
| | inferno match | inferno me | dust2 match | dust2 me |
|---|---|---|---|---|
| smoke on: in-sight acc | 24.5% in | 23.9% in | 21.2% in | 19.9% OUT |
| spray | 25.6% in | 27.1% in | 22.4% in | 21.6% in |
| head H | 16.1% in | 12.2% in | 17.4% in | 28.3% OUT |
| counter-strafing | 67.1% in | 76.1% in | 61.9% OUT | 62.9% OUT |
| all-shots acc / kept | 17.5% in / 68.6% | 18.1% in / 73.0% | 15.3% in / 66.2% | 15.4% in / 67.2% |
| smoke off: in-sight acc | 22.6% in | 21.3% in | 19.2% OUT | 17.4% OUT |
| spray | 23.9% in | 23.4% in | 20.9% in | 18.6% in |
| head H | 16.1% in | 12.2% in | 17.4% in | 28.3% OUT |
| counter-strafing | 66.0% in | 73.8% in | 62.1% OUT | 63.6% OUT |
| shots kept | 77.6% | 85.2% | 78.2% | 84.6% |
`--me 76561198409905781` is a player in both demos. Anubis V-6 is carried over from T-16.

### V-9
| | inferno | dust2 | anubis (T-16) |
|---|---|---|---|
| pose delta / mesh load / BVH / LOS loop (ms) | 215 / 12 / 284 / 14515 | 352 / 5 / 128 / 10089 | from T-16 |
| detail delta (ms) | 10 | 41 | |
| extra parse time | 15.0 s | 10.6 s | 9.8 s |
| spans, JSON bytes (30 rds) | 618, 115,646 B (0.16 MB) | 733, 130,414 B (0.17 MB) | 0.29 MB |
| lean peak RSS | 1286 MB | 1247 MB | 1409 MB |
| mesh | 9.54 MB | 4.14 MB | 6.54 MB |
All within FR-6 and FR-14 (extra <= 30 s, <= +1 MB, peak <= 2048 MB, <= 100 MB per map). los=single, so no worker run. (The non-lean peak RSS was 1711 MB inferno and 1773 MB dust2, also under 2048.) The `--lean` run prints NaN for the pose and detail deltas by design; the deltas come from the non-lean run.

### Reference maps (not gated)
nuke and cache: V-0 only (table above). The V-1..V-5 and V-9 runs were skipped because the gate already fails and the plan makes them optional. Nothing to flag.

### T-16b GATE (90 % V-4 bar)
`GATE: fail — V-1 inferno 96.4%, anubis 93.8%, dust2 94.2%; V-2 (rule A) 438/484/484 ms; V-3 4.9/6.6/4.9°; V-4 96.4/92.6/92.7%; V-5 95.3/95.1/95.0%; V-9 +15.0 s, +0.29 MB (30 rds), peak 1409 MB, geometry 20.2 MB; los=single; params FOV_HALF_YAW_DEG=53 FOV_HALF_PITCH_DEG=37 TARGET_POINTS=body+gun LOS_MERGE_SEC=0.25 FEET_Z=12 SMOKE=on; V-0 steam.inf/vpk n/a (no CS2 install)`
Reason: inferno V-2 is 438 ms (bar 450, rule B also 438, so DQ-1 doesn't help), and V-3 is 4.9 degrees on inferno and dust2 (bar 5.0). V-1, V-4, V-5 and V-9 all pass on all three maps. The fail is by 12 ms and 0.1 degrees, i.e. at the edge of the bars. V-8 stays pending (P-1).

Options for the user:
1. Widen the V-3 bar down to about 4.5 degrees and the V-2 bar down to about 400 ms, as the spec's screenshot values (Leetify's 5.52 degrees and its time to damage) are only reference points and the other values sit comfortably inside. Recommendation: this, because V-1, V-4, V-5 and V-9 have clear margin and the misses are within measurement noise on 137 kills.
2. Take the V-3 fix that is already measured: LOS_MERGE_SEC=0.5 (V-3 5.0 / 6.9 / 5.8) and change nothing for V-2; inferno V-2 still needs a bar change (option 1) or a different TTD anchor.
3. Re-tune the cell (for example FEET_Z or the target points) on the three demos. Costs another spike pass and risks overfitting three demos.
Verification:
- `los-spike.ts ... --v0-only`, the three-demo `--fov 53 --points body+gun --no-v0` run, then `--t16` and `--t16 --lean` per demo in fresh processes -> all ran; numbers above.
- `git status --porcelain` -> nothing under backend, frontend or data; no `.mesh` or `.zip`; the five `.dem` files were only read (sizes and times unchanged).
Done when: (1) V-0 findings, V-1..V-5, V-6, V-9 for inferno and dust2, anubis matches T-15 -> met; (2) new GATE line under the T-16b heading, T-16 line unchanged, nuke/cache not gated -> met; (3) on fail the plan Status is `Needs answers`, nothing under backend, frontend or data changed -> met.
Deviations: none (the `--cs2` flag was simply not passed; it was not required). Optional nuke/cache V-1..V-9 skipped on purpose.
Manual checks pending: none
Suggested commit: "docs(aim): re-run the LOS gate on inferno and dust2 (GATE fail on V-2/V-3)"

## T-16c: T-16b GATE re-read under D-15 — DONE (GATE: pass)
Date: 2026-12-23
Changed: `docs/aim-leetify-alignment/dev-log.md` (append only), `docs/aim-leetify-alignment/plan.md` (T-16c checkbox)
Decision: spec D-15 (2026-12-23, "Relax the bars"): V-2 bar 450-750 ms becomes 400-750 ms, V-3 bar 5.0-13.0 degrees becomes 4.5-13.0 degrees. Upper bounds and all other bars are unchanged. The T-16 and T-16b GATE lines above are kept as history.
Checks against the recorded T-16b values (no code change, no spike run, no re-measurement):
- V-1 96.4/93.8/94.2 % (>= 90) -> ok
- V-2 rule A 438/484/484 ms (400-750; DQ-1 keeps rule A) -> ok
- V-3 4.9/6.6/4.9 degrees (4.5-13.0) -> ok
- V-4 96.4/92.6/92.7 % (>= 90) -> ok
- V-5 95.3/95.1/95.0 % (>= 85) -> ok
- V-9 +15.0 s, +0.29 MB, peak 1409 MB, geometry 20.2 MB (<= +30 s, <= +1 MB, <= 2048 MB, <= 100 MB per map / <= 1 GB) -> ok
- V-0 install probe n/a (does not block, PQ-4)

### T-16c GATE (D-15 bars)
`GATE: pass — V-1 inferno 96.4%, anubis 93.8%, dust2 94.2%; V-2 (rule A) 438/484/484 ms; V-3 4.9/6.6/4.9°; V-4 96.4/92.6/92.7%; V-5 95.3/95.1/95.0%; V-9 +15.0 s, +0.29 MB (30 rds), peak 1409 MB, geometry 20.2 MB; los=single; params FOV_HALF_YAW_DEG=53 FOV_HALF_PITCH_DEG=37 TARGET_POINTS=body+gun LOS_MERGE_SEC=0.25 FEET_Z=12 SMOKE=on; V-0 steam.inf/vpk n/a (no CS2 install); bars per D-15 (V-2 400–750 ms, V-3 4.5–13.0°), numbers from T-16b, not re-measured`
The TTD rule is A and this cell is final for T-17 onward. From here on, "the GATE line" means this line.
Verification:
- `git status --porcelain backend frontend data` -> see below
Done when: (1) dev-log ends with the T-16c section and one `GATE: pass` line equal to the T-16b numbers -> met; (2) only added lines, nothing under backend, frontend or data changed -> met
Deviations: none
Manual checks pending: none
Suggested commit: "docs(aim): record the T-16b gate as pass under the D-15 bars"

## T-17: LOS engine: mesh reader and BVH — DONE
Date: 2026-12-23
Changed: `backend/src/parser/los/mesh.ts` (new), `backend/src/parser/los/bvh.ts` (new), `backend/test/los.test.ts` (new), `docs/aim-leetify-alignment/plan.md` (T-17 checkbox)
Tests added: TS-181 (round trip; bad magic, bad version, count mismatch, index out of range), TS-182 (wall blocked/clear/inside epsilon, reversed winding, degenerate triangle, 2,000-segment brute-force equivalence over 2,000 triangles, seed 1)
Verification:
- `node --test --test-name-pattern="TS-18[12]" -r ts-node/register/transpile-only test/los.test.ts` -> pass (6 tests, 0 fail)
- `cd backend && npm test` -> pass (327 tests, 0 fail, run before the final Prettier pass; los.test.ts re-run after it, 6 pass)
- `cd backend && npm run build` -> pass
Done when: (1) TS-181 and TS-182 pass incl. brute force -> met; (2) neither module imports demoparser2, fs or storage.ts, build passes -> met
Deviations: minor: the BVH uses binned SAH over all three axes (12 bins, leaf max 4, index-split fallback when centroids coincide), replacing the spike's midpoint split. Nothing was measured on real meshes in this task. `readMesh` copies into aligned arrays instead of viewing the Buffer. Prettier was run with `frontend/.prettierrc`, because `backend/` has no config.
Manual checks pending: none
Suggested commit: "feat(parser): AWMH mesh reader and BVH segment test"

## T-18: LOS engine: sight test, smoke, spans, constants — DONE
Date: 2026-12-23
Changed: `backend/src/parser/los/sight.ts` (new), `backend/src/parser/constants.ts`, `backend/test/los.test.ts`, `docs/aim-leetify-alignment/plan.md` (T-18 checkbox)
Tests added: TS-183 (eye, FOV, yaw wrap, half-yaw 53/45, ducked pitch), TS-184 (wall, reversed winding, empty, LOW wall, facing away), TS-185 (smoke window, eye inside cloud, cloud moved), TS-186 (spans merge/split/round boundary, mirrored E->P, facing-only, dead enemy not tested via call count, same team)
Verification:
- `node --test --test-name-pattern="TS-18[3-6]" -r ts-node/register/transpile-only test/los.test.ts` -> pass (7 tests)
- `cd backend && npm test` -> pass (334 tests, 0 fail)
- `cd backend && npm run build` -> pass
Done when: (1) TS-183..TS-186 pass -> met; (2) sight.ts has no demoparser, fs or storage import, MATCH_DATA_VERSION still 3 -> met
Deviations: minor: GATE line says `los=single`, so no worker split. `PoseColumns` is not defined in the design; it is the demoparser SoA shape (`tick, steamid, X, Y, Z, pitch, yaw, duck_amount, is_alive, team_num`) so T-22 can pass the parseTicks result directly. `World` is `{ bvh }` (T-19 `loadWorld` returns `{ id, bvh }`, which fits). `TARGET_POINTS` is stored in design-table order (head, chest, pelvis, feet, gun); `sight.ts` tests them head, chest, gun, pelvis, feet. `visibleAt`'s `cache` is a `{ state }` object the caller creates per pair per tick. The test imports sit mid-file in `los.test.ts` (valid, hoisted).
Manual checks pending: none
Suggested commit: "feat(parser): LOS sight test, smoke occlusion and span builder"

## T-19: Map geometry loader, DIRS.maps, cs2Dir() — DONE
Date: 2026-12-23
Changed: `backend/src/parser/los/map-geometry.ts` (new), `backend/src/storage.ts`, `backend/src/config/env.ts`, `backend/test/los.test.ts`, `docs/aim-leetify-alignment/plan.md` (T-19 checkbox)
Tests added: TS-187 (path validation, missing file, id stable and changing with content/mtime, damaged file error, cs2Dir at call time)
Verification:
- `node --test --test-name-pattern="TS-187" -r ts-node/register/transpile-only test/los.test.ts` -> pass
- `cd backend && npm test` -> pass (335 tests, 0 fail; one earlier run failed TS-89 bootstrap on a 10 s timing assertion (12.8 s under load), it passes alone and on re-run)
- `cd backend && npm run build` -> pass
Done when: (1) TS-187 passes, los.test.ts imports temp-data-dir first -> met; (2) CS2_DIR only in env.ts function body -> met
Deviations: minor: los.test.ts gets its temp folder from DIRS.maps (storage.ts under the temp DATA_DIR). The damaged-file error is thrown for any readMesh/buildBvh failure.
Manual checks pending: none
Suggested commit: "feat(parser): map geometry loader, DIRS.maps and cs2Dir"

## T-20: npm run maps:setup (download, offline zip, --dir) — DONE
Date: 2026-12-23
Changed: `backend/src/maps/maps-setup.ts` (new), `backend/src/maps/maps-cli.ts` (new), `backend/package.json` (scripts `maps:setup` and `maps:status` only), `backend/test/maps-setup.test.ts` (new), `docs/aim-leetify-alignment/plan.md` (T-20 checkbox)
Tests added: TS-188 (9 cases: install with fake CS2 dir and maps.json fields, real manifest shape, wrong sha256, skipped `../evil.mesh` and `sub/de_c.mesh`, invalid mesh and per-map limit, total limit, already up to date with unchanged mtimes, importDir source local, ZIP64 and encrypted rejected)
Verification:
- `node --test --test-name-pattern="TS-188" -r ts-node/register/transpile-only test/maps-setup.test.ts` -> pass (9 tests)
- `cd backend && npm test` -> pass (344 tests, 0 fail)
- `cd backend && npm run build` -> pass
- Smoke: `npm run maps:setup -- --zip <spike geometry.zip> --manifest <spike manifest.json> --maps-dir %LOCALAPPDATA%\cs2-coach-spike\setup-try --cs2 "D:\SteamLibrary\..."` -> exit 0, release 2000955, 22 maps in maps.json; printed ids de_inferno fb050393941040ea, de_anubis 685fae82a5d01cc9, de_dust2 a21f26cb5df390dd equal `geometryId` of the spike meshes. The CS2 path does not exist on this machine, so cs2ClientVersion and vpk fields are absent (covered by the unit test with a fake folder).
Done when: (1) TS-188 passes, zips built in memory, no network -> met; (2) smoke exit 0, ids equal -> met; (3) package.json diff only the two scripts -> met
Deviations: minor: the real manifest has no top-level `sha256`; it is under `artifacts['geometry.zip'].sha256`, and the release is `release_key`. `installMaps` reads `manifest.sha256` first, then the artifacts entry, and the release from `release_key`, `release` or `client_version`. The `maps:status` script is added, but the CLI only knows `setup` until T-21. `importDir` records no `release`. The smoke run used `--maps-dir`, so `storage.ts` is not imported and `data/` is not touched (it is loaded lazily only without `--maps-dir`). Prettier run with `frontend/.prettierrc`.
Manual checks pending: none (the network path `setup` without --zip is not exercised, by plan)
Suggested commit: "feat(maps): maps:setup with checksum, offline zip and --dir import"

## T-21: npm run maps:status (update detection, warning only) — DONE
Date: 2026-12-23
Changed: `backend/src/maps/maps-setup.ts` (`mapsStatus`), `backend/src/maps/maps-cli.ts` (`status [--online]`, status lines printed after `setup`), `backend/test/maps-setup.test.ts`, `docs/aim-leetify-alignment/plan.md` (T-21 checkbox)
Tests added: TS-189 (5 cases: unchanged 0 warnings, newer steam.inf 1 warning, rewritten de_a.vpk warning, latestRelease equal line, no cs2Dir and empty mapsDir)
Verification:
- `node --test --test-name-pattern="TS-189" ... test/maps-setup.test.ts` -> pass (5 tests)
- `cd backend && npm test` -> pass (349 tests, 0 fail)
- `cd backend && npm run build` -> pass
- `npm run maps:status -- --maps-dir <setup-try> --cs2 "D:\SteamLibrary\..."` -> exit 0, prints "Map data: awpy-data, release 2000955", no warnings (the CS2 path does not exist on this machine, so the comparison finds no version and warns nothing)
Done when: (1) TS-189 passes -> met; (2) live status prints no stale warning, exit 0 -> met
Deviations: minor: the recorded version compared with the game is `release`, falling back to `cs2ClientVersion` for local imports. When `--online` finds a different release, it prints an info line (not counted as a warning). The exit code is always 0; errors in argument parsing still exit 1. Prettier run with `frontend/.prettierrc`.
Manual checks pending: none (`--online` network path not exercised, by plan)
Suggested commit: "feat(maps): maps:status update detection"

## T-22: Types, test builders, normalizeHitgroup, smoke pairing — DONE
Date: 2026-12-23
Changed: `backend/src/types.ts`, `frontend/src/app/types.ts`, `backend/src/parser/parse-demo.ts`, `backend/test/helpers/match-builders.ts`, `backend/test/parse-aim.test.ts`, `docs/aim-leetify-alignment/plan.md` (T-22 checkbox)
Tests added: TS-190 (21 inputs), TS-191 (entityid pair, nearby expiry, far expiry fallback to 22 s, warmup excluded)
Verification:
- `node --test --test-name-pattern="TS-19[01]" ... test/parse-aim.test.ts` -> pass (2 tests)
- `cd backend && npm test` -> pass (351 tests, 0 fail)
- `cd backend && npm run build` -> pass (after replacing Object.hasOwn, not in the ES target lib)
- `cd frontend && npm run build` -> pass
Done when: (1) TS-190, TS-191, suite and both builds pass -> met; (2) HitGroup, Hurt.hitgroup, Shot.ducked, Sighting comment and MatchData.geometryId identical in both types.ts -> met (same script applied to both)
Deviations: minor: `pairSmokes` is exported from parse-demo.ts and is not yet called (T-23 adds the events and the call). It pairs by entityid among unused expiries at or after the detonation tick, the proximity fallback uses 3D distance <= 32. Output z = detonation z + SMOKE_Z_OFFSET, r = SMOKE_RADIUS. MATCH_DATA_VERSION not bumped (the plan does that later). The match-builders default `match()` has geometryId null; `aimMatch()` sets `g-test`. Files keep CRLF.
Manual checks pending: none
Suggested commit: "feat(parser): HitGroup, ducked and geometryId types, normalizeHitgroup, pairSmokes"

## T-23: Parser wiring: pose read, LOS spans, smoke, detail pass, child/runner mapsDir — DONE
Date: 2026-12-23
Changed: `backend/src/parser/parse-demo.ts`, `backend/src/parser/constants.ts`, `backend/src/parser/parse-child.ts`, `backend/src/parser/parse-runner.ts`, `backend/src/analysis/aim.ts`, `backend/test/parse-aim.test.ts`, `docs/aim-leetify-alignment/plan.md` (T-23 checkbox)
Tests added: TS-192 (visTicks grid and horizontalSpeed, replaces TS-113, which is deleted)
Verification:
- `node --test -r ts-node/register/transpile-only test/parse-aim.test.ts test/los.test.ts` -> pass (18 tests)
- `cd backend && npm test` -> pass (351 tests, 0 fail)
- `cd backend && npm run build` -> pass
- `git grep -n "SIGHTING_GAP_SEC\|approximate_spotted_by\|buildSightingSpans" src test` -> empty
Done when: (1) suite, build and grep -> met; (2) MATCH_DATA_VERSION still 3 -> met
Deviations: minor: instead of a per-slot Int32Array pose index, the span start angles come from one scan of the pose columns (only rows at span start ticks, keyed tick:steamid); computeLosSpans reads the columns directly. The new parse path has no real-demo test here (no .dem file used); the first real run is T-24's measurement. parse-runner/parse-child mapsDir passing is not covered by a new test (existing runner tests still pass with the empty argv[4]). Do not run the dev backend against the real database until T-24 (version still 3, new parser output on re-parse).
Manual checks pending: none
Suggested commit: "feat(parser): line-of-sight sightings, smoke clouds, ducked and velocity from the detail pass"

## T-24: Version 4, geometry_id column, re-parse on geometry change, real-demo measurement — DONE
Date: 2026-12-23
Changed: `backend/src/parser/constants.ts` (MATCH_DATA_VERSION 4), `backend/src/db/entities.ts`, `backend/src/db/database.ts`, `backend/src/db/migrations/1766500000000-parsed-geometry-id.ts` (new), `backend/src/demos/demos.service.ts`, `backend/test/demos.test.ts`, `backend/test/database.test.ts`, `backend/test/json-import.test.ts`, `docs/aim-leetify-alignment/spike/measure.ts`, `docs/aim-leetify-alignment/plan.md` (T-24 checkbox)
Tests added: TS-129 renamed (seed version 3, MATCH_DATA_VERSION === 4); TS-194 (null to mesh present, same id, different id, mesh deleted, no map, workshop name, column equals data.geometryId after parse, second load queues nothing, changed mesh re-queues); TS-195 (nullable text column, migration listed; import rows have geometryId null); TS-4 and TS-6 updated for two migrations
Verification:
- TS-129|TS-194 in demos.test.ts -> pass (2)
- TS-195 in database.test.ts and json-import.test.ts -> pass
- cd backend && npm test -> pass (353 tests, 0 fail; one earlier run had TS-89 fail on a 12 s timing assertion under load, known flaky, passed on re-run)
- cd backend && npm run build -> pass
- measure.ts with --maps <spike maps/2000955> (TS-193, TS-196). Parsed in-process, read-only on data/demos; no database, no DATA_DIR, no server started.
  - b613b969282fd665 anubis, --runs 3: runs 11522, 10849, 10184 ms, median 10849; bytes 1,070,991; maxRSS 1235 MB; sightings 623, shots 3352, hurts 812; invariants: ok
  - 2d12d40e8645e03a dust2: 8747 ms, 1,000,016 B, maxRSS 1169 MB, sightings 643; invariants: ok
  - 3a064b52e02dbaab inferno: 10421 ms, 928,552 B, maxRSS 1172 MB, sightings 572; invariants: ok
  - f37dd29a1591af6f nuke: 6799 ms, 845,113 B, maxRSS 917 MB, sightings 536; invariants: ok
  - f76022830c1ae451 cache: 6055 ms, 723,667 B, maxRSS 856 MB, sightings 475; invariants: ok
  - anubis without --maps: 2241 ms, 985,021 B, geometryId null, sightings 0; invariants: ok
  - TS-196 on anubis: (10849 - 2900) = 7949 ms <= 30000; (1,070,991 - 965,994) x 30/24 = 131,246 B <= 1,048,576; maxRSS 1235 MB <= 2048; anubis mesh 6.85 MB (inferno 10.0 MB, dust2 4.3 MB) <= 100 MB
  - the real child path (startParse with mapsDir, spawned parse-child) on anubis: version 4, geometryId 685fae82a5d01cc9, 623 sightings, 10.8 s
Done when: (1) TS-129, TS-194, TS-195, suite and build pass -> met; (2) invariants: ok for all demos, delta/RSS/bytes within FR-6/FR-14 -> met
Deviations: minor: current(map) is memoised per load() call, not for the process lifetime (load runs once at startup). measure.ts invariants were rewritten for the v4 Sighting shape (start/end/weapon; the old firstSight/flagStart checks were for the retired design), and it takes --maps and prints maxRSS. The migrations list is newest first from getExecutedMigrations, so TS-4 expects that order. The parse in measure.ts runs in the same process as the 3 runs, so maxRSS covers all runs (an upper bound for one child). Two extra library demos (nuke, cache) were measured too.
Manual checks pending: none
Suggested commit: "feat(parser): MATCH_DATA_VERSION 4, parsed_matches.geometry_id and re-parse on geometry change"

## T-25: Analysis part 1: in-sight shot pass (accuracy, spray, headshot H, counter-strafing) — DONE
Date: 2026-12-23
Changed: `backend/src/analysis/aim.ts`, `backend/test/aim.test.ts`, `backend/test/aim-api.test.ts` (fixtures only, see deviations), `docs/aim-leetify-alignment/plan.md` (T-25 checkbox)
Tests added: TS-197 (in-sight accuracy, null geometry gives 0 shots), TS-198 (spray runs, window moved), TS-199 (headshot hits, awp excluded, same with null geometry), TS-200 (counter-strafing); TS-114, TS-115, TS-115b rewritten with a window; TS-120 and TS-125 given sightings
Verification:
- `node --test --test-name-pattern="TS-11[45]|TS-19[7-9]|TS-200" ... test/aim.test.ts` -> pass (7 tests)
- `cd backend && npm test` -> pass (357 tests, 0 fail)
- `cd backend && npm run build` -> pass
Done when: (1) tests, suite and build pass -> met; (2) rewritten tests asserting shots 0 carry an "Intended" comment (TS-114 no-window case) -> met
Deviations: minor: `test/aim-api.test.ts` is not in T-25's Files. Its TS-127 fixtures (matchA, matchB) had shots without any sighting window, so the suite failed; I added one ME->E1 window `inSight` (with an "Intended" comment). T-26 rewrites that file as TS-205. TS-120 and TS-125 also needed windows (same reason). `AimSamples` has `spray` and `hits`; `AimMetrics` is unchanged, so sprayAccuracy and headAccuracy are asserted through `samples.spray` / `samples.hits` (T-26 adds the metrics). `AIM.ttdMaxMs` is added but unused until T-26. `shotPass` also returns `shotHurts`. aim.ts and aim.test.ts stay CRLF.
Manual checks pending: none
Suggested commit: "feat(analysis): in-sight shot pass with spray, headshot and counter-strafing samples"

## T-26: Analysis part 2: AimMetrics, first sight, time to damage, TTK removal, mapData, Insights — DONE
Date: 2026-12-23
Changed: `backend/src/types.ts`, `backend/src/analysis/aim.ts`, `backend/src/demos/demos.controller.ts`, `backend/test/aim.test.ts`, `backend/test/aim-api.test.ts`, `backend/src/coach/digest.ts` and `backend/test/digest.test.ts` (see deviations), `docs/aim-leetify-alignment/plan.md` (T-26 checkbox)
Tests added: TS-201 (rule A cases a-g plus null geometry), TS-202 (skip rules), TS-203 (metrics, pooling, minimum samples, empty, keys), TS-204 (matchAim states and mapData), TS-205 (/aim controller and Insights incl. noMapData); TS-120 and TS-122 kept and adapted (no ttk/firstHit); TS-116, TS-116b, TS-117..119, TS-121, TS-121b, TS-123..127, TS-142, TS-143 removed or folded
Verification:
- `node --test --test-name-pattern="TS-20[1-5]|TS-12[02]" ... test/aim.test.ts test/aim-api.test.ts` -> pass (7 tests)
- `cd backend && npm test` -> pass (348 tests, 0 fail)
- `cd backend && npm run build` -> pass
- `git grep -niE "ttk|firstHit|time to first hit|time to kill" backend/src backend/test` -> no matches
Done when: (1) TS-201..TS-205, suite and build pass -> met; (2) AimMetrics has exactly the six keys (placement, ttd, accuracy, sprayAccuracy, headAccuracy, counterStrafe), no backend test asserts ttk or firstHit -> met
Deviations: minor: (1) `backend/src/coach/digest.ts` and `backend/test/digest.test.ts` are not in T-26's Files, but removing firstHit/ttk from AimMetrics breaks the build there. I only removed the two phrases ("time to first hit", "time to kill") from the aim line and the matching expectations in the three TS-131 tests; the unused `ms`/`plain` helpers in digest.ts stay. T-27 rewrites both (FR-17 text, TS-206). (2) `frontend/src/app/types.ts` is NOT mirrored yet: the frontend components and e2e data still read firstHit/ttk, so mirroring now would break the frontend build; T-28 (frontend types) owns it. The backend shapes to mirror: AimMetrics (placement, ttd {ms,n}, accuracy, sprayAccuracy {pct,hits,shots}, headAccuracy {pct,head,hits}, counterStrafe), AimResponse.mapData, InsightsResponse.demos[*].mapData, InsightsResponse.noMapData. (3) `collectAimSamples` returns the shot-pass samples only when geometryId is null; ttd class comes from firstHurt.weapon and placement class from firstShot.weapon; ttd needs no firstShot. `pickFirstSight` is exported (rule A, per the T-16c GATE line). (4) TS-120 now asserts one placement and one engagement instead of the removed ttk values; TS-122 checks kill-minus-first-hurt gaps from `engagements()` (250, 500, 500, 500 ms). aim.test.ts is LF in the working tree.
Manual checks pending: none
Suggested commit: "feat(analysis): AimMetrics with time to damage, spray and headshot accuracy, mapData and noMapData; remove TTK"

## T-27: Digest aim line — DONE
Date: 2026-12-23
Changed: `backend/src/coach/digest.ts`, `backend/test/digest.test.ts`, `docs/aim-leetify-alignment/plan.md` (T-27 checkbox)
Tests added: TS-206 (exact six-value line, geometryId null line, one round n/a, no shots means no aim line; none match time to first hit / time to kill / TTK) replacing the three TS-131 tests
Verification:
- `node --test --test-name-pattern="TS-206" ... test/digest.test.ts` -> pass (4 tests)
- `cd backend && npm test` -> pass (349 tests, 0 fail)
- `cd backend && npm run build` -> pass
- `git grep -niE "ttk|firstHit|time to first hit|time to kill" backend/src backend/test` -> only the TS-206 guard regex in digest.test.ts matches
Done when: (1) TS-206 passes with the exact strings -> met; grep -> empty except the negative-assertion regex in the test itself
Deviations: minor: the spec's guard regex necessarily contains the forbidden phrases, so the grep matches that one test line. The test fixture sighting start was changed to t-32 (as TS-206 specifies) so time to damage is 500 ms. The unused `ms`/`plain` helpers are now used. No death tag changed, so the tag-definitions line is untouched.
Manual checks pending: none
Suggested commit: "feat(coach): digest aim line with six values"

## T-28: Frontend: types, formatters, summary, tables, Insights — DONE
Date: 2026-12-23
Changed: `frontend/src/app/types.ts`, `frontend/src/app/aim-format.ts`, `components/aim-summary/aim-summary.component.{ts,html}`, `components/aim-table/aim-table.component.{ts,html}`, `components/aim-tab/aim-tab.component.{ts,html}`, `pages/insights/insights.component.{ts,html}`, `docs/aim-leetify-alignment/plan.md` (T-28 checkbox)
Tests added: none (TS-207..TS-212 run in T-29)
Verification:
- `cd frontend && npm run build` -> pass, no warnings
- `git grep -niE "ttk|firstHit|time to kill|time to first hit|leetify" frontend/src` -> empty
- `cd frontend && npm run e2e:typecheck` -> fails as expected: e2e/support/data.ts still has firstHit/ttk and no mapData/noMapData (T-29 owns e2e)
Done when: (1) build passes, grep empty -> met; (2) AimMetrics, AimResponse, InsightsResponse identical in both types.ts (mapData, noMapData, ttd, sprayAccuracy, headAccuracy mirrored) -> met
Deviations: minor: (1) The UI has since been redesigned, so the plan's components differ from the code. `aim-tab` shows six stat tiles (not `app-aim-summary`), so step 5 became: the tiles use `data.mapData`; with no map data the five sight tiles read "–" with the note "Not available on this map (no map data)" and Headshot accuracy still renders. The tiles got the new labels and the spec tooltips. (2) The aim-tab "Duels and trades" table had an "Aim: first hit" column; it now reads "Aim: time to damage" (ttd), since firstHit no longer exists. (3) Insights has only the pooled `app-aim-summary` card (no class table or per-demo aim table), so there was nothing to change for those; the pooled card is not passed `[mapData]` (the backend pooled values are already null for the sight stats when every demo lacks geometry). The noMapData muted line is added at the end of the page, after the "Re-analysing" line. (4) Table cells no longer carry units; the headers do ("Placement °", "TTD ms" with title "Time to damage", "Accuracy %", "Spray %", "HS acc %", "Strafed %"), per TS text. The aim-summary renders the no-map note as its own span next to "Approximate values from the demo.". Edited files keep their CRLF endings. Existing Prettier warnings in the three .ts component files were not touched.
Manual checks pending: none (UI walkthrough after T-29)
Suggested commit: "feat(frontend): six aim stats, no-map-data states and Insights left-out line"

## T-29: e2e: six stats and the no-map-data states — DONE
Date: 2026-12-23
Changed: `frontend/e2e/support/data.ts`, `frontend/e2e/aim.spec.ts`, `frontend/e2e/insights.spec.ts`, `docs/aim-leetify-alignment/plan.md` (T-29 checkbox)
Tests added: TS-207 (replaces TS-132), TS-208, TS-209, TS-211 (replaces TS-137, includes the some-no-map-data case), TS-212; TS-133 updated (ttd null,2); TS-134..136, TS-138, TS-139 kept
Verification:
- `cd frontend && npm run e2e:typecheck` -> pass
- `cd frontend && npm run e2e -- -g "TS-13[3-9]|TS-20[7-9]|TS-21[012]"` -> 11 passed
- `cd frontend && npm run e2e` -> 88 passed (own dev server on 4311)
- `cd frontend && npm run build` -> pass
- prettier --check with frontend/.prettierrc --end-of-line auto, files edited in T-28/T-29 vs HEAD (git show HEAD:<file> | prettier --stdin-filepath): all of types.ts, aim-summary .ts/.html, aim-table .html, aim-tab .ts/.html, insights .ts/.html, e2e data.ts, aim.spec.ts, insights.spec.ts already warn at HEAD (predate this feature); aim-format.ts is clean both; aim-table.component.ts warns at HEAD and is clean now. Without --end-of-line auto every CRLF file warns for line endings only.
Done when: (1) whole e2e suite and e2e typecheck pass -> met; (2) TS-209 and TS-212 assert the exact note and left-out line texts -> met (TS-209 the note text in each sight tile; TS-212 the left-out line for two demos)
Deviations: minor, adapting to the redesigned UI: (1) The Stats tab shows stat tiles, so the dt labels asserted are the tile labels: 'Placement' (not 'Crosshair placement'; the aim-tab tile label is still 'Placement', the summary strip on Insights says 'Crosshair placement'), 'Time to damage', 'Accuracy (enemy spotted)', 'Spray accuracy', 'Headshot accuracy', 'Counter-strafing'. dd texts are value then note pairs ('8.1°', 'match avg 7.9°', '31%', '70 of 226 shots', '18%', '13 of 71 hits', '78%', 'median 21 u/s'), not the plan's joined strings. (2) No comparison table exists in the tab, so only the Aim-by-weapon table headers are asserted ('Weapon', 'Placement °', 'TTD ms' with title 'Time to damage', 'Accuracy %', 'Spray %', 'HS acc %', 'Strafed %'). (3) TS-209 asserts the note in each of the five sight tiles and dashes in all sight cells of both class rows with HS acc '18'. (4) TS-211: Insights has only the pooled card, so no class-table-header or per-demo-row assertions; the left-out line is asserted from insightsSomeNoMapData in the same test. The implementation pluralises, so the string is 'Sight-based aim stats leave out 1 demo on maps without map data: Nuke' (plan text says '1 demos'); TS-212 asserts '... leave out 2 demos on maps without map data: Nuke, Overpass'. (5) Existing richInsights tests updated to the new default values (31 %, 70 of 226 shots; 8.1°, 24 duels). (6) data.ts also exports noMapMetrics(); aim-tab TS-133 sets the pistol row ttd null too. data.ts and aim.spec.ts keep CRLF endings.
Manual checks pending: none (UI walkthrough in the final pass)
Suggested commit: "test(e2e): six aim stats and no-map-data states"

## T-30: Docs: CLAUDE.md and README.md — DONE
Date: 2026-12-23
Changed: `CLAUDE.md`, `README.md`, `docs/aim-leetify-alignment/plan.md` (T-30 checkbox)
Tests added: none (docs)
Verification:
- `git grep -n "SIGHTING_GAP_SEC\\|time to first hit\\|time to kill" CLAUDE.md README.md` -> no output
- `git grep -c maps:setup CLAUDE.md README.md` -> CLAUDE.md:3, README.md:3
Done when: (1) both greps as expected, README describes setup, status, terms and the --dir fallback -> met
Deviations: none. CLAUDE.md also notes `smokes`, version 4, the `geometry_id` column and the no-map-data state. Both files keep CRLF.
Manual checks pending: none
Suggested commit: "docs: map data setup and six aim stats"

## Code review (2026-12-23, round 1)

Files reviewed: backend/src/parser/los/*, parser/parse-demo.ts, parse-child.ts, parse-runner.ts, constants.ts, maps/*, analysis/aim.ts, demos/demos.service.ts, demos.controller.ts, db migration, entities, database.ts, coach/digest.ts, storage.ts, config/env.ts, types.ts, backend tests (placement of temp helpers), frontend aim/insights files and types.ts
Findings: 0 high, 2 medium, 5 low
- [medium] duplicate: `visibleAt` re-implements `eye()`/`targetPoints()`; `targetPoints` is unused in src (`backend/src/parser/los/sight.ts:~127`)
- [medium] duplicate: HITGROUP_NAMES repeats HITGROUP_IDS (`backend/src/parser/parse-demo.ts:38-58`)
- [low] readability: magic `64` tick rate in `computeLosSpans` default (`sight.ts`)
- [low] readability: stale comments (`Shot.ducked` says >=, code uses >; SPEED_DT comment says no velocity props) (`types.ts`, `parse-demo.ts:168`)
- [low] duplicate: geometry path+id lookup in `DemosService.load` repeats `loadWorld` steps (`demos.service.ts:~97`)
- [low] security: maps:setup buffers the whole download with no size cap before the checksum (`maps-cli.ts:getBuffer`)
- [low] readability: spray minimum of 3 shots and 34 % in STRAFE_TIP are literals mirrored from backend constants (`aim.ts sprayFlags`, `aim-format.ts`)
Verdict: clear to commit (no high findings; medium items are cleanup)

## Review-fix pass (2026-12-23)
Date: 2026-12-23
Changed: `backend/src/parser/los/sight.ts`, `backend/src/parser/parse-demo.ts`
Fixed:
- Medium 1 (duplicate eye/target rules): the hot loop `visibleAt` must not allocate, so it does not call `targetPoints()`. I deleted the unused `targetPoints()` (no use in src or tests) and added a shared non-allocating `eyeZ(p)` helper that `eye()` and `visibleAt` both use. The target-point maths in `visibleAt` is now the only copy.
- Medium 2: `HITGROUP_NAMES` removed. `normalizeHitgroup` uses a `Set` built from `HITGROUP_IDS` (`has(lower) ? lower : 'generic'`), with no hasOwnProperty check.
Behaviour: unchanged. Low findings left as they were.
Verification:
- `cd backend && npm run build` -> pass
- `cd backend && npm test` -> pass (349 pass, 0 fail, TS-190 included)
Suggested commit: "refactor: remove duplicate LOS helper and hitgroup name map"

## Code review (2026-12-23, round 2)

Files reviewed: backend/src/parser/los/sight.ts (eyeZ, eye, visibleAt, deleted targetPoints), backend/src/parser/parse-demo.ts (HITGROUP_IDS, HITGROUP_SET, normalizeHitgroup), backend/test/parse-aim.test.ts (TS-190), backend/test/los.test.ts (visibleAt cases)
Findings: none
Verdict: clear to commit

## BUG-1, BUG-2 fix; BUG-3, BUG-4 accepted (2026-12-23)

- BUG-1: Stats tab now shows "Approximate values from the demo." under the tiles (aim-tab.component.html).
- BUG-2: first tile label renamed to "Crosshair placement" (aim-tab.component.ts); TS-207 assertion in aim.spec.ts updated.
- Test: new e2e "BUG-1 and BUG-2: ..." in frontend/e2e/aim.spec.ts.
- Verification: frontend build, e2e:typecheck OK; e2e 89 passed.
- BUG-3 and BUG-4: user accepted the gap from the stat-tile redesign; status Rejected, no code change.
- Suggested commit: "fix(aim): add approximate note and Crosshair placement label to Stats tab"

## Code review (bugfix round) (2026-12-23, round 1)

Files reviewed: frontend/src/app/components/aim-tab/aim-tab.component.html, aim-tab.component.ts, frontend/e2e/aim.spec.ts (BUG-1, BUG-2 only)
Findings: 0 high, 0 medium, 2 low
- [low] duplicate code: "Approximate values from the demo." text repeated in aim-tab and aim-summary (`aim-tab.component.html:30`)
- [low] duplicate code: new BUG-1/BUG-2 e2e repeats the label assertion already in TS-207 (`aim.spec.ts:149-154`)
Verdict: clear to commit

## T-31 summary: spec acceptance checklist (2026-12-23)

Source: test-report.md, round 2 (verdict PASS). BUG-1 and BUG-2 are Fixed-verified. BUG-3 and BUG-4 were Rejected by the user on 2026-12-23 as accepted deviations from the stat-tile redesign. `spec.md` is not edited.

Checked this run: `git status --porcelain` filtered for `.mesh`, `.zip`, `maps.json` is empty (TS-180 hygiene repeated). The user ran `maps:setup` into the real `data/maps/` (T-31 step 2) and gave the OK for the live steps (D-11).

- [x] Scenarios TS-181..TS-212 pass (unit and ui): backend 349 pass, 0 fail; Playwright 89 passed.
- [x] Backend `npm test` and `npm run build`; frontend `npm run build`, `npm run e2e`, `npm run e2e:typecheck` all pass.
- [x] TS-213 live re-parse on the real `DATABASE_URL`: passed (round 1, not repeated in round 2 per user instruction).
- [x] TS-214 walkthrough, steps 2, 3, 5, 8, 9, 10 verified on real data (round 1). The step 3 note "Approximate values from the demo." and the label "Crosshair placement" pass in round 2 (BUG-1, BUG-2 Fixed-verified).
- [x] No ttk/firstHit/"time to kill" anywhere in backend/src, backend/test, frontend/src (only the negative-assertion regex in `backend/test/digest.test.ts:33`).
- [x] No geometry file in git (hygiene greps empty; `git ls-files` empty).
- [x] Player comparison table with six aim columns and a Match row (spec item): accepted deviation. BUG-3 Rejected by the user on 2026-12-23: the stat-tile redesign replaced the table.
- [x] Insights class table and per-demo aim table (spec item): accepted deviation. BUG-4 Rejected by the user on 2026-12-23: same redesign; Insights shows the pooled aim card only.
- [ ] TS-214 steps 1, 4, 6, 7: not run in round 2 (round 1 result stands for what was run). Steps 6 and 8 failures are BUG-3 and BUG-4 (accepted). Steps 1, 4 and 7 were not re-run because re-verification was limited to the bug fixes.
- [ ] 800 px and 1280 px layout checks: not run, the browser window could not be resized.
- [ ] TS-193, TS-196 (measure.ts measurement scripts): not re-run; results are recorded earlier in this dev log.
- [ ] `npm run maps:status`: not re-run in round 2 (round 1: exit 0).
- [ ] TS-215 and T-32 (V-8 Leetify comparison): pending the user's six Leetify values (P-1). Still reads "V-8 pending (P-1)", last checked 2026-12-23.

T-31 status: DONE (manual pending). Every DoD item is ticked, accepted as a deviation, or listed above as pending with a reason; no geometry file in git status.
Suggested commit: "docs(aim-leetify-alignment): T-31 spec acceptance checklist"

## T-32: V-8 Leetify comparison (2026-12-31)

Match `905541ce23f72586` (de_dust2, 13-9, played 2026-12-29), the user's own player. Leetify values from the user's screenshot. Ours from `GET /api/demos/:id/aim`.

| Stat | Ours | Leetify | Difference (ours - Leetify) |
|---|---|---|---|
| Crosshair placement (deg) | 5.2 | 9.59 | -4.4 |
| Time to damage (ms) | 563 | 578 | -15 |
| Spotted accuracy (%) | 27 | 46 | -19 |
| Spray accuracy (%) | 29 | 48 | -19 |
| Head accuracy (%) | 17 | 17 | 0 |
| Counter-strafing (%) | 54 | 85 | -31 |

Also: accuracy over all shots is 20% in both, and HS kill % is 48% in both.

Summary: time to damage and head accuracy agree. The other four do not.

Findings (read-only scripts on a fresh parse, this demo only):

- Counter-strafing is a parser bug. `Shot.speed` comes from demoparser2 `velocity_X/Y`, read only at shot ticks. The value then depends on which other ticks are in the same read: 57 of 355 rifle shots are stored above 1.5x the weapon's top speed. Those are dropped from the stat, and others are too high. Speed from the position change over 1, 2, 4 or 8 ticks gives 88, 86, 84 and 81% on the same shots, with no impossible speed.
- Crosshair placement: our samples have median 5.4 and mean 9.76 deg. Leetify's 9.59 fits a mean. The spec (FR, "median degrees") asks for a median.
- Spotted and spray accuracy: not explained. Hit linking is right (all-shots accuracy matches). A 0 to 0.2 s tail after a sighting gives 37-38% spotted accuracy instead of 27%; the radar flag gives 35-39%. Neither reaches 46%.

V-8 is no longer pending. Nothing under `backend/` or `frontend/` changed.

### V-8 follow-up (2026-12-31)

- Leetify sources read: the stats glossary (6 Jan 2021) and "enemy actually spotted" (4 Oct 2020). Neither gives a field-of-view angle or a time limit after losing sight. The glossary says both "average" and "median" for crosshair placement. We keep the median.
- Fixed: shot speed now comes from the position change over 2 ticks (`MATCH_DATA_VERSION` 9). Counter-strafing on this match is 86% (Leetify 85).
- Open: spotted and spray accuracy. Counting only shots with the crosshair within 3 deg of an enemy's chest, with no tail after the sighting, gives 45% and 50% (Leetify 46 and 48). Both settings were picked on this match, so it is not implemented. It needs Leetify values from other matches to check.

### V-8 follow-up 2: spotted accuracy and placement (2026-12-31)

Two more matches from the user's Leetify screenshots. Changed, on the user's decision: accuracy and spray accuracy count only shots aimed within 3 deg of an enemy in sight (no tail after the sighting), and crosshair placement is the average, not the median. This replaces those two rules in spec.md. `MATCH_DATA_VERSION` 10, migration `ShotAimOff1767100000000`.

Ours / Leetify:

| Stat | 905541ce (tuned on) | 79dad0f3 | 46d1ca7b |
|---|---|---|---|
| Spotted accuracy (%) | 44 / 46 | 38 / 39 | 33 / 33 |
| Spray accuracy (%) | 48 / 48 | 35 / 41 | 32 / 38 |
| Crosshair placement (deg) | 9.8 / 9.59 | 9.4 / 10.56 | 7.7 / 11.31 |
| Time to damage (ms) | 563 / 578 | 547 / 641 | 422 / 563 |
| Head accuracy (%) | 17 / 17 | 23 / 23 | 19 / 19 |
| Counter-strafing (%) | 86 / 85 | 86 / 83 | 71 / 75 |

Still open: spray accuracy is 6 low on two matches, placement is 3.6 low on 46d1ca7b, and time to damage is 94 to 141 ms short on the last two. A possible cause, not tested: our first sight comes later than Leetify's.

### V-8 follow-up 3: the whole body counts as visible (2026-12-31)

Time to damage was short because our first sight came late. Ruled out as causes: the decimated mesh (a full-resolution Inferno mesh gave the same medians), a wider field of view, no smoke, chained sightings and a higher time cap. The cause that moved the numbers is how much of the body we test. Six points miss a shoulder or an arm past a corner.

Changed: `TARGET_POINTS` adds an estimated outline of the body (9 heights, 5 points each) after the six. `MATCH_DATA_VERSION` 11. Leetify is reported to check hitboxes (a search summary, not a primary source).

Before / after / Leetify:

| Match, player | Time to damage (ms) | Placement (deg) | Spotted (%) | Spray (%) |
|---|---|---|---|---|
| 905541ce, user | 563 / 563 / 578 | 9.8 / 10.1 / 9.59 | 44 / 43 / 46 | 48 / 48 / 48 |
| 79dad0f3, user | 547 / 555 / 641 | 9.4 / 10.4 / 10.56 | 38 / 37 / 39 | 35 / 35 / 41 |
| 46d1ca7b, user | 422 / 453 / 563 | 7.7 / 8.5 / 11.31 | 33 / 32 / 33 | 32 / 30 / 38 |
| 46d1ca7b, KTee | 484 / 563 / 586 | 12.0 / 13.0 / 12.97 | 41 / 39 / 42 | |
| 46d1ca7b, b1 | 531 / 563 / 578 | 5.0 / 4.9 / 6.0 | 32 / 35 / 36 | |

The average time to damage gap over the five rows falls from 80 to 50 ms. Spotted and spray accuracy move slightly further off for the user.

Parse time for the three demos, same script and machine, one run each: 15 s with six points, 53 s with 51 points, 28 s after two changes that leave every sighting identical (the BVH tries the last blocking triangle first, and `visibleAt` returns early for an enemy wholly to one side).

Known limits: the body widths are a guess, not the game hitboxes. A player side-on within about 16 units of a zero-thickness wall can be seen through it. Still open: time to damage is 86 and 110 ms short on two matches.
