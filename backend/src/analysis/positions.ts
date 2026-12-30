import { MatchData, PlayerPosition, Position } from '../types';
import { sideInRound } from './match-facts';

/** One player's positions with their side. A round the player wasn't listed in has no side and is left out. */
export function playerPositions(
  match: MatchData,
  steamId: string,
  positions: Omit<Position, 'player'>[],
): PlayerPosition[] {
  return positions.flatMap(({ round, x, y, z }) => {
    const side = sideInRound(match, round, steamId);
    return side ? [{ side, x, y, z }] : [];
  });
}
