import { Injectable } from '@nestjs/common';
import { EntityManager, In } from 'typeorm';
import { isDeepStrictEqual } from 'util';
import {
  Check,
  fromColumns,
  isDate,
  isInteger,
  isIntegers,
  isObject,
  isOneOf,
  isString,
  orNull,
  toColumns,
} from '../db/checks';
import type { Database, Tx } from '../db/database';
import { SteamStateRow, ValveMatchRow } from '../db/entities';
import { VALVE_MATCH_STATUS, VALVE_MODE } from '../db/enums';
import { ShapeError, UnreadableRowError } from '../db/errors';
import { ValveMatchStatus, ValveMode } from '../types';
import * as env from '../config/env';
import { redactSecrets } from './redact';
import { decryptSecret, encryptSecret } from './secret-crypto';

export interface StoredValveMatch {
  shareCode: string;
  matchId: string; // decimal string (u64)
  foundAt: string; // ISO, also the sort fallback
  status: ValveMatchStatus;
  playedAt?: string; // ISO from GC matchtime
  gameType?: number; // raw GC reservation.game_type
  rankTypes?: number[]; // distinct non-zero GC rank_type_id values, stored and logged, not shown (ADR-7)
  playerCount?: number;
  mode?: ValveMode;
  demoUrl?: string; // backend-only, never in the API
  demoId?: string;
  error?: string; // redacted
}

/** Holds secrets: never return it from the API as-is. */
export interface SteamState {
  identity: { steamId: string; name: string; signedInAt: string } | null;
  gc: { refreshToken: string; connectedAt: string; logonId: number } | null;
  fetch: { authCode: string | null; latestShareCode: string | null };
  lastCheckAt: string | null;
  lastError: string | null;
  matches: Record<string, StoredValveMatch>; // by share code
  /** SteamID64 the kept matches and lastCheckAt belong to while nobody is signed in. Set by signedOut(), null while signed in. Never in the API. */
  listOwner: string | null;
}

export function emptyState(): SteamState {
  return {
    identity: null,
    gc: null,
    fetch: { authCode: null, latestShareCode: null },
    lastCheckAt: null,
    lastError: null,
    matches: {},
    listOwner: null,
  };
}

/** A match whose download was running or waiting (FR-19). */
export function isInterrupted(m: StoredValveMatch): boolean {
  return m.status === 'downloading' || m.status === 'queued';
}

/** Sign-out reset, used as `store.update(signedOut)`. Keeps the match list and lastCheckAt. */
export function signedOut(s: SteamState): void {
  s.listOwner = s.identity?.steamId ?? s.listOwner;
  s.identity = null;
  s.gc = null;
  s.lastError = null;
  s.fetch = { authCode: null, latestShareCode: null };
  for (const m of Object.values(s.matches)) if (isInterrupted(m)) m.status = 'available';
}

/** The `steam_state` columns. All columns of an absent group (`identity`, `gc`) are null. */
export interface SteamColumns {
  identitySteamId: string | null;
  identityName: string | null;
  identitySignedInAt: string | null;
  gcConnectedAt: string | null;
  gcLogonId: number | null;
  refreshTokenEnc: string | null;
  authCodeEnc: string | null;
  latestShareCode: string | null;
  lastCheckAt: string | null;
  lastError: string | null;
  listOwner: string | null;
}

/** The properties of a `valve_matches` row. An absent optional field of a match is null here. */
export interface ValveMatchColumns {
  shareCode: string;
  matchId: string;
  foundAt: string;
  status: ValveMatchStatus;
  playedAt: string | null;
  gameType: number | null;
  rankTypes: number[] | null;
  playerCount: number | null;
  mode: ValveMode | null;
  demoUrl: string | null;
  demoId: string | null;
  error: string | null;
}

/**
 * The column values for a state, without the matches. A secret column is present only when the
 * secret changed against `current` (null means everything changed). A secret cleared to null or
 * empty gives null and needs no key.
 */
export function steamRowValues(
  next: SteamState,
  current: SteamState | null,
): Partial<SteamColumns> {
  const out: Partial<SteamColumns> = {
    identitySteamId: next.identity?.steamId ?? null,
    identityName: next.identity?.name ?? null,
    identitySignedInAt: next.identity?.signedInAt ?? null,
    gcConnectedAt: next.gc?.connectedAt ?? null,
    gcLogonId: next.gc?.logonId ?? null,
    latestShareCode: next.fetch.latestShareCode,
    lastCheckAt: next.lastCheckAt,
    lastError: next.lastError,
    listOwner: next.listOwner,
  };
  const token = next.gc?.refreshToken || null;
  if (current === null || token !== (current.gc?.refreshToken || null)) {
    out.refreshTokenEnc = token ? encryptSecret(token, 'gc.refreshToken') : null;
  }
  const code = next.fetch.authCode || null;
  if (current === null || code !== (current.fetch.authCode || null)) {
    out.authCodeEnc = code ? encryptSecret(code, 'fetch.authCode') : null;
  }
  return out;
}

