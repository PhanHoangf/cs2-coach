import { AimBreakdown, AimMetrics, AnalyzedDeath, DeathSummary, MatchData, PlayerStats } from '../types';
import { playerStats, summarizeDeaths } from './aggregate';
import { AimSamples, collectAimSamples, hasAimData, summarizeAim } from './aim';
import { analyzeDeaths } from './death-analyzer';

/** How one player did in one match. */
export interface PlayerReport {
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
    deaths,
    summary: summarizeDeaths(deaths),
    stats: playerStats(match).find((p) => p.steamId === steamId),
    aim: samples && { samples, overall: summarizeAim([samples]).overall },
  };
}

/** The same player over several matches. Aim pools the raw samples, so busy matches weigh more. */
export function pooledReport(reports: PlayerReport[]): { summary: DeathSummary; aim: AimBreakdown | null } {
  const samples = reports.flatMap((r) => (r.aim ? [r.aim.samples] : []));
  return {
    summary: summarizeDeaths(reports.flatMap((r) => r.deaths)),
    aim: samples.length ? summarizeAim(samples) : null,
  };
}
