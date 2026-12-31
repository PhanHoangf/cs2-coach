// Shared data model. The frontend keeps a copy in frontend/src/app/core/types.ts.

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
  /** Health the hit took. */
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

/** Where and when a grenade went off. Fire counts from the moment it starts to burn. */
export interface Detonation extends Pos {
  tick: number;
  round: number;
  thrower: string;
  type: UtilityType;
}

/**
 * How one player moved in a round while alive, sampled every `POSITION_STEP_SEC`. The arrays are
 * equally long: element i is sample `start + i`, counted from freeze end (sample 0).
 */
export interface Track {
  round: number;
  player: string;
  start: number;
  x: number[];
  y: number[];
  z: number[];
  yaw: number[]; // degrees, 0 = +x, counterclockwise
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
  aimOff: number | null; // degrees from the crosshair to the closest enemy in sight; null = none in sight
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
  | 'eco_loss'
  | 'never_seen';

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
  headshotKills: number;
  damage: number;
  adr: number;
  hsPct: number;
  openingKills: number;
  openingDeaths: number;
  tradedDeathPct: number; // % of deaths that got traded
  utilityThrown: number;
  utility: UtilityStats;
  trades: TradeStats;
  clutches: Clutch[];
  places: PlaceStats[];
  rounds: RoundResult[];
  landings: UtilityLanding[];
}

/** Sums over some players in some matches, so they can be added up. Divide only at the end. */
export interface PlayerTally {
  /** Counted once per player: 1 for one player's match, 9 for the rest of a full lobby. */
  matches: number;
  /** Counted once per player. */
  roundsPlayed: number;
  kills: number;
  deaths: number;
  headshotKills: number;
  /** At most 100 per victim per round. */
  damage: number;
  openingKills: number;
  openingDeaths: number;
  utility: UtilityStats;
  trades: TradeStats;
}

/** What one player's grenades did (`analysis/utility.ts`). Every field is a sum, so matches can be added up. */
export interface UtilityStats {
  flashesThrown: number;
  enemiesFlashed: number;
  enemyBlindSec: number;
  teammatesFlashed: number;
  teammateBlindSec: number;
  /** Flashbangs with a blinded enemy that the thrower's team killed before the blind wore off. */
  killFlashes: number;
  heDamage: number;
  fireDamage: number;
  /** HE and fire damage to teammates. */
  teamDamage: number;
}

/** Where one of the player's grenades went off (`analysis/utility.ts`). */
export interface UtilityLanding extends Pos {
  type: UtilityType;
  side: Side;
}

/** Where the player was at one sampled second of a round they were alive in. */
export interface PlayerPosition extends Pos {
  side: Side;
}

export interface PositionsResponse {
  steamId: string;
  /** One per second, from freeze end until the player died or the round ended. */
  positions: PlayerPosition[];
}

/** What moves in one round. The match overview has the rest: the players, sides, kills and the map. */
export interface ReplayResponse {
  round: number;
  /** Seconds between two samples of a track. */
  stepSec: number;
  tracks: Omit<Track, 'round'>[];
  detonations: Detonation[];
}

/** How one player answered their teammates' deaths (`analysis/trades.ts`). Every field is a sum, so matches can be added up. */
export interface TradeStats {
  /** Teammates killed by an enemy while the player was alive. */
  chances: number;
  /** Chances the player traded themselves. */
  traded: number;
  tradedByMates: number;
  /** Chances with the player near the victim (`isolatedDist`). */
  closeChances: number;
  /** Close chances the player traded themselves. */
  closeTraded: number;
  /** Close chances nobody traded. */
  closeUntraded: number;
}

/** A round in which the player was the last one alive on their team against `versus` enemies (`analysis/clutches.ts`). */
export interface Clutch {
  round: number;
  side: Side;
  versus: number;
  /** Enemies the player killed from then until the round ended. */
  kills: number;
  won: boolean;
}

/** One player's kills and deaths at a place on one side (`analysis/callouts.ts`). `place` is empty when the demo names none. */
export interface PlaceStats {
  place: string;
  side: Side;
  kills: number;
  deaths: number;
}

/** One round from the player's side (`analysis/rounds.ts`). */
export interface RoundResult {
  side: Side;
  won: boolean;
  /** The team's average buy. `pistol` is the first round of a half, unless the team starts it with more money. */
  buy: 'pistol' | 'eco' | 'force' | 'full';
  /** The site the bomb was planted on, or null without a plant. */
  plant: 'A' | 'B' | 'unknown' | null;
}

export interface DeathSummary {
  totalDeaths: number;
  tagCounts: Record<DeathTag, number>;
  byPlace: { place: string; deaths: number }[];
  bySide: Record<Side, number>;
  byTime: { bucket: string; deaths: number }[];
}

/** Thresholds and buy sizes, owned by the backend (`analysis/game-rules.ts`). */
export interface GameRules {
  tradeWindowSec: number;
  isolatedDist: number;
  crossfireWindowSec: number;
  flashWindowSec: number;
  blindMinSec: number;
  earlySec: number;
  lateRemainingSec: number;
  roundLengthSec: number;
  movingSpeed: number;
  stillSpeed: number;
  unusedUtilMin: number;
  ecoRatio: number;
  ecoMinValue: number;
  forceBuyMin: number;
  fullBuyMin: number;
  coachTeamFullBuyMin: number;
  /** A share of fewer than this many things is not shown. */
  minSamples: number;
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
  rules: GameRules;
  meta: DemoMeta;
  map: string;
  /** Ticks per second. */
  tickRate: number;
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
  rules: GameRules;
  steamId: string;
  deaths: AnalyzedDeath[];
  summary: DeathSummary;
}

/** One match of the player. It is also their tally of that match. */
export interface DemoInsight extends PlayerTally {
  id: string;
  map: string;
  playedAt: string;
  /** The final score from the player's team, or null without a round. */
  score: { mine: number; theirs: number } | null;
  summary: DeathSummary;
  aim: AimMetrics;
  mapData: boolean;
  clutches: Clutch[];
  places: PlaceStats[];
  rounds: RoundResult[];
  /** The other players of the match added up, teammates and enemies. */
  lobby: PlayerTally;
}

export interface PooledAim extends AimBreakdown {
  /** The other players of the same matches. */
  lobby: AimMetrics;
}

/** A death tag the player wants to see less often. Progress is worked out from Insights, not stored. */
export interface PracticeGoal {
  tag: DeathTag;
  /** The goal is met when the share of deaths with the tag, in percent, is at most this. */
  targetPct: number;
  startedAt: string;
}

export interface GoalResponse {
  goal: PracticeGoal | null;
}

export interface InsightsResponse {
  rules: GameRules;
  steamId: string;
  demos: DemoInsight[];
  summary: DeathSummary;
  aim: PooledAim | null; // pooled raw samples over the listed demos
  aimByMap: Record<string, PooledAim | null>; // the same over the demos of each map
  reanalysing: { id: string; map: string | null }[];
  noMapData: { id: string; map: string | null }[];
}

export interface CoachView {
  steamId?: string;
  report: string | null;
  chat: { role: 'user' | 'assistant'; text: string }[];
}

// ---- API shapes (Steam / Valve) ----

export type ValveMatchStatus =
  'pending' | 'available' | 'queued' | 'downloading' | 'added' | 'expired' | 'skipped' | 'failed';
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
