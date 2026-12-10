import { AnalyzedDeath, DeathSummary, DeathTag, MatchData, PlayerStats } from '../types';
import { THRESHOLDS } from './death-analyzer';

export const ALL_TAGS: DeathTag[] = ['untraded', 'isolated', 'crossfire', 'flashed', 'team_flashed', 'opening', 'early', 'late', 'moving', 'unused_util', 'eco_loss'];

export function summarizeDeaths(deaths: AnalyzedDeath[]): DeathSummary {
  const tagCounts = Object.fromEntries(ALL_TAGS.map((t) => [t, 0])) as Record<DeathTag, number>;
  const places = new Map<string, number>();
  const bySide = { T: 0, CT: 0 };
  const buckets = [
    { bucket: '0-20s', max: 20, deaths: 0 },
    { bucket: '20-45s', max: 45, deaths: 0 },
    { bucket: '45-75s', max: 75, deaths: 0 },
    { bucket: '75s+', max: Infinity, deaths: 0 },
  ];
  for (const d of deaths) {
    for (const t of d.tags) tagCounts[t]++;
    const p = d.place || 'Unknown';
    places.set(p, (places.get(p) ?? 0) + 1);
    bySide[d.side]++;
    buckets.find((b) => d.timeIntoRound < b.max)!.deaths++;
  }
  return {
    totalDeaths: deaths.length,
    tagCounts,
    byPlace: [...places.entries()].map(([place, n]) => ({ place, deaths: n })).sort((a, b) => b.deaths - a.deaths),
    bySide,
    byTime: buckets.map(({ bucket, deaths }) => ({ bucket, deaths })),
  };
}

export function playerStats(match: MatchData): PlayerStats[] {
  const tr = match.tickRate;
  const rounds = match.rounds.length || 1;
  return match.players.map((p) => {
    const kills = match.kills.filter((k) => k.attacker === p.steamId && k.attackerSide !== k.victimSide);
    const deaths = match.kills.filter((k) => k.victim === p.steamId);
    const assists = match.kills.filter((k) => k.assister === p.steamId).length;
    // ADR: cap damage per (victim, round) at 100.
    const dmg = new Map<string, number>();
    for (const h of match.hurts) {
      if (h.attacker !== p.steamId || h.victim === p.steamId) continue;
      const victimSide = match.rounds[h.round - 1]?.players.find((x) => x.steamId === h.victim)?.side;
      const mySide = match.rounds[h.round - 1]?.players.find((x) => x.steamId === p.steamId)?.side;
      if (victimSide && mySide && victimSide === mySide) continue;
      const key = `${h.round}:${h.victim}`;
      dmg.set(key, Math.min(100, (dmg.get(key) ?? 0) + h.damage));
    }
    const totalDmg = [...dmg.values()].reduce((a, b) => a + b, 0);
    const firstKills = new Map<number, (typeof match.kills)[number]>();
    for (const k of [...match.kills].sort((a, b) => a.tick - b.tick)) if (!firstKills.has(k.round)) firstKills.set(k.round, k);
    const opening = [...firstKills.values()];
    const traded = deaths.filter((d) =>
      match.kills.some(
        (o) => o.round === d.round && d.attacker && o.victim === d.attacker && o.tick > d.tick && o.tick - d.tick <= THRESHOLDS.tradeWindowSec * tr && o.attackerSide === d.victimSide,
      ),
    ).length;
    return {
      steamId: p.steamId,
      name: p.name,
      team: p.team,
      kills: kills.length,
      deaths: deaths.length,
      assists,
      adr: Math.round(totalDmg / rounds),
      hsPct: kills.length ? Math.round((kills.filter((k) => k.headshot).length / kills.length) * 100) : 0,
      openingKills: opening.filter((k) => k.attacker === p.steamId).length,
      openingDeaths: opening.filter((k) => k.victim === p.steamId).length,
      tradedDeathPct: deaths.length ? Math.round((traded / deaths.length) * 100) : 0,
      utilityThrown: match.utility.filter((u) => u.thrower === p.steamId).length,
    };
  });
}
