# Aim stats aligned with Leetify — Technical design

Status: Approved-ready
Spec: ./spec.md (update pass 3)
Last updated: 2026-12-23 (DQ-4..DQ-7 answered: agent downloads the spike geometry, CLI-only setup, conversion
documented only, stale geometry kept with a warning)

## Summary
First sight and "enemy in sight" now come from a **line-of-sight (LOS) test against the map's collision mesh**, not
from the radar flag. The mesh is the community dataset **awpy-data** (`<map>.mesh`, a small binary triangle format built
from Valve's `world_physics` with clips, sky and glass dropped). The user downloads it once with a new setup command
(`npm run maps:setup`) into `data/maps/`. The user's CS2 install is read only to notice map updates. In the parse
child, a hand-written flat BVH (no new dependency) tests, on every `VIS_STEP` grid tick, whether P's eye has a clear
segment to any of 6 points on E's body and gun that lies in P's field of view, with smoke clouds as spheres. Visible
ticks are merged into spans (`LOS_MERGE_SEC` 0.25 s), and these spans replace the flag spans in the existing `Sighting`
shape, so the analysis code from the first design stays almost the same. `MatchData` records the `geometryId`
(content hash, or `null`). A changed id re-parses the demo at startup. `MATCH_DATA_VERSION` goes from 3 to 4. A new
spike (`spike/los-spike.ts`) runs V-0..V-9 on the three library demos and gates all product code.

## Inputs and carried-over decisions
- **CS2 install (user input, 2026-12-22):** `D:\SteamLibrary\steamapps\common\Counter-Strike Global Offensive`. Checked
  read-only: `game\csgo\maps\de_inferno.vpk`, `de_anubis.vpk`, `de_dust2.vpk` (and other maps) exist, and
  `game\csgo\steam.inf` reads `ClientVersion=2000955`, `PatchVersion=1.42.0.2`, `VersionDate=Dec 16 2026`. This is
  configuration, not code: it is read through a new `CS2_DIR` env value (`config/env.ts`, at call time) or the
  `--cs2 <dir>` option of the setup and spike scripts. The design never writes there.
- **Latest awpy-data release:** `2000955` (Steam build 27459479, 2026-12-17). It is the same `ClientVersion` as the
  install, so the geometry matches the installed game today.
- **Still valid from the first design and the spike** (spec D-1..D-11):
  - Six stats. Time to first hit is replaced by time to damage (D-1), and time to kill is removed (D-4).
  - Time to damage uses rule A (D-6, earlier DQ-1 = "switch rules": if the LOS spike puts rule A out of range but
    rule B in range, switch to B).
  - Headshot accuracy is H = head hits ÷ hits, AWP excluded, neck not head (D-7). The earlier DQ-2 = "follow Leetify",
    and the spike showed H is the formula that fits. PQ-1 (head ÷ shots) does not apply.
  - Speed at the shot comes from `velocity_X/Y` (D-8). The hurt field is `hitgroup` with the value `head` (D-9).
  - The column header is `TTD ms` (D-10, earlier DQ-3).
  - The verifier runs the live re-parse only after the user's OK, and the Leetify numbers will come for a match
    already in the library (D-11, PQ-2, PQ-3).
- **Retired:** the flag-plus-cone first sight (`first-sight.ts`, `CONE_*`, `LOOKBACK_SEC`, `FLAG_LATE_SEC`, `lateHit`,
  `flagStart`, `SPOT_MERGE_SEC`). None of it was built.

## Architecture

```mermaid
flowchart LR
  subgraph setup[One-time setup, user-started]
    GH[awpy-data release\ngeometry.zip + manifest.json] -->|npm run maps:setup\nsha256 check, unzip| MAPS[(data/maps/\nde_*.mesh, maps.json)]
    CS2[CS2 install\nsteam.inf, maps/*.vpk] -.->|read-only:\nversion + vpk stat| MAPS
  end
  subgraph child[Parse child, offline]
    MAPS -->|loadWorld(map)\nAWMH read, BVH build| W[LosWorld\nid + BVH]
    DEM[.dem] -->|parseEvents: hurts+hitgroup,\nweapon_fire, smoke detonate/expired| EV[events]
    DEM -->|parseTicks VIS grid, SoA:\nX Y Z pitch yaw duck_amount\nis_alive team_num| POSE[pose columns]
    POSE --> LOS[los/sight.ts\nFOV + segment vs BVH + smoke]
    EV -->|smoke clouds| LOS
    W --> LOS
    LOS -->|LOS spans| DET[detail parseTicks\nshot ticks + span starts:\npitch yaw weapon duck velocity]
    DET --> MD[(MatchData v4\nsightings, shots, hurts,\ngeometryId)]
  end
  MD -->|on request| AIM[analysis/aim.ts]
  AIM --> API[/api/demos/:id/aim\n/api/insights/]
  AIM --> DIG[coach/digest.ts]
  API --> FE[aim-summary, aim-table,\naim-tab, insights]
  MAPS -->|startup: geometryId per map| DS[DemosService.load\nre-queue on version or id change]
```

### Map geometry (FR-1..FR-7)
- **Source (ADR-1):** awpy-data GitHub releases (`https://github.com/pnxenopoulos/awpy-data/releases`), asset
  `geometry.zip` (47,446,596 B in release 2000955), with `<map>.mesh` for 22 maps, among them `de_inferno`,
  `de_anubis`, `de_dust2`, `de_mirage`, `de_nuke`, `de_ancient`, `de_overpass`, `de_train` and `de_vertigo`.
  `manifest.json` carries the `sha256` of the zip, `client_version`, `buildid` and `patch_version`.
- **How the mesh is made** (awpy-data `scripts/process_geometry.py`): Source2Viewer-CLI 21.2 exports
  `maps/<map>.vpk` → `world_physics` to glTF in Hammer units, Z up (the same frame as demo positions). Primitives whose
  material contains `playerclip`, `grenadeclip`, `sky`, `passbullets`, `glass` or `window` are dropped. Vertices are
  welded and decimated by vertex clustering on an 8-unit grid. Inferno is about 4 MB.
- **Format `AWMH` v1** (little-endian): magic `AWMH`, `u32` version 1, `u32` nVerts, `u32` nTris, then nVerts×3 `f32`
  and nTris×3 `u32`. `los/mesh.ts` (new) rejects any other magic or version, counts that don't match the file size,
  and indices out of range.
- **License / terms:** the awpy-data scripts are MIT. The meshes are derived from Valve's map files, which "remain
  subject to Valve's copyright and terms". Use stays local and private: nothing is committed or redistributed (FR-4,
  R-2), and `data/` is already in `.gitignore`.
