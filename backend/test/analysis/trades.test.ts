import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tradeStats } from '../../src/analysis/trades';
import { Kill, TradeStats } from '../../src/types';
import { E1, E2, kill, match, MATE, ME, sec, snap } from '../helpers/match-builders';

const NONE: TradeStats = { chances: 0, traded: 0, tradedByMates: 0, closeChances: 0, closeTraded: 0, closeUntraded: 0 };
const MATE2 = 'mate2';

function trades(kills: Kill[]) {
  const m = match(kills);
  m.players.push({ steamId: MATE2, name: MATE2, team: 'B' });
  return tradeStats(m, ME);
}
/** E1 kills MATE at 10 s while ME is alive `dist` units away. */
const mateDies = (dist = 300, p: Partial<Kill> = {}) =>
  kill({
    tick: sec(10), attacker: E1, victim: MATE,
    snapshot: [snap(ME, 'T', 0, 0), snap(MATE, 'T', dist, 0), snap(E1, 'CT', 1000, 0)], ...p,
  });
const answer = (s: number, attacker: string, victim = E1) =>
  kill({ tick: sec(s), attacker, victim, attackerSide: 'T', victimSide: 'CT' });

test('no teammate deaths, no chances', () => {
  assert.deepEqual(trades([]), NONE);
  assert.deepEqual(trades([answer(5, ME), kill({ tick: sec(9), attacker: E1, victim: ME })]), NONE);
});

test('a close death is traded by the player, by a teammate or by nobody', () => {
  const close = { ...NONE, chances: 1, closeChances: 1 };
  assert.deepEqual(trades([mateDies(), answer(12, ME)]), { ...close, traded: 1, closeTraded: 1 });
  assert.deepEqual(trades([mateDies(), answer(12, MATE2)]), { ...close, tradedByMates: 1 });
  assert.deepEqual(trades([mateDies()]), { ...close, closeUntraded: 1 });
});

test('a far death is a chance, but not a close one', () => {
  assert.deepEqual(trades([mateDies(2000), answer(12, ME)]), { ...NONE, chances: 1, traded: 1 });
  assert.deepEqual(trades([mateDies(2000)]), { ...NONE, chances: 1 });
});

test('close includes the isolated distance itself', () => {
  assert.equal(trades([mateDies(900)]).closeChances, 1);
  assert.equal(trades([mateDies(901)]).closeChances, 0);
});

test('a kill after the trade window, or of another enemy, is no trade', () => {
  assert.equal(trades([mateDies(), answer(15, ME)]).traded, 1);
  assert.equal(trades([mateDies(), answer(15.1, ME)]).closeUntraded, 1);
  assert.equal(trades([mateDies(), answer(12, ME, E2)]).closeUntraded, 1);
});

test('a death while the player is dead or missing from the snapshot is no chance', () => {
  const others = [snap(MATE, 'T', 0, 0), snap(E1, 'CT', 1000, 0)];
  assert.deepEqual(trades([mateDies(0, { snapshot: [snap(ME, 'T', 0, 0, { alive: false }), ...others] })]), NONE);
  assert.deepEqual(trades([mateDies(0, { snapshot: others })]), NONE);
});

test('a victim missing from the snapshot leaves a chance that is not close', () => {
  assert.deepEqual(trades([mateDies(0, { snapshot: [snap(ME, 'T', 0, 0)] })]), { ...NONE, chances: 1 });
});

test('a teammate killed by the own team or the world is no chance', () => {
  assert.deepEqual(trades([mateDies(300, { attacker: MATE2, attackerSide: 'T' })]), NONE);
  assert.deepEqual(trades([mateDies(300, { attacker: ME, attackerSide: 'T' })]), NONE);
  assert.deepEqual(trades([mateDies(300, { attacker: null, attackerSide: null })]), NONE);
});

test('one kill can trade two teammates', () => {
  const second = kill({ tick: sec(11), attacker: E1, victim: MATE2, snapshot: [snap(ME, 'T', 0, 0), snap(MATE2, 'T', 0, 500)] });
  assert.deepEqual(trades([mateDies(), second, answer(12, ME)]), { ...NONE, chances: 2, traded: 2, closeChances: 2, closeTraded: 2 });
});
