import { AimMetrics, AnalyzedDeath, DeathSummary, InsightsResponse, MatchData, PlayerStats, PlayerTally, PooledAim } from '../types';
import { playerStats, summarizeDeaths, tally } from './aggregate';
import { AimSamples, collectAimSamples, hasAimData, summarizeAim } from './aim';
import { analyzeDeaths } from './death-analyzer';

/** How one player did in one match. */
export interface PlayerReport {
  map: string;
  deaths: AnalyzedDeath[];
  summary: DeathSummary;
  /** Undefined when the player isn't in the match. */
  stats: PlayerStats | undefined;
  /** The other players of the match added up. */
  lobby: PlayerTally;
  /** Null for a match parsed without aim data. The samples are kept so matches can be pooled. */
  aim: { samples: AimSamples; lobbySamples: AimSamples[]; overall: AimMetrics } | null;
}

export function playerReport(match: MatchData, steamId: string): PlayerReport {
  const deaths = analyzeDeaths(match, steamId);
  const stats = playerStats(match);
  const others = stats.filter((p) => p.steamId !== steamId);
  const samples = hasAimData(match) ? collectAimSamples(match, steamId) : null;
  return {
    map: match.map,
    deaths,
    summary: summarizeDeaths(deaths),
    stats: stats.find((p) => p.steamId === steamId),
    lobby: tally(match, others),
    aim: samples && {
      samples,
      lobbySamples: others.map((p) => collectAimSamples(match, p.steamId)),
      overall: summarizeAim([samples]).overall,
    },
  };
}

/** Pools the raw samples, so busy matches weigh more. Null when no match has aim data. */
function pooledAim(reports: PlayerReport[]): PooledAim | null {
  const aims = reports.flatMap((r) => r.aim ?? []);
  if (!aims.length) return null;
  return {
    ...summarizeAim(aims.map((a) => a.samples)),
    lobby: summarizeAim(aims.flatMap((a) => a.lobbySamples)).overall,
  };
}

/** The same player over several matches. */
export function pooledReport(reports: PlayerReport[]): Pick<InsightsResponse, 'summary' | 'aim' | 'aimByMap'> {
  const maps = [...new Set(reports.map((r) => r.map))];
  return {
    summary: summarizeDeaths(reports.flatMap((r) => r.deaths)),
    aim: pooledAim(reports),
    aimByMap: Object.fromEntries(maps.map((map) => [map, pooledAim(reports.filter((r) => r.map === map))])),
  };
}