- **Storage (FR-5, A-13):** `data/maps/<map>.mesh` and `data/maps/maps.json`. `maps.json` holds `{ source:
  'awpy-data', release, buildid, patchVersion, installedAt, cs2ClientVersion?, maps: { [map]: { bytes, id,
  vpkSize?, vpkMtimeMs? } } }`. `DIRS.maps` (new) is added to `backend/src/storage.ts`. `DemosService.remove` doesn't
  touch it.
- **Geometry id (FR-7):** the first 16 hex characters of the SHA-256 of the `.mesh` file, computed by
  `geometryId(file)` (new, `parser/los/map-geometry.ts`). It is memoised per path on `(size, mtimeMs)`. The id comes
  from the file itself and not from `maps.json`, so meshes the user drops in by hand work too.
- **Setup (FR-2, FR-3, ADR-1):** `backend/scripts/maps-setup.ts` (new), run as `cd backend && npm run maps:setup`.
  The user runs it once. It needs network and takes about 1 minute (a 47 MB download).
  1. Read the release: the latest from `https://api.github.com/repos/pnxenopoulos/awpy-data/releases/latest`, or
     `--release <id>`. Download `manifest.json` and `geometry.zip`. The offline form `--zip <file> --manifest <file>`
     uses files the user downloaded in a browser.
  2. Check the SHA-256 of the zip against the manifest, and stop on a mismatch.
  3. Extract the `*.mesh` entries with a small built-in zip reader (central directory plus `zlib.inflateRawSync`,
     about 60 lines, no dependency). Each mesh is validated (AWMH header). The limits are 100 MB per map and 1 GB in
     total (FR-6). Each file is written to `data/maps/<map>.mesh.tmp` and then renamed, so a parse never reads half a
     file.
  4. With `CS2_DIR` or `--cs2`: read `game/csgo/steam.inf` `ClientVersion` and `stat` each `game/csgo/maps/<map>.vpk`,
     and record both in `maps.json`.
  5. Write `maps.json` and print the maps installed, the release, and "Restart the backend to re-parse affected
     demos".
- **Map-update detection (FR-2, R-3):** `npm run maps:status` (new, same script with `--status`, offline) compares
  three things:
  - the release in `maps.json` with the install's current `ClientVersion`;
  - each map's vpk size and mtime with the values recorded at setup ("map files changed since the geometry was made");
  - optionally, with `--online`, the latest awpy-data release.

  It prints what to do ("run `npm run maps:setup` again"). Staleness is a **warning only** (DQ-7 = a, ADR-12): the
  existing geometry stays in use and its id doesn't change, so nothing is re-parsed or blanked. When `--online` finds
  no newer release, it says so ("no newer map data published yet; keeping release <id>"). `maps:setup` run while no
  newer release exists leaves the files as they are. The exit code is 0 for a warning, so it can't break a script.
  Re-running setup changes the `.mesh` bytes, so the
  geometry id changes and FR-9 re-parses the affected demos at the next startup. The demo header probably has no
  game build to match against. V-0 probes `parseHeader` and records what it finds. The parser doesn't depend on it.
- **Fallback, documented and not built (D-13 c, A-18):** if awpy-data stops publishing, the user can run awpy-data's
  own pipeline (Python plus Source2Viewer-CLI 21.2 from ValveResourceFormat, MIT, installed outside the repo) against
  their own install with `pipeline.py`. Then `maps:setup --dir <folder of .mesh>` imports the result. It's the same
  format, so no new parser code is needed. DQ-6 = a: this is documented in `README.md` only. `--dir` validates each
  `.mesh` (AWMH header, size limits) exactly like the zip path, and records `source: 'local'` in `maps.json`. No
  glTF importer is built.
- **CS2 install path:** `D:\SteamLibrary\steamapps\common\Counter-Strike Global Offensive` on this machine, given
  through `CS2_DIR` (in `backend/.env`) or `--cs2`. It is only read (`steam.inf`, vpk `stat`), never written, and it
  is optional: without it, setup works and `maps:status` skips the install comparison.

### LOS engine (`backend/src/parser/los/`, new)
- `mesh.ts`: `readMesh(buf)` returns `{ verts: Float32Array; tris: Uint32Array }`.
- `bvh.ts` (ADR-2):
  - `buildBvh(mesh)` returns flat typed arrays: triangle vertices de-indexed into a `Float32Array` (9 floats per
    triangle, reordered), nodes in a `Float32Array` (AABB) plus an `Int32Array` (child or leaf offset and count). The
    split is binned SAH with 12 bins, and leaves hold at most 4 triangles. Build time is about O(n log n): roughly
    0.2-1 s for 100k-500k triangles (measured in V-0).
  - `segmentBlocked(bvh, ax, ay, az, bx, by, bz)` is an any-hit test. It uses slab tests on nodes, visits the nearer
    child first, runs Möller–Trumbore on leaf triangles in both windings, and treats `t` in `[ε, 1-ε]` with ε = 1 unit
    of length as a hit. It returns on the first hit and uses a preallocated `Int32Array` stack, so there are no
    allocations per call.
  - Memory: about 36 B per triangle plus about 16 B per triangle for nodes, so a 500k-triangle map is about 26 MB.
- `map-geometry.ts`: `geometryPath(mapsDir, map)`, `geometryId(file)`, and `loadWorld(mapsDir, map)`, which returns
  `{ id, bvh } | null`. It is `null` when the file is missing or the map name is not `[a-z0-9_]+` (workshop paths). A
  corrupt file throws, so the parse fails with a clear error and doesn't silently become "no geometry" (R-11).
