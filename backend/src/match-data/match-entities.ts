// The tables of a parsed match (docs/relational-data-model/schema.md, section 4). The rows are
// written and read through match-store.ts.
import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToOne,
  PrimaryColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { DemoRow, sanitizeText, sanitizeTextArray } from '../db/entities';
import {
  HIT_GROUP,
  HIT_GROUP_ENUM,
  SIDE,
  SIDE_ENUM,
  TEAM,
  TEAM_ENUM,
  UTILITY_TYPE,
  UTILITY_TYPE_ENUM,
} from '../db/enums';
import type {
  BlindColumns,
  DetonationColumns,
  HurtColumns,
  KillColumns,
  KillSnapshotColumns,
  MatchPlayerColumns,
  ParsedColumns,
  RoundColumns,
  RoundPlayerColumns,
  ShotColumns,
  SightingColumns,
  TrackColumns,
  UtilityColumns,
} from './match-store';

const INTEGER = { type: 'integer' } as const;
const INTEGERS = { type: 'integer', array: true } as const;
const NULLABLE_INTEGER = { type: 'integer', nullable: true } as const;
const DOUBLE = { type: 'double precision' } as const;
const BOOLEAN = { type: 'boolean' } as const;
const TEXT = { type: 'text', transformer: sanitizeText } as const;
const NULLABLE_TEXT = { type: 'text', nullable: true, transformer: sanitizeText } as const;
const SIDE_COLUMN = { type: 'enum' as const, enum: [...SIDE], enumName: SIDE_ENUM };
const TEAM_COLUMN = { type: 'enum' as const, enum: [...TEAM], enumName: TEAM_ENUM };

@Entity({ name: 'parsed_matches' })
export class ParsedMatchRow implements ParsedColumns {
  @PrimaryColumn({ name: 'demo_id', type: 'text' })
  demoId: string;

  @OneToOne(() => DemoRow, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'demo_id' })
  demo?: DemoRow;

  @Column({ name: 'version', ...INTEGER })
  version: number;

  @Column({ name: 'map', ...TEXT })
  map: string;

  @Column({ name: 'rank_type', ...NULLABLE_INTEGER })
  rankType: number | null;

  @Column({ name: 'tick_rate', ...INTEGER })
  tickRate: number;

  @Column({ name: 'geometry_id', ...NULLABLE_TEXT })
  geometryId: string | null;

  @Column({ name: 'bounds_min_x', ...INTEGER })
  boundsMinX: number;

  @Column({ name: 'bounds_max_x', ...INTEGER })
  boundsMaxX: number;

  @Column({ name: 'bounds_min_y', ...INTEGER })
  boundsMinY: number;

  @Column({ name: 'bounds_max_y', ...INTEGER })
  boundsMaxY: number;

  @Column({ name: 'walkable', type: 'integer', array: true })
  walkable: number[];

  @UpdateDateColumn({ name: 'saved_at', type: 'timestamptz' })
  savedAt: Date;
}

/** Key and parent of every child row. */
abstract class MatchChildRow {
  @PrimaryColumn({ name: 'demo_id', type: 'text' })
  demoId: string;

  @PrimaryColumn({ name: 'ordinal', type: 'integer' })
  ordinal: number;

  @ManyToOne(() => ParsedMatchRow, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'demo_id', referencedColumnName: 'demoId' })
  parsed?: ParsedMatchRow;
}

@Entity({ name: 'match_players' })
@Unique(['demoId', 'steamId'])
export class MatchPlayerRow extends MatchChildRow implements MatchPlayerColumns {
  @Column({ name: 'steam_id', ...TEXT })
  steamId: string;

  @Column({ name: 'name', ...TEXT })
  name: string;

  @Column({ name: 'team', ...TEAM_COLUMN })
  team: MatchPlayerColumns['team'];
}

@Entity({ name: 'rounds' })
export class RoundRow extends MatchChildRow implements RoundColumns {
  @Column({ name: 'number', ...INTEGER })
  number: number;

  @Column({ name: 'start_tick', ...INTEGER })
  startTick: number;

  @Column({ name: 'end_tick', ...INTEGER })
  endTick: number;

  @Column({ name: 'winner_side', ...SIDE_COLUMN, nullable: true })
  winnerSide: RoundColumns['winnerSide'];

  @Column({ name: 'winner_team', ...TEAM_COLUMN, nullable: true })
  winnerTeam: RoundColumns['winnerTeam'];

  @Column({ name: 'reason', ...TEXT })
  reason: string;

  @Column({ name: 'bomb_plant_tick', ...NULLABLE_INTEGER })
  bombPlantTick: number | null;

  @Column({ name: 'bomb_site', ...NULLABLE_TEXT })
  bombSite: string | null;

  @Column({ name: 'score_a', ...INTEGER })
  scoreA: number;

