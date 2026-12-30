import { MatchData, TradeStats } from '../types';
import { THRESHOLDS } from './death-tags';
import { groundDistance, sameTeam, tradeOf } from './match-facts';

/**
 * How one player answered the deaths of their teammates. A chance is a teammate killed by an enemy
 * while the player is alive, and it is close when the player is within `isolatedDist` of the victim.
 */
export function tradeStats(match: MatchData, steamId: string): TradeStats {
  const stats: TradeStats = { chances: 0, traded: 0, tradedByMates: 0, closeChances: 0, closeTraded: 0, closeUntraded: 0 };
  for (const death of match.kills) {
    if (death.victim === steamId || !sameTeam(match, death.victim, steamId)) continue;
    if (!death.attacker || sameTeam(match, death.attacker, steamId)) continue;
    const me = death.snapshot.find((p) => p.steamId === steamId);
    if (!me?.alive) continue;

    const victim = death.snapshot.find((p) => p.steamId === death.victim);
    const close = !!victim && groundDistance(me, victim) <= THRESHOLDS.isolatedDist;
    const trader = tradeOf(match, death)?.attacker;

    stats.chances++;
    if (close) stats.closeChances++;
    if (!trader) {
      if (close) stats.closeUntraded++;
    } else if (trader === steamId) {
      stats.traded++;
      if (close) stats.closeTraded++;
    } else stats.tradedByMates++;
  }
  return stats;
}
