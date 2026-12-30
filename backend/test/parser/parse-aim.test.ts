import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  horizontalSpeed,
  normalizeHitgroup,
  pairSmokes,
  visTicks,
} from '../../src/parser/parse-demo';

test('TS-112: horizontal speed helper', () => {
  const prev = { tick: 100, X: 0, Y: 0 };
  const cur = { tick: 108, X: 30, Y: 40 };
  assert.equal(horizontalSpeed(cur, prev, 64), 400);
  assert.equal(horizontalSpeed(cur, undefined, 64), 0);
  assert.equal(horizontalSpeed(cur, { tick: 108, X: 0, Y: 0 }, 64), 0);
});

test('TS-192: visibility grid ticks and horizontal speed', () => {
  const windows = [
    { startTick: 101, endTick: 111 },
    { startTick: 200, endTick: 205 },
  ];
  assert.deepEqual(visTicks(windows, 2), [102, 104, 106, 108, 110, 200, 202, 204]);
  assert.deepEqual(visTicks(windows, 4), [104, 108, 200, 204]);
  const prev = { tick: 100, X: 0, Y: 0 };
  assert.equal(horizontalSpeed({ tick: 108, X: 30, Y: 40 }, prev, 64), 400);
});

test('TS-190: normalizeHitgroup', () => {
  const cases: [unknown, string][] = [
    ['head', 'head'], ['HEAD', 'head'], [1, 'head'], ['neck', 'neck'], [8, 'neck'],
    ['chest', 'chest'], [2, 'chest'], ['stomach', 'stomach'], [3, 'stomach'],
    ['left_arm', 'left_arm'], [4, 'left_arm'], ['right_arm', 'right_arm'], [5, 'right_arm'],
    ['left_leg', 'left_leg'], [6, 'left_leg'], ['right_leg', 'right_leg'], [7, 'right_leg'],
    ['generic', 'generic'], [0, 'generic'], ['xyz', 'generic'], [undefined, 'generic'],
  ];
  for (const [input, want] of cases) assert.equal(normalizeHitgroup(input), want, String(input));
});

test('TS-191: smoke pairing', () => {
  const rounds = [{ startTick: 1000, endTick: 5000 }];
  const paired = pairSmokes(
    [{ tick: 1200, entityid: 7, x: 0, y: 0, z: 0 }],
    [{ tick: 2300, entityid: 7 }],
    rounds,
    64,
  );
  assert.deepEqual(paired, [{ x: 0, y: 0, z: 40, r: 144, from: 1200, to: 2300 }]);

  const near = pairSmokes([{ tick: 2000, x: 100, y: 100, z: 0 }], [{ tick: 2500, x: 110, y: 100, z: 0 }], rounds, 64);
  assert.equal(near[0].to, 2500);

  const far = pairSmokes([{ tick: 2000, x: 100, y: 100, z: 0 }], [{ tick: 2500, x: 200, y: 100, z: 0 }], rounds, 64);
  assert.equal(far[0].to, 2000 + 22 * 64);

  const warmup = pairSmokes([{ tick: 500, entityid: 1, x: 0, y: 0, z: 0 }], [{ tick: 900, entityid: 1 }], rounds, 64);
  assert.deepEqual(warmup, []);
});
