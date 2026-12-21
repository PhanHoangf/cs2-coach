// Replay data model. The frontend keeps a copy in frontend/src/app/types.ts.
import { Side, UtilityType } from '../types';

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
