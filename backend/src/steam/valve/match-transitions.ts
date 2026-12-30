import { ValveMatchStatus, ValveMode } from '../../types';
import type { StoredValveMatch } from '../state/steam-store';

/** Wingman is 2v2. */
const WINGMAN_PLAYERS = 4;

/** Which status a match may go to from each status. */
export const NEXT_STATUSES: Record<ValveMatchStatus, ValveMatchStatus[]> = {
  pending: ['available', 'expired', 'skipped'], // the CS2 servers answered
  // The last three: a download that ends just after a sign-out has already reset its match.
  available: ['queued', 'added', 'expired', 'failed'],
  failed: ['queued'],
  queued: ['downloading', 'available'], // back to available when interrupted
  downloading: ['added', 'expired', 'failed', 'available'],
  added: ['skipped'], // the demo was deleted from the library
  expired: [],
  skipped: [],
};

/** Moves a match on, with the fields that come with the new status. False, and no change, if it may not. */
export function moveMatch(
  m: StoredValveMatch,
  status: ValveMatchStatus,
  fields: Partial<StoredValveMatch> = {},
): boolean {
  if (!NEXT_STATUSES[m.status].includes(status)) return false;
  Object.assign(m, fields, { status });
  return true;
}

/** A match whose download was running or waiting (FR-19). */
export function isInterrupted(m: StoredValveMatch): boolean {
  return m.status === 'downloading' || m.status === 'queued';
}

/** Where a pending match goes once the CS2 servers have told about it. */
export function classifyMatch(m: Pick<StoredValveMatch, 'demoUrl' | 'playerCount'>): { status: ValveMatchStatus; mode: ValveMode | null } {
  if (!m.demoUrl) return { status: 'expired', mode: null };
  if (m.playerCount && m.playerCount <= WINGMAN_PLAYERS) return { status: 'skipped', mode: 'wingman' };
  return { status: 'available', mode: null };
}
