import {
  Check,
  Column,
  Entity,
  JoinColumn,
  OneToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { MatchData } from '../types';
import type { DemoMeta } from '../demos/demos.service';
import type { SteamState } from '../steam/steam-store';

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

@Entity({ name: 'demos' })
export class DemoRow {
  @PrimaryColumn({ name: 'id', type: 'text' })
  id: string;

  @Column({ name: 'meta', type: 'jsonb', transformer: sanitizeJsonb })
  meta: DemoMeta;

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

@Entity({ name: 'coach_states' })
export class CoachStateRow {
  @PrimaryColumn({ name: 'demo_id', type: 'text' })
  demoId: string;

  @OneToOne(() => DemoRow, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'demo_id' })
  demo?: DemoRow;

  @Column({ name: 'state', type: 'jsonb', transformer: sanitizeJsonb })
  state: Record<string, any>;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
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
@Check(
  'steam_state_no_plaintext',
  "state #>> '{gc,refreshToken}' IS NULL AND state #>> '{fetch,authCode}' IS NULL",
)
export class SteamStateRow {
  @PrimaryColumn({ name: 'id', type: 'smallint' })
  id: number;

  @Column({ name: 'state', type: 'jsonb', transformer: sanitizeJsonb })
  state: SteamState;

  @Column({ name: 'refresh_token_enc', type: 'text', nullable: true })
  refreshTokenEnc: string | null;

  @Column({ name: 'auth_code_enc', type: 'text', nullable: true })
  authCodeEnc: string | null;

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

  @Column({ name: 'counts', type: 'jsonb', transformer: sanitizeJsonb })
  counts: Record<string, number>;

  @Column({ name: 'files_moved_at', type: 'timestamptz', nullable: true })
  filesMovedAt: Date | null;
}

export const ALL_ENTITIES = [
  DemoRow,
  ParsedMatchRow,
  CoachStateRow,
  SettingsRow,
  SteamStateRow,
  JsonImportRow,
];
