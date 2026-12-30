import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isInterrupted, moveMatch, NEXT_STATUSES } from '../../src/steam/valve/match-transitions';
import type { StoredValveMatch } from '../../src/steam/state/steam-store';
import type { ValveMatchStatus } from '../../src/types';

const STATUSES = Object.keys(NEXT_STATUSES) as ValveMatchStatus[];
const at = (status: ValveMatchStatus): StoredValveMatch => ({ shareCode: 'c', matchId: '1', foundAt: '', status });

test('a match moves only along the table, with the fields of its new status', () => {
  for (const from of STATUSES) {
    for (const to of STATUSES) {
      const m = at(from);
      const allowed = NEXT_STATUSES[from].includes(to);
      assert.equal(moveMatch(m, to, { error: 'x' }), allowed, `${from} -> ${to}`);
      assert.deepEqual(m, allowed ? { ...at(to), error: 'x' } : at(from));
    }
  }
});

test('expired and skipped are final, and every interrupted match can become available again', () => {
  assert.deepEqual([NEXT_STATUSES.expired, NEXT_STATUSES.skipped], [[], []]);
  for (const status of STATUSES.filter((s) => isInterrupted(at(s)))) assert.ok(NEXT_STATUSES[status].includes('available'), status);
});

test('a download that ends right after sign-out made its match available is still recorded', () => {
  // Sign-out stores that before it stops the running work.
  for (const to of ['added', 'expired', 'failed'] as const) assert.equal(moveMatch(at('available'), to), true, to);
});
