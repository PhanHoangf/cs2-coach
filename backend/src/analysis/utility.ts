import { MatchData, UtilityLanding, UtilityStats } from '../types';
import { THRESHOLDS } from './death-tags';
import { cappedDamage, sameTeam, sideInRound } from './match-facts';

const FIRE = ['inferno', 'molotov'];
const HE = ['hegrenade'];

/**
 * What one player's grenades did in a match. Every field is a sum, so matches can be added up.
 * A blind counts when it lasts longer than `blindMinSec` and hits a living player other than the
 * thrower. Two flashes on one player count twice.
 */
export function utilityStats(match: MatchData, steamId: string): UtilityStats {
  const ownTeam = (s: string) => sameTeam(match, s, steamId);

  const blinds = match.blinds.filter(
    (b) =>
      b.attacker === steamId &&
      b.victim !== steamId &&
      b.duration > THRESHOLDS.blindMinSec &&
      !match.kills.some((k) => k.round === b.round && k.victim === b.victim && k.tick < b.tick),
  );
  const onEnemies = blinds.filter((b) => !ownTeam(b.victim));
  const onTeammates = blinds.filter((b) => ownTeam(b.victim));
  const ledToKill = onEnemies.filter((b) =>
    match.kills.some(
      (k) =>
        k.round === b.round &&
        k.victim === b.victim &&
        k.attacker !== null &&
        ownTeam(k.attacker) &&
        k.tick >= b.tick &&
        k.tick <= b.tick + b.duration * match.tickRate,
    ),
  );
  const seconds = (list: typeof blinds) => list.reduce((n, b) => n + b.duration, 0);

  const hurts = match.hurts.filter((h) => h.attacker === steamId && h.victim !== steamId);
  const damage = (weapons: string[], toTeam: boolean) =>
    cappedDamage(hurts.filter((h) => weapons.includes(h.weapon) && ownTeam(h.victim) === toTeam));

  return {
    flashesThrown: match.utility.filter((u) => u.thrower === steamId && u.type === 'flash').length,
    enemiesFlashed: onEnemies.length,
    enemyBlindSec: seconds(onEnemies),
    teammatesFlashed: onTeammates.length,
    teammateBlindSec: seconds(onTeammates),
    // One flash blinds everyone it hits on the same tick, so round and tick identify it.
    killFlashes: new Set(ledToKill.map((b) => `${b.round}:${b.tick}`)).size,
    heDamage: damage(HE, false),
    fireDamage: damage(FIRE, false),
    teamDamage: damage([...HE, ...FIRE], true),
  };
}

/** Where one player's grenades went off. A round the player wasn't listed in has no side and is left out. */
export function utilityLandings(match: MatchData, steamId: string): UtilityLanding[] {
  return match.detonations.flatMap(({ round, thrower, type, x, y, z }) => {
    const side = thrower === steamId ? sideInRound(match, round, steamId) : undefined;
    return side ? [{ type, side, x, y, z }] : [];
  });
}