/** Puts a state back together from its rows. Throws if a group is only partly stored. */
export function steamFromColumns(row: SteamColumns, matches: ValveMatchColumns[]): SteamState {
  const noIdentity = row.identitySteamId === null;
  const noGc = row.gcConnectedAt === null;
  if (
    (row.identityName === null) !== noIdentity ||
    (row.identitySignedInAt === null) !== noIdentity ||
    (row.gcLogonId === null) !== noGc ||
    (!noGc && !row.refreshTokenEnc)
  ) {
    throw new UnreadableRowError('Steam state');
  }
  return {
    identity: noIdentity
      ? null
      : {
          steamId: row.identitySteamId!,
          name: row.identityName!,
          signedInAt: row.identitySignedInAt!,
        },
    gc: noGc
      ? null
      : {
          refreshToken: decryptSecret(row.refreshTokenEnc!, 'gc.refreshToken'),
          connectedAt: row.gcConnectedAt!,
          logonId: row.gcLogonId!,
        },
    fetch: {
      authCode: row.authCodeEnc ? decryptSecret(row.authCodeEnc, 'fetch.authCode') : null,
      latestShareCode: row.latestShareCode,
    },
    lastCheckAt: row.lastCheckAt,
    lastError: row.lastError,
    matches: Object.fromEntries(matches.map((c) => [c.shareCode, valveMatchFromColumns(c)])),
    listOwner: row.listOwner,
  };
}

// In the key order of the StoredValveMatch interface.
const MATCH_CHECKS: Record<keyof ValveMatchColumns, Check> = {
  shareCode: isString,
  matchId: isString,
  foundAt: isDate,
  status: isOneOf(VALVE_MATCH_STATUS),
  playedAt: orNull(isDate),
  gameType: orNull(isInteger),
  rankTypes: orNull(isIntegers),
  playerCount: orNull(isInteger),
  mode: orNull(isOneOf(VALVE_MODE)),
  demoUrl: orNull(isString),
  demoId: orNull(isString),
  error: orNull(isString),
};
const MATCH_KEYS = Object.keys(MATCH_CHECKS) as (keyof ValveMatchColumns)[];

export function valveMatchToColumns(m: StoredValveMatch): ValveMatchColumns {
  return toColumns<ValveMatchColumns>(MATCH_KEYS, m);
}

export function valveMatchFromColumns(c: ValveMatchColumns): StoredValveMatch {
  return fromColumns<StoredValveMatch>(MATCH_KEYS, c);
}

function checkValue<T>(v: unknown, check: Check, field: string): T {
  if (!check(v)) throw new ShapeError(field);
  return v as T;
}

const checkObject = (v: unknown, field: string) =>
  checkValue<Record<string, unknown>>(v, isObject, field);

/** An absent or null optional field is left out: the GC gives null for a value it did not send. */
function checkValveMatch(shareCode: string, v: unknown): StoredValveMatch {
  const path = `matches.${shareCode}`;
  const source = checkObject(v, path);
  const columns = Object.fromEntries(
    MATCH_KEYS.map((k) => [k, checkValue(source[k] ?? null, MATCH_CHECKS[k], `${path}.${k}`)]),
  ) as unknown as ValveMatchColumns;
  if (columns.shareCode !== shareCode) throw new ShapeError(`${path}.shareCode`);
  return valveMatchFromColumns(columns);
}

/**
 * Validates a stored or imported state and drops unknown keys. The secrets may be absent: the
 * database row holds no plaintext, an imported `steam.json` may. Throws `ShapeError` with the path
 * of the first wrong field.
 */
