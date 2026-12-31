# Relational data model — Schema reference

Status: Implemented (phase 1 = sections 1-3, phase 2 = section 4)
Design: ./design.md
Last updated: 2026-12-30

All tables are in the app schema (`DATABASE_SCHEMA`, default `public`). Every column has an explicit type. "NN" means `NOT NULL`. "PK" means primary key, "FK" a foreign key, and every FK uses `ON DELETE CASCADE` unless noted. Domain types: `DemoMeta` (`backend/src/demos/demos.service.ts`), `SteamState`/`StoredValveMatch` (`backend/src/steam/state/steam-store.ts`), `CoachState` (`backend/src/coach/coach-store.ts`, new) and `MatchData` (`backend/src/types.ts`).

General rules:
- A nullable column whose source is an optional field (`field?:`) maps NULL to "key absent". A column whose source is `T | null` maps NULL to `null`.
- Timestamps are `timestamptz`. In memory they are ISO strings (`toISOString()`).
- `ordinal` is the 0-based index in the source array. Reading `ORDER BY ordinal` gives the original order.
- `updated_at`/`saved_at`/`created_at` are bookkeeping, not part of the domain objects.

```mermaid
erDiagram
  demos ||--o| parsed_matches : "demo_id"
  demos ||--o| coach_reviews : "demo_id"
  coach_reviews ||--o{ coach_turns : "demo_id"
  coach_turns ||--o{ coach_content_blocks : "demo_id, turn_ordinal"
  steam_state ||--o{ valve_matches : "steam_state_id"
  parsed_matches ||--o{ match_players : ""
  parsed_matches ||--o{ rounds : ""
  rounds ||--o{ round_players : "demo_id, round_ordinal"
  parsed_matches ||--o{ kills : ""
  kills ||--o{ kill_snapshots : "demo_id, kill_ordinal"
  parsed_matches ||--o{ hurts : ""
  parsed_matches ||--o{ blinds : ""
  parsed_matches ||--o{ utility_events : ""
  parsed_matches ||--o{ detonations : ""
  parsed_matches ||--o{ sightings : ""
  parsed_matches ||--o{ shots : ""
  parsed_matches ||--o{ tracks : ""
```

## Enum types

| Type | Values | Used by |
|---|---|---|
| `demo_status` | `queued`, `parsing`, `ready`, `error` | `demos.status` |
| `demo_source` | `upload`, `valve` | `demos.source` |
| `valve_match_status` | `pending`, `available`, `queued`, `downloading`, `added`, `expired`, `skipped`, `failed` | `valve_matches.status` |
| `valve_mode` | `premier`, `competitive`, `wingman`, `other` | `valve_matches.mode` |
| `side` | `T`, `CT` | `round_players.side`, `rounds.winner_side`, `kills.victim_side`, `kills.attacker_side`, `kill_snapshots.side` |
| `team` | `A`, `B` | `match_players.team`, `rounds.winner_team` |
| `hit_group` | `head`, `neck`, `chest`, `stomach`, `left_arm`, `right_arm`, `left_leg`, `right_leg`, `generic` | `hurts.hitgroup` |
| `utility_type` | `smoke`, `flash`, `he`, `molotov`, `decoy` | `utility_events.type`, `detonations.type` |
| `coach_role` | `user`, `assistant` | `coach_turns.role` |
| `coach_turn_kind` | `report`, `chat` | `coach_turns.kind` |
| `coach_block_type` | `text`, `thinking`, `redacted_thinking`, `other` | `coach_content_blocks.type` |

Adding a value needs a migration (`ALTER TYPE`).

## 1. Library (phase 1)

