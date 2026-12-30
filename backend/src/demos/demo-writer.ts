import { Database, Tx } from '../db/database';
import { DemoRow } from '../db/entities';
import { saveMatch } from '../match-data/match-store';
import { ParsedDemo } from '../types';
import { toDemoRow } from './demo-codec';
import type { DemoMeta } from './demos.service';

/** A parse result to store: the entry as it will be, and what the parser returned. */
export interface ParsedSave {
  next: DemoMeta;
  data: ParsedDemo;
  /** Publishes `next` in memory, once it is stored. */
  committed(): void;
}

/**
 * Writes the demo library to the database (ADR-5): memory is the truth, the database follows. Writes
 * run one at a time. A change that can't be written is tried again, and a delete wins over every
 * write of the entry it removed. `read` returns the entry in memory, or undefined once deleted.
 */
export class DemoWriter {
  private dirty = new Set<string>();
  private purge = new Set<string>();
  private gen = new Map<string, number>();
  private chain: Promise<void> = Promise.resolve();
  private flushQueued = false;
  /** Set while a failed save waits for its next try. */
  private saveTimer?: NodeJS.Timeout;

  constructor(
    private readonly db: Database,
    private readonly read: (id: string) => DemoMeta | undefined,
  ) {}

  /** The entry changed in memory. */
  changed(id: string) {
    this.gen.set(id, (this.gen.get(id) ?? 0) + 1);
    this.dirty.add(id);
    this.scheduleFlush();
  }

  /** The entry was removed from memory. Its rows go too, even if the same demo is added again. */
  deleted(id: string) {
    this.purge.add(id);
    this.changed(id);
  }

  /**
   * Stores a parse result in one transaction, after the writes already waiting. `prepare` runs then,
   * and returns null when the result is no longer wanted. Never rejects: `failed` gets the error.
   */
  saveParsed(id: string, prepare: () => ParsedSave | null, failed: (error: Error) => void): Promise<void> {
    return this.inTurn(async () => {
      try {
        const save = prepare();
        if (!save) return;
        // Read now: a delete during the transaction must not count as part of this save.
        const entry = this.read(id);
        const g = this.gen.get(id);
        await this.db.tx(async (t) => {
          const settle = await this.replaceRow(t, id, entry, save.next);
          await saveMatch(t.em, save.data, save.data.positions);
          t.afterCommit(() => {
            save.committed();
            settle(this.gen.get(id) === g);
          });
        });
      } catch (e: any) {
        failed(e);
      }
    });
  }

  /** Resolves when the writer is idle. A pending retry timer doesn't count. */
  async idle(): Promise<void> {
    let w: Promise<void>;
    do {
      w = this.chain;
      await w;
    } while (w !== this.chain);
  }

  /**
   * Deletes the rows of a removed demo, then saves `meta` if there is one. The returned function is
   * for after the commit: it forgets the delete if `entry` is still the one in memory, and the change
   * if `unchanged`.
   */
  private async replaceRow(t: Tx, id: string, entry: DemoMeta | undefined, meta: DemoMeta | undefined) {
    const demos = t.em.getRepository(DemoRow);
    const purged = this.purge.has(id);
    if (purged) await demos.delete({ id });
    if (meta) await demos.upsert(toDemoRow(meta), ['id']);
    return (unchanged: boolean) => {
      // A remove() during the transaction keeps its purge.
      if (purged && this.read(id) === entry) this.purge.delete(id);
      if (unchanged) this.dirty.delete(id);
    };
  }

  /** Runs `fn` after everything that is waiting. */
  private inTurn(fn: () => Promise<void>): Promise<void> {
    const p = this.chain.then(fn);
    this.chain = p.then(
      () => {},
      () => {},
    );
    return p;
  }

  private scheduleFlush() {
    clearTimeout(this.saveTimer);
    if (this.flushQueued) return;
    this.flushQueued = true;
    void this.inTurn(() => {
      this.flushQueued = false;
      return this.flush();
    });
  }

  /** Never throws: the entries in memory are what counts, so a failed save only delays the write. */
  private async flush() {
    const ids = new Set([...this.purge, ...this.dirty]);
    let failed = false;
    for (const id of ids) {
      const g = this.gen.get(id);
      try {
        await this.db.tx(async (t) => {
          const meta = this.read(id);
          const settle = await this.replaceRow(t, id, meta, meta);
          t.afterCommit(() => {
            // Changed again meanwhile: a newer flush is queued and writes it.
            if (this.gen.get(id) === g) settle(true);
          });
        });
      } catch (e: any) {
        console.error(`Could not save demo ${id}, trying again in a second: ${e?.message}`);
        failed = true;
      }
    }
    if (failed) {
      this.saveTimer = setTimeout(() => this.scheduleFlush(), 1000);
      this.saveTimer.unref();
    }
  }
}
