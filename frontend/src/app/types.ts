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

export type HitGroup =
  | 'head'
  | 'neck'
  | 'chest'
  | 'stomach'
  | 'left_arm'
  | 'right_arm'
  | 'left_leg'
  | 'right_leg'
  | 'generic';

export interface Hurt {
  tick: number;
  round: number;
  attacker: string | null;
  victim: string;
  damage: number;
  weapon: string;
  hitgroup: HitGroup;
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

/** A line-of-sight span: `enemy` is visible to `player` (map geometry and smoke), `start` = first sight (FS), gaps shorter than the merge window joined. */
export interface Sighting {
  round: number;
  player: string; // P (viewer)
  enemy: string; // E
  start: number; // first visible sampled tick (on the VIS_STEP grid)
  end: number; // last visible sampled tick of the span
  pitch: number; // P's view at `start`, 0.1°
  yaw: number;
  weapon: string; // P's active weapon at `start`, cleaned
}

/** One firearm weapon_fire. */
export interface Shot {
  tick: number;
  round: number;
  shooter: string;
  weapon: string; // cleaned fire name
  speed: number; // horizontal u/s at the shot, rounded
  pitch: number; // shooter's view at the shot, 0.1°
  yaw: number;
  ducked: boolean; // shooter was crouching (duck_amount >= DUCK_THRESHOLD)
}

export type WeaponClass = 'rifle' | 'sniper' | 'pistol' | 'smg' | 'other'; // 'sniper' = AWP/Scout

export interface AimMetrics {
  placement: { deg: number | null; n: number }; // crosshair placement, approximate (D-12)
  ttd: { ms: number | null; n: number }; // time to damage (D-12)
  accuracy: { pct: number | null; hits: number; shots: number };
  sprayAccuracy: { pct: number | null; hits: number; shots: number };
  headAccuracy: { pct: number | null; head: number; hits: number };
  counterStrafe: { pct: number | null; medianSpeed: number | null; n: number }; // n = counted shots
}

export interface AimBreakdown {
  overall: AimMetrics;
  /** Only classes with at least one sample in any metric (spec: empty classes hidden). */
  byClass: Partial<Record<WeaponClass, AimMetrics>>;
}

export interface AimResponse {
  steamId: string;
  status: 'ready' | 'reanalysing';
  mapData: boolean; // false when the demo's map has no geometry (D-12)
  viewed: AimBreakdown | null; // null when the player is not in the match
  players: { steamId: string; name: string; team: 'A' | 'B'; aim: AimMetrics }[];
  match: AimMetrics | null; // pooled raw samples of all players (A-7)
}

export interface MatchData {
  version: number;
  demoId: string;
  map: string;
  /** Raw CS2 rank type shared by the players (11 Premier, 12 Competitive, 7 Wingman), or null if missing or mixed. Not used by the analysis, the digest or the match endpoints. */
  rankType: number | null;
  tickRate: number;
  /** Id of the map geometry used for the line-of-sight spans, or null when none was available. */
  geometryId: string | null;
  players: PlayerInfo[];
  rounds: Round[];
  kills: Kill[];
  hurts: Hurt[];
  blinds: Blind[];
  sightings: Sighting[];
  shots: Shot[];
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
  source?: 'upload' | 'valve';
  shareCode?: string;
  playedAt?: string;
  rankType?: number; // raw CS2 rank type from MatchData (ADR-7)
}

/** How to place world coordinates on a map's radar image (1024 px): `x`, `y` is the world position of its top-left corner. */
export interface RadarView {
  x: number;
  y: number;
  /** World units per image pixel. */
  scale: number;
  /** Below this height the lower-level image applies (maps with two levels). */
  lowerBelow?: number;
  hasLower: boolean;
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
  /** Top-down wall segments `[x1, y1, x2, y2, ...]` from the map mesh, or null when the map has no mesh data. */
  walls?: number[] | null;
  /** Radar image placement, or null when the images are not installed (run npm run maps:setup). */
  radar?: RadarView | null;
}

export interface DeathsResponse {
  steamId: string;
  deaths: AnalyzedDeath[];
  summary: DeathSummary;
}

export interface InsightsResponse {
  steamId: string;
  demos: {
    id: string;
    map: string;
    playedAt: string;
    deaths: number;
    kills: number;
    adr: number;
    summary: DeathSummary;
    aim: AimMetrics;
    mapData: boolean;
  }[];
  summary: DeathSummary;
  aim: AimBreakdown | null; // pooled raw samples over the listed demos
  reanalysing: { id: string; map: string | null }[];
  noMapData: { id: string; map: string | null }[];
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

/** The same explanations for a match viewed as another player. Frontend only. */
export const TAG_HELP_NEUTRAL: Record<DeathTag, string> = {
  ...TAG_HELP,
  untraded: 'No teammate killed the killer within 5 seconds',
  flashed: 'An enemy flash blinded the player in the 2 seconds before the death',
  team_flashed: 'A teammate (or the player\'s own flash) blinded the player in the 2 seconds before the death',
  moving: 'The player was running (>110 u/s) while the killer stood still',
  eco_loss: 'The player\'s loadout was worth more than twice the killer\'s',
};

// ---- API shapes (Steam / Valve) ----

export type ValveMatchStatus = 'pending' | 'available' | 'queued' | 'downloading' | 'added' | 'expired' | 'skipped' | 'failed';
export type ValveMode = 'premier' | 'competitive' | 'wingman' | 'other';

export interface AuthStatus {
  signedIn: boolean;
  steamId: string | null;
  name: string | null;
}

export interface ValveMatchView {
  shareCode: string;
  matchId: string;
  status: ValveMatchStatus;
  playedAt?: string;
  mode: ValveMode | null;
  map?: string; // joined from DemoMeta once added
  demoId?: string;
  error?: string;
  parsing?: boolean; // true while the linked demo is queued or parsing
}

export interface ValveStatus {
  setup: { apiKey: boolean; matchHistory: boolean; account: boolean };
  authCodeMasked: string | null; // e.g. "ABCD-*****-**YZ"
  latestShareCode: string | null;
  lastCheckAt: string | null;
  checking: boolean;
  connectPending: boolean;
  lastError: string | null;
  download: { shareCode: string; pct: number | null } | null; // pct null if no content-length
  matches: ValveMatchView[]; // newest first: playedAt ?? foundAt
}

export interface ConnectStatus {
  flowId: string;
  state: 'waiting' | 'scanned' | 'approved' | 'rejected' | 'expired' | 'cancelled' | 'failed';
  qrUrl?: string; // only while waiting/scanned
  expiresAt?: string;
  error?: string;
}
