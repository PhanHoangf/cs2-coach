import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { MatchData } from '../types';
import type { DemoColumns } from '../demos/demo-codec';
import type { BlockColumns, ChatTurn } from '../coach/coach-store';
import type { SteamColumns, ValveMatchColumns } from '../steam/steam-store';
import {
  COACH_BLOCK_TYPE,
  COACH_BLOCK_TYPE_ENUM,
  COACH_ROLE,
  COACH_ROLE_ENUM,
  COACH_TURN_KIND,
  COACH_TURN_KIND_ENUM,
  DEMO_SOURCE,
  DEMO_SOURCE_ENUM,
  DEMO_STATUS,
  DEMO_STATUS_ENUM,
  VALVE_MATCH_STATUS,
  VALVE_MATCH_STATUS_ENUM,
  VALVE_MODE,
  VALVE_MODE_ENUM,
} from './enums';

const clean = (s: string) => (s as any).toWellFormed().replace(/\u0000/g, '\uFFFD');

/**
 * PostgreSQL jsonb and text reject U+0000, and jsonb rejects lone surrogates. Returns a deep copy
 * in which every string and object key is cleaned. The input is never mutated.
 */
export function toJsonb<T>(v: T): T {
  if (typeof v === 'string') return clean(v) as T;
  if (Array.isArray(v)) return v.map(toJsonb) as T;
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v)) out[clean(k)] = toJsonb(val);
    return out as T;
  }
  return v;
}

export const sanitizeJsonb = { to: toJsonb, from: (v: any) => v };

export const sanitizeText = {
  to: (v: string | null | undefined) => (typeof v === 'string' ? clean(v) : v),
  from: (v: any) => v,
};

export const sanitizeTextArray = {
  to: (v: string[] | null | undefined) => (Array.isArray(v) ? v.map(clean) : v),
  from: (v: any) => v,
};

/** ISO string in memory, timestamptz in the database. */
export const isoTimestamp = {
  to: (s: string | null | undefined) => (s == null ? s : new Date(s)),
  from: (d: Date | null | undefined) => (d == null ? d : (d as Date).toISOString()),
};

/** node-pg returns int8 as a string. Only for values that stay below 2^53. */
export const bigintNumber = {
  to: (n: number | null | undefined) => n,
  from: (v: string | number | null | undefined) => (v == null ? v : Number(v)),
};

@Entity({ name: 'demos' })
export class DemoRow implements DemoColumns {
  @PrimaryColumn({ name: 'id', type: 'text' })
  id: string;

  @Column({ name: 'file_name', type: 'text', transformer: sanitizeText })
  fileName: string;

  @Column({ name: 'size', type: 'bigint', transformer: bigintNumber })
  size: number;

  @Column({ name: 'uploaded_at', type: 'timestamptz', transformer: isoTimestamp })
  uploadedAt: string;

  @Column({ name: 'status', type: 'enum', enum: [...DEMO_STATUS], enumName: DEMO_STATUS_ENUM })
  status: DemoColumns['status'];

  @Column({ name: 'error', type: 'text', nullable: true, transformer: sanitizeText })
  error: string | null;

  @Column({ name: 'parse_ms', type: 'integer', nullable: true })
  parseMs: number | null;

  @Column({ name: 'map', type: 'text', nullable: true, transformer: sanitizeText })
  map: string | null;

  @Column({ name: 'rounds', type: 'integer', nullable: true })
  rounds: number | null;

  @Column({ name: 'score_a', type: 'integer', nullable: true })
  scoreA: number | null;

  @Column({ name: 'score_b', type: 'integer', nullable: true })
  scoreB: number | null;

  @Column({
    name: 'team_a',
    type: 'text',
    array: true,
    nullable: true,
    transformer: sanitizeTextArray,
  })
  teamA: string[] | null;

  @Column({
    name: 'team_b',
    type: 'text',
    array: true,
    nullable: true,
    transformer: sanitizeTextArray,
  })
  teamB: string[] | null;

  @Column({
    name: 'source',
    type: 'enum',
    enum: [...DEMO_SOURCE],
    enumName: DEMO_SOURCE_ENUM,
    nullable: true,
  })
  source: DemoColumns['source'];

  @Column({ name: 'share_code', type: 'text', nullable: true, transformer: sanitizeText })
  shareCode: string | null;

  @Column({ name: 'played_at', type: 'timestamptz', nullable: true, transformer: isoTimestamp })
  playedAt: string | null;

  @Column({ name: 'rank_type', type: 'integer', nullable: true })
  rankType: number | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

@Entity({ name: 'parsed_matches' })
export class ParsedMatchRow {
  @PrimaryColumn({ name: 'demo_id', type: 'text' })
  demoId: string;

