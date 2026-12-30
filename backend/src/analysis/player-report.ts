import { AimMetrics, AnalyzedDeath, DeathSummary, InsightsResponse, MatchData, PlayerStats } from '../types';
import { playerStats, summarizeDeaths } from './aggregate';
import { AimSamples, collectAimSamples, hasAimData, summarizeAim } from './aim';
import { analyzeDeaths } from './death-analyzer';

/** How one player did in one match. */
export interface PlayerReport {
  map: string;
  deaths: AnalyzedDeath[];
  summary: DeathSummary;
  /** Undefined when the player isn't in the match. */
  stats: PlayerStats | undefined;
  /** Null for a match parsed without aim data. `samples` are kept so matches can be pooled. */
  aim: { samples: AimSamples; overall: AimMetrics } | null;
}

export function playerReport(match: MatchData, steamId: string): PlayerReport {
  const deaths = analyzeDeaths(match, steamId);
  const samples = hasAimData(match) ? collectAimSamples(match, steamId) : null;
  return {
    map: match.map,
    deaths,
    summary: summarizeDeaths(deaths),
    stats: playerStats(match).find((p) => p.steamId === steamId),
    aim: samples && { samples, overall: summarizeAim([samples]).overall },
  };
}

/** Pools the raw samples, so busy matches weigh more. Null when no match has aim data. */
function pooledAim(reports: PlayerReport[]) {
  const samples = reports.flatMap((r) => (r.aim ? [r.aim.samples] : []));
  return samples.length ? summarizeAim(samples) : null;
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
