import type {
  AimMetrics,
  AimResponse,
  AuthStatus,
  DeathsResponse,
  DeathSummary,
  DeathTag,
  DemoMeta,
  GameRules,
  InsightsResponse,
  MatchOverview,
  PlaceStats,
  PlayerInfo,
  PlayerSnapshot,
  PlayerStats,
  PlayerTally,
  RoundResult,
  Side,
  TradeStats,
  UtilityStats,
  ValveStatus,
} from '../../src/app/core/types';
import { TAG_LABELS } from '../../src/app/shared/death-tags';

export const rules: GameRules = {
  tradeWindowSec: 5,
  isolatedDist: 900,
  crossfireWindowSec: 3,
  flashWindowSec: 2,
  blindMinSec: 0.5,
  earlySec: 20,
  lateRemainingSec: 15,
  roundLengthSec: 115,
  movingSpeed: 110,
  stillSpeed: 60,
  unusedUtilMin: 2,
  ecoRatio: 2,
  ecoMinValue: 2500,
  forceBuyMin: 1500,
  fullBuyMin: 4000,
  coachTeamFullBuyMin: 3500,
  minSamples: 3,
};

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
    id: DEMO_ID,
    fileName: 'match.dem',
    size: 5 * 1048576,
    uploadedAt: '2026-12-01T10:00:00.000Z',
    status: 'ready',
    parseMs: 1700,
    map: 'de_mirage',
    rounds: 21,
    scoreA: 13,
    scoreB: 8,
    teamA: players.filter((p) => p.team === 'A').map((p) => p.steamId),
    teamB: players.filter((p) => p.team === 'B').map((p) => p.steamId),
    ...over,
  };
}

/** 2.3 s average blind on enemies, 2.0 s on teammates. */
export function utility(over: Partial<UtilityStats> = {}): UtilityStats {
  return {
    flashesThrown: 16,
    enemiesFlashed: 14,
    enemyBlindSec: 32.6,
    teammatesFlashed: 4,
    teammateBlindSec: 8,
    killFlashes: 2,
    heDamage: 41,
    fireDamage: 20,
    teamDamage: 3,
    ...over,
  };
}

/** A player who threw nothing. */
export function noUtility(): UtilityStats {
  return {
    flashesThrown: 0,
    enemiesFlashed: 0,
    enemyBlindSec: 0,
    teammatesFlashed: 0,
    teammateBlindSec: 0,
    killFlashes: 0,
    heDamage: 0,
    fireDamage: 0,
    teamDamage: 0,
  };
}

export function trades(over: Partial<TradeStats> = {}): TradeStats {
  return {
    chances: 12,
    traded: 3,
    tradedByMates: 4,
    closeChances: 7,
    closeTraded: 2,
    closeUntraded: 1,
    ...over,
  };
}

/** A player who was never alive when a teammate died. */
export function noTrades(): TradeStats {
  return {
    chances: 0,
    traded: 0,
    tradedByMates: 0,
    closeChances: 0,
    closeTraded: 0,
    closeUntraded: 0,
  };
}

/** One player in a match of 20 rounds, ADR 80. */
export function tally(over: Partial<PlayerTally> = {}): PlayerTally {
  return {
    matches: 1,
    roundsPlayed: 20,
    kills: 10,
    deaths: 13,
    headshotKills: 5,
    damage: 1600,
    openingKills: 3,
    openingDeaths: 2,
    utility: utility(),
    trades: trades(),
    ...over,
  };
}

/** The other nine players of that match: K/D 1.00, ADR 75, 40% headshots, 17 of 35 opening duels won. */
export function lobby(over: Partial<PlayerTally> = {}): PlayerTally {
  return {
    matches: 9,
    roundsPlayed: 180,
    kills: 120,
    deaths: 120,
    headshotKills: 48,
    damage: 13500,
    openingKills: 17,
    openingDeaths: 18,
    utility: utility({ enemiesFlashed: 90, heDamage: 270, fireDamage: 360 }),
    trades: trades({ traded: 27 }),
    ...over,
  };
}

const stats = (p: PlayerInfo): PlayerStats => ({
  ...p,
  kills: 10,
  deaths: 1,
  assists: 2,
  adr: 80,
  headshotKills: 5,
  damage: 1680,
  hsPct: 50,
  openingKills: 1,
  openingDeaths: 0,
  tradedDeathPct: 0,
  utilityThrown: 5,
  utility: utility(),
  trades: trades(),
  clutches: [],
  places: [],
  rounds: [],
  landings: [],
});