  @OneToOne(() => DemoRow, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'demo_id' })
  demo?: DemoRow;

  @Column({ name: 'version', type: 'integer' })
  version: number;

  @Column({ name: 'rank_type', type: 'integer', nullable: true })
  rankType: number | null;

  @Column({ name: 'geometry_id', type: 'text', nullable: true })
  geometryId: string | null;

  @Column({ name: 'data', type: 'jsonb', transformer: sanitizeJsonb })
  data: MatchData;

  @UpdateDateColumn({ name: 'saved_at', type: 'timestamptz' })
  savedAt: Date;
}

@Entity({ name: 'coach_reviews' })
export class CoachReviewRow {
  @PrimaryColumn({ name: 'demo_id', type: 'text' })
  demoId: string;

  @OneToOne(() => DemoRow, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'demo_id' })
  demo?: DemoRow;

  @Column({ name: 'steam_id', type: 'text', transformer: sanitizeText })
  steamId: string;

  @Column({ name: 'report', type: 'text', transformer: sanitizeText })
  report: string;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

/** Turn 0 holds the content of the report, turn n is `chat[n - 1]`. */
@Entity({ name: 'coach_turns' })
export class CoachTurnRow {
  @PrimaryColumn({ name: 'demo_id', type: 'text' })
  demoId: string;

  @PrimaryColumn({ name: 'ordinal', type: 'integer' })
  ordinal: number;

  @ManyToOne(() => CoachReviewRow, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'demo_id', referencedColumnName: 'demoId' })
  review?: CoachReviewRow;

  @Column({
    name: 'kind',
    type: 'enum',
    enum: [...COACH_TURN_KIND],
    enumName: COACH_TURN_KIND_ENUM,
  })
  kind: (typeof COACH_TURN_KIND)[number];

  @Column({ name: 'role', type: 'enum', enum: [...COACH_ROLE], enumName: COACH_ROLE_ENUM })
  role: ChatTurn['role'];

  /** Set when the content is a string. Otherwise the content is the turn's blocks. */
  @Column({ name: 'content_text', type: 'text', nullable: true, transformer: sanitizeText })
  contentText: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

@Entity({ name: 'coach_content_blocks' })
export class CoachBlockRow implements BlockColumns {
  @PrimaryColumn({ name: 'demo_id', type: 'text' })
  demoId: string;

  @PrimaryColumn({ name: 'turn_ordinal', type: 'integer' })
  turnOrdinal: number;

  @PrimaryColumn({ name: 'ordinal', type: 'integer' })
  ordinal: number;

  @ManyToOne(() => CoachTurnRow, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'demo_id', referencedColumnName: 'demoId' },
    { name: 'turn_ordinal', referencedColumnName: 'ordinal' },
  ])
  turn?: CoachTurnRow;

  @Column({
    name: 'type',
    type: 'enum',
    enum: [...COACH_BLOCK_TYPE],
    enumName: COACH_BLOCK_TYPE_ENUM,
  })
  type: BlockColumns['type'];

  @Column({ name: 'text', type: 'text', nullable: true, transformer: sanitizeText })
  text: string | null;

  @Column({ name: 'citations_null', type: 'boolean', nullable: true })
  citationsNull: boolean | null;

  @Column({ name: 'thinking', type: 'text', nullable: true, transformer: sanitizeText })
  thinking: string | null;

  @Column({ name: 'signature', type: 'text', nullable: true, transformer: sanitizeText })
  signature: string | null;

  @Column({ name: 'data', type: 'text', nullable: true, transformer: sanitizeText })
  data: string | null;

  @Column({ name: 'raw', type: 'jsonb', nullable: true, transformer: sanitizeJsonb })
  raw: unknown | null;
}

@Entity({ name: 'settings' })
@Check('settings_single_row', 'id = 1')
export class SettingsRow {
  @PrimaryColumn({ name: 'id', type: 'smallint' })
  id: number;

  @Column({ name: 'steam_id', type: 'text', nullable: true, transformer: sanitizeText })
  steamId: string | null;

  @Column({ name: 'name', type: 'text', nullable: true, transformer: sanitizeText })
  name: string | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

@Entity({ name: 'steam_state' })
@Check('steam_state_single_row', 'id = 1')
export class SteamStateRow implements SteamColumns {
  @PrimaryColumn({ name: 'id', type: 'smallint' })
  id: number;

  @Column({ name: 'identity_steam_id', type: 'text', nullable: true, transformer: sanitizeText })
  identitySteamId: string | null;