export function checkSteamState(v: unknown): SteamState {
  const s = checkObject(v, 'state');

  let identity: SteamState['identity'] = null;
  if (s.identity != null) {
    const o = checkObject(s.identity, 'identity');
    identity = {
      steamId: checkValue(o.steamId, isString, 'identity.steamId'),
      name: checkValue(o.name, isString, 'identity.name'),
      signedInAt: checkValue(o.signedInAt, isDate, 'identity.signedInAt'),
    };
  }

  let gc: SteamState['gc'] = null;
  if (s.gc != null) {
    const o = checkObject(s.gc, 'gc');
    gc = {
      ...(o.refreshToken !== undefined && {
        refreshToken: checkValue<string>(o.refreshToken, isString, 'gc.refreshToken'),
      }),
      connectedAt: checkValue(o.connectedAt, isDate, 'gc.connectedAt'),
      logonId: checkValue(o.logonId, isInteger, 'gc.logonId'),
    } as NonNullable<SteamState['gc']>;
  }

  const fetch = checkObject(s.fetch, 'fetch');
  const text = (value: unknown, field: string) =>
    checkValue<string | null>(value ?? null, orNull(isString), field);

  return {
    identity,
    gc,
    fetch: {
      authCode: text(fetch.authCode, 'fetch.authCode'),
      latestShareCode: text(fetch.latestShareCode, 'fetch.latestShareCode'),
    },
    lastCheckAt: checkValue(s.lastCheckAt ?? null, orNull(isDate), 'lastCheckAt'),
    lastError: text(s.lastError, 'lastError'),
    matches: Object.fromEntries(
      Object.entries(checkObject(s.matches, 'matches')).map(([code, m]) => [
        code,
        checkValveMatch(code, m),
      ]),
    ),
    listOwner: text(s.listOwner, 'listOwner'),
  };
}

/** Rows per INSERT, so that a long match list stays below the bind-parameter limit. */
const MATCH_CHUNK = 500;

/** The stored state, or null if there is no `steam_state` row. */
export async function readSteamState(manager: EntityManager): Promise<SteamState | null> {
  const row = await manager.getRepository(SteamStateRow).findOneBy({ id: 1 });
  if (!row) return null;
  const matches = await manager.getRepository(ValveMatchRow).find({ order: { shareCode: 'ASC' } });
  return steamFromColumns(row, matches);
}

const matchRow = (m: StoredValveMatch) => ({ ...valveMatchToColumns(m), steamStateId: 1 });

/**
 * Writes `next` inside the caller's transaction. `current` is the stored state, or null if there is
 * no row yet. Only the matches that differ from `current` are written.
 */
export async function writeSteamState(
  em: EntityManager,
  next: SteamState,
  current: SteamState | null,
): Promise<void> {
  const states = em.getRepository(SteamStateRow);
  if (current === null) await states.insert({ id: 1, ...steamRowValues(next, null) });
  else await states.update({ id: 1 }, steamRowValues(next, current));

  const matches = em.getRepository(ValveMatchRow);
  const before = current?.matches ?? {};
  const has = (o: object, key: string) => Object.prototype.hasOwnProperty.call(o, key);
  const gone = Object.keys(before).filter((code) => !has(next.matches, code));
  if (gone.length) await matches.delete({ shareCode: In(gone) });

  const changed = Object.entries(next.matches)
    .filter(([code, m]) => !has(before, code) || !isDeepStrictEqual(m, before[code]))
    .map(([, m]) => matchRow(m));
  for (let i = 0; i < changed.length; i += MATCH_CHUNK) {
    const chunk = changed.slice(i, i + MATCH_CHUNK);
    if (current === null) await matches.insert(chunk);
    else await matches.upsert(chunk, ['shareCode']);
  }
}

@Injectable()
export class SteamStore {
  private chain: Promise<unknown> = Promise.resolve();

  private constructor(
    private readonly db: Database,
    private state: SteamState,
    private rowExists: boolean,
  ) {}

  static async open(db: Database): Promise<SteamStore> {
    const state = await readSteamState(db.ds.manager);
    return new SteamStore(db, state ?? emptyState(), state !== null);
  }

  get(): SteamState {
    return this.state;
  }

  /**
   * Calls run one after the other. `fn` may change the clone it gets or return a new state. `also`
   * runs inside the same transaction. Memory changes only after the commit.
   */
  update(fn: (s: SteamState) => SteamState | void, also?: (t: Tx) => Promise<void>): Promise<void> {
    const run = () => {
      const clone = structuredClone(this.state);
      const next = (fn(clone) as SteamState | undefined) ?? clone;
      return this.db.tx(async (t) => {
        await also?.(t);
        await writeSteamState(t.em, next, this.rowExists ? this.state : null);
        t.afterCommit(() => {
          this.state = next;
          this.rowExists = true;
        });
      });
    };
    const result = this.chain.then(run, run);
    this.chain = result.catch(() => {});
    return result;
  }

  /** Removes everything. `identity` is the account that signs in instead, stored in the same write. */
  clear(identity: SteamState['identity'] = null, also?: (t: Tx) => Promise<void>): Promise<void> {
    return this.update(() => ({ ...emptyState(), identity }), also);
  }

  redact(text: string): string {
    const { gc, fetch } = this.state;
    return redactSecrets(text, [gc?.refreshToken, fetch.authCode, env.steamApiKey()]);
  }
}
