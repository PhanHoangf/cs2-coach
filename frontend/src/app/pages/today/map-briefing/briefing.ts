import { Side } from '../../../core/types';
import { placeTotals } from '../../../shared/callouts';
import { DemoInsight, newestFirst, sumDeaths } from '../../../shared/insights';
import { RoundRecord, roundRecord } from '../../../shared/round-record';
import { verdict } from '../../../shared/verdict';

/** With fewer matches than this, about 100 rounds, a win rate can be off by 10 points or more. */
const ENOUGH_MATCHES = 5;
/** How many places each list names. */
const TOP_PLACES = 3;

/**
 * What to know before playing a map: the rounds won there, where the player dies and kills most, and
 * their most common mistake. A map that was never played falls back to the most played one. Null
 * without matches.
 */
export function mapBriefing(demos: DemoInsight[], asked: string | null) {
  const matchesOn = (map: string) => demos.filter((d) => d.map === map);
  /** Most played first, then the latest played. */
  const maps = [...new Set(newestFirst(demos).map((d) => d.map))].sort(
    (a, b) => matchesOn(b).length - matchesOn(a).length,
  );
  const map = maps.find((m) => m === asked) ?? maps[0];
  if (!map) return null;

  const played = matchesOn(map);
  const rounds = played.flatMap((d) => d.rounds);
  const sides = {
    T: roundRecord(rounds.filter((r) => r.side === 'T')),
    CT: roundRecord(rounds.filter((r) => r.side === 'CT')),
  };
  const places = placeTotals(played.flatMap((d) => d.places), null)?.places ?? [];

  return {
    map,
    maps,
    matches: played.length,
    smallSample: played.length < ENOUGH_MATCHES,
    rounds: roundRecord(rounds),
    sides,
    weaker: weakerSide(sides),
    deadliest: places.filter((p) => p.deaths > 0).slice(0, TOP_PLACES),
    best: places
      .filter((p) => p.kills > 0)
      .sort((a, b) => b.kills - a.kills)
      .slice(0, TOP_PLACES),
    mistake: verdict(sumDeaths(played.map((d) => d.summary))),
  };
}

/** The side that wins fewer of its rounds. Null when they are even, or when a side has no rounds. */
function weakerSide({ T, CT }: Record<Side, RoundRecord>): Side | null {
  if (T.pct === null || CT.pct === null || T.pct === CT.pct) return null;
  return T.pct < CT.pct ? 'T' : 'CT';
}
