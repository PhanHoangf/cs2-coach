import { MatchData, Round, RoundResult, Side } from '../types';
import { BUY } from './game-rules';

const SITES: Record<string, 'A' | 'B'> = { BombsiteA: 'A', BombsiteB: 'B' };

/** The rounds one player was in, in order. A round without a winner is left out. */
export function roundResults(match: MatchData, steamId: string): RoundResult[] {
  return match.rounds.flatMap((round, i) => {
    const side = round.players.find((p) => p.steamId === steamId)?.side;
    if (!side || !round.winnerSide) return [];
    return {
      side,
      won: round.winnerSide === side,
      buy: teamBuy(round, side, startsHalf(match.rounds[i - 1], round)),
      plant: round.bombPlantTick === null ? null : (SITES[round.bombSite ?? ''] ?? 'unknown'),
    };
  });
}

/** True for the first round, and for a round in which anyone plays another side than the round before. */
function startsHalf(before: Round | undefined, round: Round): boolean {
  if (!before) return true;
  const sides = new Map(before.players.map((p) => [p.steamId, p.side]));
  return round.players.some((p) => sides.has(p.steamId) && sides.get(p.steamId) !== p.side);
}

/** The buy by the side's average equipment. A half that starts with money, as in overtime, has no pistol round. */
function teamBuy(round: Round, side: Side, halfStart: boolean): RoundResult['buy'] {
  const team = round.players.filter((p) => p.side === side);
  const average = team.reduce((sum, p) => sum + p.equipValue, 0) / team.length;
  if (average >= BUY.fullBuyMin) return 'full';
  if (average >= BUY.forceBuyMin) return 'force';
  return halfStart ? 'pistol' : 'eco';
}
