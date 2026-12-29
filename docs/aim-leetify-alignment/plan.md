# Aim stats aligned with Leetify — Implementation plan

Status: Ready to implement
Spec: ./spec.md (Ready, update pass 4) · Design: ./design.md (Approved-ready, ADR-1..ADR-12, DQ-1..DQ-7 answered)
Last updated: 2026-12-23 (update pass 4: spec D-15 relaxed the V-2 lower bound to 400 ms and the V-3 lower bound to
4.5°, new task T-16c records the T-16b GATE as pass under D-15; update pass 3: PQ-4 answered, new task T-16b re-runs
the gate on inferno and dust2; update pass 2: redone for line of sight against awpy-data meshes after the first spike's
`GATE: fail`; first pass 2026-12-22 assumed radar flag plus view cone)

**Next task: T-16c** (a few minutes, dev-log only: re-read the recorded T-16b GATE under D-15 as `GATE: pass`). T-17
and later wait for that line.

## Overview
First sight now comes from a line-of-sight (LOS) test against awpy-data map meshes. This plan replaces the flag-plus-cone
plan. It has **21 new tasks (T-14..T-32 plus T-16b and T-16c), about 44 h**; T-14..T-16b are done and about 34 h remain. The three tasks from the first pass (T-1..T-3, the first spike)
are done and stay below as history. Their facts carry over and are not measured again: speed comes from velocity, the
hitgroup field is `hitgroup` with the value `head`, the head formula is H, the TTD rule is A, there are no unlinked
hurts, and the v3 baseline is 2900 ms / 965,994 B on anubis.

**Numbering choice:** task IDs continue from the first pass. T-1..T-3 keep their numbers, because `dev-log.md`
references them. The first-pass tasks T-4..T-13 are marked dropped and their numbers are not reused. New tasks start at
**T-14**. Test scenarios work the same way: TS-150 (the first spike report) stays. TS-151..TS-175 were never implemented
and are dropped. New scenarios start at **TS-180**. Existing tests TS-113..TS-143 keep their names where they are
rewritten.

**Gate:** M0 is the new LOS spike (V-0..V-9). **No file under `backend/` or `frontend/` changes before the dev log has a
GATE line that reads `pass` or `fallback pass`.** If the GATE line reads fail, work stops and the numbers go back to
the user.

**Gate status (2026-12-23, V-4 bar lowered from ≥ 95 % to ≥ 90 % by user decision; spec and design updated, ADR-7
smoke model unchanged):** the recorded T-16 GATE line in `dev-log.md` reads `fail` and stays as history. Under the
90 % bar the anubis V-4 (92.6 %) meets it, and every other anubis value (V-1, V-2, V-3, V-5, V-9) is within its bar. The
only remaining shortfall is that inferno and dust2 were not measured (no inferno or dust2 demo and no CS2 install on
this machine, so the V-0 steam.inf/vpk probe is missing too). Whether an anubis-only GATE counts as a pass is open: see
PQ-4. T-17 doesn't start until PQ-4 is answered.

**PQ-4 answered (2026-12-23, option b):** the user uploaded more demos, now in `data/demos/` (read-only). **T-16b**
re-runs the gate with the chosen cell on inferno and dust2 (anubis carried in the same run), plus nuke and cache as
reference only, and writes a **new** GATE line under the 90 % V-4 bar below the old one. There is still no CS2 install,
so the V-0 steam.inf/vpk probe is `n/a` and the GATE line says so; it no longer blocks a pass. From here on, "the GATE
line" in later tasks means the T-16b line.

**T-16b result and D-15 (2026-12-23):** the T-16b GATE line reads `fail` only at the edge of two bars: V-2 (rule A)
438 / 484 / 484 ms and V-3 4.9 / 6.6 / 4.9° (inferno / anubis / dust2). V-1 96.4 / 93.8 / 94.2 %, V-4 96.4 / 92.6 /
92.7 %, V-5 95.3 / 95.1 / 95.0 % and V-9 passed on all three maps. The user chose "Relax the bars" (spec D-15): the
V-2 bar is now **400–750 ms** and the V-3 bar **4.5–13.0°**, upper bounds unchanged. Under these bars the recorded
numbers pass, with rule A (DQ-1 doesn't switch to B). The design defers to the spec for the bars, so no design change.
**T-16c** writes a dev-log line that re-reads the T-16b GATE as `GATE: pass` under D-15, without re-measuring and
without rewriting the recorded lines. From here on, "the GATE line" in later tasks means the T-16c line.

Critical path: T-14 → T-15 → T-16 → T-16b (gate) → T-16c (D-15 re-read) → T-17 → T-18 → T-19 → T-22 → T-23 → T-24 → T-25 → T-26 → T-27 → T-28 →
T-29 → T-30 → T-31. T-20/T-21 (setup CLI) only need T-19 and can run alongside T-22..T-29. T-32 waits for P-1.

Carried-over answers:
- PQ-1 is moot, because the head formula is H (D-7).
- PQ-2 = a (D-11): the verifier runs the live re-parse and walkthrough on the real `DATABASE_URL` only after the user's
  explicit OK.
- PQ-3 = a (D-11): the user sends Leetify's numbers for a match already in `data/demos/` (P-1 pending, V-8 doesn't
  block).
- DQ-1 = switch rules: if the LOS spike puts rule A outside 400–750 ms (D-15; was 450–750) on some demo while rule B is in range on every
  demo, rule B ships. T-26 implements whichever rule the GATE line names.

Fixed inputs:
- Demos (read-only, never modified; map names from the demo headers): `data/demos/3a064b52e02dbaab.dem` (de_inferno),
  `b613b969282fd665.dem` (de_anubis), `2d12d40e8645e03a.dem` (de_dust2); reference only: `f37dd29a1591af6f.dem`
  (de_nuke), `f76022830c1ae451.dem` (de_cache). `--me 76561198409905781`. The inferno demo named in earlier passes,
  `1bdc6da8df585b41.dem`, is not on this machine; `3a064b52e02dbaab.dem` replaces it.
- CS2 install: **not available on this machine** (PQ-4). The path used in earlier passes,
  `D:\SteamLibrary\steamapps\common\Counter-Strike Global Offensive`, does not exist; the steam.inf/vpk probe is n/a.
