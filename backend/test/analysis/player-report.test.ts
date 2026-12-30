import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playerReport, pooledReport } from '../../src/analysis/player-report';
import { aimMatch, kill, sec, E1, ME } from '../helpers/match-builders';

const died = (n: number) =>
  aimMatch({ kills: Array.from({ length: n }, (_, i) => kill({ tick: sec(10 + 10 * i), victim: ME, attacker: E1 })) });

test('a player report holds the deaths, their summary and the scoreboard row', () => {
  const r = playerReport(died(2), ME);
  assert.equal(r.deaths.length, 2);
  assert.equal(r.summary.totalDeaths, 2);
  assert.equal(r.stats?.deaths, 2);
  assert.ok(r.aim);
});

test('a match without aim data has no aim, and a stranger has no stats', () => {
  const old = died(1);
  delete (old as { shots?: unknown }).shots;
  assert.equal(playerReport(old, ME).aim, null);
  assert.equal(playerReport(died(1), 'ghost').stats, undefined);
});

test('pooled reports add the deaths up, and have no aim when no match has any', () => {
  const pooled = pooledReport([playerReport(died(1), ME), playerReport(died(2), ME)]);
  assert.equal(pooled.summary.totalDeaths, 3);
  assert.ok(pooled.aim);
  assert.equal(pooledReport([]).aim, null);
  assert.equal(pooledReport([]).summary.totalDeaths, 0);
});