  @Column({ name: 'score_b', ...INTEGER })
  scoreB: number;
}

@Entity({ name: 'round_players' })
export class RoundPlayerRow extends MatchChildRow implements RoundPlayerColumns {
  @PrimaryColumn({ name: 'round_ordinal', type: 'integer' })
  roundOrdinal: number;

  @ManyToOne(() => RoundRow, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'demo_id', referencedColumnName: 'demoId' },
    { name: 'round_ordinal', referencedColumnName: 'ordinal' },
  ])
  round?: RoundRow;

  @Column({ name: 'steam_id', ...TEXT })
  steamId: string;

  @Column({ name: 'side', ...SIDE_COLUMN })
  side: RoundPlayerColumns['side'];

  @Column({ name: 'equip_value', ...INTEGER })
  equipValue: number;

  @Column({ name: 'balance', ...INTEGER })
  balance: number;
}

@Entity({ name: 'kills' })
export class KillRow extends MatchChildRow implements KillColumns {
  @Column({ name: 'tick', ...INTEGER })
  tick: number;

  @Column({ name: 'round', ...INTEGER })
  round: number;

  @Column({ name: 'attacker', ...NULLABLE_TEXT })
  attacker: string | null;

  @Column({ name: 'victim', ...TEXT })
  victim: string;

  @Column({ name: 'assister', ...NULLABLE_TEXT })
  assister: string | null;

  @Column({ name: 'weapon', ...TEXT })
  weapon: string;

  @Column({ name: 'headshot', ...BOOLEAN })
  headshot: boolean;

  @Column({ name: 'wallbang', ...BOOLEAN })
  wallbang: boolean;

  @Column({ name: 'through_smoke', ...BOOLEAN })
  throughSmoke: boolean;

  @Column({ name: 'attacker_blind', ...BOOLEAN })
  attackerBlind: boolean;

  @Column({ name: 'noscope', ...BOOLEAN })
  noscope: boolean;

  @Column({ name: 'distance', ...INTEGER })
  distance: number;

  @Column({ name: 'victim_side', ...SIDE_COLUMN })
  victimSide: KillColumns['victimSide'];

  @Column({ name: 'attacker_side', ...SIDE_COLUMN, nullable: true })
  attackerSide: KillColumns['attackerSide'];

  @Column({ name: 'victim_place', ...TEXT })
  victimPlace: string;

  @Column({ name: 'victim_speed', ...INTEGER })
  victimSpeed: number;

  @Column({ name: 'victim_flash_duration', ...DOUBLE })
  victimFlashDuration: number;

  @Column({ name: 'victim_equip_value', ...INTEGER })
  victimEquipValue: number;

  @Column({ name: 'victim_grenades', type: 'text', array: true, transformer: sanitizeTextArray })
  victimGrenades: string[];

  @Column({ name: 'attacker_speed', ...NULLABLE_INTEGER })
  attackerSpeed: number | null;

  @Column({ name: 'attacker_equip_value', ...NULLABLE_INTEGER })
  attackerEquipValue: number | null;

  @Column({ name: 'attacker_health', ...NULLABLE_INTEGER })
  attackerHealth: number | null;
}

@Entity({ name: 'kill_snapshots' })
export class KillSnapshotRow extends MatchChildRow implements KillSnapshotColumns {
  @PrimaryColumn({ name: 'kill_ordinal', type: 'integer' })
  killOrdinal: number;

  @ManyToOne(() => KillRow, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'demo_id', referencedColumnName: 'demoId' },
    { name: 'kill_ordinal', referencedColumnName: 'ordinal' },
  ])
  kill?: KillRow;

  @Column({ name: 'steam_id', ...TEXT })
  steamId: string;

  @Column({ name: 'name', ...TEXT })
  name: string;

  @Column({ name: 'side', ...SIDE_COLUMN })
  side: KillSnapshotColumns['side'];

  @Column({ name: 'alive', ...BOOLEAN })
  alive: boolean;

  @Column({ name: 'health', ...INTEGER })
  health: number;

  @Column({ name: 'x', ...INTEGER })
  x: number;

  @Column({ name: 'y', ...INTEGER })
  y: number;

  @Column({ name: 'z', ...INTEGER })
  z: number;

  @Column({ name: 'yaw', ...INTEGER })
  yaw: number;

  @Column({ name: 'place', ...TEXT })
  place: string;

  @Column({ name: 'weapon', ...TEXT })
  weapon: string;
}

@Entity({ name: 'hurts' })
export class HurtRow extends MatchChildRow implements HurtColumns {
  @Column({ name: 'tick', ...INTEGER })
  tick: number;

  @Column({ name: 'round', ...INTEGER })
  round: number;

  @Column({ name: 'attacker', ...NULLABLE_TEXT })
  attacker: string | null;