- `sight.ts` (pure, unit-tested):
  - `eye(p)` = `(x, y, z + (duck_amount > 0.5 ? EYE_Z_DUCKED : EYE_Z))`, which is 46 or 64.
  - `targetPoints(e)` (A-4): six points from E's origin, E's yaw and E's duck state. Heights are for standing / ducked.

    | Point | Height (standing / ducked) | Offset |
    |---|---|---|
    | head | same as `eye(e)` | none |
    | upper chest | 52 / 38 | none |
    | pelvis | 38 / 28 | none |
    | left foot | 12 / 12 | 9 units left, across E's yaw |
    | right foot | 12 / 12 | 9 units right, across E's yaw |
    | gun | 56 / 40 | 30 units forward and 6 right along E's yaw |

    The feet sit at 12 rather than lower because decimation can lift floors by up to 8 units. The table lives in
    `constants.ts` as `TARGET_POINTS`. V-7 compares "body only" (the first 5 points) with "body and gun".
    Since version 11 an outline of the whole body follows these six (dev-log, V-8 follow-up 3).
  - `inFov(p, point)`: `|wrap180(atan2(dy,dx)° − yaw)| <= FOV_HALF_YAW_DEG` and `|(−atan2(dz, hypot(dx,dy))°) −
    pitch| <= FOV_HALF_PITCH_DEG`. Pitch is positive when looking down, as in `viewAngleDeg`.
  - Smoke (ADR-7): a `SmokeCloud` is `{ x, y, z: detZ + SMOKE_Z_OFFSET, r: SMOKE_RADIUS, from: detonateTick, to:
    expireTick }`. `segmentHitsSmoke` returns true when the segment comes within `r` of the centre. A segment starting
    inside a cloud is therefore blocked, and so is one ending inside it. A cloud is active for `from <= t < to`.
  - `visibleAt(p, e, t, world, smokes)`: test the points in the order head, chest, gun, pelvis, feet. Skip points
    outside the FOV. A point is clear if no active smoke is hit (cheap, tested first) and the segment isn't blocked
    in the BVH. Return on the first clear point.
  - `computeLosSpans(pose, grid, world, smokes)`: the per-tick loop (next section) plus the span builder.
- **Per-tick loop (ADR-3)**, for each grid tick in round order:
  1. Build the alive T and CT lists from the pose rows.
  2. For each opposite pair `{a, b}`, test `visibleAt(a, b)` and `visibleAt(b, a)`. The head-to-head segment is the
     same in both directions (the head point equals the eye point), so its BVH result is cached per pair per tick and
     computed only if a direction needs it.
  3. Feed each ordered result into a per-pair open span: a visible tick extends the span when it is within
     `LOS_MERGE_SEC × 64` ticks of the span's last visible tick, and otherwise closes it and opens a new one. All
     spans close at the round end. Span `start` = FS, `end` = last visible grid tick.
  - Death and team come from `is_alive`/`team_num` on the same row, so a dead or same-side pair is never tested.
- **Cost estimate (R-5, checked in V-9):**
  - 62,700 grid ticks × about 12 alive opposite pairs on average (fewer late in the round) × about 3 segment tests per
    pair (FOV prefilter, shared head segment, early exit) ≈ 2-3 M segment tests.
  - At about 2-5 µs per any-hit test in typed-array JS, that is about 5-15 s, plus the mesh load and BVH build
    (≤ 1 s) and the pose read (about +0.3 s, T-3). This should stay inside the 30 s budget, but it is the main risk.
  - Mitigations, in order, if V-9 exceeds it:
    - (a) `worker_threads` (built in): the BVH is shared through a `SharedArrayBuffer` and rounds are split over
      `min(4, cpus-1)` workers.
    - (b) Coarse-to-fine: test every 4th grid tick and refine between samples whose state differs. This can miss
      peeks under about 125 ms, so V-1..V-4 are re-run with it.

### Parser wiring (`backend/src/parser/parse-demo.ts`, `parseDemo`)
Signature: `parseDemo(buf, demoId, opts: { world?: (map: string) => LosWorld | null } = {})`. Tests pass synthetic
worlds. `parse-child.ts` passes `(map) => loadWorld(mapsDir, map)`, where `mapsDir` is a third argv from
`parse-runner.ts` `startParse` (`opts.mapsDir`, supplied by `DemosService` from `DIRS.maps`). The child doesn't import
`storage.ts`.
1. **Events:** add `smokegrenade_detonate` and `smokegrenade_expired` to the existing `parseEvents` call. Detonate and
   expire are paired by `entityid` when present. Otherwise each detonation gets the first expiry within 32 units of
   its position, and with no expiry it ends at `SMOKE_MAX_SEC` (22 s). Warmup is excluded. V-0 confirms the field
   names.
2. **Hurts:** `hitgroup: normalizeHitgroup(h.hitgroup)` (new, exported) gives a `HitGroup`. Unknown values become
   `'generic'` (FR-12, D-9).
3. **Pose read (FR-8):** the visibility `parseTicks` call keeps `visSampleTicks` and `structOfArrays: true`. Its props
   become `POSE_PROPS` (new) = `['X','Y','Z','pitch','yaw','duck_amount','is_alive','team_num']`.
   `approximate_spotted_by` is dropped (A-17), and `visibleSamples`/`buildSightingSpans` are deleted (their tests go
   too). A pose index (steamid → `Int32Array` of row indices per grid tick) gives O(1) lookups.
4. **LOS spans:** `world = opts.world?.(map) ?? null`. With a world, `computeLosSpans(...)`. Without one, there are no
   spans and `geometryId: null` (FR-10).
5. **Detail pass:** `DETAIL_PROPS` = `['pitch','yaw','active_weapon_name','duck_amount','velocity_X','velocity_Y']`.
   Its ticks are the shot ticks plus the span start ticks. The `tick - SPEED_DT` ticks are gone (D-8).
   - `Shot.speed = round(hypot(velocity_X, velocity_Y))`, and `Shot.ducked = duck_amount > 0.5` (FR-11).
   - `Sighting.pitch/yaw` come from the pose columns at FS, and `Sighting.weapon` from the detail row at FS.
   - The death snapshots keep `SPEED_DT` 8 and don't change.

