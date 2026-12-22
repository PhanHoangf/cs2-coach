import './helpers/temp-data-dir';
import './helpers/temp-database';
import { dbForSchema, freshSchemaEnv, resetDb, testDb } from './helpers/temp-database';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { SteamStateRow } from '../src/db/entities';
import { SteamAuthGuard } from '../src/steam/auth.guard';
import { emptyState, SteamStore } from '../src/steam/steam-store';

const ME = '76561198000000001';
const CODE = 'CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2xK';
const BACKEND = path.join(__dirname, '..');

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// TS-87
test('bootstrap: the real module starts, resets interrupted downloads and closes [TS-87]', async (t) => {
  await resetDb();
  const db = await testDb();
  const state = emptyState();
  state.identity = { steamId: ME, name: 'Me', signedInAt: '2026-12-21T00:00:00Z' };
  state.matches[CODE] = {
    shareCode: CODE,
    matchId: '1',
    foundAt: '2026-12-01T00:00:00Z',
    status: 'downloading',
  };
  await db.repo(SteamStateRow).insert({ id: 1, state, refreshTokenEnc: null, authCodeEnc: null });

  const savedPort = process.env.PORT;
  process.env.PORT = '3199';
  t.after(() => {
    if (savedPort === undefined) delete process.env.PORT;
    else process.env.PORT = savedPort;
  });

  // The app opens its own pool on the same schema, so the test's database stays open.
  const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  let closed = false;
  t.after(async () => {
    if (!closed) await app.close();
  });

  let status = '';
  for (let i = 0; i < 50 && status !== 'available'; i++) {
    const row = await db.repo(SteamStateRow).findOneBy({ id: 1 });
    status = row?.state.matches[CODE]?.status ?? '';
    if (status !== 'available') await sleep(100);
  }
  assert.equal(status, 'available');

  // An APP_GUARD class has no token of its own, so the instance is found in the module container.
  let guard: SteamAuthGuard | undefined;
  for (const mod of (app as any).container.getModules().values()) {
    for (const w of mod.providers.values()) {
      if (w.metatype === SteamAuthGuard && w.instance) guard = w.instance;
    }
  }
  assert.ok(guard, 'the guard instance exists');
  const ctx: any = {
    switchToHttp: () => ({
      getRequest: () => ({ headers: { host: '127.0.0.1:3199' }, method: 'GET', path: '/api/demos' }),
    }),
  };
  const result = guard.canActivate(ctx);
  assert.equal(typeof (result as any)?.then, 'undefined', 'canActivate must not return a Promise');
  assert.equal(result, true);

  await app.close();
  closed = true;
});

interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
  ms: number;
}

/** Runs src/main.ts as a child. Every database key is set, so backend/.env cannot fill one in. */
function runMain(env: Record<string, string>): Run {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs2coach-boot-'));
  const started = Date.now();
  try {
    const r = spawnSync(
      process.execPath,
      ['-r', 'ts-node/register/transpile-only', 'src/main.ts'],
      {
        cwd: BACKEND,
        encoding: 'utf8',
        timeout: 30000,
        env: { ...process.env, PORT: '0', DATA_DIR: dataDir, HOST: '', ...env },
      },
    );
    return { code: r.status, stdout: r.stdout, stderr: r.stderr, ms: Date.now() - started };
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

// TS-88
test('bootstrap: the process refuses to start without DATABASE_URL [TS-88]', () => {
  const r = runMain({ DATABASE_URL: '', DATABASE_SCHEMA: '', STEAM_SECRET_KEY: '' });
  assert.equal(r.code, 1, r.stderr);
  assert.ok(r.ms < 10000, `took ${r.ms} ms`);
  assert.match(r.stderr, /DATABASE_URL is not set/);
  assert.ok(!r.stdout.includes('listening'));
});

// TS-89
test('bootstrap: the process refuses to start when the server is unreachable [TS-89]', () => {
  const r = runMain({
    DATABASE_URL: 'postgres://cs2user:Secr3tPw@127.0.0.1:1/cs2coach',
    DATABASE_SCHEMA: '',
    STEAM_SECRET_KEY: '',
  });
  assert.equal(r.code, 1, r.stderr);
  assert.ok(r.ms >= 5000 && r.ms < 12000, `took ${r.ms} ms`);
  assert.match(r.stderr, /127\.0\.0\.1:1/);
  assert.match(r.stderr, /cs2coach/);
  assert.ok(!r.stdout.includes('Secr3tPw') && !r.stderr.includes('Secr3tPw'));
});

// TS-90
test('bootstrap: the process refuses to start with a wrong key [TS-90]', async () => {
  const schemaEnv = freshSchemaEnv();
  const db = await dbForSchema(schemaEnv.DATABASE_SCHEMA);
  const store = await SteamStore.open(db);
  await store.update((s) => {
    s.identity = { steamId: ME, name: 'Me', signedInAt: '2026-12-21T00:00:00Z' };
    s.gc = { refreshToken: 'tok-a', connectedAt: '2026-12-21T00:00:00Z', logonId: 7 };
    s.fetch.authCode = 'ABCD-EFGHJ-KLMN';
  });
  const raw = async () => {
    const row = await db.repo(SteamStateRow).findOneBy({ id: 1 });
    return row && { state: row.state, refreshTokenEnc: row.refreshTokenEnc, authCodeEnc: row.authCodeEnc };
  };
  const before = await raw();
  assert.ok(before?.refreshTokenEnc);

  const wrong = Buffer.alloc(32, 9).toString('base64');
  const r = runMain({ ...schemaEnv, STEAM_SECRET_KEY: wrong });
  assert.equal(r.code, 1, r.stderr);
  assert.match(r.stderr, /STEAM_SECRET_KEY/);
  for (const key of [wrong, schemaEnv.STEAM_SECRET_KEY]) {
    assert.ok(!r.stderr.includes(key) && !r.stdout.includes(key));
  }
  assert.ok(!r.stdout.includes('listening'));
  assert.deepEqual(await raw(), before);
});
