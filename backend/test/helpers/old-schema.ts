// Builds a schema as an older version of the app left it, for migration tests.
import { DataSource, EntityManager } from 'typeorm';
import { freshSchemaEnv } from './temp-database';

async function withSource<T>(
  schema: string,
  migrations: Function[],
  work: (ds: DataSource) => Promise<T>,
): Promise<T> {
  const ds = new DataSource({
    type: 'postgres',
    url: process.env.DATABASE_URL, // already the test database, see temp-database
    schema,
    entities: [],
    migrations,
    migrationsTableName: 'schema_migrations',
    migrationsTransactionMode: 'all',
    logging: false,
    extra: { options: `-c search_path=${schema}` },
  });
  await ds.initialize();
  try {
    return await work(ds);
  } finally {
    await ds.destroy();
  }
}

/**
 * Runs `migrations` in a new schema and lets `seed` fill it (insert by table name). Returns the
 * schema name. The schema is dropped after the run.
 */
export async function oldSchema(
  migrations: Function[],
  seed: (m: EntityManager) => Promise<void>,
): Promise<string> {
  const schema = freshSchemaEnv().DATABASE_SCHEMA;
  await withSource(schema, migrations, async (ds) => {
    const runner = ds.createQueryRunner();
    try {
      await runner.createSchema(schema, true);
    } finally {
      await runner.release();
    }
    await ds.runMigrations();
    await seed(ds.manager);
  });
  return schema;
}

/** All rows of one table in a stable order, for "data unchanged" checks. */
export function readTable(schema: string, table: string): Promise<any[]> {
  return withSource(schema, [], async (ds) => {
    const rows = await ds.createQueryBuilder().select('*').from(table, 't').getRawMany();
    return rows.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  });
}
