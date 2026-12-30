import { AnalyzedDeath, DeathTag, Kill, MatchData, Side } from '../types';

/** All heuristic thresholds in one place. Units: seconds and Hammer units. */
export const THRESHOLDS = {
  tradeWindowSec: 5,
  isolatedDist: 900,
  crossfireWindowSec: 3,
  flashWindowSec: 2,
  earlySec: 20,
  lateRemainingSec: 15,
  roundLengthSec: 115,
  movingSpeed: 110,
  stillSpeed: 60,
  unusedUtilMin: 2,
  ecoRatio: 2,
  ecoMinValue: 2500,
};

export const TAG_LABELS: Record<DeathTag, string> = {
  untraded: 'Untraded',
  isolated: 'Isolated (no teammate near)',
  crossfire: 'Crossfired (2+ attackers)',
  flashed: 'Flashed by enemy',
  team_flashed: 'Flashed by own team (or self)',
  opening: 'Opening death',
  early: 'Early-round death',
  late: 'Late-round death (CT, no plant)',
  moving: 'Moving when killed',
  unused_util: 'Died with unused utility',
  eco_loss: 'Lost gun to cheaper loadout',
};

const dist2d = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

export function analyzeDeath(match: MatchData, k: Kill): AnalyzedDeath {
  const T = THRESHOLDS;
  const tr = match.tickRate;
  const round = match.rounds[k.round - 1];
  const tags: DeathTag[] = [];
  const victim = k.victim;
  const side: Side = k.victimSide;

  // Trade: a teammate kills my killer within the window.
  let tradedBy: string | null = null;
  if (k.attacker) {
    const trade = match.kills.find(
      (o) =>
        o.round === k.round &&
        o.victim === k.attacker &&
        o.tick > k.tick &&
        o.tick - k.tick <= T.tradeWindowSec * tr &&
        o.attacker !== null &&
        o.attackerSide === side,
    );
    tradedBy = trade?.attacker ?? null;
    if (!trade) tags.push('untraded');
  }

  // Teammates / enemies at death.
  const me = k.snapshot.find((p) => p.steamId === victim);
  const mates = k.snapshot.filter((p) => p.steamId !== victim && p.side === side && p.alive);
  const enemies = k.snapshot.filter((p) => p.side !== side && p.alive);
  let nearestTeammateDist: number | null = null;
  if (me && mates.length) nearestTeammateDist = Math.round(Math.min(...mates.map((m) => dist2d(me, m))));
  if (me && (nearestTeammateDist === null || nearestTeammateDist > T.isolatedDist) && mates.length > 0) tags.push('isolated');

  const teamOf = (s: string) => match.players.find((p) => p.steamId === s)?.team;
  const ownSide = (s: string) => s === victim || (teamOf(s) !== undefined && teamOf(s) === teamOf(victim));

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
    (b) => b.victim === victim && b.round === k.round && b.tick <= k.tick && k.tick - b.tick <= T.flashWindowSec * tr && b.duration > 0.5 && b.attacker,
  );
  const enemyFlash = recentBlinds.some((b) => !ownSide(b.attacker!));
  const teamFlash = recentBlinds.some((b) => ownSide(b.attacker!));
  if (enemyFlash || (!teamFlash && k.victimFlashDuration > 0.5)) tags.push('flashed');
  if (teamFlash) tags.push('team_flashed');

  // Opening.
  const firstKill = match.kills.filter((o) => o.round === k.round).sort((a, b) => a.tick - b.tick)[0];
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
