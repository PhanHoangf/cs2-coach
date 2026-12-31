import { DataSource, EntityManager, EntityTarget, ObjectLiteral, QueryRunner } from 'typeorm';
import type { Logger } from 'typeorm';
import type { PostgresDriver } from 'typeorm/driver/postgres/PostgresDriver';
import { CORE_ENTITIES } from './entities';
import { MATCH_ENTITIES } from '../match-data/match-entities';
import { InitialSchema1766400000000 } from './migrations/1766400000000-initial-schema';
import { ParsedGeometryId1766500000000 } from './migrations/1766500000000-parsed-geometry-id';
import { RelationalPhase11766600000000 } from './migrations/1766600000000-relational-phase1';
import { RelationalPhase21766700000000 } from './migrations/1766700000000-relational-phase2';
import { Detonations1766800000000 } from './migrations/1766800000000-detonations';
import { Positions1766900000000 } from './migrations/1766900000000-positions';
import { Tracks1767000000000 } from './migrations/1767000000000-tracks';
import { ShotAimOff1767100000000 } from './migrations/1767100000000-shot-aim-off';
import { PracticeGoals1767200000000 } from './migrations/1767200000000-practice-goals';
import * as env from '../config/env';
import { migrate } from './migrate';
import { importJson } from './json-import';
import { DATA_DIR } from '../common/storage';
import { DbError, StartupError, UnreadableRowError, isDbFailure, toDbError } from './errors';

export { DbError, StartupError, UnreadableRowError, isDbFailure, toDbError };

export const CONNECT_BUDGET_MS = 7000;
const RETRY_PAUSE_MS = 250;
const ALL_ENTITIES = [...CORE_ENTITIES, ...MATCH_ENTITIES];
const SCHEMA_PATTERN = /^[a-z_][a-z0-9_]{0,62}$/;
/** Failures that retrying can't fix: refused login, missing database. */
const FATAL_CODES = new Set(['28P01', '28000', '3D000']);

export interface Tx {
  em: EntityManager;
  /** Runs after the transaction committed, in registration order. */
  afterCommit(cb: () => void | Promise<void>): void;
}

/** TypeORM's own logger would print queries and their parameters, which hold stored content. */
class SilentLogger implements Logger {
  logQuery() {}
  logQueryError() {}
  logQuerySlow() {}
  logSchemaBuild() {}
  logMigration() {}
  log() {}
}

export function schemaFromEnv(): string {
  return env.databaseSchema()?.trim() || 'public';
}

export class Database {
  constructor(
    readonly ds: DataSource,
    readonly schema: string,
  ) {}

  repo<E extends ObjectLiteral>(entity: EntityTarget<E>) {
    return this.ds.getRepository(entity);
  }

  /**
   * Every write goes through here: one transaction, one error mapping. Database failures become a
   * DbError without content. Application errors thrown by `work` pass through unchanged.
   */
  async tx<T>(work: (t: Tx) => Promise<T>, manager: EntityManager = this.ds.manager): Promise<T> {
    const callbacks: Array<() => void | Promise<void>> = [];
    let result: T;
    try {
      result = await manager.transaction((em) =>
        work({ em, afterCommit: (cb) => void callbacks.push(cb) }),
      );
    } catch (e) {
      throw isDbFailure(e) ? toDbError(e, 'saving') : e;
    }
    for (const cb of callbacks) await cb();
    return result;
  }

  async close(): Promise<void> {
    if (this.ds.isInitialized) await this.ds.destroy();
  }

  async onApplicationShutdown(): Promise<void> {
    await this.close();
  }
}

function errorCode(e: any): string {
  const inner = e?.errors?.[0]; // AggregateError when localhost resolves to several addresses
  const code = e?.driverError?.code ?? e?.code ?? inner?.code;
  return typeof code === 'string' && code ? code : 'unknown';
}

function reasonFor(code: string): string {
  switch (code) {
    case 'ECONNREFUSED':
      return 'connection refused';
    case 'ENOTFOUND':
      return 'host not found';
    case '28P01':
    case '28000':
      return 'login refused';
    case '3D000':
      return 'no such database';
    default:
      return code;
  }
}

