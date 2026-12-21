import { Injectable } from '@nestjs/common';
import * as path from 'path';
import { DATA_DIR, readJson, START_ATTEMPTS, writeJson } from '../storage';
import { ValveMatchStatus, ValveMode } from '../types';
import { redactSecrets } from './redact';

export interface StoredValveMatch {
  shareCode: string;
  matchId: string; // decimal string (u64)
  foundAt: string; // ISO, also the sort fallback
  status: ValveMatchStatus;
  playedAt?: string; // ISO from GC matchtime
  gameType?: number; // raw GC reservation.game_type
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
}

const FILE = path.join(DATA_DIR, 'steam.json');

export function emptyState(): SteamState {
  return {
    identity: null,
    gc: null,
    fetch: { authCode: null, latestShareCode: null },
    lastCheckAt: null,
    lastError: null,
    matches: {},
  };
}

@Injectable()
export class SteamStore {
  private state: SteamState = { ...emptyState(), ...readJson<Partial<SteamState>>(FILE, {}, START_ATTEMPTS) };

  get(): SteamState {
    return this.state;
  }

  update(fn: (s: SteamState) => void) {
    const next = structuredClone(this.state);
    fn(next);
    this.save(next);
  }

  /** Removes everything. `identity` is the account that signs in instead, stored in the same write. */
  clear(identity: SteamState['identity'] = null) {
    this.save({ ...emptyState(), identity });
  }

  /** The file first, so memory never says something that a restart would undo. */
  private save(next: SteamState) {
    writeJson(FILE, next);
    this.state = next;
  }

  redact(text: string): string {
    const { gc, fetch } = this.state;
    return redactSecrets(text, [gc?.refreshToken, fetch.authCode, process.env.STEAM_API_KEY]);
  }
}