### Startup re-parse (`backend/src/demos/demos.service.ts`, `load`) (FR-9)
`load` already selects `version, rankType` from `parsed_matches`. It now also selects `geometryId` (ADR-5, a new
column). For each ready demo, `current = loadable ? geometryId(geometryPath(DIRS.maps, meta.map)) : null`, memoised
per map. It re-queues when `p.version !== MATCH_DATA_VERSION || p.geometryId !== current`. That covers `null` →
available, a changed id, and geometry the user removed (id → `null`). `saveResult` writes `geometryId:
data.geometryId` into the column. Geometry added while the backend runs takes effect on the next start, as the setup
output says.

### Analysis (`backend/src/analysis/aim.ts`)
This is the first design's analysis with the flag specifics removed (FR-15):
- **Sight windows** (new `sightWindows(m, steamId)`): per round, the sorted and merged `[s.start, s.end +
  AIM.recentSec × tickRate]` over P's sightings on any enemy. `inSight(round, tick)` is a binary search over them.
- **`shotPass`:**
  - The hurt-to-shot linking stays. `shotHurts` (new) maps a shot index to its hurts.
  - `samples.shots` gets in-sight firearm shots, and `samples.hits` gets `{ head, cls }` for hit shots except the AWP,
    with or without sight (H).
  - `sprayFlags` (new) marks 3+ rifle shots, same weapon, same round, gaps ≤ `AIM.sprayGapMs`. `samples.spray` gets
    the marked shots that are in sight.
  - `samples.counted` gets rifle shots that are in sight, not ducked, with a known `MAX_SPEED`, and ≤
    `MAX_PLAUSIBLE_SPEED_FACTOR` × max. The burst-gap rule is removed.
- **`collectAimSamples`:** the opening-burst walk and the TTK block are removed. Per engagement with `firstHurt` and
  `firstShot`, `pickFirstSight` (new, rule A) takes the latest sighting of (P, E, round) with `start < firstHurt.tick`
  and `end + AIM.spanGapSec × tickRate >= firstHurt.tick`. If none qualifies, there is no sample. Then the skip rules
  apply: non-firearm at FS (`weaponClassByLabel(span.weapon)`), blind at FS, or P's own kill flagged `wallbang` or
  `throughSmoke`. After that:
  - placement = `viewAngleDeg(span, firstShot)`;
  - ttd = `(firstHurt.tick − span.start) / tickRate × 1000`, pushed only if `< AIM.ttdMaxMs`, with its class taken
    from `weaponClass(firstHurt.weapon)`.
  - A re-entered engagement keeps its original FS automatically, because the span is matched on the first hit.
- **No geometry (D-12, FR-16):** `m.geometryId === null` means `m.sightings` is empty, so every sight-based sample array
  stays empty and the values come out `null`. `collectAimSamples` also skips the sight-based branches explicitly
  when `geometryId === null`, so this holds even for a hand-built match. Headshot samples are collected either way.
- **Constants:** `AIM` gains `recentSec: 1, sprayGapMs: 200, ttdMaxMs: 1000, spanGapSec: 3` and loses
  `strafeBurstGapMs, openingBurstGapMs`. `SIGHTING_GAP_SEC` is removed from `constants.ts` (ADR-9).
- **`AimSamples`** becomes `{ placement, ttd, shots, spray, hits: {head, cls}[], counted }`. `metrics`, `pooled` and
  the per-class presence check in `summarizeAim` follow it.
- **`matchAim`** adds `mapData: m.geometryId !== null`. `engagements`, `viewAngleDeg` and the weapon tables don't
  change, and `hasAimData` compares against version 4.

### Insights (`backend/src/demos/demos.controller.ts`, insights handler)
Per demo: `mapData = m.geometryId !== null`. Pooling stays raw samples, and unsupported demos only add head samples by
construction. The response gains `noMapData: { id, map }[]` and `demos[*].mapData`.

## Data model
`backend/src/types.ts`, copied by hand to `frontend/src/app/types.ts`:

```ts
export type HitGroup = 'head' | 'neck' | 'chest' | 'stomach' | 'left_arm' | 'right_arm' | 'left_leg' | 'right_leg' | 'generic'; // (new), values seen in T-1
export interface Hurt { /* existing */ hitgroup: HitGroup; }                     // FR-12
export interface Shot { /* existing */ ducked: boolean; }                        // FR-11; speed = |velocity_XY|

/** One line-of-sight span of `enemy` by `player` (visible grid ticks merged across gaps <= LOS_MERGE_SEC). */
export interface Sighting {   // shape unchanged (ADR-6), meaning now LOS
  round: number; player: string; enemy: string;
  start: number;  // first sight (FS): first visible VIS_STEP grid tick of the span
  end: number;    // last visible grid tick
  pitch: number; yaw: number; // P's view at FS, 0.1°
  weapon: string; // P's active weapon at FS, cleaned
}

export interface MatchData { /* existing */ geometryId: string | null; }       // FR-7; map is MatchData.map

export interface AimMetrics {
  placement: { deg: number | null; n: number };
  ttd: { ms: number | null; n: number };                               // was firstHit (D-1)
  accuracy: { pct: number | null; hits: number; shots: number };       // in-sight shots only
  sprayAccuracy: { pct: number | null; hits: number; shots: number };  // (new) rifle spray shots in sight
  headAccuracy: { pct: number | null; head: number; hits: number };    // (new) H, AWP excluded
  counterStrafe: { pct: number | null; medianSpeed: number | null; n: number }; // rifle, in sight, standing
  // ttk removed (D-4, FR-19)
}
export interface AimResponse { /* existing */ mapData: boolean; }              // (new) false: five sight stats null
export interface InsightsResponse {
  demos: { /* existing */ mapData: boolean }[];                                // (new)
  noMapData: { id: string; map: string | null }[];                             // (new) left out of sight stats
  /* rest unchanged */
}
```

- `normalizeHitgroup` keeps the T-1 string values and maps the Source numeric ids (1 head, 2 chest, 3 stomach,
  4/5 arms, 6/7 legs, 8 neck) in case a parser version returns numbers.
- **`MATCH_DATA_VERSION` 3 → 4 (FR-13).** New parser constants in `constants.ts`, each needing a bump when changed:
  `LOS_MERGE_SEC` 0.25, `FOV_HALF_YAW_DEG` 53, `FOV_HALF_PITCH_DEG` 37, `EYE_Z` 64, `EYE_Z_DUCKED` 46,
  `DUCK_THRESHOLD` 0.5, `TARGET_POINTS`, `SMOKE_RADIUS` 144, `SMOKE_Z_OFFSET` 40 and `SMOKE_MAX_SEC` 22. `VIS_STEP`
  stays 2. The spike sets the final values (V-7). A new geometry needs no bump: the geometry id handles it.
