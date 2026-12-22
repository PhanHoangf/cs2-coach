import { Injectable } from '@nestjs/common';
import type { Database, Tx } from '../db/database';
import { SteamStateRow } from '../db/entities';
import { UnreadableRowError } from '../db/errors';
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

const isObject = (v: unknown): v is Record<string, any> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/** What the steam_state row holds for a state: no plaintext secrets, ciphertext only where a secret changed. */
export interface SteamRowValues {
  state: SteamState;
  refreshTokenEnc?: string | null;
  authCodeEnc?: string | null;
}

/**
 * Splits a state into the jsonb part and the encrypted secrets. A secret column is present only
 * when the secret changed against `current` (null means everything changed). A secret cleared to
 * null or empty gives null and needs no key.
 */
export function encodeSteamRow(next: SteamState, current: SteamState | null): SteamRowValues {
  const state = structuredClone(next);
  if (state.gc) delete (state.gc as Partial<NonNullable<SteamState['gc']>>).refreshToken;
  delete (state.fetch as Partial<SteamState['fetch']>).authCode;
  const out: SteamRowValues = { state };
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

@Injectable()
export class SteamStore {
  private chain: Promise<unknown> = Promise.resolve();

  private constructor(
    private readonly db: Database,
    private state: SteamState,
    private rowExists: boolean,
  ) {}

  static async open(db: Database): Promise<SteamStore> {
    const row = await db.repo(SteamStateRow).findOneBy({ id: 1 });
    if (!row) return new SteamStore(db, emptyState(), false);
    const stored: unknown = row.state;
    if (!isObject(stored) || !isObject(stored.fetch) || !isObject(stored.matches)) {
      throw new UnreadableRowError('Steam state');
    }
    if (stored.gc != null && (!isObject(stored.gc) || !row.refreshTokenEnc)) {
      throw new UnreadableRowError('Steam state');
    }
    const state = { ...emptyState(), ...(stored as Partial<SteamState>) } as SteamState;
    if (state.gc && row.refreshTokenEnc) {
      state.gc = {
        ...state.gc,
        refreshToken: decryptSecret(row.refreshTokenEnc, 'gc.refreshToken'),
      };
    }
    state.fetch = {
      ...state.fetch,
      authCode: row.authCodeEnc ? decryptSecret(row.authCodeEnc, 'fetch.authCode') : null,
    };
    return new SteamStore(db, state, true);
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
        const values = encodeSteamRow(next, this.rowExists ? this.state : null);
        const repo = t.em.getRepository(SteamStateRow);
        if (this.rowExists) await repo.update({ id: 1 }, values);
        else await repo.insert({ id: 1, ...values });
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
