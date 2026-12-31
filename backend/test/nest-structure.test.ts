import './helpers/temp-data-dir';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { ExpressAdapter } from '@nestjs/platform-express';
import { AppModule } from '../src/app.module';
import { AppExceptionFilter } from '../src/common/app-exception.filter';
import { createValidationPipe } from '../src/common/validation';
import { CoachController } from '../src/coach/coach.controller';
import { CoachModule } from '../src/coach/coach.module';
import { CoachService } from '../src/coach/coach.service';
import { CoachChatDto } from '../src/coach/dto/coach-chat.dto';
import { DemosController } from '../src/demos/demos.controller';
import { DemosModule } from '../src/demos/demos.module';
import { DemosService } from '../src/demos/demos.service';
import { GoalsController } from '../src/goals/goals.controller';
import { GoalsModule } from '../src/goals/goals.module';
import { GoalsService } from '../src/goals/goals.service';
import { DbError, UnreadableRowError } from '../src/db/errors';
import { schemaFromEnv } from '../src/db/database';
import { ResolvePlayerPipe } from '../src/settings/resolve-player.pipe';
import { SettingsController } from '../src/settings/settings.controller';
import { SettingsModule } from '../src/settings/settings.module';
import { SettingsService } from '../src/settings/settings.service';
import { AuthController } from '../src/steam/auth/auth.controller';
import { SteamAuthGuard } from '../src/steam/auth/auth.guard';
import { appOrigin, AuthService } from '../src/steam/auth/auth.service';
import { ConnectDto } from '../src/steam/valve/dto/connect.dto';
import { SaveValveConfigDto } from '../src/steam/valve/dto/save-valve-config.dto';
import { QrLoginService } from '../src/steam/gc/qr-login.service';
import { SteamModule } from '../src/steam/steam.module';
import { SteamStore } from '../src/steam/state/steam-store';
import { ValveController } from '../src/steam/valve/valve.controller';
import { ValveService } from '../src/steam/valve/valve.service';
import * as env from '../src/config/env';
import { MatchData } from '../src/types';

const ME = '76561198000000001';
const OTHER = '76561198000000002';
const SHARE_CODE = 'CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2xK';

const meta = (key: string, m: object): any[] => Reflect.getMetadata(key, m) ?? [];
/** A provider's token: the class itself, or `provide` of a factory provider (T-14). */
const token = (p: any) => (p && typeof p === 'object' && 'provide' in p ? p.provide : p);

// TS-99
test('nest layout: each service and controller is in exactly one module, imports resolve [TS-99]', () => {
  assert.deepEqual(meta('controllers', AppModule), []);
  const appProviders = meta('providers', AppModule);
  assert.equal(appProviders.length, 3);
  const byToken = (t: unknown) => appProviders.find((p) => p.provide === t);
  assert.equal(byToken(APP_GUARD).useClass, SteamAuthGuard);
  assert.equal(typeof byToken(APP_PIPE).useFactory, 'function');
  assert.equal(byToken(APP_FILTER).useClass, AppExceptionFilter);

  const modules = [SettingsModule, DemosModule, SteamModule, CoachModule, GoalsModule];
  const home = new Map<unknown, unknown>();
  const place = (m: unknown, cls: unknown[]) =>
    cls.forEach((c) => {
      assert.ok(!home.has(c), `${(c as any).name} is in two modules`);
      home.set(c, m);
    });
  for (const m of modules) {
    place(m, meta('providers', m).map(token));
    place(m, meta('controllers', m));
  }
  const expected: [unknown, unknown][] = [
    [SettingsService, SettingsModule], [SettingsController, SettingsModule],
    [DemosService, DemosModule], [DemosController, DemosModule],
    [SteamStore, SteamModule], [AuthService, SteamModule], [QrLoginService, SteamModule], [ValveService, SteamModule],
    [AuthController, SteamModule], [ValveController, SteamModule],
    [CoachService, CoachModule], [CoachController, CoachModule],
    [GoalsService, GoalsModule], [GoalsController, GoalsModule],
  ];
  for (const [c, m] of expected) assert.equal(home.get(c), m, (c as any).name);

  // Every constructor parameter that is a class comes from the same module or a direct import.
  const available = (m: any) => {
    const set = new Set<unknown>(meta('providers', m).map(token));
    for (const i of meta('imports', m)) for (const e of meta('exports', i)) set.add(e);
    return set;
  };
  const check = (m: unknown, cls: any) => {
    for (const p of Reflect.getMetadata('design:paramtypes', cls) ?? []) {
      if ([Object, Boolean, String, Number].includes(p) || p.name === 'Database') continue;
      assert.ok(available(m).has(p), `${cls.name} needs ${p.name}`);
    }
  };
  for (const [c, m] of home) check(m, c);
  check(DemosModule, ResolvePlayerPipe);
  check(CoachModule, ResolvePlayerPipe);

  assert.ok(meta('exports', SteamModule).includes(SteamStore));
  // No cycle in the import graph.
  const visit = (m: any, stack: unknown[]) => {
    assert.ok(!stack.includes(m), 'import cycle');
    for (const i of meta('imports', m)) visit(i, [...stack, m]);
  };
  visit(AppModule, []);
});

