import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finalScore, openingKills, sameTeam, sideInRound, tradeOf } from '../../src/analysis/match-facts';
import { ALL_TAGS, DEATH_TAGS } from '../../src/analysis/death-tags';
import { aimMatch, kill, match, sec, E1, E2, MATE, ME } from '../helpers/match-builders';

const death = kill({ tick: sec(10), victim: ME, attacker: E1 });
const reply = (p: Partial<Parameters<typeof kill>[0]> = {}) =>
  kill({ tick: sec(12), victim: E1, attacker: MATE, victimSide: 'CT', attackerSide: 'T', ...p });

test('a death is traded when the own side kills the killer within 5s', () => {
  const inTime = reply();
  assert.equal(tradeOf(match([death, inTime]), death), inTime);
  assert.equal(tradeOf(match([death, reply({ tick: sec(15) })]), death)?.attacker, MATE);
  for (const miss of [reply({ tick: sec(15) + 1 }), reply({ victim: E2 }), reply({ attacker: E2, attackerSide: 'CT' }), reply({ round: 2 }), reply({ attacker: null, attackerSide: null })]) {
    assert.equal(tradeOf(match([death, miss]), death), undefined);
  }
});

test('the opening kill is the earliest of each round', () => {
  const later = kill({ tick: sec(20), victim: MATE, attacker: E1 });
  const second = kill({ round: 2, tick: sec(200), victim: E2, attacker: ME });
  const first = openingKills(match([later, second, death]));
  assert.deepEqual([...first.entries()], [[1, death], [2, second]]);
});

test('teams and round sides', () => {
  const m = aimMatch();
  assert.equal(sameTeam(m, ME, MATE), true);
  assert.equal(sameTeam(m, ME, ME), true);
  assert.equal(sameTeam(m, ME, E1), false);
  assert.equal(sameTeam(m, 'ghost', 'other ghost'), false);
  assert.equal(sideInRound(m, 1, ME), 'T');
  assert.equal(sideInRound(m, 2, ME), undefined);
});

test('the final score puts the team of the player first', () => {
  const m = aimMatch({}, 2);
  Object.assign(m.rounds[1], { scoreA: 2, scoreB: 0 });
  assert.deepEqual(finalScore(m, E1), { mine: 2, theirs: 0 });
  assert.deepEqual(finalScore(m, ME), { mine: 0, theirs: 2 });
  assert.equal(finalScore(m, 'ghost'), null);
  assert.equal(finalScore(aimMatch({ rounds: [] }), ME), null);
});

test('every tag has a label and a definition', () => {
  assert.equal(ALL_TAGS.length, 12);
  for (const t of ALL_TAGS) assert.ok(DEATH_TAGS[t].label && DEATH_TAGS[t].definition, t);
});
