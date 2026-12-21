// Shared data model. The frontend keeps a copy in frontend/src/app/types.ts.

export type Side = 'T' | 'CT';

export interface PlayerInfo {
  steamId: string;
  name: string;
  /** 'A' = team that started on CT, 'B' = team that started on T. */
  team: 'A' | 'B';
}

export interface PlayerRoundState {
  steamId: string;
  side: Side;
  equipValue: number;
  balance: number;
}

export interface Round {
  number: number; // 1-based
  startTick: number; // freeze end (action starts)
  endTick: number;
  winnerSide: Side | null;
  winnerTeam: 'A' | 'B' | null;
  reason: string;
  bombPlantTick: number | null;
  bombSite: string | null;
  players: PlayerRoundState[]; // state at freeze end
  scoreA: number; // score after this round
  scoreB: number;
}

export interface Pos {
  x: number;
  y: number;
  z: number;
}

export interface PlayerSnapshot extends Pos {
  steamId: string;
  name: string;
  side: Side;
  alive: boolean;
  health: number;
  yaw: number;
  place: string;
  weapon: string;
}

export interface Kill {
  tick: number;
  round: number;
  attacker: string | null; // steamId (null = world / bomb / fall)
  victim: string;
  assister: string | null;
  weapon: string;
  headshot: boolean;
  wallbang: boolean;
  throughSmoke: boolean;
  attackerBlind: boolean;
  noscope: boolean;
  distance: number;
  victimSide: Side;
  attackerSide: Side | null;
  victimPlace: string;
  /** State of the victim a couple of ticks before death. */
  victimSpeed: number;
  victimFlashDuration: number;
  victimEquipValue: number;
  victimGrenades: string[];
  attackerSpeed: number | null;
  attackerEquipValue: number | null;
  attackerHealth: number | null;
  /** Everyone's position at the moment of death. */
  snapshot: PlayerSnapshot[];
}

export interface Hurt {
  tick: number;
  round: number;
  attacker: string | null;
  victim: string;
  damage: number;
  weapon: string;
}

export interface Blind {
  tick: number;
  round: number;
  attacker: string | null;
  victim: string;
  duration: number;
}

export type UtilityType = 'smoke' | 'flash' | 'he' | 'molotov' | 'decoy';

export interface UtilityEvent {
  tick: number;
  round: number;
  thrower: string;
  type: UtilityType;
  x: number;
  y: number;
}

export interface MatchData {
  version: number;
  demoId: string;
  map: string;
  tickRate: number;
  players: PlayerInfo[];
  rounds: Round[];
  kills: Kill[];
  hurts: Hurt[];
  blinds: Blind[];
  utility: UtilityEvent[];
  /** Quantized walkable area [x, y] pairs, used to draw a rough map outline. */
  walkable: [number, number][];
  bounds: { minX: number; maxX: number; minY: number; maxY: number };
}

// ---- Analysis output ----

export type DeathTag =
  | 'untraded'
  | 'isolated'
  | 'crossfire'
  | 'flashed'
  | 'team_flashed'
  | 'opening'
  | 'early'
  | 'late'
  | 'moving'
  | 'unused_util'
  | 'eco_loss';

export interface AnalyzedDeath {
  round: number;
  tick: number;
  side: Side;
  timeIntoRound: number; // seconds since freeze end
  place: string;
  killerName: string;
  killerWeapon: string;
  myWeapon: string;
  tags: DeathTag[];
  flags: string[]; // headshot, wallbang, through_smoke, killer_blind
  teammatesAlive: number; // excluding me, at death
  enemiesAlive: number;
  nearestTeammateDist: number | null;
  attackersLast3s: string[];
  tradedBy: string | null;
  snapshot: PlayerSnapshot[];
  victimSteamId: string;
}

export interface PlayerStats {
  steamId: string;
  name: string;
  team: 'A' | 'B';
  kills: number;
  deaths: number;
  assists: number;
  adr: number;
  hsPct: number;
  openingKills: number;
  openingDeaths: number;
  tradedDeathPct: number; // % of deaths that got traded
  utilityThrown: number;
}

export interface DeathSummary {
  totalDeaths: number;
  tagCounts: Record<DeathTag, number>;
  byPlace: { place: string; deaths: number }[];
  bySide: Record<Side, number>;
  byTime: { bucket: string; deaths: number }[];
}