- Spike geometry (DQ-4): awpy-data release **2000955**, pinned. The download goes to
  `%LOCALAPPDATA%\cs2-coach-spike\download\2000955\` and the meshes are unpacked to
  `%LOCALAPPDATA%\cs2-coach-spike\maps\2000955\`. Both are outside the repo and outside `data/`.
- **Agents never write to `data/`.** Tests use `test/helpers/temp-data-dir.ts` and `TEST_DATABASE_URL`. Real-demo
  measurements (T-24, T-32) read the meshes from the spike folder, not from `data/maps/`.

## Milestones
- **M0 LOS spike and gate: T-14..T-16, T-16b, T-16c.** The dev log has V-0..V-7, V-9, the T-16b GATE line and the
  T-16c GATE line (pass under D-15), and V-8 is marked pending.
  Stop here on fail. No product code changes.
- **M1 Geometry and LOS engine: T-17..T-21.** Pure LOS modules, unit-tested on synthetic geometry, plus
  `npm run maps:setup` / `maps:status`. The parser doesn't use them yet.
- **M2 Parser v4: T-22..T-24.** Real demos parse to v4 with LOS spans, `ducked`, `hitgroup` and `geometryId`. Startup
  re-parses on a version or geometry-id change. Cost is measured.
- **M3 Analysis and coach: T-25..T-27.** `/aim` and `/insights` return the six stats plus `mapData` / `noMapData`, and
  the digest line is updated.
- **M4 Frontend: T-28, T-29.** The six stats and the no-map-data states on the Stats (aim) tab and on Insights, covered
  by e2e.
- **M5 Docs and verification: T-30, T-31, plus T-32 when P-1 arrives.**

## Tasks

### History: first pass (flag plus cone), done and superseded
The full steps of these three tasks are in git history and their results are in `dev-log.md`.

### T-1: Spike part 1: probes and v3 baseline  [M]  (complete; findings carried over)
- Results: hitgroup field `hitgroup` with the value `head`, velocity verdict A, 0 % unlinked hurts, v3 baseline
  2900 ms / 965,994 B, RSS +56–124 MB for the widened read. Files: `spike/spike.ts`, `spike/measure.ts`.
- [x] Done

### T-2: Spike part 2: flag first sight, V-1..V-4, TTD rule  [M]  (complete; method superseded by D-5)
- Results: TTD rule A (672 / 719 / 641 ms). Coverage 77.9 / 84.6 / 67.9 %, because the radar flag is missing.
- [x] Done

### T-3: Spike part 3: V-5..V-7, head formula, GATE  [M]  (complete; `GATE: fail`; superseded by T-14..T-16)
- Results: head formula H (13.9–17.4 %), V-7 within budget, `GATE: fail` on V-1. The user chose "Add map line of sight
  now" (D-5).
- [x] Done

### Dropped first-pass tasks
- ~~T-4~~ dropped: the parser types for `firstSight`/`flagStart`/`lateHit` are retired by D-5 and ADR-6. Replaced by T-22.
- ~~T-5~~ dropped: the `first-sight.ts` cone module is retired (design "Retired"). Replaced by T-17..T-18.
- ~~T-6~~ dropped: the flag-based parser wiring. Replaced by T-23.
- ~~T-7~~ dropped: the version bump and re-parse without a geometry id. Replaced by T-24.
- ~~T-8~~ dropped: the shot pass over flag windows. Replaced by T-25.
- ~~T-9~~ dropped: the flag-based selection with `lateHit`. Replaced by T-26/T-27.
- ~~T-10~~, ~~T-11~~ dropped: no no-map-data states. Replaced by T-28/T-29.
- ~~T-12~~ dropped: replaced by T-30/T-31.
- ~~T-13~~ dropped: replaced by T-32.

### M0: LOS spike (gates everything)

### T-14: Spike: fetch and verify the geometry, V-0 probes  [M]
- Refs: FR-1, FR-2, FR-4, FR-6, FR-20 (V-0), ADR-1, ADR-10, DQ-4, R-3, R-6
- Depends on: T-3
- Files:
  - `docs/aim-leetify-alignment/spike/fetch-geometry.ts` (new)
  - `docs/aim-leetify-alignment/spike/los-spike.ts` (new, V-0 part)
  - `docs/aim-leetify-alignment/dev-log.md`
- Steps:
  1. `fetch-geometry.ts --release 2000955 --out <download dir> --maps <maps dir>`. It uses Node only (built-in `fetch`,
     `crypto`, `zlib`) and lives in the repo, which is a different folder from the download.
     - It downloads `manifest.json` and `geometry.zip` of release 2000955 (assets from
       `https://api.github.com/repos/pnxenopoulos/awpy-data/releases/tags/2000955`) into a **new, empty**
       `%LOCALAPPDATA%\cs2-coach-spike\download\2000955\`.
     - It computes the zip's SHA-256 and compares it with `manifest.sha256`. On a mismatch it stops with exit 1: that
       is a spike fail, and nothing is extracted.
     - It reads the zip's central directory itself and extracts only entries that match `^[a-z0-9_]+\.mesh$` (no path
       separators), using `zlib.inflateRawSync`, to `%LOCALAPPDATA%\cs2-coach-spike\maps\2000955\`. Any other entry is
       skipped and listed. Each mesh is checked: AWMH magic, version 1, and counts that match the file size. Each map
       must be ≤ 100 MB and all maps together ≤ 1 GB. Nothing from the zip is executed.
     - It prints the SHA-256, the zip bytes, the manifest fields (`client_version`, `buildid`, `patch_version`) and the
       list of extracted files with their bytes.
  2. In `los-spike.ts`, add the V-0 part. Use a prototype `readMesh` and a prototype BVH inside the spike file (ADR-10).
     The spike may import v3 `parseDemo` and `aim.ts` read-only.
     - Per library map: mesh bytes, triangle count, load ms, BVH build ms, RSS delta.
     - Per demo: run `parseEvents` for `smokegrenade_detonate` / `smokegrenade_expired` and record their field names,
       whether x/y/z and `entityid` are present, the count per demo (warmup excluded) and the share of detonations
       with a matched expiry.
     - `parseHeader` fields: does any field carry a build id?
     - `steam.inf` `ClientVersion` (from `--cs2`) compared with the mesh release.
  3. Record everything in `dev-log.md` under "T-14".
- Tests: TS-180 (partial)
- Verify (PowerShell, from `backend/`):
  - `$env:NODE_PATH='node_modules'; node -r ts-node/register/transpile-only ../docs/aim-leetify-alignment/spike/fetch-geometry.ts --release 2000955 --out "$env:LOCALAPPDATA\cs2-coach-spike\download\2000955" --maps "$env:LOCALAPPDATA\cs2-coach-spike\maps\2000955"`
  - `$env:NODE_PATH='node_modules'; node --max-old-space-size=4096 -r ts-node/register/transpile-only ../docs/aim-leetify-alignment/spike/los-spike.ts ../data/demos/1bdc6da8df585b41.dem ../data/demos/b613b969282fd665.dem ../data/demos/2d12d40e8645e03a.dem --me 76561198409905781 --maps "$env:LOCALAPPDATA\cs2-coach-spike\maps\2000955" --cs2 "D:\SteamLibrary\steamapps\common\Counter-Strike Global Offensive" --v0-only`
  - `git status --porcelain backend frontend data` shows nothing new from this task. `git status --porcelain` lists no
    `.mesh` or `.zip` file.
- Done when:
  1. The dev log has the SHA-256 (with a match against the manifest), the zip bytes, the extracted file list, and for
     `de_inferno`, `de_anubis` and `de_dust2` the bytes, triangles, load ms, build ms and RSS delta.
  2. The dev log has the smoke field names, counts and match share per demo, the `parseHeader` finding and the
     `ClientVersion` comparison.
  3. Nothing was written to the repo outside `docs/aim-leetify-alignment/` and nothing to `data/`. A missing mesh for
     one of the three maps, or a checksum mismatch, is written down as a spike fail and work goes to the GATE (T-16).
- [x] Done (anubis only, user-approved scope change; see dev-log T-14)

### T-15: Spike: LOS loop, V-1..V-5 and V-7 sensitivity  [L]
- Refs: FR-8, FR-20 (V-1..V-5, V-7), A-3..A-7, A-9, ADR-2, ADR-3, ADR-7, D-6, DQ-1
- Depends on: T-14
- Files: `docs/aim-leetify-alignment/spike/los-spike.ts`, `docs/aim-leetify-alignment/dev-log.md`
- Steps:
  1. In the spike, prototype the design's §LOS engine:
     - `eye` 64 / 46 (`duck_amount > 0.5`);
     - the six `TARGET_POINTS` from the design table;
     - `inFov` with half-angles 53 / 37 and yaw wrap;
     - smoke spheres r 144, centre +40, from detonate to expire (paired by `entityid`, or else the first expiry within
       32 units; without an expiry, 22 s);
     - `visibleAt` in the order head, chest, gun, pelvis, feet, with the head-to-head segment cached per pair per tick;
     - spans merged at `LOS_MERGE_SEC` 0.25, never across a round boundary.

     The pose comes from one `parseTicks` call on the v3 `visTicks(rounds, 2)` grid with `structOfArrays: true` and
     props `X, Y, Z, pitch, yaw, duck_amount, is_alive, team_num, approximate_spotted_by`. The last prop is for the V-5
     cross-check only.
  2. Use the T-1 definition of an eligible kill. The first hit comes from `engagements()` in `analysis/aim.ts`.
     - Rule A: the latest LOS span of (P, E, round) with `start < first hit` and `end + 3 s ≥ first hit`.
     - Rule B: the rule A span, chained back over earlier spans of the pair with gaps under 3 s, using the first span's
       start.
     - Skip rules (non-firearm at FS, blind at FS, wallbang/smoke kill) as in T-2.
  3. Report per demo:
     - **V-1**: coverage, meaning a LOS FS strictly before the first damage, as a % of eligible kills.
     - **V-2**: the pooled TTD median for fights under 1 s, under rule A and rule B, and the share of fights ≥ 1 s.
       Apply DQ-1: A, unless A is outside 400–750 (D-15; 450–750 when this task ran) on some demo and B is inside on every demo.
     - **V-3**: the pooled placement median.
     - **V-4**: the share of eligible kills where the killer has LOS to the victim at the kill tick or within the 2 grid
       ticks before it. Also the share of wallbang kills with no LOS.
     - **V-5**: the share of radar-flag spans (merged at 0.25 s) that overlap a LOS span, and the median and p90 of
       (flag start − LOS FS) for the overlapping spans.
  4. **V-7**:
     - V-1..V-4 for FOV yaw 45 / 53 × target points body (first 5) / body+gun;
     - reported, not gated: `LOS_MERGE_SEC` 0.25 vs 0.5, and feet at 12 vs 4.
     - Choose the cell: keep 53 + body+gun if it passes every bar. Otherwise take the passing cell with the highest
       minimum V-1, and on a tie the default. Record the reason.
  5. Record the tables in `dev-log.md` under "T-15".
- Tests: TS-180 (partial)
- Verify: the T-14 spike command without `--v0-only`, plus `--fov 45,53 --points body,body+gun`. Raw output goes to
  `docs/aim-leetify-alignment/spike/los-output.txt`. `git status --porcelain backend frontend data` shows nothing from
  this task.
- Done when:
  1. The dev log has V-1, V-2 (A and B, share ≥ 1 s), V-3, V-4 (plus wallbangs) and V-5 per demo for the chosen cell,
     and the 4-cell V-7 table.
  2. The chosen `FOV_HALF_YAW_DEG`, the target-point set, `LOS_MERGE_SEC`, the feet height and the TTD rule are named,
     each with a reason.
- [x] Done (anubis only, user-approved scope change; V-4 misses its bar with smoke on, see dev-log T-15)

### T-16: Spike: V-6, V-9, GATE line  [M]
- Refs: FR-6, FR-14, FR-20 (V-6, V-8, V-9), D-2, A-14, A-15, ADR-3, ADR-4
- Depends on: T-15
- Files: `docs/aim-leetify-alignment/spike/los-spike.ts`, `spike/los-output.txt`, `docs/aim-leetify-alignment/dev-log.md`,
  `docs/aim-leetify-alignment/plan.md` (Status line only, on fail)
- Steps:
  1. **V-6**, with the chosen cell, for the match and for `--me`, each **with and without smoke**:
     - in-sight accuracy (window `[start, end + 1 s]`);
     - spray (3+ rifle shots, same weapon, gaps ≤ 200 ms, in sight);
     - head H (head hits ÷ hits, AWP excluded, neck not head);
     - counter-strafing (rifle, in sight, not ducked, velocity speed ≤ 0.34 × `MAX_SPEED`, > 1.5× dropped);
     - all-shots accuracy and the share of shots kept.

     Mark each value against 21–46 / 17–53 / 5–24 / 65–90 / 14–30 %. These marks are reference only and don't gate.
  2. **V-9**:
     - the LOS loop ms per demo (single-threaded);
     - the total extra parse time against the 2900 ms v3 median, where extra = pose read delta + mesh load + BVH build
       + LOS loop + detail delta;
     - child peak RSS (`process.resourceUsage().maxRSS`) in a fresh process per demo;
     - the LOS span count and JSON bytes (about `JSON.stringify` of the spans) plus `ducked`/`hitgroup` bytes, scaled to
       30 rounds;
     - geometry bytes per map and in total.

     If the extra time is over 25 s, run again with `worker_threads` (ADR-3 B) and report that too.
  3. Write the GATE line in `dev-log.md`, exactly in this form:
     `GATE: pass|fallback pass|fail — V-1 inferno <x>%, anubis <y>%, dust2 <z>%; V-2 (rule <A|B>) <a>/<b>/<c> ms; V-3 <a>/<b>/<c>°; V-4 <a>/<b>/<c>%; V-5 <a>/<b>/<c>%; V-9 +<t> s, +<s> MB (30 rds), peak <r> MB, geometry <g> MB; los=<single|workers>; params FOV_HALF_YAW_DEG=<n> FOV_HALF_PITCH_DEG=<n> TARGET_POINTS=<body|body+gun> LOS_MERGE_SEC=<n> FEET_Z=<n> SMOKE=<on|off-missing>`
     - Pass: V-0 done, V-1 ≥ 90 % on each demo, V-2 400–750, V-3 4.5–13.0° (D-15; 450–750 and 5.0–13.0° when
       this task ran), V-4 ≥ 90 %, V-5 ≥ 85 % on each demo, and
       V-9 within FR-6 (≤ 100 MB per map, ≤ 1 GB total, ≤ 2 GB peak) and FR-14 (≤ +30 s, ≤ +1 MB).
     - Fallback pass: as for pass, but V-1 is 85–90 % on some demo.
     - Fail: anything else, including geometry missing for one of the three maps or a checksum mismatch.
  4. Mark V-8 "pending (P-1)".
  5. **On fail:** set this plan's Status to `Needs answers`, stop, and return the numbers with options to the user.
     T-17 and later don't start.
- Tests: TS-180
- Verify: the T-15 command. Check the GATE line against the format above. `git status --porcelain backend frontend
  data` shows nothing from M0.
- Done when:
  1. The dev log has V-6 (with and without smoke) and V-9 per demo.
  2. One GATE line in the form above, and V-8 marked pending.
  3. On fail: the plan Status is `Needs answers` and no file under `backend/`/`frontend/` has changed.
- [x] Done (anubis only, user-approved scope change; GATE reads fail, see dev-log T-16)

### T-16b: Spike: gate re-run on inferno and dust2 (PQ-4 = b), new GATE line  [M]
- Refs: FR-6, FR-14, FR-20 (V-0..V-6, V-9), PQ-4, ADR-3, ADR-7, DQ-1
- Depends on: T-16
- Files: `docs/aim-leetify-alignment/spike/los-spike.ts` (only if a flag or a map-name fix is needed),
  `docs/aim-leetify-alignment/spike/los-output.txt` (append), `docs/aim-leetify-alignment/dev-log.md`,
  `docs/aim-leetify-alignment/plan.md` (T-16b checkbox; Status line only, on fail)
- Inputs (read-only): `data/demos/3a064b52e02dbaab.dem` (inferno), `data/demos/2d12d40e8645e03a.dem` (dust2),
  `data/demos/b613b969282fd665.dem` (anubis, re-run in the same pass for one consistent table); optional reference:
  `data/demos/f37dd29a1591af6f.dem` (nuke), `data/demos/f76022830c1ae451.dem` (cache). Meshes: the
  `de_inferno`, `de_dust2`, `de_nuke` and `de_cache` meshes T-14 already extracted to
  `%LOCALAPPDATA%\cs2-coach-spike\maps\2000955\` (no new download). Fixed cell from T-15/T-16, not re-chosen:
  `FOV_HALF_YAW_DEG=53 FOV_HALF_PITCH_DEG=37 TARGET_POINTS=body+gun LOS_MERGE_SEC=0.25 FEET_Z=12 SMOKE=on` (design
  sphere r 144), TTD rule per DQ-1.
- Steps:
  1. Check the inputs: the five `.dem` files exist, and `de_inferno.mesh`, `de_dust2.mesh` (and, for the optional
     maps, `de_nuke.mesh`, `de_cache.mesh`) exist in the spike maps folder. Record the map name each demo header
     reports. A missing mesh for inferno or dust2 is a gate fail (step 6). A missing nuke/cache mesh just drops that map.
     Never open a `.dem` file for writing and never write under `data/`.
  2. **V-0 (without install)** for inferno and dust2 (and nuke/cache if included): run the spike with `--v0-only` to
     record the smoke event field names, x/y/z and `entityid` presence, the count per demo (warmup excluded), the
     matched-expiry share and the `parseHeader` build finding, as in T-14. Do not pass `--cs2` (no install). If the
     spike requires it, make the flag optional in `los-spike.ts` and record that as a minor deviation. The
     steam.inf/vpk probe is recorded as `n/a (no CS2 install, PQ-4)`. If smoke events are missing on a demo, record it;
     the GATE line then says `SMOKE=off-missing` for that run.
  3. **V-1..V-5** at the fixed cell on inferno, anubis and dust2 in one run (`--fov 53 --points body+gun --no-v0`):
     V-1 coverage, V-2 rule A and B medians plus the share ≥ 1 s, V-3 placement median, V-4 (plus the no-LOS wallbang
     share) and V-5 overlap share with median/p90 lead. Apply DQ-1 across the three gated demos. The V-7 grid is not
     re-run. The anubis values should match T-15 within rounding. If they don't, stop and record the difference before
     going on, because it means the spike changed.
  4. **V-6 and V-9** for inferno and dust2 as in T-16 (`--t16`, then `--lean` in a fresh process per demo for the
     peak RSS). V-6 is reference only. If `--me 76561198409905781` is not a player in a demo, report V-6 for the match
     only and mark "me" as n/a; the gated values (V-1..V-5, V-9) do not depend on `--me`. Anubis V-6/V-9 are carried
     over from T-16 and not re-measured. If the extra time on any demo is over 25 s, also run with `worker_threads`
     (ADR-3 B) as T-16 step 2 says.
  5. **Optional, reference only (nuke, cache):** if both meshes exist, run steps 3 and 4 (V-9 `--lean` only) on them
     too, but only if the combined extra run time stays under about 10 minutes. Record them in a separate table headed
     "Reference maps (not gated)". They do not enter the GATE line. A value outside its bar on nuke or cache is flagged
     in the dev log and in the hand-off, and does not change the GATE verdict.
  6. Write a **new** GATE line in `dev-log.md` under a heading "T-16b GATE (90 % V-4 bar)". Do not edit, move or
     delete the T-16 GATE line. Use the T-16 format with all three maps filled, and add the V-0 note at the end:
     `GATE: pass|fallback pass|fail — V-1 inferno <x>%, anubis <y>%, dust2 <z>%; V-2 (rule <A|B>) <a>/<b>/<c> ms; V-3 <a>/<b>/<c>°; V-4 <a>/<b>/<c>%; V-5 <a>/<b>/<c>%; V-9 +<t> s, +<s> MB (30 rds), peak <r> MB, geometry <g> MB; los=<single|workers>; params FOV_HALF_YAW_DEG=53 FOV_HALF_PITCH_DEG=37 TARGET_POINTS=body+gun LOS_MERGE_SEC=0.25 FEET_Z=12 SMOKE=<on|off-missing>; V-0 steam.inf/vpk n/a (no CS2 install)`
     - The order is always inferno/anubis/dust2. V-9 uses the worst demo: the highest extra time, the highest MB per
       30 rounds, the highest lean peak RSS. Geometry is the sum of the three gated meshes in MB, written the way T-16
       writes MB (bytes ÷ 1,048,576, so anubis is 6.54).
     - Pass: V-1 ≥ 90 % on each demo, V-2 400–750 ms, V-3 4.5–13.0° (D-15; 450–750 ms and 5.0–13.0° when this task
       ran), **V-4 ≥ 90 %** on each demo, V-5 ≥ 85 % on each
       demo, V-9 within FR-6 (≤ 100 MB per map, ≤ 1 GB total, ≤ 2048 MB lean peak) and FR-14 (≤ +30 s, ≤ +1 MB).
       V-0 counts as done with the mesh checks, smoke probes and `parseHeader` finding; the missing install probe does
       not block (PQ-4).
     - Fallback pass: as pass, but V-1 is 85–90 % on some demo.
     - Fail: anything else, including a missing inferno or dust2 mesh.
  7. **On pass or fallback pass:** tick T-16b. Status stays `Ready to implement` and T-17 is next.
     **On fail:** set this plan's Status to `Needs answers`, stop, and return the numbers per map (and the smoke
     r 144 / r 100 / off sensitivity for any map whose V-4 fails, using the T-15 `--smoke-r` diagnostic) with options.
     T-17 doesn't start.
- Tests: TS-180 (re-run part)
- Verify (PowerShell, from `backend/`, with `$env:NODE_PATH='node_modules'`; `$m = "$env:LOCALAPPDATA\cs2-coach-spike\maps\2000955"`):
  - `node --max-old-space-size=4096 -r ts-node/register/transpile-only ../docs/aim-leetify-alignment/spike/los-spike.ts ../data/demos/3a064b52e02dbaab.dem ../data/demos/2d12d40e8645e03a.dem --me 76561198409905781 --maps $m --v0-only`
  - `node --expose-gc --max-old-space-size=4096 -r ts-node/register/transpile-only ../docs/aim-leetify-alignment/spike/los-spike.ts ../data/demos/3a064b52e02dbaab.dem ../data/demos/b613b969282fd665.dem ../data/demos/2d12d40e8645e03a.dem --me 76561198409905781 --maps $m --fov 53 --points body+gun --no-v0`
  - Per demo (inferno, then dust2), each in a fresh process: the same command with one demo and `--no-v0 --t16`, then
    again with `--no-v0 --t16 --lean`.
  - Optional: the two commands above with `../data/demos/f37dd29a1591af6f.dem ../data/demos/f76022830c1ae451.dem`.
  - `git status --porcelain backend frontend data` shows nothing. `git status --porcelain` lists no `.mesh` or `.zip`.
    The five `.dem` files keep their size and modified time.
- Done when:
  1. The dev log has, for inferno and dust2, the V-0 smoke and header findings (install probe marked n/a), V-1..V-5 at
     the fixed cell, V-6 (match, and me where present) and V-9; anubis V-1..V-5 match T-15 within rounding.
  2. One new GATE line in the format above, under the T-16b heading, with the T-16 GATE line unchanged above it;
     nuke/cache, if run, are in a separate "not gated" table.
  3. On fail: the plan Status is `Needs answers` and no file under `backend/`, `frontend/` or `data/` has changed.
- [x] Done (GATE reads fail on V-2 inferno 438 ms and V-3 4.9° on inferno and dust2; see dev-log T-16b)

### T-16c: Record the T-16b GATE as pass under D-15  [S, a few minutes]
- Refs: FR-20, spec D-15, DQ-1
- Depends on: T-16b
- Files: `docs/aim-leetify-alignment/dev-log.md` (append only), `docs/aim-leetify-alignment/plan.md` (T-16c checkbox
  only)
- Steps:
  1. Append, at the end of `dev-log.md`, a section `## T-16c: T-16b GATE re-read under D-15 — DONE (GATE: pass)`.
     Do not edit, move or delete the T-16 or T-16b GATE lines or anything else above it. No code change, no spike run,
     no re-measurement.
  2. In it, state: the user's decision (spec D-15, 2026-12-23, "Relax the bars"): V-2 bar 450–750 → 400–750 ms, V-3
     bar 5.0–13.0° → 4.5–13.0°, upper bounds and all other bars unchanged. Then check each recorded T-16b value against
     its bar in one line each: V-1 96.4/93.8/94.2 % (≥ 90), V-2 rule A 438/484/484 ms (400–750; DQ-1 keeps rule A),
     V-3 4.9/6.6/4.9° (4.5–13.0), V-4 96.4/92.6/92.7 % (≥ 90), V-5 95.3/95.1/95.0 % (≥ 85), V-9 +15.0 s, +0.29 MB,
     peak 1409 MB, geometry 20.2 MB (≤ +30 s, ≤ +1 MB, ≤ 2048 MB, ≤ 100 MB per map / ≤ 1 GB), V-0 install probe n/a
     (does not block, PQ-4).
  3. Under a heading `### T-16c GATE (D-15 bars)`, write one line, copying the T-16b numbers unchanged:
     `GATE: pass — V-1 inferno 96.4%, anubis 93.8%, dust2 94.2%; V-2 (rule A) 438/484/484 ms; V-3 4.9/6.6/4.9°; V-4 96.4/92.6/92.7%; V-5 95.3/95.1/95.0%; V-9 +15.0 s, +0.29 MB (30 rds), peak 1409 MB, geometry 20.2 MB; los=single; params FOV_HALF_YAW_DEG=53 FOV_HALF_PITCH_DEG=37 TARGET_POINTS=body+gun LOS_MERGE_SEC=0.25 FEET_Z=12 SMOKE=on; V-0 steam.inf/vpk n/a (no CS2 install); bars per D-15 (V-2 400–750 ms, V-3 4.5–13.0°), numbers from T-16b, not re-measured`
     Before writing it, compare every number with the T-16b GATE line in the dev log. If any differs from the values
     in step 2, stop, leave the plan Status alone, and report the difference instead.
  4. Note that the TTD rule is A and the chosen cell (above) is final for T-17 onward. Tick T-16c in this plan.
