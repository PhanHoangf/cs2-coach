import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clutches } from '../../src/analysis/clutches';
import { Kill, Round } from '../../src/types';
import { aimMatch, E1, E2, kill, MATE, ME, sec } from '../helpers/match-builders';

/** Clutches of ME, a T with MATE against E1 and E2. The round ends at 100 s. */
function mine(kills: Kill[], round: Partial<Round> = {}) {
  const m = aimMatch({ kills });
  Object.assign(m.rounds[0], round);
  return clutches(m, ME);
}
const mateDies = (s = 10, p: Partial<Kill> = {}) => kill({ tick: sec(s), attacker: E1, victim: MATE, ...p });
const kills = (s: number, victim: string, attacker = ME) =>
  kill({ tick: sec(s), attacker, victim, attackerSide: attacker === ME ? 'T' : 'CT', victimSide: 'CT' });

test('the last player alive against two enemies who kills both wins a 1v2', () => {
  assert.deepEqual(mine([mateDies(), kills(20, E1), kills(30, E2)], { winnerSide: 'T' }), [
    { round: 1, side: 'T', versus: 2, kills: 2, won: true },
  ]);
});

test('a clutch is lost when the other side wins, however many the player killed', () => {
  const died = kill({ tick: sec(30), attacker: E2, victim: ME });
  assert.deepEqual(mine([mateDies(), kills(20, E1), died]), [{ round: 1, side: 'T', versus: 2, kills: 1, won: false }]);
  assert.equal(mine([mateDies()], { winnerSide: null })[0].won, false);
});

test('enemies who died before count neither as opponents nor as clutch kills', () => {
  assert.deepEqual(mine([kills(5, E1), mateDies(10, { attacker: E2 }), kills(20, E2)], { winnerSide: 'T' }), [
    { round: 1, side: 'T', versus: 1, kills: 1, won: true },
  ]);
});

test('no clutch while a teammate lives, after the player died, or with no enemy left', () => {
  assert.deepEqual(mine([kills(5, E1)]), []);
  assert.deepEqual(mine([kill({ tick: sec(5), attacker: E1, victim: ME }), mateDies()]), []);
  assert.deepEqual(mine([kills(5, E1), kills(6, E2), mateDies(10, { attacker: null, attackerSide: null })]), []);
});

test('a team kill leaves the player alone too, but killing the own teammate is no clutch kill', () => {
  assert.deepEqual(mine([mateDies(10, { attacker: ME, attackerSide: 'T' })]), [
    { round: 1, side: 'T', versus: 2, kills: 0, won: false },
  ]);
});

test('an enemy killed by their own teammate is no clutch kill', () => {
  assert.equal(mine([mateDies(), kills(20, E1, E2)])[0].kills, 0);
});

test('kills after the round end neither start a clutch nor count in one', () => {
  assert.deepEqual(mine([mateDies(100.1)]), []);
  assert.equal(mine([mateDies(100)]).length, 1);
  assert.equal(mine([mateDies(), kills(100, E1), kills(100.1, E2)])[0].kills, 1);
});

test('teammates who die on the same tick as the player leave nobody alone', () => {
  const bomb = { attacker: null, attackerSide: null };
  assert.deepEqual(mine([mateDies(50, bomb), kill({ tick: sec(50), victim: ME, ...bomb })]), []);
});

test('kills are followed in tick order, whatever their order in the list', () => {
  assert.equal(mine([mateDies(10, { attacker: E2 }), kills(5, E1)])[0].versus, 1);
});

test('one clutch per round, with the side of that round', () => {
  const m = aimMatch({}, 2);
  m.rounds[1].players = m.rounds[1].players.map((p) => ({ ...p, side: p.side === 'T' ? 'CT' : 'T' }));
  m.kills = m.rounds.map((r) => mateDies(0, { round: r.number, tick: r.startTick + 640 }));
  assert.deepEqual(clutches(m, ME).map((c) => [c.round, c.side, c.won]), [[1, 'T', false], [2, 'CT', true]]);
});

test('a player who is not in the round has no clutch', () => {
  assert.deepEqual(mine([mateDies()], { players: [] }), []);
});