- **DB:** a new migration `backend/src/db/migrations/<ts>-parsed-geometry-id.ts` adds `geometry_id text NULL` to
  `parsed_matches` (`ParsedMatchRow.geometryId`, explicit `type: 'text'`, `nullable: true`). Existing rows get `NULL`.
  They are v3, so they re-parse anyway. `json-import.ts` leaves it `NULL`. This is no new raw SQL (TypeORM migration
  API).
- **Size (FR-14):** the LOS spans replace the 339-387 flag spans. A LOS span is about 150 B of JSON. The expected count
  is 2-4× the flag count (more pairs see each other briefly), so about 700-1,500 spans, about 0.1-0.25 MB. With
  `ducked` (+50 KB) and `hitgroup` (+30 KB), the expected difference is +0.1-0.3 MB at 30 rounds, under 1 MB. V-9
  measures it. If it goes over, `LOS_MERGE_SEC` 0.5 is the fallback.
- **Geometry on disk:** 47 MB zipped for 22 maps. Unzipped it is expected at about 60-120 MB, well under 1 GB, with
  each map under 100 MB (Inferno about 4 MB). Setup enforces both limits.

## API
No new endpoints, guards or pipes. Geometry setup is CLI only (DQ-5 = a, ADR-11): there is no setup endpoint and no
in-app button or status panel.

| Method | Path | Change |
|---|---|---|
| GET | `/api/demos/:id/aim?steamId=` | `AimResponse` with the new `AimMetrics` and `mapData` |
| GET | `/api/insights?steamId=` | `AimMetrics` reshaped, `demos[*].mapData`, `noMapData` |

The errors are unchanged:
- 400 through `ResolvePlayerPipe` ("Pick your player first").
- 404 for a demo that isn't ready.
- A v3 cache answers `status: 'reanalysing'` (`hasAimData`), with `mapData` `true` there (meaningless while
  re-analysing; the client checks `status` first).

## Frontend
- `frontend/src/app/aim-format.ts`:
  - Remove the first-hit and TTK helpers and their tooltips.
  - Add `fmtTtd/cellTtd/tipTtd`, `fmtSpray/...` ("24 %", "30 / 125 spray shots") and `fmtHead/...` ("18 %",
    "13 / 71 hits").
  - Tooltip constants hold the exact spec texts (FR-18, no "Leetify").
  - New `NO_MAP_DATA_NOTE` = "Not available on this map (no map data)".
- `components/aim-summary/`:
  - `METRICS` holds six entries in spec order.
  - A new signal input `mapData = input(true)`. When it is false, the five sight-based rows show "–" (their values
    are `null` anyway) and the muted note is shown. Headshot accuracy is always shown.
- `components/aim-table/`:
  - `SortKey` = `'label'|'placement'|'ttd'|'accuracy'|'spray'|'head'|'strafe'`.
  - `cols` = `Placement °`, `TTD ms` (title "Time to damage"), `Accuracy %`, `Spray %`, `HS acc %` and `Strafed %`.
  - "–" for `null`, which covers non-rifle rows, unsupported maps, the comparison table and the match row.
- `components/aim-tab/`: passes `response.mapData` to the summary.
- `pages/insights/`: the pooled card and the class table use the new metrics. The per-demo row shows "–" for the five
  values when `!d.mapData`. Under the card, a muted line appears when `noMapData.length`: "Sight-based aim stats leave
  out N demos on maps without map data: <maps>". It sits next to the existing "Re-analysing: <maps>" line.
- State stays in the existing signals. Loading, re-analysing and "not enough data" are unchanged, and the rendering
  cost is unchanged (11 rows or fewer).
- e2e:
  - `e2e/support/data.ts` gets new sample `AimMetrics`, plus an unsupported-map sample (`mapData: false`).
  - `e2e/aim.spec.ts`: six labels, no "Time to kill" or "Time to first hit", "–" in a non-rifle row, and the
    no-map-data note.
  - `e2e/insights.spec.ts`: the left-out line.

## Coach / digest impact
`buildDigest` (`backend/src/coach/digest.ts`, line 55 today) becomes exactly the FR-17 line:
`... crosshair placement A (B), time to damage A ms (B), accuracy while an enemy was in sight A% (B%), spray accuracy
..., headshot accuracy ..., counter-strafed shots ...`. `null` is written as `n/a`, so an unsupported map writes
`n/a` for the five. There is one line, and it costs about +15-25 tokens in the cached system block. The system prompt
is unchanged.

## Decisions (ADRs)

### ADR-1: Geometry source
- Context: D-13 allows (a) the user's install, (b) a one-time community download or (c) a manual conversion with an
  external tool. The parse must be offline and Node-only.
- Options:
  - A: read the install's VPKs in Node. VPK v2 is easy, but `world_physics.vmdl_c` is a Source 2 resource (binary
    KV3 with LZ4/ZSTD blocks and physics hull/mesh shapes). Writing and maintaining that parser is weeks of fragile
    work.
  - B: the awpy-data `geometry.zip`. It is published per CS2 `ClientVersion` by daily CI gated on the Steam build,
    the format is trivial (AWMH), it is already filtered for sight (clips, sky, glass dropped) and decimated, and
    awpy uses it for exactly this purpose (`VisibilityChecker`).
  - C: the user installs Source2Viewer-CLI and Python and runs a conversion. That is heavy setup, and writing our own
    glTF import plus occluder filter duplicates awpy-data.
- Decision: B for the geometry. A is used read-only for update detection (`steam.inf`, vpk stat). C stays a documented
  fallback that produces the same AWMH files (DQ-6 = a: documented, not built).
- Consequences:
  - There is a third-party dependency on a GitHub project for the one-time setup. Releases are pinned by id and
    checked by SHA-256.
  - The 8-unit decimation can shift surfaces or open pinholes (R-12). V-4/V-5 measure it.
  - Glass is see-through (correct). Thin wallbangable walls block (correct per spec).