// TS-100
const pipe = createValidationPipe();
const run = (metatype: unknown, value: unknown) => pipe.transform(value, { type: 'body', metatype: metatype as any, data: undefined });
const rejection = async (metatype: unknown, value: unknown, message: string) => {
  await assert.rejects(run(metatype, value), (e: any) => {
    assert.ok(e instanceof BadRequestException);
    assert.deepEqual(e.getResponse(), { statusCode: 400, message, error: 'Bad Request' });
    return true;
  });
};

test('nest dto: save-config messages are the same as before [TS-100]', async () => {
  await rejection(SaveValveConfigDto, {}, 'Match-history code must look like XXXX-XXXXX-XXXX');
  await rejection(SaveValveConfigDto, { authCode: 'ABCD-EFGHJ-KLMN' }, 'Share code must look like CSGO-xxxxx-xxxxx-xxxxx-xxxxx-xxxxx');
  const ok = { authCode: 'ABCD-EFGHJ-KLMN', shareCode: 'x' };
  assert.deepEqual(await run(SaveValveConfigDto, ok), ok);
  await assert.rejects(run(SaveValveConfigDto, { authCode: 12345 }), (e: any) => !JSON.stringify(e.getResponse()).includes('12345'));
});

test('nest dto: connect and chat messages are the same as before [TS-100]', async () => {
  await rejection(ConnectDto, {}, 'Acknowledge the warning first');
  await rejection(ConnectDto, { acknowledgedRisks: 'true' }, 'Acknowledge the warning first');
  const ack = { acknowledgedRisks: true };
  assert.deepEqual(await run(ConnectDto, ack), ack);
  for (const body of [{}, { message: '   ' }, { message: 5 }]) await rejection(CoachChatDto, body, 'Empty message');
  const hi = { message: ' hi ' };
  assert.deepEqual(await run(CoachChatDto, hi), hi);
  const inline = { a: 1 };
  assert.deepEqual(await run(Object, inline), inline);
});

// TS-101
test('nest pipe: a given steamId wins, otherwise the signed-in player [TS-101]', async () => {
  const withMe = new ResolvePlayerPipe({ get: () => ({ steamId: ME }) } as any);
  assert.equal(withMe.transform(OTHER), OTHER);
  for (const v of [undefined, '', null]) assert.equal(withMe.transform(v), ME);
  const noOne = new ResolvePlayerPipe({ get: () => ({ steamId: null }) } as any);
  const body = { statusCode: 400, message: 'Pick your player first', error: 'Bad Request' };
  for (const [p, v] of [[noOne, undefined], [withMe, ['a', 'b']], [noOne, ['a', 'b']], [withMe, 5], [noOne, 5]] as const)
    assert.throws(() => p.transform(v), (e: any) => e instanceof BadRequestException && assert.deepStrictEqual(e.getResponse(), body) === undefined);
});

// TS-102
test('nest controllers: the same values reach the services [TS-102]', async () => {
  const calls: unknown[][] = [];
  const coachCtl = new CoachController({ chat: async (...a: unknown[]) => void calls.push(a) } as any, {} as any);
  const res = { setHeader() {}, flushHeaders() {}, write() {}, end() {} };
  await coachCtl.chat('d', { message: ' hi ' }, res as any);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].slice(0, 2), ['d', 'hi']);
  assert.equal(typeof calls[0][2], 'function'); // the text callback

  const m = {
    version: 1, rankType: null, demoId: 'x', map: 'de_test', tickRate: 64,
    players: [ME, OTHER].map((s) => ({ steamId: s, name: s, team: 'A' })),
    rounds: [], kills: [], hurts: [], blinds: [], utility: [], walkable: [], bounds: { minX: 0, maxX: 1, minY: 0, maxY: 1 },
  } as unknown as MatchData;
  const demosCtl = new DemosController({ match: async () => m } as any);
  assert.equal((await demosCtl.deaths('d', ME)).steamId, ME);

  const saved: unknown[][] = [];
  const valveCtl = new ValveController({ saveConfig: (...a: unknown[]) => (saved.push(a), 'ok') } as any, {} as any);
  valveCtl.saveConfig({ authCode: 'ABCD-EFGHJ-KLMN', shareCode: SHARE_CODE });
  assert.deepEqual(saved, [['ABCD-EFGHJ-KLMN', SHARE_CODE]]);
});

