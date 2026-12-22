import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDeaths } from '../src/analysis/death-analyzer';
import { playerStats, summarizeDeaths } from '../src/analysis/aggregate';
import { Kill, MatchData, PlayerSnapshot, Side } from '../src/types';

const ME = 'me', MATE = 'mate', E1 = 'e1', E2 = 'e2';
const START = 1000;
const sec = (s: number) => START + s * 64;

function snap(id: string, side: Side, x: number, y: number, extra: Partial<PlayerSnapshot> = {}): PlayerSnapshot {
  return { steamId: id, name: id, side, alive: true, health: 100, x, y, z: 0, yaw: 0, place: 'Mid', weapon: 'ak47', ...extra };
}

function kill(p: Partial<Kill> & Pick<Kill, 'tick' | 'victim' | 'attacker'>): Kill {
  return {
    round: 1, assister: null, weapon: 'ak47', headshot: false, wallbang: false, throughSmoke: false, attackerBlind: false, noscope: false,
    distance: 500, victimSide: 'T', attackerSide: 'CT', victimPlace: 'Mid', victimSpeed: 0, victimFlashDuration: 0, victimEquipValue: 4000,
    victimGrenades: [], attackerSpeed: 0, attackerEquipValue: 4000, attackerHealth: 100,
    snapshot: [snap(ME, 'T', 0, 0), snap(MATE, 'T', 300, 0), snap(E1, 'CT', 1000, 0), snap(E2, 'CT', 1000, 500)],
    ...p,
  };
}

function match(kills: Kill[], extra: Partial<MatchData> = {}): MatchData {
  return {
    version: 1, rankType: null, demoId: 'x', map: 'de_test', tickRate: 64,
    players: [ME, MATE].map((s) => ({ steamId: s, name: s, team: 'B' as const })).concat([E1, E2].map((s) => ({ steamId: s, name: s, team: 'A' as const }))),
    rounds: [{ number: 1, startTick: START, endTick: sec(100), winnerSide: 'CT', winnerTeam: 'A', reason: 't_eliminated', bombPlantTick: null, bombSite: null, players: [], scoreA: 1, scoreB: 0 }],
    kills, hurts: [], blinds: [], utility: [], walkable: [], bounds: { minX: 0, maxX: 1, minY: 0, maxY: 1 },
    ...extra,
  };
}

test('death traded within 5s is not untraded', () => {
  const m = match([kill({ tick: sec(30), victim: ME, attacker: E1 }), kill({ tick: sec(33), victim: E1, attacker: MATE, victimSide: 'CT', attackerSide: 'T' })]);
  const [d] = analyzeDeaths(m, ME);
  assert.ok(!d.tags.includes('untraded'));
  assert.equal(d.tradedBy, MATE);
});

test('death traded after 5s is untraded', () => {
  const m = match([kill({ tick: sec(30), victim: ME, attacker: E1 }), kill({ tick: sec(36), victim: E1, attacker: MATE, victimSide: 'CT', attackerSide: 'T' })]);
  assert.ok(analyzeDeaths(m, ME)[0].tags.includes('untraded'));
});

test('two attackers in 3s => crossfire', () => {
  const m = match([kill({ tick: sec(30), victim: ME, attacker: E1 })], {
    hurts: [{ tick: sec(28.5), round: 1, attacker: E2, victim: ME, damage: 40, weapon: 'm4a1' }],
  });
  assert.ok(analyzeDeaths(m, ME)[0].tags.includes('crossfire'));
});

test('isolated when nearest teammate is far; opening + early', () => {
  const m = match([kill({ tick: sec(10), victim: ME, attacker: E1, snapshot: [snap(ME, 'T', 0, 0), snap(MATE, 'T', 2000, 0), snap(E1, 'CT', 500, 0)] })]);
  const t = analyzeDeaths(m, ME)[0].tags;
  assert.ok(t.includes('isolated'));
  assert.ok(t.includes('opening'));
  assert.ok(t.includes('early'));
});

test('flashed, moving, unused util, eco loss', () => {
  const m = match([
    kill({ tick: sec(40), victim: ME, attacker: E1, victimFlashDuration: 1.8, victimSpeed: 220, attackerSpeed: 10, victimGrenades: ['Smoke Grenade', 'Flashbang'], victimEquipValue: 5000, attackerEquipValue: 900 }),
  ]);
  const t = analyzeDeaths(m, ME)[0].tags;
  for (const tag of ['flashed', 'moving', 'unused_util', 'eco_loss'] as const) assert.ok(t.includes(tag), tag);
});

test('utility thrown before death clears unused_util', () => {
  const m = match([kill({ tick: sec(40), victim: ME, attacker: E1, victimGrenades: ['Smoke Grenade', 'Flashbang'] })], {
    utility: [{ tick: sec(20), round: 1, thrower: ME, type: 'flash', x: 0, y: 0 }],
  });
  assert.ok(!analyzeDeaths(m, ME)[0].tags.includes('unused_util'));
});

test('late CT death without plant', () => {
  const m = match([kill({ tick: sec(105), victim: ME, attacker: E1, victimSide: 'CT', attackerSide: 'T' })]);
  assert.ok(analyzeDeaths(m, ME)[0].tags.includes('late'));
});

test('summary and stats', () => {
  const m = match([kill({ tick: sec(10), victim: ME, attacker: E1, headshot: true }), kill({ tick: sec(12), victim: E1, attacker: MATE, victimSide: 'CT', attackerSide: 'T' })]);
  const s = summarizeDeaths(analyzeDeaths(m, ME));
  assert.equal(s.totalDeaths, 1);
  assert.equal(s.tagCounts.opening, 1);
  assert.equal(s.bySide.T, 1);
  const stats = playerStats(m);
  const e1 = stats.find((p) => p.steamId === E1)!;
  assert.equal(e1.kills, 1);
  assert.equal(e1.hsPct, 100);
  assert.equal(e1.openingKills, 1);
  assert.equal(stats.find((p) => p.steamId === ME)!.tradedDeathPct, 100);
});

const blindBy = (attacker: string, s: number, duration = 2) => ({ tick: sec(s), round: 1, attacker, victim: ME, duration });

test('teammate flash => team_flashed, not flashed', () => {
  const m = match([kill({ tick: sec(40), victim: ME, attacker: E1, victimFlashDuration: 3 })], { blinds: [blindBy(MATE, 39, 4)] });
  const t = analyzeDeaths(m, ME)[0].tags;
  assert.ok(t.includes('team_flashed'));
  assert.ok(!t.includes('flashed'));
});

test('self flash => team_flashed', () => {
  const m = match([kill({ tick: sec(40), victim: ME, attacker: E1 })], { blinds: [blindBy(ME, 39)] });
  assert.deepEqual(analyzeDeaths(m, ME)[0].tags.filter((t) => t.includes('flash')), ['team_flashed']);
});

test('enemy flash => flashed only', () => {
  const m = match([kill({ tick: sec(40), victim: ME, attacker: E1 })], { blinds: [blindBy(E2, 39.5)] });
  assert.deepEqual(analyzeDeaths(m, ME)[0].tags.filter((t) => t.includes('flash')), ['flashed']);
});

test('enemy and team flash together => both tags', () => {
  const m = match([kill({ tick: sec(40), victim: ME, attacker: E1 })], { blinds: [blindBy(E2, 39.5), blindBy(MATE, 39)] });
  const t = analyzeDeaths(m, ME)[0].tags;
  assert.ok(t.includes('flashed') && t.includes('team_flashed'));
});
