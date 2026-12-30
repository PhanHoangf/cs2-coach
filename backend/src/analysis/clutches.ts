import { Clutch, Kill, MatchData, Round } from '../types';

/** The rounds in which one player was left alone against at least one enemy, in round order. */
export function clutches(match: MatchData, steamId: string): Clutch[] {
  return match.rounds.flatMap((round) => clutchIn(round, match.kills, steamId) ?? []);
}

/**
 * Follows who is alive through the kills up to the round end. The kills of one tick are applied
 * together, so players who die at the same moment, such as to the bomb, don't leave each other alone.
 */
function clutchIn(round: Round, allKills: Kill[], steamId: string): Clutch | null {
  const side = round.players.find((p) => p.steamId === steamId)?.side;
  if (!side) return null;
  const kills = allKills.filter((k) => k.round === round.number && k.tick <= round.endTick);
  const mates = new Set(round.players.filter((p) => p.side === side && p.steamId !== steamId).map((p) => p.steamId));
  const enemies = new Set(round.players.filter((p) => p.side !== side).map((p) => p.steamId));

  for (const tick of [...new Set(kills.map((k) => k.tick))].sort((a, b) => a - b)) {
    const dead = kills.filter((k) => k.tick === tick).map((k) => k.victim);
    if (dead.includes(steamId)) return null;
    const lostMate = dead.filter((s) => mates.delete(s)).length > 0;
    dead.forEach((s) => enemies.delete(s));
    if (!enemies.size) return null;
    if (lostMate && !mates.size) {
      return {
        round: round.number,
        side,
        versus: enemies.size,
        kills: kills.filter((k) => k.tick > tick && k.attacker === steamId && enemies.has(k.victim)).length,
        won: round.winnerSide === side,
      };
    }
  }
  return null;
}