### `demos` (one row per demo, `DemoMeta`)
| Column | Type | Null | Source | Meaning |
|---|---|---|---|---|
| `id` | text | PK | `id` | First 16 hex chars of the file's SHA-1 |
| `file_name` | text | NN | `fileName` | Original upload name |
| `size` | bigint | NN | `size` | File size in bytes |
| `uploaded_at` | timestamptz | NN | `uploadedAt` | When it was added |
| `status` | demo_status | NN | `status` | Parse state |
| `error` | text | | `error?` | Parse or save error message |
| `parse_ms` | integer | | `parseMs?` | Parse duration |
| `map` | text | | `map?` | Map name, e.g. `de_mirage` |
| `rounds` | integer | | `rounds?` | Round count |
| `score_a` / `score_b` | integer | | `scoreA?` / `scoreB?` | Final score of team A (started CT) / B |
| `team_a` / `team_b` | text[] | | `teamA?` / `teamB?` | steamIds per team (`'{}'` = empty list, NULL = absent) |
| `source` | demo_source | | `source?` | NULL = absent (means upload) |
| `share_code` | text | | `shareCode?` | Valve share code |
| `played_at` | timestamptz | | `playedAt?` | Match time from the GC |
| `rank_type` | integer | | `rankType?` | Raw CS2 rank type (11 Premier, 12 Competitive, 7 Wingman) |
| `updated_at` | timestamptz | NN | – | Last write |

### `settings` (unchanged, single row `id = 1`)
`id smallint PK`, `steam_id text`, `name text`, `updated_at timestamptz NN`.

### `practice_goals` (one row per Steam account, `PracticeGoal`)

| Column | Type | Null |
|---|---|---|
| `steam_id` | text, PK | NN |
| `tag` | text (a `DeathTag`, checked by the request DTO) | NN |
| `target_pct` | smallint | NN |
| `started_at` | timestamptz | NN |

### `json_import` (single row `id = 1`, the one-time JSON import record)
| Column | Type | Null | Meaning |
|---|---|---|---|
| `id` | smallint | PK | Always 1 (CHECK `id = 1`) |
| `imported_at` | timestamptz | NN | When the import ran |
| `files_moved_at` | timestamptz | | When the files moved to `data/legacy-json/` |
| `demos`, `parsed`, `reviews`, `steam`, `settings`, `skipped` | integer | NN, default 0 | What was imported (was `counts`) |

## 2. Steam (phase 1)

### `steam_state` (single row `id = 1`, `SteamState` without `matches`)
| Column | Type | Null | Source | Meaning |
|---|---|---|---|---|
| `id` | smallint | PK | – | Always 1 (CHECK `id = 1`) |
| `identity_steam_id` | text | | `identity.steamId` | Signed-in account. NULL = `identity` is null |
| `identity_name` | text | | `identity.name` | Set with `identity_steam_id` |
| `identity_signed_in_at` | timestamptz | | `identity.signedInAt` | Set with `identity_steam_id` |
| `gc_connected_at` | timestamptz | | `gc.connectedAt` | NULL = `gc` is null |
| `gc_logon_id` | bigint | | `gc.logonId` | Set with `gc_connected_at` |
| `refresh_token_enc` | text | | `gc.refreshToken` | Encrypted with `STEAM_SECRET_KEY`. Required when `gc_connected_at` is set |
| `auth_code_enc` | text | | `fetch.authCode` | Encrypted with `STEAM_SECRET_KEY` |
| `latest_share_code` | text | | `fetch.latestShareCode` | |
| `last_check_at` | timestamptz | | `lastCheckAt` | |
| `last_error` | text | | `lastError` | Redacted |
| `list_owner` | text | | `listOwner` | Owner of the kept matches while signed out |
| `updated_at` | timestamptz | NN | – | |

There is no plaintext secret column.

### `valve_matches` (one row per `SteamState.matches` entry, `StoredValveMatch`)
| Column | Type | Null | Source | Meaning |
|---|---|---|---|---|
| `share_code` | text | PK | key / `shareCode` | |
| `steam_state_id` | smallint | NN, FK → `steam_state.id` | – | Always 1 |
| `match_id` | text | NN | `matchId` | u64 as a decimal string |
| `found_at` | timestamptz | NN | `foundAt` | |
| `status` | valve_match_status | NN | `status` | |
| `played_at` | timestamptz | | `playedAt?` | |
| `game_type` | integer | | `gameType?` | Raw GC `game_type` |
| `rank_types` | integer[] | | `rankTypes?` | Order kept |
| `player_count` | integer | | `playerCount?` | |
| `mode` | valve_mode | | `mode?` | |
| `demo_url` | text | | `demoUrl?` | Backend only |
| `demo_id` | text | | `demoId?` | Plain column, **no FK** (A-4: may point at a deleted demo) |
| `error` | text | | `error?` | Redacted |
| `updated_at` | timestamptz | NN | – | |

