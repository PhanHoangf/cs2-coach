import { POSITION_STEP_SEC } from '../parser/constants';
import { MatchData, PlayerPosition, Track } from '../types';
import { sideInRound } from './match-facts';

const SAMPLES_PER_SEC = 1 / POSITION_STEP_SEC;

/**
 * Where one player was at every whole second after freeze end they were alive in, with their side. A
 * round the player wasn't listed in has no side and is left out.
 */
export function playerPositions(match: MatchData, steamId: string, tracks: Track[]): PlayerPosition[] {
  return tracks.flatMap(({ round, start, x, y, z }) => {
    const side = sideInRound(match, round, steamId);
    if (!side) return [];
    return x.flatMap((_, i) =>
      (start + i) % SAMPLES_PER_SEC === 0 ? [{ side, x: x[i], y: y[i], z: z[i] }] : [],
    );
  });
}