- Tests: none (TS-180 is covered by T-16b)
- Verify: `git status --porcelain backend frontend data` shows nothing. `git diff docs/aim-leetify-alignment/dev-log.md`
  shows only added lines at the end of the file. Grep `dev-log.md` for `^\`GATE:` and see the T-16 and T-16b lines
  unchanged plus one new `GATE: pass` line last.
- Done when:
  1. `dev-log.md` ends with the T-16c section and one `GATE: pass` line whose numbers equal the T-16b GATE line.
  2. The diff of `dev-log.md` has no removed or changed lines, and nothing under `backend/`, `frontend/` or `data/`
     changed.
- [x] Done

### M1: Geometry and LOS engine

### T-17: LOS engine: mesh reader and BVH  [M]
- Refs: FR-6, FR-8, ADR-2, R-5, R-11
- Depends on: T-16c (the T-16c GATE line reads `pass` under the D-15 bars)
- Files: `backend/src/parser/los/mesh.ts` (new), `backend/src/parser/los/bvh.ts` (new), `backend/test/los.test.ts` (new)
- Steps:
  1. `mesh.ts`: `readMesh(buf: Buffer): { verts: Float32Array; tris: Uint32Array }` reads little-endian `AWMH`, `u32`
     version 1, nVerts, nTris, the verts and the tris. It throws `Error('Not an AWMH v1 mesh')` on a wrong magic or
     version, `'Mesh size does not match its header'` on a count/size mismatch, and `'Mesh index out of range'`. Add an
     exported `writeMesh(verts, tris): Buffer` for tests and the setup tests.
  2. `bvh.ts`: `buildBvh(mesh)` with binned SAH (12 bins, ≤ 4 triangles per leaf), de-indexed triangle `Float32Array`
     (9 floats each), node `Float32Array` AABBs plus an `Int32Array` for child/leaf offset and count. Then
     `segmentBlocked(bvh, ax, ay, az, bx, by, bz): boolean`: any-hit, slab test, nearer child first, Möller–Trumbore in
     both windings, `t ∈ [ε/len, 1 − ε/len]` with ε = 1 unit, a preallocated `Int32Array` stack, and no allocation per
     call. Degenerate triangles never hit.
  3. Port from the spike prototype. Keep the behaviour the spike measured.
- Tests: TS-181, TS-182
- Verify:
  - `cd backend && node --test --test-name-pattern="TS-18[12]" -r ts-node/register/transpile-only test/los.test.ts`
  - `cd backend && npm test`
  - `cd backend && npm run build`
- Done when:
  1. TS-181 and TS-182 pass, including the 2,000-segment brute-force equivalence.
  2. Neither module imports `@laihoe/demoparser2`, `fs` or `storage.ts`, and the build passes.
- [x] Done

### T-18: LOS engine: sight test, smoke, spans, constants  [M]
- Refs: FR-8, FR-10, FR-13, A-4..A-7, A-9, ADR-3, ADR-7, D-14, spec definitions "Eye point", "Target points", "In
  field of view", "Visible at tick t", "LOS span"