## 3. Coach (phase 1)

### `coach_reviews` (one per demo, `CoachState` scalars)
| Column | Type | Null | Source | Meaning |
|---|---|---|---|---|
| `demo_id` | text | PK, FK → `demos.id` | – | |
| `steam_id` | text | NN | `steamId` | Player the review is for |
| `report` | text | NN | `report` | Visible report text (also in `data/reports/<id>.md`) |
| `updated_at` | timestamptz | NN | – | When the report was written |

### `coach_turns`
| Column | Type | Null | Source | Meaning |
|---|---|---|---|---|
| `demo_id` | text | PK, FK → `coach_reviews.demo_id` | – | |
| `ordinal` | integer | PK | – | 0 = report content (`reportContent`), n ≥ 1 = `chat[n-1]` |
| `kind` | coach_turn_kind | NN | – | `report` for ordinal 0, else `chat` |
| `role` | coach_role | NN | `role` | `assistant` for the report |
| `content_text` | text | | `content` when it is a string | Non-null means the content is this string (user messages). NULL means the content is the blocks below |
| `created_at` | timestamptz | NN, default now() | – | When the turn was stored |

### `coach_content_blocks`
| Column | Type | Null | Source | Meaning |
|---|---|---|---|---|
| `demo_id` | text | PK | – | |
| `turn_ordinal` | integer | PK, FK (`demo_id`, `turn_ordinal`) → `coach_turns` | – | |
| `ordinal` | integer | PK | – | Block index in the content array |
| `type` | coach_block_type | NN | `type` | `other` = a shape the code doesn't model |
| `text` | text | | `text` (type `text`) | |
| `citations_null` | boolean | | `citations` (type `text`) | true = the block had `citations: null`, false = no `citations` key |
| `thinking` | text | | `thinking` (type `thinking`) | |
| `signature` | text | | `signature` (type `thinking`) | Opaque, replayed byte-identical |
| `data` | text | | `data` (type `redacted_thinking`) | Opaque |
| `raw` | jsonb | | the whole block (type `other`) | The only jsonb column in the schema after phase 2 (until then `parsed_matches.data` is jsonb too). Expected empty |

## 4. Parsed match (phase 2)

Every child table has `demo_id text` and an FK → `parsed_matches.demo_id`. Ticks and rounds are `integer`. steamIds are `text` (SteamID64) and are not FKs.

### `parsed_matches` (one per ready demo, `MatchData` scalars)
| Column | Type | Null | Source |
|---|---|---|---|
| `demo_id` | text | PK, FK → `demos.id` | `demoId` |
| `version` | integer | NN | `version` (`MATCH_DATA_VERSION`) |
| `map` | text | NN | `map` |
| `rank_type` | integer | | `rankType` |
| `tick_rate` | integer | NN | `tickRate` |
| `geometry_id` | text | | `geometryId` (NULL = no map mesh, so no sightings) |
| `bounds_min_x`, `bounds_max_x`, `bounds_min_y`, `bounds_max_y` | integer | NN | `bounds.*` |
| `walkable` | integer[] | NN | `walkable` flattened `[x0, y0, x1, y1, ...]`, `'{}'` = empty |
| `saved_at` | timestamptz | NN | – |

### `match_players` (`players[]`), PK (`demo_id`, `ordinal`), UNIQUE (`demo_id`, `steam_id`)
`ordinal integer`, `steam_id text NN`, `name text NN`, `team team NN` ('A' = started CT).

