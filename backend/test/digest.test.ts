import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDigest } from '../src/coach/digest';
import { aimMatch, hurt, kill, shot, sighting, ME, E1, START } from './helpers/match-builders';

const at = (round: number) => START + (round - 1) * 100000 + 10 * 64;

function events(round: number) {
  const t = at(round);
  return {
    sighting: sighting({ round, player: ME, enemy: E1, start: t - 64, end: t - 2, yaw: 0, weapon: 'ak47' }),
    shot: shot({ round, tick: t, shooter: ME, yaw: 6, speed: 0 }),
    hurt: hurt({ round, tick: t, attacker: ME, victim: E1 }),
    kill: kill({ round, tick: t, attacker: ME, victim: E1 }),
  };
}

const build = (rounds: number[], withShots = true) => {
  const ev = rounds.map(events);
  const m = aimMatch(
    {
      sightings: ev.map((e) => e.sighting),
      hurts: ev.map((e) => e.hurt),
      kills: ev.map((e) => e.kill),
      shots: ev.map((e) => e.shot),
    },
    3,
  );
  if (!withShots) delete (m as { shots?: unknown }).shots;
  return m;
};

test('TS-131: digest has exactly one aim line in the FR-10 format', () => {
  const out = buildDigest(build([1, 2, 3]), ME);
  const lines = out.split('\n');
  const aim = lines.filter((l) => /^Aim \(approximate; match value in brackets\): /.test(l));
  assert.equal(aim.length, 1);
  assert.equal(
    aim[0],
    'Aim (approximate; match value in brackets): crosshair placement 6.0° (6.0°), time to first hit 0 ms (0), time to kill 0 ms (0), accuracy 100% (100%), counter-strafed shots 100% (100%).',
  );
  assert.ok(lines.indexOf(aim[0]) < lines.findIndex((l) => l.startsWith('## Death patterns')));
  assert.doesNotMatch(out, /time to damage|\bTTD\b/i);
});

test('TS-131: null values are written as n/a', () => {
  const out = buildDigest(build([1]), ME);
  const line = out.split('\n').find((l) => l.startsWith('Aim ('))!;
  assert.match(line, /crosshair placement n\/a \(n\/a\)/);
  assert.match(line, /time to first hit n\/a \(n\/a\)/);
  assert.match(line, /time to kill n\/a \(n\/a\)/);
  assert.doesNotMatch(out, /time to damage|\bTTD\b/i);
});

test('TS-131: no shots means no aim line and no throw', () => {
  const out = buildDigest(build([1, 2, 3], false), ME);
  assert.doesNotMatch(out, /^Aim \(/m);
  assert.doesNotMatch(out, /time to damage|\bTTD\b/i);
});