### ADR-2: Raycast engine
- Context: about 2-3 M any-hit segment tests per demo against 10⁵-10⁶ triangles in the parse child, within 30 s.
- Options:
  - A: a hand-written flat BVH on typed arrays (about 250 lines).
  - B: `three-mesh-bvh` (MIT, actively released, 0.9.x in 2025). It needs `three` as a peer and three's object model
    (Mesh, Raycaster, Vector3 per call), which adds allocation overhead and 2 dependencies for one function.
  - C: native or WASM (Embree bindings, a Rust/WASM BVH). Fastest, but a native build or binary dependency on
    Windows, and more for the user to install.
- Decision: A. Segment-vs-triangle any-hit is a small, well-known algorithm. Typed arrays make it shareable with
  workers (`SharedArrayBuffer`), allocation-free, and fully testable with synthetic boxes.
- Consequences: the code is ours to maintain (unit tests: a wall blocks, an open line, a grazing edge, both
  windings, degenerate triangles). If V-9 shows JS is too slow even with workers, C is the escalation, and that goes
  back to the user as a new dependency question.

### ADR-3: Sampling strategy
- Context: A-6 fixes the `VIS_STEP` 2 grid. Cost is the main risk (R-5).
- Options:
  - A: every grid tick, every alive opposite pair, with the FOV prefilter, the shared head segment and early exit,
    single-threaded.
  - B: A spread over `worker_threads` by rounds.
  - C: coarse (every 4th grid tick) with refinement at state changes.
- Decision: A by default. B is the first mitigation and C the second, chosen by V-9 measurements.
- Consequences: A is the simplest and exact on the grid. B adds about 80 lines and N× BVH memory unless shared. C can
  miss short peeks, so it needs a V-1..V-4 re-run.

### ADR-4: Build the BVH per parse vs. cache it
- Options:
  - A: read the mesh and build the BVH in each parse child.
  - B: cache a serialized BVH in `data/maps/<map>.bvh`.
  - C: a long-lived geometry worker in the backend.
- Decision: A. The build is about 1 s or less, against the 30 s budget, and nothing new is stored. B adds cache
  invalidation, and C breaks the "parser crash can't hurt the backend" isolation.
- Consequences: about 1 s per parse. If V-0 measures much more (for example ≥ 5 s), B is the fallback.

### ADR-5: Where the stored geometry id is read for FR-9
- Context: at startup, `DemosService.load` must compare each ready demo's id without loading every `MatchData`.
- Options:
  - A: a new nullable `geometry_id` column on `parsed_matches` (migration), mirroring `version`/`rank_type`.
  - B: store it in `DemoMeta` (the `demos.meta` jsonb, no migration), but it is also sent to the browser.
  - C: load the `data` jsonb of every row (MBs each), or query `data->>'geometryId'` (raw SQL outside X-1..X-4).
- Decision: A.
- Consequences: one migration. `saveResult` writes it, and `json-import` leaves it `NULL`. `MatchData.geometryId`
  stays the source of truth that the analysis reads.

### ADR-6: Keep the `Sighting` shape
- Options: A: keep `{round, player, enemy, start, end, pitch, yaw, weapon}` with `start` = LOS FS. B: rename `start`
  to `firstSight` to force compile errors in readers.
- Decision: A. The meaning of `start` for its only reader (`aim.ts`) was already "first sight". There is no flag start
  to tell apart any more, and the version bump re-parses every cache.
- Consequences: smaller diff, and test builders keep `sighting()`. The doc comment changes.

### ADR-7: Smoke model
- Options: A: a sphere (r 144, centre 40 above the detonation point) from detonation to expiry. B: a vertical capsule
  or ellipsoid closer to CS2's volumetric shape. C: no smoke.
- Decision: A (D-14 requires smoke, A-9 allows a simple shape). A segment-sphere test is a few multiplies.
- Consequences: edges and HE-cleared holes are wrong. Kills flagged `throughSmoke` are skipped anyway. V-6 reports
  the numbers with and without smoke. Missing smoke events on a supported map: walls only, and the demo still counts
  as supported (spec edge case).

### ADR-8: Signal for "no geometry"
- Options: A: `mapData: boolean` on `AimResponse` and per Insights demo, plus `noMapData[]`. B: a third `status` value
  `'no-map-data'`.
- Decision: A. Headshot accuracy is still shown, so the response is "ready", only partly. B would make every status
  check grow a case.
- Consequences: two new fields. The values are `null` regardless (FR-16).

### ADR-9: Home of the 3 s span gap (carried from the first design)
- Decision: `AIM.spanGapSec` in `aim.ts`, and `SIGHTING_GAP_SEC` is removed from `constants.ts`. This keeps the rule
  that everything in `constants.ts` needs a bump.