### `rounds` (`rounds[]`), PK (`demo_id`, `ordinal`)
`ordinal integer`, `number integer NN` (1-based), `start_tick integer NN` (freeze end), `end_tick integer NN`, `winner_side side`, `winner_team team`, `reason text NN`, `bomb_plant_tick integer`, `bomb_site text`, `score_a integer NN`, `score_b integer NN` (score after the round).

### `round_players` (`rounds[].players[]`), PK (`demo_id`, `round_ordinal`, `ordinal`), FK (`demo_id`, `round_ordinal`) → `rounds`
`round_ordinal integer`, `ordinal integer`, `steam_id text NN`, `side side NN`, `equip_value integer NN`, `balance integer NN` (state at freeze end).

### `kills` (`kills[]`), PK (`demo_id`, `ordinal`)
| Column | Type | Null | Source |
|---|---|---|---|
| `ordinal` | integer | PK | index |
| `tick`, `round` | integer | NN | `tick`, `round` |
| `attacker` | text | | `attacker` (NULL = world, bomb, fall) |
| `victim` | text | NN | `victim` |
| `assister` | text | | `assister` |
| `weapon` | text | NN | `weapon` |
| `headshot`, `wallbang`, `through_smoke`, `attacker_blind`, `noscope` | boolean | NN | same names |
| `distance` | integer | NN | `distance` (rounded) |
| `victim_side` | side | NN | `victimSide` |
| `attacker_side` | side | | `attackerSide` |
| `victim_place` | text | NN | `victimPlace` |
| `victim_speed` | integer | NN | `victimSpeed` (u/s, rounded) |
| `victim_flash_duration` | double precision | NN | `victimFlashDuration` (s, 0 = not flashed) |
| `victim_equip_value` | integer | NN | `victimEquipValue` |
| `victim_grenades` | text[] | NN | `victimGrenades` (`'{}'` = none) |
| `attacker_speed`, `attacker_equip_value`, `attacker_health` | integer | | same names |

### `kill_snapshots` (`kills[].snapshot[]`), PK (`demo_id`, `kill_ordinal`, `ordinal`), FK (`demo_id`, `kill_ordinal`) → `kills`
`kill_ordinal integer`, `ordinal integer`, `steam_id text NN`, `name text NN`, `side side NN`, `alive boolean NN`, `health integer NN`, `x`, `y`, `z integer NN`, `yaw integer NN` (degrees, rounded), `place text NN`, `weapon text NN`.

### `hurts` (`hurts[]`), PK (`demo_id`, `ordinal`)
`tick integer NN`, `round integer NN`, `attacker text`, `victim text NN`, `damage integer NN`, `weapon text NN`, `hitgroup hit_group NN`.

### `blinds` (`blinds[]`), PK (`demo_id`, `ordinal`)
`tick integer NN`, `round integer NN`, `attacker text`, `victim text NN`, `duration double precision NN` (s).

### `utility_events` (`utility[]`), PK (`demo_id`, `ordinal`)
`tick integer NN`, `round integer NN`, `thrower text NN`, `type utility_type NN`, `x integer NN`, `y integer NN`. One row per throw, with the thrower's position.

### `detonations` (`detonations[]`), PK (`demo_id`, `ordinal`)
`tick integer NN`, `round integer NN`, `thrower text NN`, `type utility_type NN`, `x integer NN`, `y integer NN`, `z integer NN`. One row per grenade that went off, with the place where it did, in tick order. The rows are not matched to `utility_events`: a molotov that never burned has no row here. Added by the migration `1766800000000-detonations`.

### `sightings` (`sightings[]`), PK (`demo_id`, `ordinal`)
`round integer NN`, `player text NN` (viewer), `enemy text NN`, `start_tick integer NN` (`start`), `end_tick integer NN` (`end`), `pitch double precision NN`, `yaw double precision NN` (0.1°), `weapon text NN`.

### `shots` (`shots[]`), PK (`demo_id`, `ordinal`)
`tick integer NN`, `round integer NN`, `shooter text NN`, `weapon text NN`, `speed integer NN`, `pitch double precision NN`, `yaw double precision NN` (0.1°), `ducked boolean NN`, `aim_off double precision` (0.1°, null when no enemy was in sight).

