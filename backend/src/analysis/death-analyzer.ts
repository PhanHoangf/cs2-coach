import { AnalyzedDeath, DeathTag, Kill, MatchData, Side } from '../types';
import { THRESHOLDS } from './death-tags';
import { openingKills, sameTeam, tradeOf } from './match-facts';

const dist2d = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * True when the killer was never in the victim's view that round up to the kill. False when nothing
 * was measured: a map without geometry, or a kill outside the round, where no sightings are sampled.
 */
function neverSaw(match: MatchData, k: Kill): boolean {
  const round = match.rounds[k.round - 1];
  if (match.geometryId === null || !round || k.tick < round.startTick || k.tick > round.endTick) return false;
  return !match.sightings.some((s) => s.round === k.round && s.player === k.victim && s.enemy === k.attacker && s.start <= k.tick);
}

export function analyzeDeath(match: MatchData, k: Kill): AnalyzedDeath {
  const T = THRESHOLDS;
  const tr = match.tickRate;
  const round = match.rounds[k.round - 1];
  const tags: DeathTag[] = [];
  const victim = k.victim;
  const side: Side = k.victimSide;

  // Trade: a teammate kills my killer within the window.
  const trade = tradeOf(match, k);
  const tradedBy = trade?.attacker ?? null;
  if (k.attacker && !trade) tags.push('untraded');

  // Teammates / enemies at death.
  const me = k.snapshot.find((p) => p.steamId === victim);
  const mates = k.snapshot.filter((p) => p.steamId !== victim && p.side === side && p.alive);
  const enemies = k.snapshot.filter((p) => p.side !== side && p.alive);
  let nearestTeammateDist: number | null = null;
  if (me && mates.length) nearestTeammateDist = Math.round(Math.min(...mates.map((m) => dist2d(me, m))));
  if (me && (nearestTeammateDist === null || nearestTeammateDist > T.isolatedDist) && mates.length > 0) tags.push('isolated');

  const ownSide = (s: string) => sameTeam(match, s, victim);

  // Crossfire: damage from 2+ distinct enemies in the last N seconds.
  const attackers = new Set<string>();
  for (const h of match.hurts) {
    if (h.victim !== victim || h.round !== k.round || !h.attacker || h.attacker === victim) continue;
    if (h.tick <= k.tick && k.tick - h.tick <= T.crossfireWindowSec * tr) attackers.add(h.attacker);
  }
  if (k.attacker) attackers.add(k.attacker);
  if ([...attackers].filter((s) => !ownSide(s)).length >= 2) tags.push('crossfire');

  // Flashed: split by who threw the flash. Own team and self-flashes are a separate tag.
  const recentBlinds = match.blinds.filter(
    (b) => b.victim === victim && b.round === k.round && b.tick <= k.tick && k.tick - b.tick <= T.flashWindowSec * tr && b.duration > T.blindMinSec && b.attacker,
  );
  const enemyFlash = recentBlinds.some((b) => !ownSide(b.attacker!));
  const teamFlash = recentBlinds.some((b) => ownSide(b.attacker!));
  if (enemyFlash || (!teamFlash && k.victimFlashDuration > T.blindMinSec)) tags.push('flashed');
  if (teamFlash) tags.push('team_flashed');

  // Opening.
  const firstKill = openingKills(match).get(k.round);
  if (firstKill && firstKill.tick === k.tick && firstKill.victim === victim) tags.push('opening');

  // Timing.
  const timeIntoRound = round ? (k.tick - round.startTick) / tr : 0;
  if (timeIntoRound < T.earlySec) tags.push('early');
  const planted = round?.bombPlantTick !== null && round?.bombPlantTick !== undefined && round.bombPlantTick <= k.tick;
  if (side === 'CT' && !planted && T.roundLengthSec - timeIntoRound < T.lateRemainingSec) tags.push('late');

  // Movement.
  if (k.victimSpeed > T.movingSpeed && (k.attackerSpeed === null || k.attackerSpeed < T.stillSpeed)) tags.push('moving');

  // Utility.
  const thrown = match.utility.some((u) => u.thrower === victim && u.round === k.round && u.tick <= k.tick);
  if (!thrown && k.victimGrenades.length >= T.unusedUtilMin) tags.push('unused_util');

  // Economy.
  if (
    k.attackerEquipValue !== null &&
    k.victimEquipValue >= T.ecoMinValue &&
    k.victimEquipValue > T.ecoRatio * Math.max(1, k.attackerEquipValue)
  )
    tags.push('eco_loss');

  // Sight.
  if (k.attacker && !ownSide(k.attacker) && neverSaw(match, k)) tags.push('never_seen');

  const flags: string[] = [];
  if (k.headshot) flags.push('headshot');
  if (k.wallbang) flags.push('wallbang');
  if (k.throughSmoke) flags.push('through_smoke');
  if (k.attackerBlind) flags.push('killer_blind');
  if (k.noscope) flags.push('noscope');

  const nameOf = (s: string | null) => (s ? match.players.find((p) => p.steamId === s)?.name ?? k.snapshot.find((p) => p.steamId === s)?.name ?? '?' : 'world');

  return {
    round: k.round,
    tick: k.tick,
    side,
    timeIntoRound: Math.round(timeIntoRound),
    place: k.victimPlace || me?.place || '',
    killerName: nameOf(k.attacker),
    killerWeapon: k.weapon,
    myWeapon: me?.weapon ?? '',
    tags,
    flags,
    teammatesAlive: mates.length,
    enemiesAlive: enemies.length,
    nearestTeammateDist,
    attackersLast3s: [...attackers].map(nameOf),
    tradedBy: tradedBy ? nameOf(tradedBy) : null,
    snapshot: k.snapshot,
    victimSteamId: victim,
  };
}

export function analyzeDeaths(match: MatchData, steamId: string): AnalyzedDeath[] {
  return match.kills.filter((k) => k.victim === steamId).map((k) => analyzeDeath(match, k));
}
