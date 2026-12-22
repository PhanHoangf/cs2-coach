import { MigrationExecutor, QueryRunner } from 'typeorm';
import type { Database } from './database';
import { StartupError } from './errors';

/** Applies pending migrations on the startup runner. Refuses a schema from a newer app. */
export async function migrate(db: Database, runner: QueryRunner): Promise<void> {
  const executor = new MigrationExecutor(db.ds, runner);
  executor.transaction = 'all';

  const known = new Set(db.ds.migrations.map((m) => m.name ?? m.constructor.name));
  const executed = await executor.getExecutedMigrations();
  if (executed.some((m) => !known.has(m.name))) {
    throw new StartupError(
      'The database schema is newer than this version of the app. Update the app or use another ' +
        'database (DATABASE_URL / DATABASE_SCHEMA).',
    );
  }
  await executor.executePendingMigrations();
}