### `tracks` (`ParsedDemo.tracks[]`), PK (`demo_id`, `ordinal`)
`round integer NN`, `player text NN`, `start integer NN`, `x integer[] NN`, `y integer[] NN`, `z integer[] NN`, `yaw integer[] NN` (degrees, rounded). One row per player per round, sampled four times a second (`POSITION_STEP_SEC`) from freeze end until they die or the round ends. The four arrays are equally long, and element i is sample `start + i`. A gap, when the player was not alive, starts a new row. About 200 rows for a match of 20 rounds. Not part of `MatchData`: `loadTracks` reads one player (heat map) or one round (replay) on demand. Added by the migration `1767000000000-tracks`, which dropped its predecessor `positions` (one row per sample).

## Example queries

Replace `:demo` with a demo id and `:me` with a SteamID64. In psql: `\set demo '''0123456789abcdef'''`.

1. Kills of a player in a demo, with names:
```sql
SELECT k.round, k.tick, v.name AS victim, k.weapon, k.headshot, k.distance
FROM kills k
LEFT JOIN match_players v ON v.demo_id = k.demo_id AND v.steam_id = k.victim
WHERE k.demo_id = :demo AND k.attacker = :me
ORDER BY k.ordinal;
```

2. My deaths while flashed, with the killer:
```sql
SELECT k.round, k.tick, k.victim_flash_duration, a.name AS killer, k.weapon, k.victim_place
FROM kills k
LEFT JOIN match_players a ON a.demo_id = k.demo_id AND a.steam_id = k.attacker
WHERE k.demo_id = :demo AND k.victim = :me AND k.victim_flash_duration > 0
ORDER BY k.ordinal;
```

3. Valve matches by status, and the failed ones:
```sql
SELECT status, count(*) FROM valve_matches GROUP BY status ORDER BY status;
SELECT share_code, found_at, played_at, error FROM valve_matches WHERE status = 'failed' ORDER BY found_at DESC;
```

4. A review's turns and blocks in replay order:
```sql
SELECT t.ordinal, t.kind, t.role, b.ordinal AS block, b.type,
       left(coalesce(t.content_text, b.text, b.thinking), 80) AS preview,
       b.signature IS NOT NULL AS signed
FROM coach_turns t
LEFT JOIN coach_content_blocks b ON b.demo_id = t.demo_id AND b.turn_ordinal = t.ordinal
WHERE t.demo_id = :demo
ORDER BY t.ordinal, b.ordinal;
```

5. Demos stuck in `parsing` or `queued` for more than 10 minutes:
```sql
SELECT id, file_name, status, updated_at FROM demos
WHERE status IN ('parsing', 'queued') AND updated_at < now() - interval '10 minutes';
```

6. Content blocks stored as `raw` (unmodeled shapes; expected to return no rows):
```sql
SELECT demo_id, turn_ordinal, ordinal, raw->>'type' AS api_type FROM coach_content_blocks WHERE raw IS NOT NULL;
```

7. Ready demos without parsed data (expected to be empty once the phase 2 re-parse has finished):
```sql
SELECT d.id, d.file_name FROM demos d
LEFT JOIN parsed_matches p ON p.demo_id = d.id
WHERE d.status = 'ready' AND p.demo_id IS NULL;
```

8. Row counts per table for one demo (size check):
```sql
SELECT 'kills' AS t, count(*) FROM kills WHERE demo_id = :demo
UNION ALL SELECT 'kill_snapshots', count(*) FROM kill_snapshots WHERE demo_id = :demo
UNION ALL SELECT 'hurts', count(*) FROM hurts WHERE demo_id = :demo
UNION ALL SELECT 'shots', count(*) FROM shots WHERE demo_id = :demo
UNION ALL SELECT 'sightings', count(*) FROM sightings WHERE demo_id = :demo
UNION ALL SELECT 'tracks', count(*) FROM tracks WHERE demo_id = :demo;
```
