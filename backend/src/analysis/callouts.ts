import { MatchData, PlaceStats, Side } from '../types';

/**
 * One player's kills and deaths per named place and side in a match. A kill counts where the player
 * stood, and team kills are left out. Every death counts. `place` is empty when the demo names none,
 * so the kills and deaths always add up to the player's totals.
 */
export function placeStats(match: MatchData, steamId: string): PlaceStats[] {
  const stats = new Map<string, PlaceStats>();
  const at = (place: string, side: Side) => {
    const key = `${side}:${place}`;
    const entry = stats.get(key) ?? { place, side, kills: 0, deaths: 0 };
    stats.set(key, entry);
    return entry;
  };
  for (const k of match.kills) {
    if (k.victim === steamId) at(k.victimPlace, k.victimSide).deaths++;
    else if (k.attacker === steamId && k.attackerSide && k.attackerSide !== k.victimSide) {
      at(k.snapshot.find((p) => p.steamId === steamId)?.place ?? '', k.attackerSide).kills++;
    }
  }
  return [...stats.values()];
}