export function match(over: Partial<DemoMeta> = {}): MatchOverview {
  const meta = demo(over);
  return {
    rules,
    meta,
    map: 'de_mirage',
    tickRate: 64,
    players,
    stats: players.map(stats),
    kills: [],
    rounds: [
      {
        number: 1,
        startTick: 0,
        endTick: 1000,
        winnerSide: 'CT',
        winnerTeam: 'A',
        reason: 'ct_killed',
        bombPlantTick: null,
        bombSite: null,
        scoreA: 13,
        scoreB: 8,
        players: players.map((p) => ({
          steamId: p.steamId,
          side: p.team === 'A' ? 'CT' : 'T',
          equipValue: 4000,
          balance: 0,
        })),
      },
    ],
    walkable: [
      [0, 0],
      [100, 100],
    ],
    bounds: { minX: 0, maxX: 100, minY: 0, maxY: 100 },
  };
}

export function summary(totalDeaths: number): DeathSummary {
  const tagCounts = Object.fromEntries(Object.keys(TAG_LABELS).map((t) => [t, 0])) as Record<
    DeathTag,
    number
  >;
  tagCounts.untraded = totalDeaths;
  return {
    totalDeaths,
    tagCounts,
    byPlace: totalDeaths ? [{ place: 'Palace', deaths: totalDeaths }] : [],
    bySide: { T: totalDeaths, CT: 0 },
    byTime: [{ bucket: '0-20s', deaths: totalDeaths }],
  };
}

const at = (p: PlayerInfo, x: number, y: number): PlayerSnapshot => ({
  steamId: p.steamId,
  name: p.name,
  side: p.team === 'A' ? 'CT' : 'T',
  alive: true,
  health: 100,
  x,
  y,
  z: 0,
  yaw: 0,
  place: 'Palace',
  weapon: 'ak47',
});

/** One death, killed by Al. `over` changes fields of that death. */
export function deaths(
  steamId: string,
  over: Partial<DeathsResponse['deaths'][number]> = {},
): DeathsResponse {
  const killer = players.find((p) => p.name === 'Al')!;
  const victim = players.find((p) => p.steamId === steamId)!;
  return {
    rules,
    steamId,
    summary: summary(1),
    deaths: [
      {
        round: 1,
        tick: 500,
        side: 'T',
        timeIntoRound: 15,
        place: 'Palace',
        killerName: 'Al',
        killerWeapon: 'ak47',
        myWeapon: 'glock',
        tags: ['untraded'],
        flags: ['headshot'],
        teammatesAlive: 1,
        enemiesAlive: 2,
        nearestTeammateDist: 300,
        attackersLast3s: ['Al'],
        tradedBy: null,
        snapshot: [at(victim, 30, 40), at(killer, 70, 60)],
        victimSteamId: steamId,
        ...over,
      },
    ],
  };
}

/** Nothing set up, nothing running, no matches. */
export function valveStatus(over: Partial<ValveStatus> = {}): ValveStatus {
  return {
    setup: { apiKey: false, matchHistory: false, account: false },
    authCodeMasked: null,
    latestShareCode: null,
    lastCheckAt: null,
    checking: false,
    connectPending: false,
    lastError: null,
    download: null,
    matches: [],
    ...over,
  };
}

export function emptyMetrics(): AimMetrics {
  return {
    placement: { deg: null, n: 0 },
    ttd: { ms: null, n: 0 },
    accuracy: { pct: null, hits: 0, shots: 0 },
    sprayAccuracy: { pct: null, hits: 0, shots: 0 },
    headAccuracy: { pct: null, head: 0, hits: 0 },
    counterStrafe: { pct: null, medianSpeed: null, n: 0 },
  };
}

/** The TS-207 values; `over` replaces whole metric blocks. */
export function aimMetrics(over: Partial<AimMetrics> = {}): AimMetrics {
  return {
    placement: { deg: 8.1, n: 24 },
    ttd: { ms: 560, n: 21 },
    accuracy: { pct: 31, hits: 70, shots: 226 },
    sprayAccuracy: { pct: 24, hits: 30, shots: 125 },
    headAccuracy: { pct: 18, head: 13, hits: 71 },
    counterStrafe: { pct: 78, medianSpeed: 21, n: 180 },
    ...over,
  };
}

/** The rest of the lobby: slower and less accurate than `aimMetrics`, but with a better placement. */
export function lobbyMetrics(): AimMetrics {
  return aimMetrics({
    placement: { deg: 7.4, n: 210 },
    ttd: { ms: 610, n: 190 },
    accuracy: { pct: 27, hits: 540, shots: 2000 },
  });
}

/** A demo on a map without map data: the five sight-based stats are null, headshot accuracy stays. */
export function noMapMetrics(): AimMetrics {
  return { ...emptyMetrics(), headAccuracy: { pct: 18, head: 13, hits: 71 } };
}