- Depends on: T-17
- Files: `backend/src/parser/los/sight.ts` (new), `backend/src/parser/constants.ts`, `backend/test/los.test.ts`
- Steps:
  1. `constants.ts`: add `LOS_MERGE_SEC`, `FOV_HALF_YAW_DEG`, `FOV_HALF_PITCH_DEG`, `EYE_Z` 64, `EYE_Z_DUCKED` 46,
     `DUCK_THRESHOLD` 0.5, `TARGET_POINTS` (the design table, with the feet height from the GATE line), `SMOKE_RADIUS`
     144, `SMOKE_Z_OFFSET` 40 and `SMOKE_MAX_SEC` 22. Use the values from the GATE line. Rewrite the header comment:
     "Every constant in this file changes parser output: changing one needs a MATCH_DATA_VERSION bump." Leave
     `MATCH_DATA_VERSION = 3` and `SIGHTING_GAP_SEC` alone for now (T-23 and T-24 change them).
  2. `sight.ts` (pure, no demoparser import):
     - `Pose = { x, y, z, pitch, yaw, duck }`;
     - `eye(p)`, `targetPoints(e)` (six points; feet ±9 across E's yaw; gun 30 forward and 6 right);
     - `inFov(p, point, halfYaw = FOV_HALF_YAW_DEG, halfPitch = FOV_HALF_PITCH_DEG)` (pitch positive looking down);
     - `SmokeCloud`, `segmentHitsSmoke(ax..bz, cloud)` (closest-point distance ≤ r), active for `from ≤ t < to`;
     - `visibleAt(p, e, t, world, smokes, cache?)` in the order head, chest, gun, pelvis, feet; skip points outside the
       FOV; test smoke first, then the BVH; return on the first clear point;
     - `computeLosSpans(pose: PoseColumns, grid: { tick: number; round: number }[], world, smokes, mergeTicks =
       LOS_MERGE_SEC * 64): { round, player, enemy, start, end }[]`. Alive T/CT lists come from `is_alive`/`team_num`.
       Both directions are tested per opposite pair, and the head-to-head result is cached per pair per tick. Spans
       close at each round end. Output is sorted by `(round, start, player, enemy)`.
  3. If the GATE line says `los=workers`, the worker split (rounds over `min(4, cpus-1)` `worker_threads`, BVH in a
     `SharedArrayBuffer`) goes into `computeLosSpans` behind the same signature. TS-186 runs on both paths. Size goes
     from M to L.
- Tests: TS-183, TS-184, TS-185, TS-186
- Verify:
  - `cd backend && node --test --test-name-pattern="TS-18[3-6]" -r ts-node/register/transpile-only test/los.test.ts`
  - `cd backend && npm test`
  - `cd backend && npm run build`
- Done when:
  1. TS-183..TS-186 pass.
  2. `sight.ts` has no demoparser, `fs` or `storage` import. `MATCH_DATA_VERSION` is still 3.
- [x] Done

### T-19: Map geometry loader, `DIRS.maps`, `cs2Dir()`  [S]
- Refs: FR-5, FR-7, FR-9, ADR-4, ADR-5, R-11
- Depends on: T-17
- Files:
  - `backend/src/parser/los/map-geometry.ts` (new)
  - `backend/src/storage.ts`, `backend/src/config/env.ts`
  - `backend/test/los.test.ts`
- Steps:
  1. `map-geometry.ts`:
     - `geometryPath(mapsDir, map)` returns `path.join(mapsDir, map + '.mesh')`, or `null` when `map` doesn't match
       `^[a-z0-9_]+$`.
     - `geometryId(file)` is the first 16 hex characters of the SHA-256 of the file, or `null` when the file is
       missing. It is memoised on `(path, size, mtimeMs)`.
     - `loadWorld(mapsDir, map)` returns `{ id, bvh } | null`. It returns `null` for a missing file or a bad name. A
       `readMesh` error is re-thrown as `Error('Map data for <map> is damaged; run npm run maps:setup again')`.
  2. `storage.ts`: add `maps: path.join(DATA_DIR, 'maps')` to `DIRS`. The backend creates the empty folder at startup,
     like the other `DIRS`.
  3. `env.ts`: add `cs2Dir(): string | undefined` (reads `process.env.CS2_DIR` at call time).
- Tests: TS-187
- Verify:
  - `cd backend && node --test --test-name-pattern="TS-187" -r ts-node/register/transpile-only test/los.test.ts`
  - `cd backend && npm test`
  - `cd backend && npm run build`
- Done when:
  1. TS-187 passes. `los.test.ts` imports `./helpers/temp-data-dir` first and writes only under its temp folder.
  2. `grep -n "CS2_DIR" backend/src` matches only inside `env.ts` function bodies.
- [x] Done

### T-20: `npm run maps:setup` (download, offline zip, `--dir`)  [M]
- Refs: FR-2, FR-3, FR-4, FR-5, FR-6, ADR-1, ADR-11, DQ-5, DQ-6, R-13
- Depends on: T-19
- Files:
  - `backend/src/maps/maps-setup.ts` (new: zip reader, checks, install; pure enough to test)
  - `backend/src/maps/maps-cli.ts` (new: argument parsing and printing)
  - `backend/package.json` (scripts)
  - `backend/test/maps-setup.test.ts` (new)
- Steps:
  1. Put the code under `src/maps/`, not `backend/scripts/`. `tsconfig.json` includes only `src/**`, so this is the
     only way `npm run build` typechecks it (see Upstream feedback). Scripts:
     `"maps:setup": "ts-node --transpile-only src/maps/maps-cli.ts setup"` and
     `"maps:status": "ts-node --transpile-only src/maps/maps-cli.ts status"`.
  2. `readZipEntries(buf)`: the end-of-central-directory record, the central directory, local headers, methods 0
     (stored) and 8 (`zlib.inflateRawSync`). It rejects ZIP64 and encrypted entries with a clear message.
  3. `installMaps({ zip, manifest, mapsDir, cs2Dir?, now })` (manifest = the parsed JSON):
     - checks SHA-256(zip) == `manifest.sha256`, or throws `'Checksum mismatch: the download is damaged or changed'`
       and writes nothing;
     - extracts the entries matching `^[a-z0-9_]+\.mesh$` and lists the rest as skipped;
     - checks each mesh with `readMesh` and enforces ≤ 100 MB per map and ≤ 1 GB in total before writing anything;
     - writes each mesh as `<map>.mesh.tmp`, then renames it;
     - with `cs2Dir`: reads `game/csgo/steam.inf` `ClientVersion` and `fs.statSync` of each
       `game/csgo/maps/<map>.vpk` (read-only);
     - writes `maps.json` `{ source: 'awpy-data', release, buildid, patchVersion, installedAt, cs2ClientVersion?, maps:
       { [map]: { bytes, id, vpkSize?, vpkMtimeMs? } } }`;
     - **if the manifest's release equals the installed release and every id matches**, changes nothing and reports
       "already up to date" (ADR-12).
  4. `importDir({ dir, mapsDir, cs2Dir? })`: the same checks per `.mesh`, `source: 'local'`.
  5. The CLI:
     - `setup` with no options: fetch the latest release from
       `https://api.github.com/repos/pnxenopoulos/awpy-data/releases/latest`, or `--release <id>`, then the manifest
       and the zip, then `installMaps`;
     - `--zip <file> --manifest <file>`: offline;
     - `--dir <folder>`: `importDir`;
     - `--cs2 <dir>` overrides `cs2Dir()`;
     - `mapsDir` = `DIRS.maps`, with `--maps-dir <dir>` as an override for tests and manual tries.
     - It prints the installed maps, the release and "Restart the backend to re-parse affected demos". On error it
       exits 1. Network is used only by `setup` without `--zip`/`--dir`.
- Tests: TS-188
- Verify:
  - `cd backend && node --test --test-name-pattern="TS-188" -r ts-node/register/transpile-only test/maps-setup.test.ts`
  - `cd backend && npm test`, `cd backend && npm run build`
  - Smoke run against the spike download into a scratch folder (never `data/`): `cd backend && npm run maps:setup -- --zip "$env:LOCALAPPDATA\cs2-coach-spike\download\2000955\geometry.zip" --manifest "$env:LOCALAPPDATA\cs2-coach-spike\download\2000955\manifest.json" --maps-dir "$env:LOCALAPPDATA\cs2-coach-spike\setup-try" --cs2 "D:\SteamLibrary\steamapps\common\Counter-Strike Global Offensive"` → exit 0, and `maps.json` lists at least `de_inferno`, `de_anubis` and `de_dust2`.
- Done when:
  1. TS-188 passes. The tests build their zips in memory and use no network.
  2. The smoke run gives exit 0, and the mesh ids it prints equal `geometryId` of the spike meshes.
  3. No new npm dependency (`git diff backend/package.json` shows only the two scripts).
- [x] Done

### T-21: `npm run maps:status` (update detection, warning only)  [M]
- Refs: FR-2, R-3, ADR-12, DQ-7
- Depends on: T-20
- Files: `backend/src/maps/maps-setup.ts`, `backend/src/maps/maps-cli.ts`, `backend/test/maps-setup.test.ts`
- Steps:
  1. `mapsStatus({ mapsDir, cs2Dir?, latestRelease? }): { lines: string[]; warnings: number }`:
     - no `maps.json` and no `.mesh` → "No map data installed. Run npm run maps:setup.";
     - `cs2ClientVersion` now ≠ the recorded release → warn "The game (<v>) is newer than the map data (<release>).
       Run npm run maps:setup again when a newer release exists.";
     - a vpk size or mtime ≠ the recorded value → warn per map "<map> changed since the map data was made";
     - `latestRelease` given and equal to the installed release → "no newer map data published yet; keeping release
       <id>";
     - without `cs2Dir` → "CS2_DIR not set: install comparison skipped".
  2. CLI `status [--online] [--cs2 <dir>]`: `--online` fetches the latest release id. The exit code is always 0 (a
     warning only). The same warnings are printed at the end of `setup`.
- Tests: TS-189
- Verify:
  - `cd backend && node --test --test-name-pattern="TS-189" -r ts-node/register/transpile-only test/maps-setup.test.ts`
  - `cd backend && npm run maps:status -- --maps-dir "$env:LOCALAPPDATA\cs2-coach-spike\setup-try" --cs2 "D:\SteamLibrary\steamapps\common\Counter-Strike Global Offensive"` → exit 0 with no warnings (the install is 2000955)
  - `cd backend && npm run build`
- Done when:
  1. TS-189 passes.
  2. The live status against the scratch folder prints no stale warning and exits 0.
- [x] Done

### M2: Parser v4

### T-22: Types, test builders, `normalizeHitgroup`, smoke pairing  [S]
- Refs: FR-7, FR-11, FR-12, D-9, ADR-6, design §Data model
- Depends on: T-18
- Files:
  - `backend/src/types.ts`, `frontend/src/app/types.ts`
  - `backend/src/parser/parse-demo.ts`
  - `backend/test/helpers/match-builders.ts`
  - `backend/test/parse-aim.test.ts`
- Steps:
  1. In both `types.ts` files:
     - add `HitGroup` (`'head'|'neck'|'chest'|'stomach'|'left_arm'|'right_arm'|'left_leg'|'right_leg'|'generic'`);
     - add `Hurt.hitgroup`, `Shot.ducked` and `MatchData.geometryId: string | null`;
     - change the `Sighting` doc comment to the design text (LOS span, `start` = FS).
     - `AimMetrics` doesn't change yet (that is T-26).
  2. `parse-demo.ts`:
     - export `normalizeHitgroup(v: unknown): HitGroup`, which maps the T-1 strings (case-insensitive) and the Source ids
       0 generic, 1 head, 2 chest, 3 stomach, 4 left_arm, 5 right_arm, 6 left_leg, 7 right_leg, 8 neck; anything else
       becomes `generic`;
     - export `pairSmokes(detonates, expires, rounds, tickRate): SmokeCloud[]` per design §Parser 1 (pair by
       `entityid`, else the first expiry within 32 units, else `SMOKE_MAX_SEC`; warmup excluded via `rounds`);
     - in the `player_hurt` loop, set `hitgroup: normalizeHitgroup(h.hitgroup)`;
     - set `ducked: false` and `geometryId: null` as temporary values (T-23 fills them in).
  3. `match-builders.ts`:
     - `hurt()` defaults to `hitgroup: 'chest'`, and `shot()` to `ducked: false`;
     - `match()` defaults to `geometryId: null`;
     - `aimMatch()` defaults to `geometryId: 'g-test'`, so existing aim tests keep their sight data.
- Tests: TS-190, TS-191. All existing tests stay green.
- Verify:
  - `cd backend && node --test --test-name-pattern="TS-19[01]" -r ts-node/register/transpile-only test/parse-aim.test.ts`
  - `cd backend && npm test`, `cd backend && npm run build`, `cd frontend && npm run build`
- Done when:
  1. TS-190, TS-191 and the whole backend suite pass, and both builds pass.
  2. `Hurt`, `Shot`, `Sighting`, `HitGroup` and `MatchData.geometryId` are identical in both `types.ts` files.
- [x] Done

### T-23: Parser wiring: pose read, LOS spans, smoke, detail pass, child/runner `mapsDir`  [M]
- Refs: FR-8, FR-10, FR-11, FR-12, A-17, ADR-6, ADR-9, D-8, design §Parser wiring
- Depends on: T-19, T-22
- Files:
  - `backend/src/parser/parse-demo.ts`, `backend/src/parser/constants.ts`
  - `backend/src/parser/parse-child.ts`, `backend/src/parser/parse-runner.ts`
  - `backend/src/analysis/aim.ts` (only `SIGHTING_GAP_SEC` → `AIM.spanGapSec`)
  - `backend/test/parse-aim.test.ts`
- Steps:
  1. `parseDemo(buf, demoId, opts: { world?: (map: string) => LosWorld | null } = {})`.
  2. Add `smokegrenade_detonate` and `smokegrenade_expired` to the existing `parseEvents` names, with the fields T-14
     found, and build the smoke clouds with `pairSmokes`.
  3. The visibility read: `POSE_PROPS = ['X','Y','Z','pitch','yaw','duck_amount','is_alive','team_num']`, with the same
     `visSampleTicks` and `structOfArrays: true`. Delete `visibleSamples`, `buildSightingSpans` and `VisCols.
     approximate_spotted_by`. Build a pose index (steamid → `Int32Array` of rows per grid slot).
  4. `world = opts.world?.(m.map) ?? null`. With a world, `sightings` come from `computeLosSpans` and `geometryId =
     world.id`. Without one, `sightings = []` and `geometryId = null`.
  5. The detail pass: `DETAIL_PROPS = ['pitch','yaw','active_weapon_name','duck_amount','velocity_X','velocity_Y']`.
     Its ticks are the shot ticks plus the span start ticks, and the `tick - SPEED_DT` shot ticks are dropped.
     - `Shot.speed = Math.round(Math.hypot(velocity_X, velocity_Y))` and `Shot.ducked = duck_amount > 0.5`.
     - `Sighting.pitch/yaw` come from the pose at `start` (0.1°) and `weapon` from the detail row at `start`. A span
       with no detail row is dropped.
     - The death snapshots keep `SPEED_DT` 8. `horizontalSpeed` stays if the death snapshots use it.
  6. `constants.ts`: delete `SIGHTING_GAP_SEC`. In `aim.ts`, add `AIM.spanGapSec: 3` and use it instead of the import
     (ADR-9).
  7. `parse-runner.ts`: `startParse(file, demoId, opts: { timeoutMs?, entry?, mapsDir? })` passes `opts.mapsDir ?? ''`
     as argv[4]. `parse-child.ts`: `const [file, demoId, mapsDir] = ...` and
     `parseDemo(buf, demoId, { world: mapsDir ? (map) => loadWorld(mapsDir, map) : undefined })`. The child doesn't
     import `storage.ts`.
  8. `parse-aim.test.ts`: delete TS-113 (`visibleSamples`/`buildSightingSpans` are gone). Keep the `visTicks` and
     `horizontalSpeed` assertions under the new name TS-192.
- Tests: TS-192. TS-183..TS-191 stay green.
- Verify:
  - `cd backend && node --test -r ts-node/register/transpile-only test/parse-aim.test.ts test/los.test.ts`
  - `cd backend && npm test`, `cd backend && npm run build`
  - `git grep -n "SIGHTING_GAP_SEC\|approximate_spotted_by\|buildSightingSpans" backend/src backend/test` returns
    nothing.
- Done when:
  1. The backend suite and build pass, and the grep is empty.
  2. `MATCH_DATA_VERSION` is still 3. Don't run the dev backend against the real database between T-23 and T-24.
- [x] Done

### T-24: Version 4, `geometry_id` column, re-parse on geometry change, real-demo measurement  [M]
- Refs: FR-7, FR-9, FR-13, FR-14, ADR-4, ADR-5, design §Startup re-parse
- Depends on: T-23
- Files:
  - `backend/src/parser/constants.ts`
  - `backend/src/db/entities.ts`, `backend/src/db/database.ts`
  - `backend/src/db/migrations/1766500000000-parsed-geometry-id.ts` (new; any timestamp after `1766400000000` works)
  - `backend/src/demos/demos.service.ts`
  - `backend/test/demos.test.ts`, `backend/test/json-import.test.ts`, `backend/test/database.test.ts`
  - `docs/aim-leetify-alignment/spike/measure.ts`, `docs/aim-leetify-alignment/dev-log.md`
- Steps:
  1. Set `MATCH_DATA_VERSION = 4`.
  2. Migration `ParsedGeometryId1766500000000`: `addColumn('parsed_matches', new TableColumn({ name: 'geometry_id',
     type: 'text', isNullable: true }))`, with `down` dropping it. Register it in `database.ts` `migrations: [...]`.
     This uses no raw SQL (the X-1..X-4 rule). `ParsedMatchRow.geometryId` gets `@Column({ name: 'geometry_id', type:
     'text', nullable: true })`.
  3. `DemosService.load`:
     - select `geometryId` too;
     - `current(map)` = `geometryId(geometryPath(DIRS.maps, map))`, memoised per map, `null` for a missing file or a
       bad name;
     - re-queue a ready demo when `!p || p.version !== MATCH_DATA_VERSION || (p.geometryId ?? null) !== current(m.map)`.
  4. `saveResult`: the upsert writes `geometryId: data.geometryId ?? null`. The `startParse` call passes `{ mapsDir:
     DIRS.maps }`. `json-import.ts` stays unchanged: the column defaults to NULL.
  5. Tests:
     - rename TS-129 to `demos queue: version 4 re-parses a version 3 library once [TS-129]` (seed version 3, assert
       `MATCH_DATA_VERSION === 4`);
     - add TS-194 to `demos.test.ts` and TS-195 to `database.test.ts`/`json-import.test.ts`.
  6. `measure.ts`:
     - add `--maps <dir>`, which passes `{ world: (map) => loadWorld(dir, map) }`;
     - add the v4 invariant checks of TS-193;
     - print `process.resourceUsage().maxRSS` and the bytes.

     Run it with `--maps "%LOCALAPPDATA%\cs2-coach-spike\maps\2000955"` on all three demos (`--runs 3` on anubis).
     Record the results in the dev log (TS-193, TS-196).
  7. If TS-196 is over FR-14 or FR-6, stop and return the numbers to the user (A-15).
- Tests: TS-129 (renamed), TS-193, TS-194, TS-195, TS-196
- Verify:
  - `cd backend && node --test --test-name-pattern="TS-129|TS-194" -r ts-node/register/transpile-only test/demos.test.ts`
  - `cd backend && node --test --test-name-pattern="TS-195" -r ts-node/register/transpile-only test/database.test.ts test/json-import.test.ts`
  - `cd backend && npm test`, `cd backend && npm run build`
  - `cd backend; $env:NODE_PATH='node_modules'; node --max-old-space-size=4096 -r ts-node/register/transpile-only ../docs/aim-leetify-alignment/spike/measure.ts ../data/demos/b613b969282fd665.dem --runs 3 --maps "$env:LOCALAPPDATA\cs2-coach-spike\maps\2000955"` (then the other two demos with `--runs 1`)
- Done when:
  1. TS-129, TS-194 and TS-195 pass, and the whole suite and build pass.
  2. The dev log shows `invariants: ok` for all three demos, and the parse ms delta, peak RSS and bytes are within
     FR-6/FR-14.
- [x] Done

### M3: Analysis and coach

### T-25: Analysis part 1: in-sight shot pass (accuracy, spray, headshot H, counter-strafing)  [M]
- Refs: FR-15, D-7, D-8, spec definitions "Sighting window", "Enemy in sight", "Spray", "Spray accuracy", "Headshot
  accuracy", "Counter-strafing"
- Depends on: T-24
- Files: `backend/src/analysis/aim.ts`, `backend/test/aim.test.ts`
- Steps:
  1. `AIM`: add `recentSec: 1`, `sprayGapMs: 200` and `ttdMaxMs: 1000`, and remove `strafeBurstGapMs`.
  2. `sightWindows(m, steamId): Map<round, [from, to][]>` (`[s.start, s.end + recentSec·tickRate]`, sorted and merged)
     and `inSight(windows, round, tick)` (binary search, inclusive). When `m.geometryId === null`, `sightWindows`
     returns an empty map.
  3. `sprayFlags(shots, tickRate): boolean[]`: runs of 3 or more of P's shots, same round, same rifle weapon, each gap
     ≤ `sprayGapMs`.
  4. `shotPass`:
     - keep the hurt linking and add `shotHurts: Map<shotIdx, Hurt[]>`;
     - push to `samples.shots` only for in-sight firearm shots;
     - push to `samples.spray` for spray shots that are in sight;
     - push to `samples.hits` (`{ head, cls }`) for every hit shot except `awp`, in sight or not, with `head` = any
       linked hurt with `hitgroup === 'head'`;
     - push to `samples.counted` for rifle shots in sight, `!ducked`, with a known `MAX_SPEED`, and ≤ 1.5× max;
     - the burst-gap rule goes.
  5. Extend `AimSamples` with `spray` and `hits`, and update `emptySamples` and `pooled`. `AimMetrics` stays as it is
     until T-26.
  6. Rewrite TS-114 and TS-115 so their shots sit inside a sighting window. Add TS-197..TS-200.
- Tests: TS-114, TS-115 (rewritten), TS-197, TS-198, TS-199, TS-200
- Verify:
  - `cd backend && node --test --test-name-pattern="TS-11[45]|TS-19[7-9]|TS-200" -r ts-node/register/transpile-only test/aim.test.ts`
  - `cd backend && npm test`, `cd backend && npm run build`
- Done when:
  1. These tests pass, and the whole suite and build pass.
  2. Every rewritten test that asserts `shots: 0` has a comment saying it is intended.
- [x] Done

### T-26: Analysis part 2: `AimMetrics`, first sight, time to damage, TTK removal, `mapData`, Insights  [M]
- Refs: FR-15, FR-16, FR-19, D-1, D-4, D-6, D-12, ADR-8, spec definitions "First sight of an engagement", "Skip rules",
  "Crosshair placement", "Time to damage"
- Depends on: T-25
- Files:
  - `backend/src/types.ts`, `backend/src/analysis/aim.ts`, `backend/src/demos/demos.controller.ts`
  - `backend/test/aim.test.ts`, `backend/test/aim-api.test.ts`
- Steps:
  1. `types.ts`:
     - `AimMetrics` = `placement {deg,n}`, `ttd {ms,n}`, `accuracy {pct,hits,shots}`, `sprayAccuracy
       {pct,hits,shots}`, `headAccuracy {pct,head,hits}` and `counterStrafe {pct,medianSpeed,n}`. `firstHit` and `ttk`
       are removed.
     - `AimResponse.mapData: boolean`, `InsightsResponse.demos[*].mapData: boolean` and `InsightsResponse.noMapData:
       { id: string; map: string | null }[]`.
  2. `aim.ts`:
     - `AimSamples` = `{ placement, ttd, shots, spray, hits, counted }`; `AIM` loses `openingBurstGapMs`;
     - add `pickFirstSight(spans, e, tickRate)` with **rule A**: the latest sighting of (P, E, round) with `start <
       firstHurt.tick` and `end + spanGapSec·tickRate ≥ firstHurt.tick`. If the GATE line names rule B, add the chain
       step (earlier spans with gap < `spanGapSec·tickRate`, take the first `start` and that span's view and weapon).
       Write the rule in a comment.
     - `collectAimSamples`:
       - delete the opening-burst walk and the TTK block;
       - skip all sight-based branches when `m.geometryId === null`;
       - per engagement: no span → skip; non-firearm (`weaponClassByLabel(span.weapon) === null`), blind at FS, or
         P's own kill flagged `wallbang`/`throughSmoke` → skip;
       - otherwise placement = `viewAngleDeg(span, firstShot)` (class of `firstShot.weapon`), and ttd = `(firstHurt.
         tick − span.start)/tickRate·1000`, pushed only if `< ttdMaxMs` (class of `firstHurt.weapon`).
     - `metrics`, `pooled` and the per-class presence check use the new arrays. Fewer than 3 samples gives `null`.
       Percents are whole numbers, ttd is the median rounded to whole ms and placement is rounded to 0.1°.
     - `matchAim` adds `mapData: m.geometryId !== null` (and `true` on `reanalysing`). `hasAimData` compares against
       version 4 (through `MATCH_DATA_VERSION`).
  3. The Insights handler in `demos.controller.ts` gives each demo `mapData: m.geometryId !== null` and pushes `{ id,
     map }` to `noMapData` when it is false. Pooling stays raw samples, so unsupported demos add only `hits`.
  4. Tests:
     - delete TS-116 and TS-142;
     - rewrite TS-117/118 as TS-201, TS-119/121 as TS-202, TS-123/124/143 as TS-203 and TS-125 as TS-204;
     - update TS-126/127 to TS-205 in `aim-api.test.ts` (fixture sightings ME→E1 `start = fight tick − 32`, `end =`
       the last shot of the fight, plus one window over the miss shots);
     - keep TS-120 and TS-122 green.
- Tests: TS-201..TS-205 (plus TS-120 and TS-122 kept)
- Verify:
  - `cd backend && node --test --test-name-pattern="TS-20[1-5]|TS-12[02]" -r ts-node/register/transpile-only test/aim.test.ts test/aim-api.test.ts`
  - `cd backend && npm test`, `cd backend && npm run build`
  - `git grep -niE "ttk|firstHit|time to first hit|time to kill" backend/src backend/test` returns only
    `backend/src/coach/digest.ts` (fixed in T-27).
- Done when:
  1. TS-201..TS-205 pass, and the whole suite and build pass.
  2. `AimMetrics` has exactly the six keys, and no backend test asserts `ttk` or `firstHit`.
- [x] Done

### T-27: Digest aim line  [S]
- Refs: FR-17, FR-18, FR-19, D-12
- Depends on: T-26
- Files: `backend/src/coach/digest.ts`, `backend/test/digest.test.ts`
- Steps:
  1. Replace the aim line in `buildDigest` (line 56) with the FR-17 text. `pair()` writes `n/a` for `null`. Keep
     exactly one aim line, and only when `hasAimData` holds and the player has shots.
  2. Rewrite the three TS-131 tests as TS-206.
- Tests: TS-206
- Verify:
  - `cd backend && node --test --test-name-pattern="TS-206" -r ts-node/register/transpile-only test/digest.test.ts`
  - `cd backend && npm test`, `cd backend && npm run build`
  - `git grep -niE "ttk|firstHit|time to first hit|time to kill" backend/src backend/test` returns nothing.
- Done when:
  1. TS-206 passes with the exact strings, and the grep is empty.
- [x] Done

### M4: Frontend

### T-28: Frontend: types, formatters, summary, tables, Insights  [M]
- Refs: FR-16, FR-18, FR-19, D-10, D-12, user-facing 2–6
- Depends on: T-27
- Files:
  - `frontend/src/app/types.ts`, `frontend/src/app/aim-format.ts`
  - `frontend/src/app/components/aim-summary/aim-summary.component.{ts,html}`
  - `frontend/src/app/components/aim-table/aim-table.component.{ts,html}`
  - `frontend/src/app/components/aim-tab/aim-tab.component.{ts,html}`
  - `frontend/src/app/pages/insights/insights.component.{ts,html}`
- Steps:
  1. Copy `AimMetrics`, `AimResponse.mapData` and the `InsightsResponse` fields from `backend/src/types.ts` exactly.
  2. `aim-format.ts`:
     - remove the first-hit and TTK helpers and tips;
     - add `fmtTtd/cellTtd/tipTtd` ("560 ms", "21 duels"), `fmtSpray/cellSpray/tipSpray` ("24 %", "30 / 125 spray
       shots") and `fmtHead/cellHead/tipHead` ("18 %", "13 / 71 hits");
     - set `PLACEMENT_TIP`, `TTD_TIP`, `ACCURACY_TIP`, `SPRAY_TIP`, `HEAD_TIP` and `STRAFE_TIP` to the exact spec texts;
     - add `NO_MAP_DATA_NOTE = 'Not available on this map (no map data)'`.
  3. `aim-summary`: `METRICS` holds six entries in spec order, labelled "Crosshair placement", "Time to damage",
     "Accuracy (enemy spotted)", "Spray accuracy", "Headshot accuracy" and "Counter-strafing". Add `mapData =
     input(true)`. When it is false, the five sight rows render "–" and the note shows next to "Approximate values from
     the demo." Headshot accuracy always renders.
  4. `aim-table`: `SortKey = 'label'|'placement'|'ttd'|'accuracy'|'spray'|'head'|'strafe'`. The columns are `Placement
     °`, `TTD ms` (title "Time to damage"), `Accuracy %`, `Spray %`, `HS acc %` and `Strafed %`. `null` renders as
     "–".
  5. `aim-tab`: pass `[mapData]="response.mapData"` to the summary.
  6. `insights`:
     - the pooled card and class table use the new metrics;
     - a per-demo row shows "–" for the five values when `!d.mapData`;
     - when `noMapData.length`, a muted line reads "Sight-based aim stats leave out N demos on maps without map data:
       <maps>" (unique map names, comma-separated, `unknown` for `null`), next to the "Re-analysing" line.
     - State stays in the existing signals. Use Tailwind classes only and add no `.scss`.
- Tests: TS-207..TS-212 run in T-29. In this task the build is the check.
- Verify:
  - `cd frontend && npm run build` (no new warnings)
  - `git grep -niE "ttk|firstHit|time to kill|time to first hit|leetify" frontend/src` returns nothing.
- Done when:
  1. The build passes with no new warnings, and the grep is empty.
  2. `AimMetrics`, `AimResponse` and `InsightsResponse` are identical in both `types.ts` files.
- [x] Done

### T-29: e2e: six stats and the no-map-data states  [M]
- Refs: FR-16, FR-18, FR-19, D-10, D-12
- Depends on: T-28
- Files: `frontend/e2e/support/data.ts`, `frontend/e2e/aim.spec.ts`, `frontend/e2e/insights.spec.ts`
- Steps:
  1. `data.ts`:
     - `aimMetrics()` defaults to the TS-207 values, with no `firstHit` and no `ttk`;
     - the pistol class row gets `sprayAccuracy {null,0,0}` and `counterStrafe {null,null,0}`;
     - `aim()` gets `mapData: true`;
     - add `aimNoMapData()` (`mapData: false`, the five sight metrics null with n 0, `headAccuracy {18,13,71}`);
     - `insightsWithAim()` gets `mapData` per demo and `noMapData: []`;
     - add `insightsSomeNoMapData()` and `insightsAllNoMapData()`.
  2. `aim.spec.ts`: rewrite TS-132 as TS-207, add TS-208 and TS-209, and update TS-133 (`ttd {null,2}`). Keep
     TS-134..136 and TS-139. Replace the `not.toMatch(/time to damage|\bTTD\b/i)` checks with `not.toMatch(/time to
     first hit|time to kill|\bTTK\b|leetify/i)`.
  3. `insights.spec.ts`: rewrite TS-137 as TS-211, add TS-212, and keep TS-138.
- Tests: TS-133..TS-136, TS-138, TS-139, TS-207..TS-212
- Verify:
  - `cd frontend && npm run e2e -- -g "TS-13[3-9]|TS-20[7-9]|TS-21[012]"`
  - `cd frontend && npm run e2e`, `cd frontend && npm run e2e:typecheck`
- Done when:
  1. The whole e2e suite and the e2e typecheck pass.
  2. TS-209 and TS-212 assert the exact note and left-out line texts.
- [x] Done

### M5: Docs and verification

### T-30: Docs: CLAUDE.md and README.md  [S]
- Refs: FR-2, FR-4, FR-5, FR-13, R-2, ADR-1, ADR-11, ADR-12, DQ-6, acceptance "CLAUDE.md and README.md"
- Depends on: T-29
- Files: `CLAUDE.md`, `README.md`
- Steps:
  1. `CLAUDE.md`:
     - Storage bullet: add `maps/<map>.mesh` and `maps.json`. They are shared per map, `DemosService.remove` doesn't
       touch them, and they are written only by `npm run maps:setup` or the user.
     - Parsing bullet: replace "changing `VIS_STEP` or `SIGHTING_GAP_SEC` needs a bump too" with "changing any
       constant in `parser/constants.ts` (`VIS_STEP`, `LOS_MERGE_SEC`, FOV, eye, target points, smoke) needs a bump
       too; a new map mesh doesn't: its `geometryId` triggers the re-parse". Mention `parser/los/` (mesh, BVH, sight)
       and the child's `mapsDir` argument.
     - Analysis bullet: the six stats, `AIM.spanGapSec`/`recentSec`/`sprayGapMs`/`ttdMaxMs` (analysis-only, no
       re-parse), and `mapData`.
     - Commands: `npm run maps:setup` / `maps:status`. Environment: `CS2_DIR` (optional, read-only).
     - Testing: synthetic geometry in `test/los.test.ts` and `writeMesh`.
  2. `README.md`:
     - the six aim stats (line 6);
     - "Map data setup": `cd backend && npm run maps:setup` (about 1 min, 47 MB, network once), the offline
       `--zip/--manifest` form, `CS2_DIR`, `npm run maps:status [--online]` with the stale-data warning (ADR-12), and
       restarting the backend to re-parse;
     - awpy-data terms (MIT scripts, meshes derived from Valve maps, local use only, never committed);
     - the documented fallback: awpy-data `pipeline.py` with Source2Viewer-CLI 21.2 installed outside the repo, then
       `maps:setup --dir <folder>`;
     - maps without data show "–" for five stats.
- Tests: none (docs). Checked by the DoD.
- Verify:
  - `git grep -n "SIGHTING_GAP_SEC\|time to first hit\|time to kill" CLAUDE.md README.md` returns nothing.
  - `git grep -n "maps:setup" CLAUDE.md README.md` matches both files.
- Done when:
  1. Both greps give the expected result, and README describes setup, status, the terms and the `--dir` fallback.
- [x] Done

### T-31: Full verification, live re-parse and walkthrough  [S]
- Refs: all acceptance criteria, D-11, FR-9
- Depends on: T-30
- Files: `docs/aim-leetify-alignment/dev-log.md`
- Steps:
  1. Run "Full feature" verification (below).
  2. **The user** runs the one-time setup into the real `data/maps/`. Agents never write to `data/` (FR-4). The
     offline form re-uses the spike download:
     `cd backend && npm run maps:setup -- --zip "%LOCALAPPDATA%\cs2-coach-spike\download\2000955\geometry.zip" --manifest "%LOCALAPPDATA%\cs2-coach-spike\download\2000955\manifest.json" --cs2 "D:\SteamLibrary\steamapps\common\Counter-Strike Global Offensive"`
     (or `npm run maps:setup` online).
  3. With the user's explicit OK (D-11), the verifier runs TS-213 (live re-parse on the real `DATABASE_URL`) and the
     TS-214 walkthrough.
  4. Run `git status --porcelain` and check that no `.mesh`, `.zip` or `maps.json` appears (TS-180 hygiene check
     repeated).
  5. Write the spec acceptance checklist into the dev-log summary, ticked or with reasons. `spec.md` itself is not
     edited.
- Tests: TS-213, TS-214
- Verify: the "Full feature" commands, plus TS-213 and TS-214 as written.
- Done when:
  1. Every DoD item is ticked, or TS-213/TS-214 are listed as pending with the user's reason.
  2. `git status --porcelain` shows no geometry file.
- [x] Done

### T-32: V-8 Leetify comparison (waits for P-1)  [S]
- Refs: FR-20 (V-8), D-3, D-11, R-9
- Depends on: T-26. It also needs the user's six Leetify values for a match in `data/demos/` (P-1).
- Files: `docs/aim-leetify-alignment/dev-log.md`
- Steps:
  1. `measure.ts <demo> --me 76561198409905781 --runs 1 --maps "%LOCALAPPDATA%\cs2-coach-spike\maps\2000955"` prints
     `matchAim(match, me).viewed.overall`.
  2. Write the V-8 table: six rows (placement °, TTD ms, accuracy %, spray %, head %, strafe %), each with our value,
     Leetify's value and the difference. There is no pass threshold. Add a one-line summary.
- Tests: TS-215
- Verify: the command above.
- Done when: the dev log has all six rows, or still reads "V-8 pending (P-1)" with the date it was last checked.
- [ ] Done

## Test scenarios
TS-150 (the first spike report, done) stays as history. TS-151..TS-175 are dropped: they were never implemented and
were written for the flag design. Existing tests that are rewritten keep their IDs where stated. Synthetic geometry is
built in code with `writeMesh`/`readMesh`. No test reads `data/` or the CS2 install.

Shared fixture **WALL** (used by TS-182, TS-184): two triangles in the plane x = 500 covering y ∈ [−100, 100] and z ∈
[0, 200]. **LOW**: the same, with z ∈ [0, 60]. P stands at (0, 0, 0) with yaw 0 and pitch 0, not ducked (eye
z = 64). E stands at (1000, 0, 0), yaw 180, not ducked.

### TS-180: LOS spike report and GATE line  [manual: script run and dev-log check]
- Covers: FR-1, FR-2, FR-4, FR-6, FR-14, FR-20 (V-0..V-9)
- This is manual because it runs once on real demos and the output is evidence, not a regression test.
- Given the three gated demos (inferno `3a064b52e02dbaab`, anubis `b613b969282fd665`, dust2 `2d12d40e8645e03a`) and
  release 2000955 in `%LOCALAPPDATA%\cs2-coach-spike\maps\2000955\`,
- When `fetch-geometry.ts` and `los-spike.ts` run (the T-14..T-16 commands, then the T-16b re-run),
- Then `dev-log.md` has:
  - the SHA-256 match and the file list;
  - V-0..V-7 and V-9 per demo;
  - the chosen FOV, target points, merge and feet height, each with a reason;
  - the TTD rule;
  - the T-16 GATE line (history, fail) and, below it, one new T-16b GATE line in the T-16 format with all three maps
    filled and `V-0 steam.inf/vpk n/a (no CS2 install)` at the end (recorded as fail under the old V-2/V-3 bars),
    and last the T-16c `GATE: pass` line with the same numbers under the D-15 bars (V-2 400–750 ms, V-3 4.5–13.0°);
  - "V-8 pending (P-1)".
- And `git status --porcelain backend frontend data` shows nothing from M0, and no `.mesh`/`.zip` is tracked or
  untracked in the repo.

### TS-181: Mesh reader  [unit] (`backend/test/los.test.ts`)
- Covers: FR-6 (validation), R-11
- `writeMesh` of 4 verts and 2 tris → `readMesh` returns the same arrays.
- These inputs throw:
  - magic `XXXX` → `/Not an AWMH v1 mesh/`;
  - version 2 → the same message;
  - nTris 3 with the bytes for 2 → `/does not match its header/`;
  - index 4 with nVerts 4 → `/index out of range/`.

### TS-182: BVH segment test  [unit] (`los.test.ts`)
- Covers: FR-8, ADR-2
- With WALL:
  - (0,0,64)→(1000,0,64) is blocked;
  - (0,300,64)→(1000,300,64) is clear;
  - (0,0,64)→(499.5,0,64), which ends 0.5 units before the wall (inside ε), is clear;
  - the same wall with reversed winding still blocks;
  - a degenerate triangle (three equal points) in front of the segment doesn't block.
- Brute force: 2,000 random triangles in a 2000³ box (seed 1). Over 2,000 random segments, `segmentBlocked` equals a
  naive loop over all triangles in every case.

### TS-183: Eye and field of view  [unit] (`los.test.ts`)
- Covers: spec "Eye point", "In field of view", acceptance "yaw wrap", "ducked P", "enemy behind P"
- With P at (0,0,0) and pitch 0:
  - `eye(P)` gives z 64, and with `duck 0.8` it gives z 46;
  - yaw 359 with the point (1000, 17.45, 64) (about 1°) → in;
  - yaw 0 with (−1000, 0, 64) → out;
  - yaw 0 with (1000, 1192, 64) (about 50°) → in at half-yaw 53 and out at 45;
  - yaw 0 with (70, 0, 0): standing, the pitch to it is about 42.4° → out at half-pitch 37; ducked it is about 33.3° →
    in.

### TS-184: Visibility against walls  [unit] (`los.test.ts`)
- Covers: spec "Visible at tick t", "Target points", acceptance "wall blocks", "open line", "head above a low wall",
  "enemy behind P"
- WALL → `visibleAt(P, E)` is false.
- No triangles → true.
- LOW → true (the head point at z 64 clears 60; chest, pelvis and feet are blocked).
- No triangles, but P has yaw 180 → false (out of FOV).
- No triangles, E dead (`is_alive` 0) or on the same team → no span in `computeLosSpans`.

### TS-185: Smoke occlusion  [unit] (`los.test.ts`)
- Covers: D-14, ADR-7, acceptance "smoke blocks from detonation...", "segment starting inside a cloud"
- No walls. Cloud `{ x: 500, y: 0, z: 0 + 40, r: 144, from: 1000, to: 2000 }`:
  - `visibleAt(P, E, t)` is true at t = 999, false at 1000 and 1999, and true at 2000.
  - P moved to (500, 0, 0), so its eye is inside the cloud, with E at (1500, 0, 0) and t = 1500 → false.
  - The cloud moved to y = 1000 → true at 1500.

### TS-186: LOS spans  [unit] (`los.test.ts`)
- Covers: FR-8, FR-10, spec "LOS span", acceptance "Unit tests (spans)"
- Setup: a step-2 grid, round 1 over ticks 100..400, round 2 over 402..600, tickRate 64, `mergeTicks` 16, WALL. P's yaw
  faces E on every row. E is at (1000, 0, 0) (blocked) except at the "open" ticks, where it is at (1000, 300, 0).
- Open at 100–140, 150–160, 200, 398–400 and 402–410 → spans P→E `{1,100,160}`, `{1,200,200}`, `{1,398,400}` and
  `{2,402,410}`. The 10-tick gap merges, the 40-tick gap splits, and nothing crosses the round boundary.
- The same input gives the mirrored E→P spans when E faces P.
- E dead from tick 300 → no tests of that pair after 300 (count the calls with a stub world).

### TS-187: Geometry id and loader  [unit] (`los.test.ts`)
- Covers: FR-7, FR-9 (inputs), R-11
- Inside the temp data dir:
  - `geometryPath(dir, 'workshop/123/de_x')` → `null`;
  - `geometryId` of a missing file → `null`, and `loadWorld(dir, 'de_none')` → `null`;
  - a valid mesh → a 16-hex id, the same id when called again, and a different id after one vertex changes (new
    mtime);
  - a file with bytes `XXXX...` → `loadWorld` throws `/Map data for de_bad is damaged; run npm run maps:setup again/`.
- `cs2Dir()` reflects a change to `process.env.CS2_DIR` made after import.

### TS-188: maps:setup install  [unit] (`backend/test/maps-setup.test.ts`)
- Covers: FR-2..FR-6, DQ-5, DQ-6, R-13
- Setup: a zip built in memory (one stored and one deflated entry) with `de_a.mesh`, `de_b.mesh` and `readme.txt`. The
  manifest has the correct `sha256` and release `'2000955'`. `mapsDir` and a fake `cs2Dir` (with `game/csgo/steam.inf`
  holding `ClientVersion=2000955` and `game/csgo/maps/de_a.vpk`) are temp folders.
- `installMaps` → `de_a.mesh` and `de_b.mesh` exist and no `.tmp` is left. `maps.json` has `source 'awpy-data'`,
  `release '2000955'`, `cs2ClientVersion '2000955'`, `maps.de_a.vpkSize` equal to the fake vpk's size, ids equal to
  `geometryId`, and `readme.txt` listed as skipped.
- A wrong `sha256` → throws `/Checksum mismatch/` and `mapsDir` stays empty.
- An entry `../evil.mesh` or `sub/de_c.mesh` → skipped and not written outside `mapsDir`.
- An entry with an invalid AWMH header → throws and nothing is written. A per-map limit lowered to 10 bytes for the
  test → throws `/too large/`.
- Running again with the same release → "already up to date" and file mtimes unchanged.
- `importDir` on a folder with `de_a.mesh` → `source 'local'`.

### TS-189: maps:status  [unit] (`maps-setup.test.ts`)
- Covers: FR-2 (update detection), ADR-12, DQ-7
- Starting from the TS-188 install:
  - unchanged → 0 warnings;
  - `steam.inf` changed to `ClientVersion=2001000` → 1 warning, matching `/newer than the map data/`;
  - `de_a.vpk` rewritten with a different size → a warning matching `/de_a changed/`;
  - `latestRelease '2000955'` → the line `no newer map data published yet; keeping release 2000955`;
  - no `cs2Dir` → `CS2_DIR not set`;
  - an empty `mapsDir` → `No map data installed`.
- In every case the mesh files and `maps.json` are unchanged (status never writes).

### TS-190: `normalizeHitgroup`  [unit] (`parse-aim.test.ts`)
- Covers: FR-12, D-9
- Inputs `'head', 'HEAD', 1, 'neck', 8, 'chest', 2, 'stomach', 3, 'left_arm', 4, 'right_arm', 5, 'left_leg', 6,
  'right_leg', 7, 'generic', 0, 'xyz', undefined` → `head, head, head, neck, neck, chest, chest, stomach, stomach,
  left_arm, left_arm, right_arm, right_arm, left_leg, left_leg, right_leg, right_leg, generic, generic, generic,
  generic`.

### TS-191: Smoke pairing  [unit] (`parse-aim.test.ts`)
- Covers: FR-8 (smoke events), D-14
- Rounds `[{ startTick: 1000, endTick: 5000 }]`, tickRate 64:
  - a detonation `{tick 1200, entityid 7, x 0, y 0, z 0}` with an expiry `{tick 2300, entityid 7}` → `{from 1200, to
    2300, z 40, r 144}`;
  - a detonation with no `entityid` at (100, 100, 0) and an expiry at (110, 100, 0) tick 2500 → paired (10 < 32
    units);
  - an expiry at (200, 100, 0) for a detonation at (100, 100, 0) → not paired → `to = from + 22·64`;
  - a detonation at tick 500 (before the first round) → excluded.

### TS-192: Visibility grid helper kept  [unit] (`parse-aim.test.ts`, replaces TS-113)
- Covers: FR-8 (grid)
- `visTicks([{startTick: 100, endTick: 110}, {startTick: 200, endTick: 203}], 2)` → `[100,102,104,106,108,110,200,202]`.
  The existing `horizontalSpeed` assertions stay.

### TS-193: v4 `MatchData` invariants on real demos  [manual: script, `measure.ts`]
- Covers: FR-7, FR-10, FR-11, FR-12, acceptance "v4 MatchData records..."
- Real demos are needed, so this can't be a `node:test` case.
- Given each library demo parsed by v4 `parseDemo` with the spike meshes, the script checks:
  - `version === 4`;
  - `geometryId` is 16 hex characters and equals `geometryId(<maps>/<map>.mesh)`;
  - every sighting has `start ≤ end`, both on the `VIS_STEP` grid inside its round, and a non-empty `weapon`;
  - the spans of each (player, enemy, round) don't overlap;
  - every shot has a boolean `ducked` and an integer `speed ≥ 0`;
  - every hurt has a `hitgroup` in `HitGroup`, with at least one `head` per demo.
- Without `--maps`, the same demo gives `geometryId null` and `sightings.length 0`.
- Expected: `invariants: ok` for all three demos.

### TS-129: Version 4 re-parses a version 3 library once  [unit] (`demos.test.ts`, renamed)
- Covers: FR-13, FR-9
- A seeded ready demo with `version: 3` → re-parsed once, the stored version equals `MATCH_DATA_VERSION`, and
  `MATCH_DATA_VERSION === 4`.

### TS-194: Re-parse on a geometry change  [unit] (`demos.test.ts`)
- Covers: FR-9, ADR-5, acceptance "a demo parsed without geometry re-parses...", "a changed geometry id..."
- Setup: temp data dir and temp schema. Seeded ready demos on `de_a`, all `version: 4`. A stub `startParse` returns
  MatchData with `geometryId` = the current id.
  - stored `geometryId null` and `data/maps/de_a.mesh` now present → queued once;
  - stored id = the current id → not queued;
  - stored `'0000000000000000'` with a different mesh present → queued;
  - stored id but the mesh deleted → queued (the id becomes `null`);
  - map `null` or `workshop/1/x` with stored `null` → not queued.
- After a parse, the `parsed_matches.geometry_id` column equals `data.geometryId`, and a second `load()` queues nothing.

### TS-195: Migration and import leave `geometry_id` nullable  [unit] (`database.test.ts`, `json-import.test.ts`)
- Covers: ADR-5
- After migrations, `parsed_matches` has a nullable `text` column `geometry_id`, and `schema_migrations` lists
  `ParsedGeometryId1766500000000`.
- A legacy JSON import of a parsed file writes the row with `geometryId null`.

### TS-196: Parse cost and size  [manual: script, `measure.ts`]
- Covers: FR-6, FR-14, A-14, A-15
- `b613b969282fd665.dem`, `--runs 3`, with meshes, on the same machine as the T-1 baseline (2900 ms, 965,994 B):
  - (v4 median − 2900) ≤ 30,000 ms;
  - (v4 bytes − 965,994) × 30/24 ≤ 1,048,576;
  - maxRSS ≤ 2 GB;
  - the anubis mesh ≤ 100 MB.

### TS-197: Enemy-in-sight accuracy  [unit] (`aim.test.ts`)
- Covers: FR-15, spec "Sighting window", "Enemy in sight", "Accuracy"; edge "two enemies"
- `aimMatch` (`geometryId 'g-test'`) with these sightings:
  - ME→E1 `start sec(1)`, `end sec(2)`;
  - ME→E2 `start sec(10)`, `end sec(10)`;
  - MATE→E1 `start sec(20)`, `end sec(21)`.
- ME ak47 shots:
  - sec(0.5), hit on E1 (out of sight);
  - sec(1)+32, hit (in);
  - sec(2)+64, miss (= end + 1 s, in);
  - sec(2)+66, miss (out);
  - sec(10)+30, hit on E2 (in);
  - sec(20)+10, miss (out).
- Then `samples.shots` hits = `[true, false, true]` and accuracy = `{hits 2, shots 3, pct 67}`.
- The sec(0.5) hurt is still linked in `shotPass(m, ME).hurtShot`.
- The same match with `geometryId: null` → accuracy `{0, 0, null}`.

### TS-198: Spray  [unit] (`aim.test.ts`)
- Covers: spec "Spray", "Spray accuracy"
- One ME→E1 sighting over `sec(0)..sec(30)`. ME shots:
  - ak47 at sec(2), +6, +12 (hits on the first two);
  - ak47 at sec(5), +6 (2 shots);
  - ak47 at sec(8), +6, +22, +28 (gaps 6, 16, 6);
  - ak47 at sec(11), +12, +24 (gaps of 12 ticks = 187.5 ms);
  - ak47 at sec(14), +13, +26 (13 ticks = 203 ms);
  - glock ×3 6 ticks apart; mp9 ×3 6 ticks apart; ak47, ak47, m4a1_silencer 6 ticks apart.
- Then `samples.spray` has 6 entries, `sprayAccuracy` = `{hits 2, shots 6, pct 33}`, and the pistol and smg class rows
  have `sprayAccuracy {pct null, shots 0}`.
- The sec(2) spray moved outside the window adds 0 spray shots.

### TS-199: Headshot accuracy H  [unit] (`aim.test.ts`)
- Covers: spec "Headshot accuracy", D-7; edges "AWP/Scout", "shotgun pellets", "neck"
- In sight, with the linked hurt hitgroups:
  - ak47 head;
  - ak47 chest;
  - ak47 miss;
  - ak47 neck;
  - awp head;
  - ssg08 head;
  - nova with 3 hurts on the same tick (chest, head, left_leg).
- Plus one ak47 head hit outside any window.
- Then `headAccuracy` = `{head 4, hits 6, pct 67}`, and the sniper class row = `{head 1, hits 1, pct null}`.
- The same match with `geometryId: null` gives the same `headAccuracy`.

### TS-200: Counter-strafing  [unit] (`aim.test.ts`)
- Covers: spec "Counter-strafing", D-8; edges "crouched", "jumping"
- One window over all shots. ME shots:
  - ak47 speed 20;
  - ak47 speed 100 (> 0.34 × 215 = 73.1);
  - ak47 speed 10 `ducked: true`;
  - glock speed 10;
  - ak47 speed 5000;
  - 3 ak47 at speed 0, 6 ticks apart;
  - ak47 speed 10 outside the window.
- Then `counted` strafed = `[true, false, true, true, true]` and `counterStrafe` = `{n 5, pct 80, medianSpeed 0}`.
- The rewritten TS-115 keeps "slow vs fast, implausible" with its shots inside a window.

### TS-201: First sight (rule A) and time to damage  [unit] (`aim.test.ts`, replaces TS-117/118/142)
- Covers: spec "First sight of an engagement", "Crosshair placement", "Time to damage", D-1, D-6
- Each case is in its own round of `aimMatch({...}, 7)`. Every hurt has an ME ak47 shot on the same tick.
- **(a)** Span `start sec(1)`, `end sec(1)+40`, yaw 0; shot and hurt at sec(1)+32 with yaw 8 → ttd `[500]`, placement
  `[8.0]`, class rifle.
- **(b)** Span `sec(5)..sec(5)+10`, hurt at sec(9) (end + 3 s < hurt) → no sample.
- **(c)** Span `start sec(10)`, hurt at sec(11) (1000 ms) → no ttd and not counted in `n`, 1 placement.
- **(d)** Span `sec(20)..sec(26)`, hurts at sec(20)+16 and sec(24) → ttd `[250]` (the second engagement is 4000 ms and
  dropped), 2 placements, both from that span.
- **(e)** Spans `sec(30)..sec(30)+13` and `sec(30)+32..sec(30)+64`, hurt at sec(30)+48 → ttd 250 under rule A (750 under
  rule B; assert the GATE-line rule).
- **(f)** Span `start sec(40)+10`, hurt at sec(40) → none.
- **(g)** No span → none.
- `summarizeAim([s]).overall.ttd` = `{ms: median(kept), n: kept.length}`.

### TS-202: Skip rules  [unit] (`aim.test.ts`, replaces TS-119/121)
- Covers: spec "Skip rules", A-10
- Start from TS-201 (a) and change one thing per case:
  - `span.weapon 'knife'`;
  - a blind on ME covering `start`;
  - ME's kill with `wallbang: true`;
  - ME's kill with `throughSmoke: true`.
- Each case gives 0 placement and 0 ttd samples.
- `span.weapon 'AK-47'` gives 1 of each.
- TS-120 (grenade and team damage start no engagement) stays.

### TS-203: Metrics, pooling, minimum samples, empty, keys  [unit] (`aim.test.ts`, replaces TS-123/124/143)
- Covers: FR-15, FR-19
- Pooling `[ttd 100×3, shots 1/10]` with `[ttd 500×5, shots 30/100]` → `ttd.ms 500`, accuracy `{pct 28, hits 31, shots
  110}`.
- 2 ttd samples → `{ms null, n 2}`. Placement `[1.04, 2.06, 3.0]` → `deg 2.1`.
- `summarizeAim([])` deep-equals `{ overall: { placement:{deg:null,n:0}, ttd:{ms:null,n:0}, accuracy:{pct:null,hits:0,
  shots:0}, sprayAccuracy:{pct:null,hits:0,shots:0}, headAccuracy:{pct:null,head:0,hits:0}, counterStrafe:{pct:null,
  medianSpeed:null,n:0} }, byClass: {} }`.
- `Object.keys(...overall)` is in that order.
- `Object.keys(emptySamples()).sort()` = `['counted','hits','placement','shots','spray','ttd']`.
- A class with only `hits` samples still gets a row.

### TS-204: `matchAim` states and `mapData`  [unit] (`aim.test.ts`, replaces TS-125)
- Covers: FR-16, D-12; negative "old cache", "player not in match"
- `version: 3` → `{status 'reanalysing', viewed null, players [], match null}`.
- `version: 4`, `geometryId 'g'` with shots → `status 'ready'`, `mapData true`, the six-key `match`.
- `version: 4`, `geometryId null`, with the TS-197 sightings and shots plus 3 ak47 head hits → `mapData false`;
  placement, ttd, accuracy, spray and counterStrafe all have a `null` value with n/shots 0; `headAccuracy.pct` is not
  null.
- `matchAim(m, 'nobody')` → `viewed null`.

### TS-205: `/aim` controller and Insights  [unit] (`aim-api.test.ts`, replaces TS-126/127)
- Covers: FR-16, D-12; negative "parsing demo", "no ready demos"
- `matchA` (`geometryId 'gA'`, de_inferno) and `matchB` (`geometryId null`, de_nuke), with sightings as in T-26 step 4:
  - `/aim` of A equals `matchAim(A, ME)` with `mapData true`; `/aim` of B has `mapData false`;
  - `bob` → `viewed null`;
  - a parsing demo → 404 "Demo is parsing".
- Insights:
  - `demos.map(d => d.mapData)` = `[true, false]` and `noMapData` = `[{id: B, map: 'de_nuke'}]`;
  - `aim.overall.ttd` and `aim.overall.accuracy` equal `summarizeAim([collectAimSamples(A, ME)]).overall`'s;
  - `aim.overall.headAccuracy.hits` = A's hits + B's hits.
- No ready demos → `aim null` and `noMapData []`.

### TS-206: Digest aim line  [unit] (`digest.test.ts`, replaces TS-131)
- Covers: FR-17, FR-18, FR-19, D-12
- 3 rounds, each with a sighting ME→E1 `start t−32`, `end t−2`, yaw 0; an ak47 shot at t with yaw 6 and speed 0; a hurt
  at t with `hitgroup 'chest'`; and a kill at t (`geometryId 'g'`). The single aim line is exactly:
  `Aim (approximate; match value in brackets): crosshair placement 6.0° (6.0°), time to damage 500 ms (500), accuracy while an enemy was in sight 100% (100%), spray accuracy n/a (n/a), headshot accuracy 0% (0%), counter-strafed shots 100% (100%).`
- The same match with `geometryId null` gives:
  `Aim (approximate; match value in brackets): crosshair placement n/a (n/a), time to damage n/a (n/a), accuracy while an enemy was in sight n/a (n/a), spray accuracy n/a (n/a), headshot accuracy 0% (0%), counter-strafed shots n/a (n/a).`
- With 1 round, placement and time to damage read `n/a (n/a)`.
- With no shots, there is no aim line and nothing throws.
- The digest never matches `/time to first hit|time to kill|\bTTK\b/i`, and has exactly one line starting `Aim (`.

### TS-207: Stats tab shows six aim stats  [ui] (`frontend/e2e/aim.spec.ts`, replaces TS-132)
- Covers: FR-16, FR-18, FR-19, D-10, user-facing 2–4
- Given the fake `aim(ME)` with overall:
  - placement `{8.1, 24}`;
  - ttd `{560, 21}`;
  - accuracy `{31, 70, 226}`;
  - sprayAccuracy `{24, 30, 125}`;
  - headAccuracy `{18, 13, 71}`;
  - counterStrafe `{78, 21, 180}`;
  - `mapData true`.
- When the user opens the match and clicks **Stats**:
- Then the `dt` texts are `['Crosshair placement', 'Time to damage', 'Accuracy (enemy spotted)', 'Spray accuracy',
  'Headshot accuracy', 'Counter-strafing']`.
- And the `dd` texts are `['8.1°, 24 duels', '560 ms, 21 duels', '31 %, 70 / 226 shots', '24 %, 30 / 125 spray shots',
  '18 %, 13 / 71 hits', '78 %, median 21 u/s, 180 shots']`.
- And the `dt` titles match:
  - [0] `/close to but not exactly what the player saw/`;
  - [1] `/Values of 1 s or more are left out/`;
  - [2] `/while an enemy was in sight/`;
  - [3] `/sprays of 3 or more shots/`;
  - [4] `/AWP hits are left out/`;
  - [5] `/Crouched shots are left out/`.
- And the class table headers after the label are `Placement °, TTD ms, Accuracy %, Spray %, HS acc %, Strafed %`, and
  `th` "TTD ms" has the title "Time to damage".
- And the comparison table has the same six headers.
- And the tab text doesn't match `/time to first hit|time to kill|\bTTK\b|leetify|Not available on this map/i`.

### TS-208: Rifle-only stats show a dash in non-rifle rows  [ui] (`aim.spec.ts`)
- Covers: user-facing 3
- Class rows Rifle and Pistol, where Pistol has null `sprayAccuracy` and `counterStrafe` → the Pistol `Spray %` and
  `Strafed %` cells read `–`, and the Rifle cells read `24` and `78`.

### TS-209: Map without map data  [ui] (`aim.spec.ts`)
- Covers: FR-16, D-12, user-facing 6
- Given `aimNoMapData()`:
- Then `dd` rows 0–3 and 5 (the five sight-based stats) start with `–`, and row 4 (headshot accuracy) equals
  `18 %, 13 / 71 hits`.
- And the card contains `Not available on this map (no map data)`.
- And in the class and comparison tables, every Placement/TTD/Accuracy/Spray/Strafed cell is `–` and every HS acc cell
  is a number.

### TS-210: States unchanged  [ui] (`aim.spec.ts`: TS-133..TS-136, TS-139 kept with updated fixtures)
- Covers: FR-18; negative "not enough data", "re-analysing", "another player", "error", "queued demo"
- TS-133 with `ttd {null, 2}` shows "–, not enough data" for Time to damage. TS-134..136 and TS-139 pass with their
  current assertions.

### TS-211: Insights aim section  [ui] (`insights.spec.ts`, replaces TS-137; TS-138 kept)
- Covers: FR-16, FR-18, user-facing 5
- `insightsWithAim()` → the card has `8.1°, 24 duels` and `560 ms, 21 duels`, the class table header has `TTD ms`, and
  there are 2 class rows and 2 per-demo rows. No "leave out" line. The body doesn't match `/time to first hit|time to
  kill|\bTTK\b/i`.
- `insightsSomeNoMapData()` (2 demos, the second on `de_nuke` with `mapData false`, `noMapData [{id, map:
  'de_nuke'}]`) → the text `Sight-based aim stats leave out 1 demos on maps without map data: de_nuke` (use the exact
  string the implementation renders for N = 1, as the spec writes it). The second per-demo row shows `–` in the five
  sight cells and a number under HS acc.

### TS-212: Insights where every demo has no map data  [ui] (`insights.spec.ts`)
- Covers: spec edge "Insights where every demo is on an unsupported map"
- `insightsAllNoMapData()` → in the pooled card, the five sight values are `–` and headshot accuracy shows `18 %, 13 /
  71 hits`. The leave-out line names every map.

### TS-213: Upgrade re-parses the real library  [api] (live; verifier after the user's OK)
- Covers: FR-9, FR-13, acceptance "After upgrading..."
- Precondition: the user has run `maps:setup` into `data/maps/` (T-31 step 2).
- `cd backend && npm run dev` → the log shows one parse per library demo.
- `curl -s -b <session cookie> -H "Origin: http://localhost:4310" http://localhost:3100/api/demos` → all demos are
  `ready`.
- `.../api/demos/b613b969282fd665/aim` → `status 'ready'`, `mapData true`, and `viewed.overall` with exactly the six
  keys.
- A second restart parses nothing.

### TS-214: Real-demo walkthrough  [manual-ui]
- Covers: FR-18, user-facing 2–5, visual layout of six columns
- This is manual because it needs a real Steam sign-in and real data, and it judges the table width at 1280 px.
- Steps are under "Manual end-to-end walkthrough".

### TS-215: Leetify comparison V-8  [manual: script, pending P-1]
- Covers: FR-20 (V-8), D-3
- The user's six values for a library match → 6 rows in the dev log with ours, Leetify's and the difference. There is
  no pass or fail.

## Verification

### Per task
Each task lists its own commands. On PowerShell, put `$env:NODE_PATH='node_modules';` before the `node` spike
commands.

### Full feature
```
cd backend && npm test
cd backend && npm run build
cd frontend && npm run build
cd frontend && npm run e2e
cd frontend && npm run e2e:typecheck
git grep -niE "ttk|firstHit|time to first hit|time to kill" backend/src backend/test frontend/src   # empty
git grep -n "SIGHTING_GAP_SEC\|approximate_spotted_by" backend/src CLAUDE.md                      # empty
git status --porcelain | Select-String "\.mesh|\.zip|maps\.json"                                   # empty
cd backend && npm run maps:status -- --cs2 "D:\SteamLibrary\steamapps\common\Counter-Strike Global Offensive"   # exit 0 (after the user's setup)
```

### Manual end-to-end walkthrough (TS-214, after TS-213)
1. Run `npm run dev` from the repo root and open http://localhost:4310 → the library loads and every demo is `ready`
   after the one-time re-parse.
2. Open the anubis match (`b613b969282fd665`) → the tabs are Overview / My deaths / Stats / Coach.
3. Click **Stats** → six summary values in the order Crosshair placement, Time to damage, Accuracy (enemy spotted),
   Spray accuracy, Headshot accuracy, Counter-strafing, each with a sample count, and the note "Approximate values from
   the demo." There is no "Not available on this map" note, no "Time to kill" and no "Time to first hit".
4. Hover each label → the tooltip matches the spec text, and none mentions Leetify.
5. Look at the weapon-class table → six metric columns. `TTD ms` shows "Time to damage" on hover. Pistol/SMG rows show
   `–` under Spray % and Strafed %. At 1280 px the table scrolls horizontally inside the card instead of overflowing.
6. Look at the players comparison table → 10 rows plus the pinned Match row. Click `TTD ms` → ascending sort, and Match
   stays last.
7. Compare the Match row with the dev log T-16 V-2/V-3/V-6 values for anubis → equal within rounding.
8. Open **Insights** (`/overview`) → the pooled card shows six values, and the class table and per-demo table have six
   columns. There is no leave-out line if every library map has a mesh.
9. Open **Coach** and generate a report (needs `ANTHROPIC_API_KEY`) → no error.
10. Restart the backend → no demo re-parses. Run `npm run maps:status` → exit 0 with no stale warning.

## Traceability
| FR | Tasks | Tests |
|---|---|---|
| FR-1 supported maps | T-14, T-20 | TS-180, TS-188 |
| FR-2 geometry source, setup, update detection | T-14, T-20, T-21, T-30 | TS-180, TS-188, TS-189 |
| FR-3 offline at runtime | T-20, T-23 | TS-188 (no network in `--zip`), TS-193 |
| FR-4 never committed, no agent writes to `data/` | T-14..T-16, T-20, T-31 | TS-180, TS-188, Full-feature git check |
| FR-5 storage location, `remove` untouched | T-19, T-20, T-30 | TS-187, TS-188 |
| FR-6 size limits | T-16, T-20, T-24 | TS-180, TS-188, TS-196 |
| FR-7 geometry id on MatchData | T-19, T-22, T-23 | TS-187, TS-193 |
| FR-8 LOS spans from the pose read, smoke | T-15, T-17, T-18, T-22, T-23 | TS-182..TS-186, TS-191, TS-192, TS-193 |
| FR-9 re-parse on version or geometry change | T-24, T-31 | TS-129, TS-194, TS-213 |
| FR-10 stored span fields, none without geometry | T-18, T-23 | TS-186, TS-193 |
| FR-11 `ducked`, velocity speed | T-22, T-23 | TS-193, TS-200 |
| FR-12 `hitgroup` | T-22, T-23 | TS-190, TS-193, TS-199 |
| FR-13 version 3 → 4, constants need a bump | T-18, T-24, T-30 | TS-129, TS-213 |
| FR-14 cost | T-16, T-24 | TS-180, TS-196 |
| FR-15 stats on request, overall/class, min 3 | T-25, T-26 | TS-197..TS-203 |
| FR-16 API shape, `mapData`, `noMapData` | T-26, T-28, T-29 | TS-204, TS-205, TS-209, TS-211, TS-212, TS-213 |
| FR-17 digest line | T-27 | TS-206 |
| FR-18 labels, tooltips, no Leetify/TTK | T-28, T-29, T-31 | TS-207, TS-209, TS-211, TS-214 |
| FR-19 TTK removed | T-26, T-27, T-28 | TS-203, TS-206, TS-207 |
| FR-20 spike and gate (V-8 pending) | T-14, T-15, T-16, T-16b, T-16c, T-32 | TS-180, TS-215 |
| Defs: eye, target points, FOV, visible | T-18 | TS-183, TS-184 |
| Defs: sighting window, in sight, spray, head, strafe | T-25 | TS-197..TS-200 |
| Defs: first sight rule A, skip rules, placement, TTD | T-26 | TS-201, TS-202 |
| D-12 no-geometry behaviour | T-23, T-25, T-26, T-27, T-28, T-29 | TS-193, TS-197, TS-204..TS-206, TS-209, TS-211, TS-212 |
| D-14 smoke | T-18, T-22, T-23 | TS-185, TS-191 |

## Definition of Done
- [ ] The dev log has the T-16b GATE line (inferno/anubis/dust2) and the T-16c line re-reading it as pass under the
      D-15 bars, the chosen FOV, target points, merge, feet height and
      TTD rule with reasons, and V-8 present or "pending (P-1)".
- [ ] All task "Done when" criteria are met.
- [ ] TS-181..TS-212 pass (unit and ui). TS-180, TS-193 and TS-196 are recorded in the dev log. TS-213/TS-214 have run,
      or are listed as pending with the user's reason. TS-215 is done or pending.
- [ ] `backend: npm test` and `npm run build` pass. `frontend: npm run build` passes with no new warnings, and so do
      `npm run e2e` and `npm run e2e:typecheck`.
- [ ] `HitGroup`, `Hurt`, `Shot`, `Sighting`, `MatchData`, `AimMetrics`, `AimResponse` and `InsightsResponse` are
      identical in `backend/src/types.ts` and `frontend/src/app/types.ts`.
- [ ] `MATCH_DATA_VERSION` is 4. Existing demos re-parse once on restart, and a geometry-id change re-parses (TS-129,
      TS-194, TS-213).
- [ ] `SIGHTING_GAP_SEC`, `visibleSamples` and `buildSightingSpans` are gone. The new constants live in
      `parser/constants.ts`, and `CLAUDE.md` says that changing any of them needs a bump.
- [ ] The migration adds `geometry_id` through the TypeORM migration API with an explicit type, without raw SQL.
      Writes go through `db.tx`/repositories.
- [ ] `CS2_DIR` is read only through `config/env.ts` at call time. The CS2 install is never written.
- [ ] No geometry file in git. `data/maps/` is written only by `maps:setup` run by the user. `DemosService.remove` is
      unchanged and leaves `data/maps/` alone. Agents wrote nothing to `data/`.
- [ ] No new npm dependency.
- [ ] No `ttk`/`firstHit` anywhere. No UI text, tooltip or digest line says "time to first hit", "time to kill" or
      "TTK", and none names Leetify.
- [ ] The UI keeps its loading, re-analysing, "not enough data" and error states, plus the new no-map-data states
      (TS-209..TS-212), with state in signals and Tailwind classes only.
- [ ] `README.md` and `CLAUDE.md` describe the geometry setup, status, terms, `CS2_DIR`, where the files live, and the
      `--dir` fallback.
- [ ] The spec acceptance criteria are checked off in the dev-log summary.

## Risks during implementation
- **The gate fails** (coverage, V-4/V-5 showing misaligned or decimated geometry, or cost). Stop after T-16b and give
  the user the numbers. Fallbacks in the design: workers or coarse-to-fine for cost, feet height or FOV for coverage,
  native code only with a new dependency decision.
- **T-16b: anubis V-4 has 2.6 points of margin, and inferno's mesh is the largest (10.0 MB, about 548k triangles).**
  Inferno and dust2 may miss V-4 (smoke-heavy fights) or push the lean peak RSS past 2048 MB. T-16b stops on fail and
  returns per-map numbers with the smoke sensitivity, so the decision goes back to the user before any `backend/`
  change. A gated map's numbers are never replaced by nuke or cache numbers.
- **`--me` not in a new demo.** Only V-6 "me" is affected, and it is reference only. T-16b marks it n/a.
- **LOS time between 25 and 30 s, or growing on longer demos.** T-16 records `los=workers` if needed, and T-18 step 3
  builds it behind the same signature. Parses stay one at a time, so 4 workers don't compete with other parses.
- **Interim cache state between T-23 and T-24.** The output changes at T-23 and the version bumps at T-24. Don't run
  the dev backend against the real `DATABASE_URL` in between. Tests use `TEST_DATABASE_URL`.
- **Existing aim tests silently go empty.** Without sightings or with `geometryId null`, the sight stats are empty.
  `aimMatch` defaults to `'g-test'`, and T-25/T-26 rewrite the fixtures with explicit sightings.
- **Smoke events named differently or missing.** T-14 records the field names. If they are missing, the GATE line says
  `SMOKE=off-missing`, T-23 reads none, and TS-185/TS-191 still test the model.
- **demoparser2 rejects `structOfArrays` with 8 props or uses too much memory.** T-1 measured +56–124 MB for 9 props,
  so this is unlikely. If it happens, split the read in two calls on the same ticks.
- **The zip uses ZIP64 or data descriptors.** `readZipEntries` handles data descriptors through the central-directory
  sizes and rejects ZIP64 with a message. The 47 MB zip doesn't need ZIP64. T-14 is the first real test of the reader.
- **The real-DB re-parse (TS-213)** rewrites the user's `parsed_matches` rows. It runs only with the user's OK (D-11).
  `.dem` files are untouched.

## Upstream feedback
For `design.md` (non-blocking; this plan already follows the adjusted version):
1. **Setup script location.** `backend/tsconfig.json` includes only `src/**`, so `backend/scripts/maps-setup.ts` would
   not be typechecked by `npm run build`, the only typecheck. The plan puts it in `backend/src/maps/maps-setup.ts` and
   `maps-cli.ts`, with the npm scripts pointing there.
2. **ADR-10 download folder.** To keep the untrusted zip in its own empty folder, the plan downloads into
   `%LOCALAPPDATA%\cs2-coach-spike\download\2000955\` and unpacks the meshes into `...\maps\2000955\`. Both are outside
   the repo and `data/`, as DQ-4 requires.
3. `storage.ts` creates every `DIRS` folder when it loads, so the backend itself creates an empty `data/maps/` at
   startup. That is app behaviour, not an agent write, and it is consistent with FR-4/FR-5.

For `spec.md` (non-blocking):
4. The tab is labelled **Stats** in the current UI (e2e TS-132), not "Aim". The plan keeps "Stats" and doesn't rename
   it.
5. The spec label is "Crosshair placement", while the current UI says "Crosshair placement (approximate)". The plan
   follows the spec (the tooltip carries the approximation).
6. The Insights leave-out line "leave out N demos" reads "1 demos" for N = 1. The plan renders the spec text as written.
   A singular form would be a small spec tweak.

## Planning questions
Earlier answers still apply: PQ-1 is moot (head formula H), and PQ-2 = a and PQ-3 = a (D-11). The T-16b gate
question (fail at the edge of V-2 and V-3) is settled by spec D-15 ("Relax the bars"), implemented as T-16c. No open
planning questions.

PQ-4 [answered 2026-12-23: b] The user uploaded more demos to `data/demos/` (inferno `3a064b52e02dbaab`, dust2
`2d12d40e8645e03a`, plus nuke `f37dd29a1591af6f` and cache `f76022830c1ae451`). There is still no CS2 install, so the
V-0 steam.inf/vpk probe is n/a and doesn't block. Implemented as T-16b. Original question kept below for history.

PQ-4 (original) With the V-4 bar at ≥ 90 %, every gated value measured on anubis passes (V-1 93.8 %, V-2 484 ms,
V-3 6.6°, V-4 92.6 %, V-5 95.1 %, V-9 +9.8 s, +0.29 MB, peak 1409 MB). Inferno and dust2 were not measured, and neither
was the V-0 install probe (no demos or CS2 install on this machine). How should the gate be settled?
(options: a / b, recommended: b, because the gate's bars are "on each demo" and the first spike showed map-to-map
spread (V-1 67.9–84.6 %), and anubis V-4 has only 2.6 points of margin, so one map is weak evidence for the other two.
Choose a if getting those demos soon isn't practical. The risk is then caught later in T-31/T-32 instead of before any
`backend/` change.)
- a: accept the anubis-only (partial) GATE as a pass and start T-17. The feature developer adds a dev-log line that
  records the decision under the 90 % bar, without rewriting the recorded GATE line.
- b: wait for the inferno and dust2 demos (and ideally the CS2 install), re-run V-1..V-5 (plus V-0 and V-9) on them
  with the chosen cell, and write a new GATE line under the 90 % bar.
