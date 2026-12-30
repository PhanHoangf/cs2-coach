import { DemoMeta, MatchOverview } from '../core/types';

type Team = 'A' | 'B';

/** The player a match is read for, and the words that change with who it is. */
export interface ViewedPlayer {
  steamId: string;
  team: Team;
  isYou: boolean;
  /** "you" or "Kim". */
  name: string;
  /** "You" or "Kim". */
  Name: string;
  /** "your" or "Kim's". */
  possessive: string;
  /** "Your" or "Kim's". */
  Possessive: string;
}

/**
 * The signed-in player when they are in the match, else the one they picked. Null when there is
 * nobody to read the match for yet.
 */
export function viewedPlayer(
  match: MatchOverview,
  me: string | null,
  picked: string | null,
): ViewedPlayer | null {
  const player =
    match.players.find((p) => p.steamId === me) ?? match.players.find((p) => p.steamId === picked);
  if (!player) return null;
  const isYou = player.steamId === me;
  const theirs = `${player.name}'s`;
  return {
    steamId: player.steamId,
    team: player.team,
    isYou,
    name: isYou ? 'you' : player.name,
    Name: isYou ? 'You' : player.name,
    possessive: isYou ? 'your' : theirs,
    Possessive: isYou ? 'Your' : theirs,
  };
}

export type MatchResult = 'W' | 'L' | 'D';

export const matchResult = (mine: number, theirs: number): MatchResult =>
  mine > theirs ? 'W' : mine < theirs ? 'L' : 'D';

export interface Score {
  mine: number;
  theirs: number;
  /** "13:8", the player's team first. */
  text: string;
  /** Null when the player's team isn't known. */
  result: MatchResult | null;
}

/** A score with `team` first. Without a team it stays A first and has no result. */
export function teamScore(scoreA: number, scoreB: number, team: Team | null): Score {
  const [mine, theirs] = team === 'B' ? [scoreB, scoreA] : [scoreA, scoreB];
  return { mine, theirs, text: `${mine}:${theirs}`, result: team && matchResult(mine, theirs) };
}

/** A demo's final score for the signed-in player. Null while the demo has no score. */
export function demoScore(demo: DemoMeta, me: string | null): Score | null {
  if (demo.scoreA == null || demo.scoreB == null) return null;
  const team = !me ? null : demo.teamB?.includes(me) ? 'B' : demo.teamA?.includes(me) ? 'A' : null;
  return teamScore(demo.scoreA, demo.scoreB, team);
}