/** The pistol row: no spray or counter-strafe values (rifle-only stats). */
function pistolMetrics(): AimMetrics {
  return aimMetrics({
    sprayAccuracy: { pct: null, hits: 0, shots: 0 },
    counterStrafe: { pct: null, medianSpeed: null, n: 0 },
  });
}

export function aim(steamId: string, over: Partial<AimResponse> = {}): AimResponse {
  return {
    steamId,
    status: 'ready',
    mapData: true,
    viewed: {
      overall: aimMetrics(),
      byClass: { rifle: aimMetrics(), pistol: pistolMetrics() },
    },
    players: players.map((p) => ({
      steamId: p.steamId,
      name: p.name,
      team: p.team,
      aim: aimMetrics(),
    })),
    match: aimMetrics({ placement: { deg: 7.9, n: 60 } }),
    ...over,
  };
}

/** A demo on a map without map data. */
export function aimNoMapData(steamId: string): AimResponse {
  return aim(steamId, {
    mapData: false,
    viewed: { overall: noMapMetrics(), byClass: { rifle: noMapMetrics(), pistol: noMapMetrics() } },
    players: players.map((p) => ({
      steamId: p.steamId,
      name: p.name,
      team: p.team,
      aim: noMapMetrics(),
    })),
    match: noMapMetrics(),
  });
}

export function insights(matches: number): InsightsResponse {
  const demos = Array.from({ length: matches }, (_, i) => ({
    id: `demo${i}`,
    map: 'de_mirage',
    playedAt: '2026-12-01T10:00:00.000Z',
    score: { mine: 13, theirs: 7 },
    ...tally(),
    lobby: lobby(),
    adr: 80,
    summary: summary(13),
    aim: emptyMetrics(),
    mapData: true,
    clutches: [],
    places: [{ place: 'Palace', side: 'T' as const, kills: 10, deaths: 13 }],
    rounds: [],
  }));
  return {
    rules,
    steamId: ME,
    demos,
    summary: summary(13 * matches),
    aim: null,
    aimByMap: {},
    reanalysing: [],
    noMapData: [],
  };
}

export function insightsWithAim(): InsightsResponse {
  const base = insights(2);
  base.demos[0].map = 'de_mirage';
  base.demos[0].playedAt = '2026-12-01T10:00:00.000Z';
  base.demos[1].map = 'de_inferno';
  base.demos[1].playedAt = '2026-12-02T10:00:00.000Z';
  base.demos.forEach((d) => (d.aim = aimMetrics()));
  return {
    ...base,
    aim: {
      overall: aimMetrics(),
      byClass: { rifle: aimMetrics(), pistol: pistolMetrics() },
      lobby: lobbyMetrics(),
    },
    aimByMap: {},
    reanalysing: [{ id: 'q', map: 'de_nuke' }],
    noMapData: [],
  };
}

/** Two demos, the second on de_nuke without map data. The pooled values come from the first only. */
export function insightsSomeNoMapData(): InsightsResponse {
  const base = insightsWithAim();
  base.demos[1].map = 'de_nuke';
  base.demos[1].aim = noMapMetrics();
  base.demos[1].mapData = false;
  return { ...base, reanalysing: [], noMapData: [{ id: base.demos[1].id, map: 'de_nuke' }] };
}

/** Every demo is on a map without map data: the five sight values are null, headshot accuracy shows. */
export function insightsAllNoMapData(): InsightsResponse {
  const base = insights(2);
  base.demos[0].map = 'de_nuke';
  base.demos[1].map = 'de_overpass';
  base.demos.forEach((d) => {
    d.aim = noMapMetrics();
    d.mapData = false;
  });
  return {
    ...base,
    aim: { overall: noMapMetrics(), byClass: { rifle: noMapMetrics() }, lobby: noMapMetrics() },
    noMapData: base.demos.map((d) => ({ id: d.id, map: d.map })),
  };
}

/**
 * 14 matches on three maps, 10 deaths each, one a day (oldest first in the list).
 * Mirage 8 matches (Palace 6 deaths each), Inferno 4 (Banana 6), Nuke 2 (Outside 5).
 * Rounds per match: Mirage 6 (3 won), Inferno 2 (1 won), Nuke 2 (1 won).
 * Won: Mirage 6 of 8, Inferno 1 of 4, Nuke 1 of 2 (the other one drawn).
 * Untraded is the top tag: 5 per match in the first 7 matches, 3 in the rest.
 */
