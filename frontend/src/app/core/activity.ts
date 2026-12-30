import { computed, effect, inject, signal } from '@angular/core';
import { ApiService } from './api.service';

const POLL_MS = 1500;

/**
 * The demo list and the Valve status, loaded now and kept fresh while the backend is busy with
 * them. Call it where a component is created: the polling ends with the component.
 */
export function injectActivity() {
  const api = inject(ApiService);
  const demos = latest(() => api.demos());
  const valve = latest(() => api.valveStatus());

  const busy = computed(() => {
    const status = valve.value();
    return (
      !!demos.value()?.some((d) => d.status === 'queued' || d.status === 'parsing') ||
      !!status?.checking ||
      !!status?.download ||
      !!status?.matches.some(
        (m) => m.status === 'queued' || m.status === 'downloading' || m.parsing,
      )
    );
  });

  effect((onCleanup) => {
    if (!busy()) return;
    const timer = setInterval(() => {
      demos.poll();
      valve.poll();
    }, POLL_MS);
    onCleanup(() => clearInterval(timer));
  });
  demos.refresh();
  valve.refresh();

  return {
    /** Null until the first answer. */
    demos: demos.value,
    valve: valve.value,
    /** The last request's failure. It clears with the next success. */
    demosError: demos.error,
    valveError: valve.error,
    refreshDemos: demos.refresh,
    refreshValve: valve.refresh,
    /** Takes the status a Valve request answered with. Older answers can't undo it. */
    setValve: valve.set,
  };
}

/** The newest answer of one request. A failed request keeps the last answer. */
function latest<T>(load: () => Promise<T>) {
  const value = signal<T | null>(null);
  const error = signal<unknown>(null);
  let asked = 0;
  let applied = 0;
  let running = 0;

  const refresh = async () => {
    const turn = ++asked;
    running++;
    try {
      const answer = await load();
      if (turn < applied) return;
      applied = turn;
      value.set(answer);
      error.set(null);
    } catch (e) {
      if (turn >= applied) error.set(e);
    } finally {
      running--;
    }
  };

  return {
    value: value.asReadonly(),
    error: error.asReadonly(),
    refresh,
    /** A refresh that waits for the one in flight. */
    poll: () => (running ? Promise.resolve() : refresh()),
    set: (answer: T) => {
      applied = ++asked;
      value.set(answer);
      error.set(null);
    },
  };
}
