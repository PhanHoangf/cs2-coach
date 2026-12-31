import { AnalyzedDeath, DeathSummary, DeathTag, MatchData, PlayerStats, PlayerTally } from '../types';
import { placeStats } from './callouts';
import { clutches } from './clutches';
import { ALL_TAGS } from './death-tags';
import { cappedDamage, openingKills, sideInRound, tradeOf } from './match-facts';
import { roundResults } from './rounds';
import { tradeStats } from './trades';
import { utilityLandings, utilityStats } from './utility';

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

/** Some players of one match added up. */
export function tally(match: MatchData, players: PlayerStats[]): PlayerTally {
  const sum = (pick: (p: PlayerStats) => number) => players.reduce((n, p) => n + pick(p), 0);
  return {
    matches: players.length,
    roundsPlayed: players.length * match.rounds.length,
    kills: sum((p) => p.kills),
    deaths: sum((p) => p.deaths),
    headshotKills: sum((p) => p.headshotKills),
    damage: sum((p) => p.damage),
    openingKills: sum((p) => p.openingKills),
    openingDeaths: sum((p) => p.openingDeaths),
    utility: {
      flashesThrown: sum((p) => p.utility.flashesThrown),
      enemiesFlashed: sum((p) => p.utility.enemiesFlashed),
      enemyBlindSec: sum((p) => p.utility.enemyBlindSec),
      teammatesFlashed: sum((p) => p.utility.teammatesFlashed),
      teammateBlindSec: sum((p) => p.utility.teammateBlindSec),
      killFlashes: sum((p) => p.utility.killFlashes),
      heDamage: sum((p) => p.utility.heDamage),
      fireDamage: sum((p) => p.utility.fireDamage),
      teamDamage: sum((p) => p.utility.teamDamage),
    },
    trades: {
      chances: sum((p) => p.trades.chances),
      traded: sum((p) => p.trades.traded),
      tradedByMates: sum((p) => p.trades.tradedByMates),
      closeChances: sum((p) => p.trades.closeChances),
      closeTraded: sum((p) => p.trades.closeTraded),
      closeUntraded: sum((p) => p.trades.closeUntraded),
    },
  };
}

export function playerStats(match: MatchData): PlayerStats[] {
  const rounds = match.rounds.length || 1;
  const opening = [...openingKills(match).values()];
  return match.players.map((p) => {
    const kills = match.kills.filter((k) => k.attacker === p.steamId && k.attackerSide !== k.victimSide);
    const deaths = match.kills.filter((k) => k.victim === p.steamId);
    const assists = match.kills.filter((k) => k.assister === p.steamId).length;
    const damage = cappedDamage(
      match.hurts.filter((h) => {
        if (h.attacker !== p.steamId || h.victim === p.steamId) return false;
        const victimSide = sideInRound(match, h.round, h.victim);
        const mySide = sideInRound(match, h.round, p.steamId);
        return !victimSide || !mySide || victimSide !== mySide;
      }),
    );
    const headshotKills = kills.filter((k) => k.headshot).length;
    const traded = deaths.filter((d) => tradeOf(match, d)).length;
    return {
      steamId: p.steamId,
      name: p.name,
      team: p.team,
      kills: kills.length,
      deaths: deaths.length,
      assists,
      headshotKills,
      damage,
      adr: Math.round(damage / rounds),
      hsPct: kills.length ? Math.round((headshotKills / kills.length) * 100) : 0,
      openingKills: opening.filter((k) => k.attacker === p.steamId).length,
      openingDeaths: opening.filter((k) => k.victim === p.steamId).length,
      tradedDeathPct: deaths.length ? Math.round((traded / deaths.length) * 100) : 0,
      utilityThrown: match.utility.filter((u) => u.thrower === p.steamId).length,
      utility: utilityStats(match, p.steamId),
      trades: tradeStats(match, p.steamId),
      clutches: clutches(match, p.steamId),
      places: placeStats(match, p.steamId),
      rounds: roundResults(match, p.steamId),
      landings: utilityLandings(match, p.steamId),
    };
  });
}