function connectFailure(url: string, code: string): StartupError {
  const u = new URL(url);
  const db = decodeURIComponent(u.pathname.replace(/^\//, ''));
  return new StartupError(
    `Could not connect to PostgreSQL at ${u.hostname}:${u.port || '5432'}, database ${db} ` +
      `(${reasonFor(code)}). Check DATABASE_URL in backend/.env.`,
  );
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function newDataSource(url: string, schema: string, connectTimeoutMS: number): DataSource {
  return new DataSource({
    type: 'postgres',
    url,
    schema,
    entities: ALL_ENTITIES,
    migrations: [
      InitialSchema1766400000000,
      ParsedGeometryId1766500000000,
      RelationalPhase11766600000000,
      RelationalPhase21766700000000,
      Detonations1766800000000,
      Positions1766900000000,
      Tracks1767000000000,
      ShotAimOff1767100000000,
      PracticeGoals1767200000000,
    ],
    migrationsTableName: 'schema_migrations',
    migrationsTransactionMode: 'all',
    synchronize: false,
    migrationsRun: false,
    poolSize: 5,
    connectTimeoutMS,
    logging: false,
    logger: new SilentLogger(),
    extra: {
      options: `-c search_path=${schema}`,
      application_name: schema,
      query_timeout: 30000,
      keepAlive: true,
      allowExitOnIdle: true,
    },
  });
}

/** Reads the environment at call time. Retries for CONNECT_BUDGET_MS, then throws StartupError. */
export async function openDatabase(dataDir: string = DATA_DIR): Promise<Database> {
  const url = env.databaseUrl()?.trim();
  if (!url) {
    throw new StartupError('DATABASE_URL is not set. Add it to backend/.env, see README.md "Database".');
  }
  const schema = schemaFromEnv();
  if (!SCHEMA_PATTERN.test(schema)) {
    throw new StartupError(
      'DATABASE_SCHEMA must use lowercase letters, digits and underscores only, ' +
        'start with a letter or underscore, and be at most 63 characters long.',
    );
  }

  const started = Date.now();
  let ds: DataSource | undefined;
  let lastCode = 'unknown';
  while (true) {
    const remaining = CONNECT_BUDGET_MS - (Date.now() - started);
    if (remaining <= 0) break;
    ds = newDataSource(url, schema, Math.min(5000, remaining));
    try {
      await ds.initialize();
      break;
    } catch (e) {
      lastCode = errorCode(e);
      if (ds.isInitialized) await ds.destroy().catch(() => {});
      ds = undefined;
      if (FATAL_CODES.has(lastCode)) break;
      await sleep(Math.min(RETRY_PAUSE_MS, Math.max(0, CONNECT_BUDGET_MS - (Date.now() - started))));
    }
  }
  if (!ds) throw connectFailure(url, lastCode);

  (ds.driver as PostgresDriver).master.on('error', (e: any) => {
    console.error(`PostgreSQL connection error (${e?.code ?? 'unknown'})`);
  });

  const db = new Database(ds, schema);
  try {
    await runStartup(db, dataDir);
  } catch (e) {
    await db.close().catch(() => {});
    throw e instanceof StartupError ? e : isDbFailure(e) ? toDbError(e, 'starting') : e;
  }
  return db;
}

/**
 * Startup work on a dedicated runner, serialised across processes by an advisory lock (X-1).
 * The one-time JSON import runs inside it, on the same runner.
 */
export async function runStartup(db: Database, dataDir: string = DATA_DIR): Promise<void> {
  const runner: QueryRunner = db.ds.createQueryRunner();
  const lockKey = `${db.schema}:cs2coach-startup`;
  let locked = false;
  try {
    await runner.query('SELECT pg_advisory_lock(hashtext($1))', [lockKey]); // X-1
    locked = true;
    // Under the lock: two concurrent CREATE SCHEMA IF NOT EXISTS can collide.
    if (db.schema !== 'public') await runner.createSchema(db.schema, true);
    await migrate(db, runner);
    await importJson(db, runner, dataDir);
  } finally {
    if (locked) {
      await runner.query('SELECT pg_advisory_unlock(hashtext($1))', [lockKey]).catch(() => {}); // X-1
    }
    await runner.release();
  }
}
