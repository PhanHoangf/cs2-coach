import { MATCH_DATA_VERSION } from '../../src/parser/constants';
import { Blind, Hurt, Kill, MatchData, PlayerSnapshot, Shot, Side, Sighting } from '../../src/types';

export const ME = 'me', MATE = 'mate', E1 = 'e1', E2 = 'e2';
export const START = 1000;
export const sec = (s: number) => START + s * 64;

export function snap(id: string, side: Side, x: number, y: number, extra: Partial<PlayerSnapshot> = {}): PlayerSnapshot {
  return { steamId: id, name: id, side, alive: true, health: 100, x, y, z: 0, yaw: 0, place: 'Mid', weapon: 'ak47', ...extra };
}

export function kill(p: Partial<Kill> & Pick<Kill, 'tick' | 'victim' | 'attacker'>): Kill {
  return {
    round: 1, assister: null, weapon: 'ak47', headshot: false, wallbang: false, throughSmoke: false, attackerBlind: false, noscope: false,
    distance: 500, victimSide: 'T', attackerSide: 'CT', victimPlace: 'Mid', victimSpeed: 0, victimFlashDuration: 0, victimEquipValue: 4000,
    victimGrenades: [], attackerSpeed: 0, attackerEquipValue: 4000, attackerHealth: 100,
    snapshot: [snap(ME, 'T', 0, 0), snap(MATE, 'T', 300, 0), snap(E1, 'CT', 1000, 0), snap(E2, 'CT', 1000, 500)],
    ...p,
  };
}

export function match(kills: Kill[], extra: Partial<MatchData> = {}): MatchData {
  return {
    version: 1, rankType: null, demoId: 'x', map: 'de_test', tickRate: 64, geometryId: null,
    players: [ME, MATE].map((s) => ({ steamId: s, name: s, team: 'B' as const })).concat([E1, E2].map((s) => ({ steamId: s, name: s, team: 'A' as const }))),
    rounds: [{ number: 1, startTick: START, endTick: sec(100), winnerSide: 'CT', winnerTeam: 'A', reason: 't_eliminated', bombPlantTick: null, bombSite: null, players: [], scoreA: 1, scoreB: 0 }],
    kills, hurts: [], blinds: [], sightings: [], shots: [], utility: [], detonations: [], walkable: [], bounds: { minX: 0, maxX: 1, minY: 0, maxY: 1 },
    ...extra,
  };
}

export function hurt(p: Partial<Hurt> & Pick<Hurt, 'tick' | 'attacker' | 'victim'>): Hurt {
  return { round: 1, damage: 27, weapon: 'ak47', hitgroup: 'chest', ...p };
}

export function blind(p: Partial<Blind> & Pick<Blind, 'tick' | 'attacker' | 'victim'>): Blind {
  return { round: 1, duration: 2, ...p };
}

export function shot(p: Partial<Shot> & Pick<Shot, 'tick' | 'shooter'>): Shot {
  return { round: 1, weapon: 'ak47', speed: 0, pitch: 0, yaw: 0, ducked: false, aimOff: null, ...p };
}

export function sighting(p: Partial<Sighting> & Pick<Sighting, 'start' | 'player' | 'enemy'>): Sighting {
  return { round: 1, end: p.start, pitch: 0, yaw: 0, weapon: 'ak47', ...p };
}

/** Like `match([])` but with `roundCount` rounds that list ME and MATE as T and E1 and E2 as CT, which aim analysis needs. */
export function aimMatch(extra: Partial<MatchData> = {}, roundCount = 1): MatchData {
  const base = match([]);
  const rounds = Array.from({ length: roundCount }, (_, i) => ({
    ...base.rounds[0],
    number: i + 1,
    startTick: START + i * 100000,
    endTick: START + i * 100000 + 64 * 100,
    players: [
      { steamId: ME, side: 'T' as Side, equipValue: 4000, balance: 0 },
      { steamId: MATE, side: 'T' as Side, equipValue: 4000, balance: 0 },
      { steamId: E1, side: 'CT' as Side, equipValue: 4000, balance: 0 },
      { steamId: E2, side: 'CT' as Side, equipValue: 4000, balance: 0 },
    ],
  }));
  return { ...base, version: MATCH_DATA_VERSION, geometryId: 'g-test', rounds, ...extra };
}
