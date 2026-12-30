import { Hurt, Kill, MatchData, Pos, Side } from '../types';
import { THRESHOLDS } from './death-tags';

/** True when both players are on the same team (a player is on their own). */
export function sameTeam(match: MatchData, a: string, b: string): boolean {
  if (a === b) return true;
  const teamOf = (s: string) => match.players.find((p) => p.steamId === s)?.team;
  const team = teamOf(a);
  return team !== undefined && team === teamOf(b);
}

/** Distance between two players over the ground, in whole units. Height is left out. */
export function groundDistance(a: Pos, b: Pos): number {
  return Math.round(Math.hypot(a.x - b.x, a.y - b.y));
}

/** The final score from one player's team, or null without a round. */
export function finalScore(match: MatchData, steamId: string): { mine: number; theirs: number } | null {
  const last = match.rounds.at(-1);
  const team = match.players.find((p) => p.steamId === steamId)?.team;
  if (!last || !team) return null;
  return team === 'A' ? { mine: last.scoreA, theirs: last.scoreB } : { mine: last.scoreB, theirs: last.scoreA };
}

/** The side a player was on in a round, if they were in it. */
export function sideInRound(match: MatchData, round: number, steamId: string): Side | undefined {
  return match.rounds[round - 1]?.players.find((p) => p.steamId === steamId)?.side;
}

/** The kill that trades `death`: the victim's side kills the killer within the trade window. */
export function tradeOf(match: MatchData, death: Kill): Kill | undefined {
  if (!death.attacker) return undefined;
  const window = THRESHOLDS.tradeWindowSec * match.tickRate;
  return match.kills.find(
    (o) =>
      o.round === death.round &&
      o.victim === death.attacker &&
      o.tick > death.tick &&
      o.tick - death.tick <= window &&
      o.attacker !== null &&
      o.attackerSide === death.victimSide,
  );
}

/** One attacker's damage, counting at most 100 per victim per round. */
export function cappedDamage(hurts: Hurt[]): number {
  const perVictim = new Map<string, number>();
  for (const h of hurts) {
    const key = `${h.round}:${h.victim}`;
    perVictim.set(key, Math.min(100, (perVictim.get(key) ?? 0) + h.damage));
  }
  return [...perVictim.values()].reduce((a, b) => a + b, 0);
}

/** The first kill of each round that has one, by round number. */
export function openingKills(match: MatchData): Map<number, Kill> {
  const first = new Map<number, Kill>();
  for (const k of [...match.kills].sort((a, b) => a.tick - b.tick)) if (!first.has(k.round)) first.set(k.round, k);
  return first;
}
