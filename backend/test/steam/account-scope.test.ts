import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AccountScope } from '../../src/steam/valve/account-scope';
import { emptyState, SteamStore } from '../../src/steam/state/steam-store';

/** A store whose update runs `fn` only when `run` is called, like a queued write. */
function setup() {
  const state = emptyState();
  const queued: (() => void)[] = [];
  const store = {
    update: (fn: (s: typeof state) => void) => new Promise<void>((done) => queued.push(() => (fn(state), done()))),
    redact: (s: string) => s,
  } as unknown as SteamStore;
  return { state, scope: new AccountScope(store, 0), run: () => queued.splice(0).forEach((f) => f()) };
}

test('a write of a left account changes nothing, even if it was queued before', async () => {
  const { state, scope, run } = setup();
  const saving = scope.update((s) => void (s.lastError = 'old'));
  scope.leave();
  run();
  assert.equal(await saving, false);
  assert.equal(state.lastError, null);
  assert.equal(await scope.updateWithRetry(() => assert.fail('left')), false);
});

test('a write of the current account is applied', async () => {
  const { state, scope, run } = setup();
  const saving = scope.updateWithRetry((s) => void (s.lastError = 'new'));
  run();
  assert.equal(await saving, true);
  assert.equal(state.lastError, 'new');
});
