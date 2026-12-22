import type { TestContext } from 'node:test';
import { DbError } from '../../src/db/errors';
import type { Database } from '../../src/db/database';

/**
 * Makes the first `times` calls of `db.tx` reject with a DbError, as if the server went away.
 * Later calls run the real implementation. `release()` restores it early.
 */
export function failWrites(t: TestContext, db: Database, times = Infinity): { release(): void } {
  const original = db.tx.bind(db) as (...args: any[]) => Promise<any>;
  let calls = 0;
  const mock = t.mock.method(db, 'tx', (async (...args: any[]) => {
    if (calls++ < times) throw new DbError('08006', 'saving');
    return original(...args);
  }) as any);
  return { release: () => mock.mock.restore() };
}
