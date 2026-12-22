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