export function richInsights(): InsightsResponse {
  const maps = [
    'de_mirage',
    'de_inferno',
    'de_mirage',
    'de_nuke',
    'de_mirage',
    'de_inferno',
    'de_mirage',
  ];
  const at = (place: string, side: Side, kills: number, deaths: number): PlaceStats => ({
    place,
    side,
    kills,
    deaths,
  });
  const places: Record<string, PlaceStats[]> = {
    de_mirage: [
      at('Palace', 'T', 2, 6),
      at('Palace', 'CT', 1, 0),
      at('Connector', 'CT', 1, 3),
      at('A Ramp', 'CT', 0, 1),
      at('', 'T', 1, 0),
    ],
    de_inferno: [at('Banana', 'T', 3, 6), at('Mid', 'CT', 2, 4)],
    de_nuke: [
      at('Outside', 'T', 1, 5),
      at('Ramp', 'CT', 2, 2),
      at('Ramp', 'T', 0, 1),
      at('Lobby', 'CT', 0, 2),
    ],
  };
  const round = (
    side: Side,
    won: boolean,
    buy: RoundResult['buy'],
    plant: RoundResult['plant'] = null,
  ): RoundResult => ({ side, won, buy, plant });
  const rounds: Record<string, RoundResult[]> = {
    de_mirage: [
      round('T', true, 'pistol', 'A'),
      round('T', false, 'eco'),
      round('T', false, 'full', 'B'),
      round('CT', false, 'pistol', 'A'),
      round('CT', true, 'full'),
      round('CT', true, 'full', 'B'),
    ],
    de_inferno: [round('T', true, 'full', 'A'), round('CT', false, 'force')],
    de_nuke: [round('CT', true, 'full'), round('T', false, 'eco')],
  };
  const scores = {
    W: { mine: 13, theirs: 7 },
    L: { mine: 9, theirs: 13 },
    D: { mine: 12, theirs: 12 },
  };
  const results = [...'WLWDWLLWLWWWWL'] as (keyof typeof scores)[];
  const demos = Array.from({ length: 14 }, (_, i) => {
    const map = maps[i % maps.length];
    const s = summary(10);
    s.tagCounts.untraded = i < 7 ? 5 : 3;
    s.tagCounts.isolated = 2;
    s.tagCounts.unused_util = 1;
    s.byPlace = [...new Set(places[map].map((p) => p.place))]
      .map((place) => ({
        place,
        deaths: places[map].reduce((n, p) => n + (p.place === place ? p.deaths : 0), 0),
      }))
      .filter((p) => p.deaths > 0);
    s.bySide = { T: 6, CT: 4 };
    s.byTime = [
      { bucket: '0-20s', deaths: 2 },
      { bucket: '20-45s', deaths: 5 },
      { bucket: '45-75s', deaths: 2 },
      { bucket: '75s+', deaths: 1 },
    ];
    return {
      id: `demo${i}`,
      map,
      playedAt: `2026-12-${String(i + 1).padStart(2, '0')}T10:00:00.000Z`,
      score: scores[results[i]],
      ...tally({ kills: 8 + (i % 5), deaths: 10, damage: (70 + i) * 20 }),
      lobby: lobby(),
      adr: 70 + i,
      summary: s,
      aim: aimMetrics(),
      mapData: true,
      clutches: [],
      places: places[map],
      rounds: rounds[map],
    };
  });
  const total = emptySummary();
  for (const d of demos) {
    total.totalDeaths += d.summary.totalDeaths;
    for (const t of Object.keys(total.tagCounts) as DeathTag[])
      total.tagCounts[t] += d.summary.tagCounts[t];
    total.bySide.T += d.summary.bySide.T;
    total.bySide.CT += d.summary.bySide.CT;
    d.summary.byTime.forEach((b, i) => (total.byTime[i].deaths += b.deaths));
    for (const p of d.summary.byPlace) {
      const hit = total.byPlace.find((x) => x.place === p.place);
      if (hit) hit.deaths += p.deaths;
      else total.byPlace.push({ ...p });
    }
  }
  total.byPlace.sort((a, b) => b.deaths - a.deaths);
  return {
    rules,
    steamId: ME,
    demos,
    summary: total,
    aim: { overall: aimMetrics(), byClass: { rifle: aimMetrics() }, lobby: lobbyMetrics() },
    aimByMap: {
      de_mirage: { overall: aimMetrics(), byClass: {}, lobby: lobbyMetrics() },
      de_inferno: {
        overall: aimMetrics({ accuracy: { pct: 40, hits: 20, shots: 50 } }),
        byClass: {},
        lobby: lobbyMetrics(),
      },
      de_nuke: null,
    },
    reanalysing: [],
    noMapData: [],
  };
}

function emptySummary(): DeathSummary {
  const s = summary(0);
  s.byTime = ['0-20s', '20-45s', '45-75s', '75s+'].map((bucket) => ({ bucket, deaths: 0 }));
  return s;
}
