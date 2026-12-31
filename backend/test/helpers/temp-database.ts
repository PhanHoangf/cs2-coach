// Gives each test process its own throwaway schema inside TEST_DATABASE_URL.
// Import it after './temp-data-dir', before any module that opens the database.
import { after } from 'node:test';
import * as fs from 'fs';
import * as path from 'path';
import { parseEnv } from 'util';
import { DataSource } from 'typeorm';
import { Database, openDatabase } from '../../src/db/database';
import { DemoRow, JsonImportRow, PracticeGoalRow, SettingsRow, SteamStateRow } from '../../src/db/entities';

export const TEST_STEAM_SECRET_KEY = Buffer.alloc(32, 7).toString('base64');

const LEFTOVER_MAX_AGE_S = 3600;
const NAME_PATTERN = /^cs2coach_test_(\d+)_/;

function sameDatabase(a: string, b: string): boolean {
  try {
    const x = new URL(a);
    const y = new URL(b);
    return (
      x.hostname === y.hostname &&
      (x.port || '5432') === (y.port || '5432') &&
      x.pathname === y.pathname
    );
  } catch {
    return false;
  }
}

/** Takes only TEST_DATABASE_URL (and DATABASE_URL for the safety check) from the file text. */
export function resolveTestDatabaseUrl(
  env: Record<string, string | undefined>,
  envFileText: string,
): string {
  const file = parseEnv(envFileText);
  const url = env.TEST_DATABASE_URL?.trim() || file.TEST_DATABASE_URL?.trim();
  if (!url) throw new Error('TEST_DATABASE_URL is not set (see README.md, Tests)');
  const real = env.DATABASE_URL?.trim() || file.DATABASE_URL?.trim();
  if (real && sameDatabase(url, real)) {
    throw new Error(
      'TEST_DATABASE_URL points at the same database as DATABASE_URL. Use a separate test database.',
    );
  }
  return url;
}

function readEnvFile(): string {
  try {
    return fs.readFileSync(path.join(__dirname, '..', '..', '.env'), 'utf8');
  } catch {
    return '';
  }
}

function newSchemaName(): string {
  const rand = Math.random().toString(36).slice(2, 8).padEnd(6, '0');
  return `cs2coach_test_${Math.floor(Date.now() / 1000)}_${process.pid}_${rand}`;
}

const testUrl = resolveTestDatabaseUrl(process.env, readEnvFile());
process.env.DATABASE_URL = testUrl;
process.env.DATABASE_SCHEMA = newSchemaName();
process.env.STEAM_SECRET_KEY = TEST_STEAM_SECRET_KEY;

const ownSchemas = new Set<string>([process.env.DATABASE_SCHEMA]);
const opened = new Set<Database>();
let shared: Promise<Database> | undefined;
let swept: Promise<void> | undefined;

/** Drops schemas of earlier crashed runs once they are more than an hour old (X-3). */
export function dropLeftoverSchemas(): Promise<void> {
  swept ??= (async () => {
    const ds = new DataSource({
      type: 'postgres',
      url: testUrl,
      logging: false,
    });
    await ds.initialize();
    const runner = ds.createQueryRunner();
    try {
      const rows: Array<{ nspname: string }> = await runner.query(
        "SELECT nspname FROM pg_namespace WHERE nspname LIKE 'cs2coach_test\\_%'", // X-3
      );
      const now = Math.floor(Date.now() / 1000);
      for (const { nspname } of rows) {
        const m = NAME_PATTERN.exec(nspname);
        if (m && now - Number(m[1]) > LEFTOVER_MAX_AGE_S) {
          await runner.dropSchema(nspname, true, true).catch(() => {});
        }
      }
    } finally {
      await runner.release();
      await ds.destroy();
    }
  })();
  return swept;
}

async function open(schema?: string): Promise<Database> {
  await dropLeftoverSchemas();
  const saved = process.env.DATABASE_SCHEMA;
  if (schema) process.env.DATABASE_SCHEMA = schema;
  // openDatabase reads the environment before its first await, so restoring at once is safe.
  const pending = openDatabase();
  process.env.DATABASE_SCHEMA = saved;
  const db = await pending;
  opened.add(db);
  return db;
}

/** The process-wide database on this process's schema, opened on first use. */
export function testDb(): Promise<Database> {
  shared ??= open();
  return shared;
}

/** Opens a database on another schema (concurrency, isolation and child-process tests). */
export function dbForSchema(name: string): Promise<Database> {
  ownSchemas.add(name);
  return open(name);
}

/** Environment for a spawned child with its own schema. The schema is dropped at the end. */
export function freshSchemaEnv(): {
  DATABASE_URL: string;
  DATABASE_SCHEMA: string;
  STEAM_SECRET_KEY: string;
} {
  const name = newSchemaName();
  ownSchemas.add(name);
  return {
    DATABASE_URL: testUrl,
    DATABASE_SCHEMA: name,
    STEAM_SECRET_KEY: TEST_STEAM_SECRET_KEY,
  };
}

/** Empties every table. The children of demos go with them (cascade). */
export async function resetDb(): Promise<void> {
  const db = await testDb();
  for (const entity of [DemoRow, SettingsRow, PracticeGoalRow, SteamStateRow, JsonImportRow]) {
    await db.ds.createQueryBuilder().delete().from(entity).execute();
  }
}

after(async () => {
  for (const db of opened) await db.close().catch(() => {});
  if (ownSchemas.size === 0) return;
  const ds = new DataSource({ type: 'postgres', url: testUrl, logging: false });
  await ds.initialize();
  const runner = ds.createQueryRunner();
  try {
    for (const name of ownSchemas) await runner.dropSchema(name, true, true).catch(() => {});
  } finally {
    await runner.release();
    await ds.destroy();
  }
});
