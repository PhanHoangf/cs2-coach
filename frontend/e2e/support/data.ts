import type {
  AuthStatus, DeathsResponse, DeathSummary, DeathTag, DemoMeta, InsightsResponse, MatchOverview, PlayerInfo, PlayerSnapshot, PlayerStats, ValveStatus,
} from '../../src/app/types';
import { TAG_LABELS } from '../../src/app/types';

export const DEMO_ID = '3a064b52e02dbaab';
export const ME = '76561198000000001';
/** An account that isn't in the match. */
export const OUTSIDER = '76561198000000099';

export const signedOut: AuthStatus = { signedIn: false, steamId: null, name: null };
export const signedIn = (steamId = ME): AuthStatus => ({ signedIn: true, steamId, name: 'Me' });

/** Team A: Ann, Al. Team B: Me, Bob. Team A wins 13 : 8. */
export const players: PlayerInfo[] = [
  { steamId: '76561198000000011', name: 'Ann', team: 'A' },
  { steamId: '76561198000000012', name: 'Al', team: 'A' },
  { steamId: ME, name: 'Me', team: 'B' },
  { steamId: '76561198000000002', name: 'Bob', team: 'B' },
];

export function demo(over: Partial<DemoMeta> = {}): DemoMeta {
  return {
    id: DEMO_ID, fileName: 'match.dem', size: 5 * 1048576, uploadedAt: '2026-12-01T10:00:00.000Z', status: 'ready',
    parseMs: 1700, map: 'de_mirage', rounds: 21, scoreA: 13, scoreB: 8,
    teamA: players.filter((p) => p.team === 'A').map((p) => p.steamId),
    teamB: players.filter((p) => p.team === 'B').map((p) => p.steamId),
    ...over,
  };
}

const stats = (p: PlayerInfo): PlayerStats => ({
  ...p, kills: 10, deaths: 1, assists: 2, adr: 80, hsPct: 50, openingKills: 1, openingDeaths: 0, tradedDeathPct: 0, utilityThrown: 5,
});

export function match(over: Partial<DemoMeta> = {}): MatchOverview {
  const meta = demo(over);
  return {
    meta, map: 'de_mirage', players, stats: players.map(stats), kills: [],
    rounds: [{
      number: 1, startTick: 0, endTick: 1000, winnerSide: 'CT', winnerTeam: 'A', reason: 'ct_killed',
      bombPlantTick: null, bombSite: null, scoreA: 13, scoreB: 8,
      players: players.map((p) => ({ steamId: p.steamId, side: p.team === 'A' ? 'CT' : 'T', equipValue: 4000, balance: 0 })),
    }],
    walkable: [[0, 0], [100, 100]],
    bounds: { minX: 0, maxX: 100, minY: 0, maxY: 100 },
  };
}

export function summary(totalDeaths: number): DeathSummary {
  const tagCounts = Object.fromEntries(Object.keys(TAG_LABELS).map((t) => [t, 0])) as Record<DeathTag, number>;
  tagCounts.untraded = totalDeaths;
  return {
    totalDeaths, tagCounts,
    byPlace: totalDeaths ? [{ place: 'Palace', deaths: totalDeaths }] : [],
    bySide: { T: totalDeaths, CT: 0 },
    byTime: [{ bucket: '0-20s', deaths: totalDeaths }],
  };
}

const at = (p: PlayerInfo, x: number, y: number): PlayerSnapshot => ({
  steamId: p.steamId, name: p.name, side: p.team === 'A' ? 'CT' : 'T', alive: true, health: 100, x, y, z: 0, yaw: 0, place: 'Palace', weapon: 'ak47',
});

/** One death, killed by Al. `over` changes fields of that death. */
export function deaths(steamId: string, over: Partial<DeathsResponse['deaths'][number]> = {}): DeathsResponse {
  const killer = players.find((p) => p.name === 'Al')!;
  const victim = players.find((p) => p.steamId === steamId)!;
  return {
    steamId, summary: summary(1),
    deaths: [{
      round: 1, tick: 500, side: 'T', timeIntoRound: 15, place: 'Palace', killerName: 'Al', killerWeapon: 'ak47', myWeapon: 'glock',
      tags: ['untraded'], flags: ['headshot'], teammatesAlive: 1, enemiesAlive: 2, nearestTeammateDist: 300,
      attackersLast3s: ['Al'], tradedBy: null, snapshot: [at(victim, 30, 40), at(killer, 70, 60)], victimSteamId: steamId, ...over,
    }],
  };
}

/** Nothing set up, nothing running, no matches. */
export function valveStatus(over: Partial<ValveStatus> = {}): ValveStatus {
  return {
    setup: { apiKey: false, matchHistory: false, account: false }, authCodeMasked: null, latestShareCode: null, lastCheckAt: null,
    checking: false, connectPending: false, lastError: null, download: null, matches: [], ...over,
  };
}

export function insights(matches: number): InsightsResponse {
  const demos = Array.from({ length: matches }, (_, i) => ({
    id: `demo${i}`, map: 'de_mirage', deaths: 13, kills: 10, adr: 80, summary: summary(13),
  }));
  return { steamId: ME, demos, summary: summary(13 * matches) };
}