// TS-103
function fakeRes(headersSent = false) {
  const r: any = { headersSent, calls: [] as string[], body: undefined, code: undefined };
  r.status = (c: number) => ((r.code = c), r);
  r.json = (b: unknown) => ((r.body = b), r.calls.push('json'), r);
  r.send = (b: unknown) => ((r.body = typeof b === 'string' ? JSON.parse(b) : b), r.calls.push('send'), r);
  r.end = () => (r.calls.push('end'), r);
  r.setHeader = () => r;
  r.getHeader = () => undefined;
  return r;
}
function runFilter(error: unknown, res: any) {
  const lines: string[] = [];
  const orig = console.error;
  console.error = (...a: unknown[]) => void lines.push(a.join(' '));
  try {
    const host: any = { switchToHttp: () => ({ getResponse: () => res, getRequest: () => ({}) }), getArgByIndex: (i: number) => [{}, res][i], getType: () => 'http' };
    new AppExceptionFilter(new ExpressAdapter()).catch(error, host);
  } finally {
    console.error = orig;
  }
  return lines;
}

test('nest filter: existing statuses and bodies stay, storage errors answer a safe 500 [TS-103]', () => {
  let res = fakeRes();
  runFilter(new BadRequestException('Pick your player first'), res);
  assert.equal(res.code, 400);
  assert.deepEqual(res.body, { statusCode: 400, message: 'Pick your player first', error: 'Bad Request' });

  res = fakeRes();
  runFilter(new UnauthorizedException('Sign in with Steam first'), res);
  assert.equal(res.code, 401);
  assert.deepEqual(res.body, { statusCode: 401, message: 'Sign in with Steam first', error: 'Unauthorized' });

  res = fakeRes();
  const lines = runFilter(new DbError('ECONNREFUSED', 'saving'), res);
  assert.equal(res.code, 500);
  assert.deepEqual(res.body, { statusCode: 500, message: 'Internal server error' });
  assert.deepEqual(lines, ['DbError: Database error (ECONNREFUSED) while saving']);
  assert.ok(!lines[0].includes('\n    at '));

  res = fakeRes(true);
  runFilter(new DbError('ECONNREFUSED', 'saving'), res);
  assert.deepEqual(res.calls, ['end']);

  res = fakeRes();
  runFilter(new UnreadableRowError('Steam state'), res);
  assert.equal(res.code, 500);
  assert.deepEqual(res.body, { statusCode: 500, message: 'Internal server error' });

  res = fakeRes();
  const origErr = process.stderr.write;
  process.stderr.write = (() => true) as any; // Nest's default handler logs the unknown error
  try {
    runFilter(new Error('x'), res);
  } finally {
    process.stderr.write = origErr;
  }
  assert.equal(res.code, 500);
  assert.deepEqual(res.body, { statusCode: 500, message: 'Internal server error' });
});

// TS-104
test('nest config: environment values are read at call time [TS-104]', () => {
  const keys = ['APP_ORIGIN', 'DATABASE_SCHEMA', 'STEAM_API_KEY'];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  try {
    process.env.APP_ORIGIN = 'http://a.example/';
    assert.equal(appOrigin(), 'http://a.example');
    process.env.APP_ORIGIN = 'http://b.example';
    assert.equal(appOrigin(), 'http://b.example');
    delete process.env.APP_ORIGIN;
    assert.equal(appOrigin(), 'http://localhost:4310');

    process.env.DATABASE_SCHEMA = ' x ';
    assert.equal(schemaFromEnv(), 'x');
    delete process.env.DATABASE_SCHEMA;
    assert.equal(schemaFromEnv(), 'public');

    process.env.STEAM_API_KEY = 'k1';
    assert.equal(env.steamApiKey(), 'k1');
    process.env.STEAM_API_KEY = 'k2';
    assert.equal(env.steamApiKey(), 'k2');
  } finally {
    for (const k of keys) saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]);
  }
});
