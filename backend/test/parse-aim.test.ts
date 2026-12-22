import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSightingSpans, horizontalSpeed, visibleSamples, visTicks } from '../src/parser/parse-demo';

test('TS-112: horizontal speed helper', () => {
  const prev = { tick: 100, X: 0, Y: 0 };
  const cur = { tick: 108, X: 30, Y: 40 };
  assert.equal(horizontalSpeed(cur, prev, 64), 400);
  assert.equal(horizontalSpeed(cur, undefined, 64), 0);
  assert.equal(horizontalSpeed(cur, { tick: 108, X: 0, Y: 0 }, 64), 0);
});

test('TS-113: visibility grid, sample mapping and span building', () => {
  const windows = [
    { startTick: 101, endTick: 111 },
    { startTick: 200, endTick: 205 },
  ];
  assert.deepEqual(visTicks(windows, 2), [102, 104, 106, 108, 110, 200, 202, 204]);
  assert.deepEqual(visTicks(windows, 4), [104, 108, 200, 204]);

  const cols = {
    tick: [100, 100, 100, 100],
    steamid: ['ME', 'MATE', 'E1', 'E2'],
    team_num: [2, 2, 3, 3],
    is_alive: [true, true, true, false],
    approximate_spotted_by: [['E1'], ['ME', 'E2'], ['ME', 'MATE', 'E2'], ['ME']],
  };
  const key = (s: { tick: number; viewer: string; target: string }) => `${s.tick}${s.viewer}${s.target}`;
  assert.deepEqual(
    visibleSamples(cols).sort((a, b) => key(a).localeCompare(key(b))),
    [
      { tick: 100, viewer: 'E1', target: 'ME' },
      { tick: 100, viewer: 'MATE', target: 'E1' },
      { tick: 100, viewer: 'ME', target: 'E1' },
    ],
  );

  const samples: { tick: number; viewer: string; target: string }[] = [];
  const add = (from: number, to: number) => {
    for (let t = from; t <= to; t += 2) samples.push({ tick: t, viewer: 'ME', target: 'E1' });
  };
  add(100, 140);
  add(300, 310);
  add(600, 602);
  samples.push({ tick: 200, viewer: 'ME', target: 'E2' });
  assert.deepEqual(buildSightingSpans(samples, 1, 192), [
    { round: 1, player: 'ME', enemy: 'E1', start: 100, end: 310 },
    { round: 1, player: 'ME', enemy: 'E2', start: 200, end: 200 },
    { round: 1, player: 'ME', enemy: 'E1', start: 600, end: 602 },
  ]);
});