  @Column({ name: 'victim', ...TEXT })
  victim: string;

  @Column({ name: 'damage', ...INTEGER })
  damage: number;

  @Column({ name: 'weapon', ...TEXT })
  weapon: string;

  @Column({ name: 'hitgroup', type: 'enum', enum: [...HIT_GROUP], enumName: HIT_GROUP_ENUM })
  hitgroup: HurtColumns['hitgroup'];
}

@Entity({ name: 'blinds' })
export class BlindRow extends MatchChildRow implements BlindColumns {
  @Column({ name: 'tick', ...INTEGER })
  tick: number;

  @Column({ name: 'round', ...INTEGER })
  round: number;

  @Column({ name: 'attacker', ...NULLABLE_TEXT })
  attacker: string | null;

  @Column({ name: 'victim', ...TEXT })
  victim: string;

  @Column({ name: 'duration', ...DOUBLE })
  duration: number;
}

@Entity({ name: 'utility_events' })
export class UtilityEventRow extends MatchChildRow implements UtilityColumns {
  @Column({ name: 'tick', ...INTEGER })
  tick: number;

  @Column({ name: 'round', ...INTEGER })
  round: number;

  @Column({ name: 'thrower', ...TEXT })
  thrower: string;

  @Column({ name: 'type', type: 'enum', enum: [...UTILITY_TYPE], enumName: UTILITY_TYPE_ENUM })
  type: UtilityColumns['type'];

  @Column({ name: 'x', ...INTEGER })
  x: number;

  @Column({ name: 'y', ...INTEGER })
  y: number;
}

@Entity({ name: 'detonations' })
export class DetonationRow extends MatchChildRow implements DetonationColumns {
  @Column({ name: 'tick', ...INTEGER })
  tick: number;

  @Column({ name: 'round', ...INTEGER })
  round: number;

  @Column({ name: 'thrower', ...TEXT })
  thrower: string;

  @Column({ name: 'type', type: 'enum', enum: [...UTILITY_TYPE], enumName: UTILITY_TYPE_ENUM })
  type: DetonationColumns['type'];

  @Column({ name: 'x', ...INTEGER })
  x: number;

  @Column({ name: 'y', ...INTEGER })
  y: number;

  @Column({ name: 'z', ...INTEGER })
  z: number;
}

@Entity({ name: 'tracks' })
export class TrackRow extends MatchChildRow implements TrackColumns {
  @Column({ name: 'round', ...INTEGER })
  round: number;

  @Column({ name: 'player', ...TEXT })
  player: string;

  @Column({ name: 'start', ...INTEGER })
  start: number;

  @Column({ name: 'x', ...INTEGERS })
  x: number[];

  @Column({ name: 'y', ...INTEGERS })
  y: number[];

  @Column({ name: 'z', ...INTEGERS })
  z: number[];

  @Column({ name: 'yaw', ...INTEGERS })
  yaw: number[];
}

@Entity({ name: 'sightings' })
export class SightingRow extends MatchChildRow implements SightingColumns {
  @Column({ name: 'round', ...INTEGER })
  round: number;

  @Column({ name: 'player', ...TEXT })
  player: string;

  @Column({ name: 'enemy', ...TEXT })
  enemy: string;

  @Column({ name: 'start_tick', ...INTEGER })
  startTick: number;

  @Column({ name: 'end_tick', ...INTEGER })
  endTick: number;

  @Column({ name: 'pitch', ...DOUBLE })
  pitch: number;

  @Column({ name: 'yaw', ...DOUBLE })
  yaw: number;

  @Column({ name: 'weapon', ...TEXT })
  weapon: string;
}

@Entity({ name: 'shots' })
export class ShotRow extends MatchChildRow implements ShotColumns {
  @Column({ name: 'tick', ...INTEGER })
  tick: number;

  @Column({ name: 'round', ...INTEGER })
  round: number;

  @Column({ name: 'shooter', ...TEXT })
  shooter: string;

  @Column({ name: 'weapon', ...TEXT })
  weapon: string;

  @Column({ name: 'speed', ...INTEGER })
  speed: number;

  @Column({ name: 'pitch', ...DOUBLE })
  pitch: number;

  @Column({ name: 'yaw', ...DOUBLE })
  yaw: number;

  @Column({ name: 'ducked', ...BOOLEAN })
  ducked: boolean;

  @Column({ name: 'aim_off', ...DOUBLE, nullable: true })
  aimOff: number | null;
}

export const MATCH_ENTITIES = [
  ParsedMatchRow,
  MatchPlayerRow,
  RoundRow,
  RoundPlayerRow,
  KillRow,
  KillSnapshotRow,
  HurtRow,
  BlindRow,
  UtilityEventRow,
  DetonationRow,
  SightingRow,
  ShotRow,
  TrackRow,
];
