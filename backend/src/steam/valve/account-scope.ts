import type { SteamState, SteamStore } from '../state/steam-store';

/** Pause between two tries to save the Steam state while the database is unreachable. */
const SAVE_RETRY = 1_000;

/**
 * The work of one signed-in account. Once the account is left, nothing that work started before can
 * write to the Steam state any more.
 */
export class AccountScope {
  private left = false;

  /** `id` tells the scopes of one run apart, for example in file names. */
  constructor(
    private readonly store: SteamStore,
    readonly id: number,
  ) {}

  get current(): boolean {
    return !this.left;
  }

  leave() {
    this.left = true;
  }

  /**
   * Work queued before an account change can reach the store after the switch, so this is checked
   * inside the serialized update, on the latest state. False if the account was left, and then
   * nothing is changed.
   */
  async update(fn: (s: SteamState) => void): Promise<boolean> {
    let applied = false;
    await this.store.update((s) => {
      if (this.left) return;
      applied = true;
      fn(s);
    });
    return applied;
  }

  /**
   * For saves outside a request, where an error would end the backend. Never rejects: while the
   * database can't be written, it tries again every second. False as for `update`.
   */
  async updateWithRetry(fn: (s: SteamState) => void): Promise<boolean> {
    for (let attempt = 1; !this.left; attempt++) {
      try {
        return await this.update(fn);
      } catch (e: any) {
        if (attempt === 1) console.warn('[valve] could not save the Steam state, trying again every second:', this.store.redact(String(e?.message ?? e)));
      }
      await new Promise((resolve) => setTimeout(resolve, SAVE_RETRY));
    }
    return false;
  }
}
