import { AnalyzedDeath, DeathSummary, DeathTag, MatchData, PlayerStats } from '../types';
import { ALL_TAGS } from './death-tags';
import { openingKills, sideInRound, tradeOf } from './match-facts';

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
  const rounds = match.rounds.length || 1;
  const opening = [...openingKills(match).values()];
  return match.players.map((p) => {
    const kills = match.kills.filter((k) => k.attacker === p.steamId && k.attackerSide !== k.victimSide);
    const deaths = match.kills.filter((k) => k.victim === p.steamId);
    const assists = match.kills.filter((k) => k.assister === p.steamId).length;
    // ADR: cap damage per (victim, round) at 100.
    const dmg = new Map<string, number>();
    for (const h of match.hurts) {
      if (h.attacker !== p.steamId || h.victim === p.steamId) continue;
      const victimSide = sideInRound(match, h.round, h.victim);
      const mySide = sideInRound(match, h.round, p.steamId);
      if (victimSide && mySide && victimSide === mySide) continue;
      const key = `${h.round}:${h.victim}`;
      dmg.set(key, Math.min(100, (dmg.get(key) ?? 0) + h.damage));
    }
    const totalDmg = [...dmg.values()].reduce((a, b) => a + b, 0);
    const traded = deaths.filter((d) => tradeOf(match, d)).length;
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