### ADR-10: Spike script and geometry for it
- Decision:
  - The script is `docs/aim-leetify-alignment/spike/los-spike.ts` (new). It is self-contained: its own prototype
    mesh reader, BVH and LOS loop, which T-implementation ports into `parser/los/` with tests. It imports the v3
    `parseDemo` and `aim.ts` read-only, like T-1..T-3.
  - Geometry is read from `--maps <dir>`, a directory outside the repo and outside `data/` (FR-4).
  - Getting the geometry there (DQ-4 = a): the spike agent downloads `manifest.json` and `geometry.zip` from awpy-data
    release **2000955** (pinned, not "latest") into `%LOCALAPPDATA%\cs2-coach-spike\maps\2000955\`, checks the zip's
    SHA-256 against the manifest (stop on a mismatch, which is a spike fail), and extracts only the `*.mesh` entries
    into that folder. The downloaded zip is untrusted data: it is unpacked into its own empty folder, entry names are
    checked (`^[a-z0-9_]+\.mesh$`, no path separators), and nothing from it is executed. The SHA-256, the byte size
    and the extracted file list go into `dev-log.md`. Nothing is written to the repo or `data/`.
- Consequences: the spike exercises the same download, checksum and extraction steps that `maps:setup` will do, so
  problems with them show up before product code exists.

### ADR-11: Setup surface (DQ-5)
- Options: A: CLI only (`npm run maps:setup`, `maps:status`). B: also an in-app button with a new endpoint and a status
  panel.
- Decision: A (DQ-5 = a).
- Consequences: no new endpoint, guard path or UI. The only in-app sign is the "Not available on this map (no map
  data)" note (FR-16). `README.md` documents the setup command. An in-app flow can be added later without changing
  the storage layout.

### ADR-12: Geometry older than the game (DQ-7)
- Context: after a CS2 patch, `ClientVersion` or a map vpk can be newer than the installed geometry while awpy-data has
  no newer release yet.
- Options: A: keep using the existing geometry and warn in `maps:status`. B: treat the map as having no geometry until
  it is updated.
- Decision: A (DQ-7 = a).
- Consequences: most patches don't move walls, so the stats stay available on patch days. A patch that does change
  a map gives slightly wrong LOS until the user re-runs setup on a newer release, after which the geometry id changes
  and FR-9 re-parses. The warning is printed only by `maps:status` (and by `maps:setup` at the end), never during a
  parse.

## Frameworks and libraries
No new npm dependencies.

| Need | Choice | Why | Alternatives considered |
|---|---|---|---|
| Map collision mesh | awpy-data `geometry.zip` (release-pinned, SHA-256 checked), one-time download, not an npm package | Maintained per CS2 build (latest 2000955, 2026-12-17), sight-filtered, trivial format, MIT scripts | Own VPK/KV3 parser (too big); Source2Viewer-CLI 21.2 + pipeline (fallback only) |
| Ray / segment test | hand-written flat BVH (`parser/los/bvh.ts`) | Small, allocation-free, shareable typed arrays, no peer deps | `three-mesh-bvh` (MIT, needs `three`); Embree/WASM (native build) |
| Unzip in setup | `zlib.inflateRawSync` plus a minimal central-directory reader | Built in | `adm-zip`/`yauzl` (unneeded dependency); asking the user to unzip |
| Parallelism (only if needed) | `worker_threads` + `SharedArrayBuffer` | Built in | none |

Sources checked:
- [awpy visibility docs](https://awpy.readthedocs.io/en/stable/visibility.html)
- [awpy-data repo](https://github.com/pnxenopoulos/awpy-data): `scripts/process_geometry.py` (AWMH layout, drop list,
  8-unit grid), `scripts/install_tools.sh` (Source2Viewer-CLI 21.2), `scripts/extract_assets.py` (VRF flags)
- [awpy-data latest release API](https://api.github.com/repos/pnxenopoulos/awpy-data/releases/latest): `2000955`,
  `geometry.zip` 47,446,596 B; its `manifest.json` lists 22 maps
- [three-mesh-bvh on npm](https://npmjs.com/package/three-mesh-bvh) (MIT)
- [demoparser2](https://github.com/LaihoE/demoparser): smoke event fields are not documented, so V-0 probes them

## Spike plan (FR-20, runs first, gates everything)
- **Script:** `docs/aim-leetify-alignment/spike/los-spike.ts` (ADR-10). Run it from `backend/`:

  ```
  NODE_PATH=node_modules node --max-old-space-size=4096 -r ts-node/register/transpile-only ../docs/aim-leetify-alignment/spike/los-spike.ts <demo...> --me 76561198409905781 --maps "%LOCALAPPDATA%\cs2-coach-spike\maps\2000955" [--cs2 "D:\SteamLibrary\steamapps\common\Counter-Strike Global Offensive"] [--fov 45,53] [--points body,body+gun] [--no-smoke]
  ```

- **Demos:** `1bdc6da8df585b41` (inferno), `b613b969282fd665` (anubis) and `2d12d40e8645e03a` (dust2).
- **Rules:** read-only on `data/demos/` and the CS2 install. No backend, no DB, no writes to `data/`. Results are
  printed and appended to `dev-log.md` by the agent, with the raw output in `spike/los-output.txt`.
- **Checks:**
  - **V-0:**
    - Per map: mesh bytes, triangles, load ms, BVH build ms, RSS delta.
    - Smoke events: field names, count per demo, share with a matched expiry.
    - `parseHeader` fields (does any carry a build id?).
    - The `steam.inf` `ClientVersion` compared with the mesh release.
  - **V-1..V-5** as in the spec, using the eligible-kill definition from T-1 and rule A. V-2 also reports rule B and
    applies the DQ-1 switch. V-4 also reports wallbang kills with no LOS. V-5 reads `approximate_spotted_by` inside
    the spike only.
  - **V-6:** in-sight accuracy, spray, H, strafe, all-shots accuracy and the share of shots kept, each with and
    without smoke, against the screenshot ranges (21-46, 17-53, 5-24, 65-90, 14-30 %).
  - **V-7:**
    - V-1..V-4 for FOV 45 and 53, and for body-only vs body+gun.
    - Also reported, not gated: `LOS_MERGE_SEC` 0.25 vs 0.5, and the feet height at 12 vs 4 (decimation check).
    - The chosen values and the reason are recorded.
  - **V-8:** pending (P-1).
  - **V-9:**
    - LOS time per demo (single-threaded), total extra parse time against the v3 median of 2,900 ms, and child peak
      RSS (`process.resourceUsage().maxRSS`).
    - LOS span count and bytes, scaled to 30 rounds, plus `ducked`/`hitgroup`.
    - Geometry bytes per map and in total.
    - If the LOS time is over 25 s, a second run with workers (ADR-3 B) is reported.
- **Gate:** exactly as the spec (pass / fallback pass at 85-90 % / fail). V-8 never blocks. On fail, stop and return
  the numbers. Geometry that can't be obtained for one of the three maps is a fail.

## Implementation outline
1. Spike (V-0..V-9, GATE in `dev-log.md`): download and verify release 2000955 into `%LOCALAPPDATA%\cs2-coach-spike\maps\2000955\` (DQ-4), then `docs/aim-leetify-alignment/spike/los-spike.ts`, `spike/los-output.txt`. Stop on fail.
2. Geometry setup CLI and storage: `backend/scripts/maps-setup.ts` (new), `backend/package.json` scripts `maps:setup`/`maps:status`, `backend/src/storage.ts` (`DIRS.maps`), `backend/src/config/env.ts` (`cs2Dir()`, new).
3. LOS engine with synthetic-geometry unit tests: `backend/src/parser/los/{mesh,bvh,sight,map-geometry}.ts` (new), `backend/test/los.test.ts` (new).
4. Types and constants: both `types.ts`, `backend/src/parser/constants.ts` (version 4, LOS/FOV/smoke constants, `SIGHTING_GAP_SEC` out), `backend/test/helpers/match-builders.ts`.
5. Parser wiring: smoke events, `hitgroup`, pose read, LOS spans, detail pass (`ducked`, velocity), `geometryId`, child and runner `mapsDir`: `parse-demo.ts`, `parse-child.ts`, `parse-runner.ts`, `backend/test/parse-aim.test.ts`.
6. Re-parse on version or geometry change: migration + `ParsedMatchRow.geometryId` (`backend/src/db/entities.ts`, `db/migrations/`), `demos.service.ts` `load`/`saveResult`, `backend/test/demos.test.ts` (TS-129 3 → 4, plus geometry id cases), `json-import.test.ts`. Measure FR-14 on a real demo (read-only).
7. Analysis: sight windows, `shotPass`, spray, head, `pickFirstSight`, TTD, TTK removal, no-geometry, `mapData`: `aim.ts`, insights handler in `demos.controller.ts`, `backend/test/aim.test.ts`, `aim-api.test.ts`.
8. Digest line: `coach/digest.ts`, `backend/test/digest.test.ts`.
9. Frontend: `aim-format.ts`, `aim-summary/`, `aim-table/`, `aim-tab/`, `pages/insights/`, e2e (`support/data.ts`, `aim.spec.ts`, `insights.spec.ts`).
10. Docs and verification: `CLAUDE.md` (geometry setup, `data/maps/`, constants sentence, aim stats), `README.md` (setup steps, `CS2_DIR`, `maps:status` warnings, awpy-data terms, the documented Source2Viewer-CLI fallback with `--dir`); live re-parse by the verifier after the user's OK (D-11); V-8 when P-1 arrives.

## Risks and mitigations
- **R-5 Parse time.** The FOV prefilter, shared head segment and early exit keep the cost down. If V-9 is over
  budget: workers, then coarse-to-fine, then (with the user) native code.
- **R-12 Decimation artefacts** (8-unit clustering: lifted floors, pinholes). Feet points sit at 12 units. V-4 (LOS at
  the kill ≥ 90 %) and V-5 (flag overlap ≥ 85 %) catch a broken mesh. V-7 reports the feet at 12 vs 4.
  (V-4 bar lowered from 95 % to 90 % by the user: anubis gave 92.6 % with smoke vs 97.5 % geometry-only, the gap is
  smoke over-blocking (ADR-7), not the mesh, and the aim stats barely move.)
- **R-3 Stale geometry after a map update.** `maps:status` compares the install's `ClientVersion` and the vpk stat.
  Until a newer release exists, the old geometry stays in use with a warning (ADR-12). Re-running setup changes the
  ids, and the demos re-parse. Old demos then use new geometry, which is accepted.
- **R-13 awpy-data disappears or lags.** A release is pinned and stored locally after setup, so nothing breaks at
  runtime. The fallback is the user-run pipeline with Source2Viewer-CLI, documented in `README.md` and imported with
  `maps:setup --dir` (DQ-6 = a).
- **Untrusted download.** `geometry.zip` comes from GitHub. It is checked by SHA-256 against the manifest, entry names
  are restricted to `[a-z0-9_]+.mesh`, each mesh is validated and size-limited, and nothing in it is executed.
- **R-11 Corrupt mesh.** `readMesh` throws, so the parse fails with "Map data for <map> is damaged; run npm run
  maps:setup again" and doesn't silently become `null`.
- **R-6 Smoke events missing.** Walls only, and the demo still counts as supported. V-0 reports how often.
- **R-4 Static mesh** (doors, breakables). Accepted. V-4 measures the overall effect.
- **Memory.** The pose read is +56-124 MB (T-1), and the BVH ≤ 50 MB per map. Expected peak about 1.4 GB, under 2 GB.
  V-9 records it.
- **R-10 Smaller samples.** "Not enough data" below 3 samples, unchanged.

## Spec feedback
- **FR-9 wording "at startup":** geometry installed while the backend is running takes effect after a restart. The
  setup command says so. Behaviour 7 holds after the restart.
- **FR-8 prop list:** the product parse no longer reads `approximate_spotted_by` (A-17). Only the spike does, for V-5.
  This is consistent with the spec, noted for clarity.
- **A-4 "both feet level":** the feet points sit 12 units above the origin because of the dataset's 8-unit decimation
  (R-12). V-7 checks it.
- **R-3 / edge case "map version":** the demo header probably carries no game build. Staleness is detected against the
  install (`steam.inf`, vpk stat) rather than per demo. V-0 confirms the header fields.
- **Acceptance "Unit tests (LOS, synthetic geometry)":** fully covered by `backend/test/los.test.ts`. The smoke and
  span tests are there too.
- **Coverage:** FR-1..FR-7 → Map geometry and ADR-1/5. FR-8..FR-14 → Parser, Data model, cost. FR-15/16 → Analysis,
  Insights, API, ADR-8. FR-17 → Digest. FR-18/19 → Frontend, TTK removal. FR-20 → Spike plan. Nothing is uncovered.

## Design questions
Answered earlier (kept for the record): DQ-1 = a (switch to rule B if A is out of range and B in range). DQ-2 = follow
Leetify, which resolved to H by spike T-3 (D-7). DQ-3 = a (`TTD ms`).

Answered 2026-12-23:
- DQ-4 = a. The spike agent downloads `geometry.zip` and `manifest.json` from awpy-data release 2000955 (about 47 MB,
  GitHub), checks the SHA-256 and extracts the meshes to `%LOCALAPPDATA%\cs2-coach-spike\maps\2000955\`, outside the
  repo and `data/` (ADR-10).
- DQ-5 = a. Setup is CLI only: `npm run maps:setup` and `npm run maps:status`. No endpoint or app button (ADR-11).
- DQ-6 = a. Conversion from the user's CS2 install with Source2Viewer-CLI is documented only. `maps:setup --dir`
  imports ready-made `.mesh` files (Map geometry, Fallback).
- DQ-7 = a. Geometry older than the game stays in use, and `maps:status` warns only (ADR-12).

No open design questions remain.
