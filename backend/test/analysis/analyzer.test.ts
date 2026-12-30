import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDeaths } from '../../src/analysis/death-analyzer';
import { playerStats, summarizeDeaths } from '../../src/analysis/aggregate';
import { Kill, MatchData } from '../../src/types';
import { ME, MATE, E1, E2, START, sec, snap, kill, match, aimMatch, sighting } from '../helpers/match-builders';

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

test('damage from a teammate or yourself is not a crossfire', () => {
  const hurtBy = (attacker: string) => ({ tick: sec(29), round: 1, attacker, victim: ME, damage: 40, weapon: 'molotov', hitgroup: 'generic' as const });
  const m = match([kill({ tick: sec(30), victim: ME, attacker: E1 })], { hurts: [hurtBy(MATE), hurtBy(ME)] });
  assert.ok(!analyzeDeaths(m, ME)[0].tags.includes('crossfire'));
});

const neverSeen = (m: MatchData) => analyzeDeaths(m, ME)[0].tags.includes('never_seen');
const deathAt = (s: number, over: Partial<Kill> = {}) => [kill({ tick: sec(s), victim: ME, attacker: E1, ...over })];

test('a killer who never came into view => never_seen', () => {
  assert.ok(neverSeen(aimMatch({ kills: deathAt(30) })));
});

test('a killer seen earlier in the round is not never_seen', () => {
  const seen = sighting({ player: ME, enemy: E1, start: sec(5), end: sec(6) });
  assert.ok(!neverSeen(aimMatch({ kills: deathAt(30), sightings: [seen] })));
});

test('a killer first in view on the kill tick is not never_seen, one tick later is', () => {
  const from = (start: number) => aimMatch({ kills: deathAt(30), sightings: [sighting({ player: ME, enemy: E1, start })] });
  assert.ok(!neverSeen(from(sec(30))));
  assert.ok(neverSeen(from(sec(30) + 1)));
});

test('only my own view of the killer in that round clears never_seen', () => {
  const others = {
    'another enemy': sighting({ player: ME, enemy: E2, start: sec(20) }),
    'a teammate saw the killer': sighting({ player: MATE, enemy: E1, start: sec(20) }),
    'the killer saw me': sighting({ player: E1, enemy: ME, start: sec(20) }),
  };
  for (const [name, s] of Object.entries(others)) assert.ok(neverSeen(aimMatch({ kills: deathAt(30), sightings: [s] })), name);

  const inRound1 = sighting({ player: ME, enemy: E1, start: sec(20) });
  const deathInRound2 = kill({ round: 2, tick: START + 100000 + 30 * 64, victim: ME, attacker: E1 });
  assert.ok(neverSeen(aimMatch({ kills: [deathInRound2], sightings: [inRound1] }, 2)), 'another round');
});

test('a map without geometry never gets never_seen', () => {
  assert.ok(!neverSeen(aimMatch({ kills: deathAt(30), geometryId: null })));
});

test('a death without an enemy killer is not never_seen', () => {
  assert.ok(!neverSeen(aimMatch({ kills: deathAt(30, { attacker: MATE, attackerSide: 'T' }) })), 'teammate');
  assert.ok(!neverSeen(aimMatch({ kills: deathAt(30, { attacker: null, attackerSide: null, weapon: 'world' }) })), 'world');
});

test('a death outside the round window is not never_seen', () => {
  assert.ok(neverSeen(aimMatch({ kills: deathAt(100) })), 'on the end tick');
  assert.ok(!neverSeen(aimMatch({ kills: deathAt(101) })), 'after the round end');
  assert.ok(!neverSeen(aimMatch({ kills: deathAt(-1) })), 'before the round start');
});