// ---- Replay (copy of backend/src/replay/replay.types.ts) ----
export interface ReplayPlayer {
  steamId: string;
  name: string;
  side: Side;
  team: 'A' | 'B' | null;
  /** One entry per frame. x/y are null when the player is not in the demo at that frame. */
  x: (number | null)[];
  y: (number | null)[];
  yaw: number[];
  /** 0 = dead. */
  hp: number[];
  armor: number[];
  money: number[];
  /** Index into ReplayRound.weapons, -1 = none / dead. */
  weapon: number[];
}

export interface ReplayKill {
  tick: number;
  attacker: string | null;
  victim: string;
  assister: string | null;
  weapon: string;
  headshot: boolean;
  wallbang: boolean;
  throughSmoke: boolean;
  noscope: boolean;
  attackerBlind: boolean;
}

export interface ReplayGrenade {
  type: UtilityType;
  /** Player index, -1 = unknown. */
  thrower: number;
  /** Flat [tick, x, y, tick, x, y, ...] while the grenade is in flight. */
  path: number[];
}

export interface ReplayEffect {
  type: UtilityType;
  start: number;
  end: number;
  x: number;
  y: number;
  thrower: number;
}

export interface ReplayBombEvent {
  tick: number;
  kind: 'carried' | 'dropped' | 'planted' | 'defusing' | 'defused' | 'exploded';
  /** Player index, -1 = nobody. */
  player: number;
  x?: number;
  y?: number;
  kit?: boolean;
}

export interface ReplayRound {
  version: number;
  round: number;
  tickRate: number;
  /** Ticks between frames: frame i is at firstTick + i * step. */
  step: number;
  firstTick: number;
  lastTick: number;
  freezeEndTick: number;
  endTick: number;
  winnerSide: Side | null;
  reason: string;
  scoreA: number;
  scoreB: number;
  weapons: string[];
  players: ReplayPlayer[];
  kills: ReplayKill[];
  /** [tick, playerIndex] for every bullet weapon shot. */
  shots: [number, number][];
  /** [tick, playerIndex, damage]. */
  hurts: [number, number, number][];
  /** [tick, playerIndex, durationTicks]. */
  blinds: [number, number, number][];
  grenades: ReplayGrenade[];
  effects: ReplayEffect[];
  bomb: ReplayBombEvent[];
}

// ---- API shapes (frontend only) ----

export interface DemoMeta {
  id: string;
  fileName: string;
  size: number;
  uploadedAt: string;
  status: 'queued' | 'parsing' | 'ready' | 'error';
  error?: string;
  parseMs?: number;
  map?: string;
  rounds?: number;
  scoreA?: number;
  scoreB?: number;
  teamA?: string[];
  teamB?: string[];
}

export interface MatchOverview {
  meta: DemoMeta;
  map: string;
  players: PlayerInfo[];
  rounds: Round[];
  stats: PlayerStats[];
  kills: Omit<Kill, 'snapshot'>[];
  walkable: [number, number][];
  bounds: { minX: number; maxX: number; minY: number; maxY: number };
}

export interface DeathsResponse {
  steamId: string;
  deaths: AnalyzedDeath[];
  summary: DeathSummary;
}

export interface InsightsResponse {
  steamId: string;
  demos: { id: string; map: string; deaths: number; kills: number; adr: number; summary: DeathSummary }[];
  summary: DeathSummary;
}

export interface Settings {
  steamId: string | null;
  name: string | null;
}

export interface CoachView {
  steamId?: string;
  report: string | null;
  chat: { role: 'user' | 'assistant'; text: string }[];
}

export const TAG_LABELS: Record<DeathTag, string> = {
  untraded: 'Untraded',
  isolated: 'Isolated',
  crossfire: 'Crossfired',
  flashed: 'Flashed (enemy)',
  team_flashed: 'Team-flashed',
  opening: 'Opening death',
  early: 'Early death',
  late: 'Late (CT, no plant)',
  moving: 'Moving',
  unused_util: 'Unused utility',
  eco_loss: 'Lost to cheaper buy',
};

export const TAG_HELP: Record<DeathTag, string> = {
  untraded: 'No teammate killed your killer within 5 seconds',
  isolated: 'Nearest living teammate was more than 900 units away',
  crossfire: 'Damaged by 2 or more enemies in the last 3 seconds',
  flashed: 'An enemy flash blinded you in the 2 seconds before you died',
  team_flashed: 'A teammate (or your own flash) blinded you in the 2 seconds before you died',
  opening: 'First death of the round',
  early: 'Died in the first 20 seconds of the round',
  late: 'CT death in the last 15 seconds with no bomb planted',
  moving: 'You were running (>110 u/s) while your killer stood still',
  unused_util: 'Died holding 2+ grenades without throwing any that round',
  eco_loss: 'Your loadout was worth more than twice your killer\'s',
};
