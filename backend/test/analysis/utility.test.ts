import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDeaths } from '../../src/analysis/death-analyzer';
import { utilityStats } from '../../src/analysis/utility';
import { Kill, MatchData, UtilityType } from '../../src/types';
import { aimMatch, blind, hurt, kill, match, sec, E1, E2, MATE, ME } from '../helpers/match-builders';

const utility = (extra: Partial<MatchData>, kills: Kill[] = []) => utilityStats(match(kills, extra), ME);
const thrown = (thrower: string, type: UtilityType) => ({ tick: sec(5), round: 1, thrower, type, x: 0, y: 0 });
const myKill = (s: number, victim = E1, attacker: string | null = ME) =>
  kill({ tick: sec(s), victim, attacker, victimSide: 'CT', attackerSide: attacker && 'T' });

test('a player who threw nothing has only zeros', () => {
  assert.deepEqual(utility({}), {
    flashesThrown: 0, enemiesFlashed: 0, enemyBlindSec: 0, teammatesFlashed: 0, teammateBlindSec: 0, killFlashes: 0,
    heDamage: 0, fireDamage: 0, teamDamage: 0,
  });
});

test('flashes thrown counts the player\'s own flashbangs only', () => {
  const u = utility({ utility: [thrown(ME, 'flash'), thrown(ME, 'flash'), thrown(ME, 'he'), thrown(MATE, 'flash')] });
  assert.equal(u.flashesThrown, 2);
});

test('blinds are split by team, and one player flashed twice counts twice', () => {
  const u = utility({
    blinds: [
      blind({ tick: sec(10), attacker: ME, victim: E1, duration: 3 }),
      blind({ tick: sec(20), attacker: ME, victim: E1, duration: 1.5 }),
      blind({ tick: sec(20), attacker: ME, victim: E2, duration: 1 }),
      blind({ tick: sec(20), attacker: ME, victim: MATE, duration: 2.5 }),
    ],
  });
  assert.equal(u.enemiesFlashed, 3);
  assert.equal(u.enemyBlindSec, 5.5);
  assert.equal(u.teammatesFlashed, 1);
  assert.equal(u.teammateBlindSec, 2.5);
});

test('self-flashes, other throwers and blinds of 0.5 s or less do not count', () => {
  const u = utility({
    blinds: [
      blind({ tick: sec(10), attacker: ME, victim: ME }),
      blind({ tick: sec(10), attacker: MATE, victim: E1 }),
      blind({ tick: sec(10), attacker: null, victim: E1 }),
      blind({ tick: sec(10), attacker: ME, victim: E1, duration: 0.5 }),
      blind({ tick: sec(10), attacker: ME, victim: E2, duration: 0.51 }),
    ],
  });
  assert.equal(u.enemiesFlashed, 1);
  assert.equal(u.enemyBlindSec, 0.51);
  assert.equal(u.teammatesFlashed, 0);
});

test('a player who already died that round is not flashed, but is in the next round', () => {
  const late = blind({ tick: sec(20), attacker: ME, victim: E1 });
  assert.equal(utility({ blinds: [late] }, [myKill(10)]).enemiesFlashed, 0);
  assert.equal(utility({ blinds: [{ ...late, round: 2 }] }, [myKill(10)]).enemiesFlashed, 1);
  assert.equal(utility({ blinds: [late] }, [myKill(30)]).enemiesFlashed, 1);
});

test('a flash leads to a kill when the thrower or a teammate kills the blinded enemy in time', () => {
  const blinds = [blind({ tick: sec(10), attacker: ME, victim: E1, duration: 2 })];
  const killFlashes = (k: Kill) => utility({ blinds }, [k]).killFlashes;
  assert.equal(killFlashes(myKill(11)), 1);
  assert.equal(killFlashes(myKill(11, E1, MATE)), 1);
  assert.equal(killFlashes(myKill(10)), 1, 'on the blind tick');
  assert.equal(killFlashes(myKill(12)), 1, 'as the blind ends');
  assert.equal(killFlashes(myKill(12.1)), 0, 'after the blind');
  assert.equal(killFlashes(myKill(11, E2)), 0, 'an enemy who was not blinded');
  assert.equal(killFlashes(myKill(11, E1, E2)), 0, 'killed by their own teammate');
  assert.equal(killFlashes(myKill(11, E1, null)), 0, 'killed by the world');
  assert.equal(killFlashes({ ...myKill(11), round: 2 }), 0, 'another round');
});

test('kills after one flash count once, kills after two flashes count twice', () => {
  const kills = [myKill(11), myKill(11.5, E2)];
  const at = (s: number, victim: string) => blind({ tick: sec(s), attacker: ME, victim, duration: 3 });
  assert.equal(utility({ blinds: [at(10, E1), at(10, E2)] }, kills).killFlashes, 1);
  assert.equal(utility({ blinds: [at(10, E1), at(10.5, E2)] }, kills).killFlashes, 2);
});

test('a blinded teammate who gets killed does not make a kill flash', () => {
  const blinds = [blind({ tick: sec(10), attacker: ME, victim: MATE })];
  assert.equal(utility({ blinds }, [kill({ tick: sec(11), victim: MATE, attacker: E1 })]).killFlashes, 0);
});

test('HE and fire damage are capped at 100 per victim and round, each on its own', () => {
  const hit = (weapon: string, damage: number, victim = E1, round = 1) =>
    hurt({ tick: sec(10), attacker: ME, victim, weapon, damage, round });
  const u = utility({
    hurts: [
      hit('hegrenade', 80), hit('hegrenade', 50), hit('hegrenade', 30, E2), hit('hegrenade', 40, E1, 2),
      hit('inferno', 70), hit('molotov', 60), hit('inferno', 5, E2),
      hit('ak47', 90),
    ],
  });
  assert.equal(u.heDamage, 100 + 30 + 40);
  assert.equal(u.fireDamage, 100 + 5);
  assert.equal(u.teamDamage, 0);
});

test('damage to teammates is kept apart, with one cap for all grenades, and own damage is left out', () => {
  const hit = (weapon: string, damage: number, victim: string, attacker = ME) => hurt({ tick: sec(10), attacker, victim, weapon, damage });
  const u = utility({
    hurts: [
      hit('hegrenade', 60, MATE), hit('inferno', 30, MATE), hit('molotov', 30, MATE), hit('ak47', 20, MATE),
      hit('hegrenade', 50, ME), hit('inferno', 50, ME),
      hit('hegrenade', 50, E1, MATE),
    ],
  });
  assert.equal(u.teamDamage, 100);
  assert.equal(u.heDamage, 0);
  assert.equal(u.fireDamage, 0);
});

test('teams come from the player list, so a side swap does not turn enemies into teammates', () => {
  const m = aimMatch({ blinds: [1, 2].map((round) => blind({ tick: sec(10), round, attacker: ME, victim: E1 })) }, 2);
  m.rounds[1].players = m.rounds[1].players.map((p) => ({ ...p, side: p.side === 'T' ? 'CT' : 'T' }));
  const u = utilityStats(m, ME);
  assert.equal(u.enemiesFlashed, 2);
  assert.equal(u.teammatesFlashed, 0);
});

test('the flashed tag uses the same minimum blind', () => {
  const tags = (duration: number) =>
    analyzeDeaths(
      match([kill({ tick: sec(11), victim: ME, attacker: E1 })], { blinds: [blind({ tick: sec(10), attacker: E1, victim: ME, duration })] }),
      ME,
    )[0].tags;
  assert.ok(!tags(0.5).includes('flashed'));
  assert.ok(tags(0.51).includes('flashed'));
});