  @Column({ name: 'identity_name', type: 'text', nullable: true, transformer: sanitizeText })
  identityName: string | null;

  @Column({
    name: 'identity_signed_in_at',
    type: 'timestamptz',
    nullable: true,
    transformer: isoTimestamp,
  })
  identitySignedInAt: string | null;

  @Column({
    name: 'gc_connected_at',
    type: 'timestamptz',
    nullable: true,
    transformer: isoTimestamp,
  })
  gcConnectedAt: string | null;

  @Column({ name: 'gc_logon_id', type: 'bigint', nullable: true, transformer: bigintNumber })
  gcLogonId: number | null;

  @Column({ name: 'refresh_token_enc', type: 'text', nullable: true })
  refreshTokenEnc: string | null;

  @Column({ name: 'auth_code_enc', type: 'text', nullable: true })
  authCodeEnc: string | null;

  @Column({ name: 'latest_share_code', type: 'text', nullable: true, transformer: sanitizeText })
  latestShareCode: string | null;

  @Column({ name: 'last_check_at', type: 'timestamptz', nullable: true, transformer: isoTimestamp })
  lastCheckAt: string | null;

  @Column({ name: 'last_error', type: 'text', nullable: true, transformer: sanitizeText })
  lastError: string | null;

  @Column({ name: 'list_owner', type: 'text', nullable: true, transformer: sanitizeText })
  listOwner: string | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

/** One row per entry of `SteamState.matches`. */
@Entity({ name: 'valve_matches' })
export class ValveMatchRow implements ValveMatchColumns {
  @PrimaryColumn({ name: 'share_code', type: 'text', transformer: sanitizeText })
  shareCode: string;

  @Column({ name: 'steam_state_id', type: 'smallint', default: 1 })
  steamStateId: number;

  @ManyToOne(() => SteamStateRow, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'steam_state_id' })
  steamState?: SteamStateRow;

  @Column({ name: 'match_id', type: 'text', transformer: sanitizeText })
  matchId: string;

  @Column({ name: 'found_at', type: 'timestamptz', transformer: isoTimestamp })
  foundAt: string;

  @Column({
    name: 'status',
    type: 'enum',
    enum: [...VALVE_MATCH_STATUS],
    enumName: VALVE_MATCH_STATUS_ENUM,
  })
  status: ValveMatchColumns['status'];

  @Column({ name: 'played_at', type: 'timestamptz', nullable: true, transformer: isoTimestamp })
  playedAt: string | null;

  @Column({ name: 'game_type', type: 'integer', nullable: true })
  gameType: number | null;

  @Column({ name: 'rank_types', type: 'integer', array: true, nullable: true })
  rankTypes: number[] | null;

  @Column({ name: 'player_count', type: 'integer', nullable: true })
  playerCount: number | null;

  @Column({
    name: 'mode',
    type: 'enum',
    enum: [...VALVE_MODE],
    enumName: VALVE_MODE_ENUM,
    nullable: true,
  })
  mode: ValveMatchColumns['mode'];

  @Column({ name: 'demo_url', type: 'text', nullable: true, transformer: sanitizeText })
  demoUrl: string | null;

  @Column({ name: 'demo_id', type: 'text', nullable: true, transformer: sanitizeText })
  demoId: string | null;

  @Column({ name: 'error', type: 'text', nullable: true, transformer: sanitizeText })
  error: string | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

@Entity({ name: 'json_import' })
@Check('json_import_single_row', 'id = 1')
export class JsonImportRow {
  @PrimaryColumn({ name: 'id', type: 'smallint' })
  id: number;

  @Column({ name: 'imported_at', type: 'timestamptz', default: () => 'now()' })
  importedAt: Date;

  @Column({ name: 'files_moved_at', type: 'timestamptz', nullable: true })
  filesMovedAt: Date | null;

  @Column({ name: 'demos', type: 'integer', default: 0 })
  demos: number;

  @Column({ name: 'parsed', type: 'integer', default: 0 })
  parsed: number;

  @Column({ name: 'reviews', type: 'integer', default: 0 })
  reviews: number;

  @Column({ name: 'steam', type: 'integer', default: 0 })
  steam: number;

  @Column({ name: 'settings', type: 'integer', default: 0 })
  settings: number;

  @Column({ name: 'skipped', type: 'integer', default: 0 })
  skipped: number;
}

export const ALL_ENTITIES = [
  DemoRow,
  ParsedMatchRow,
  CoachReviewRow,
  CoachTurnRow,
  CoachBlockRow,
  SettingsRow,
  SteamStateRow,
  ValveMatchRow,
  JsonImportRow,
];
