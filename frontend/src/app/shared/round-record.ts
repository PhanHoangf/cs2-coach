import { RoundResult } from '../core/types';

/** How many of some rounds were won. `pct` is null when none was played. */
export interface RoundRecord {
  won: number;
  played: number;
  pct: number | null;
}

export function roundRecord(rounds: RoundResult[]): RoundRecord {
  const won = rounds.filter((r) => r.won).length;
  const played = rounds.length;
  return { won, played, pct: played ? Math.round((won / played) * 100) : null };
}
