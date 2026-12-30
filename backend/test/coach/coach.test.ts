import '../helpers/temp-data-dir';
import { resetDb, testDb } from '../helpers/temp-database';
import { failWrites } from '../helpers/fail-writes';
import { insertDemo } from '../helpers/rows';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NotFoundException } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { CoachService } from '../../src/coach/coach.service';
import { FakeModel, coachMatch } from '../helpers/fake-model';
import * as coachStore from '../../src/coach/coach-store';
import { DbError } from '../../src/db/database';
import { CoachBlockRow, CoachReviewRow, CoachTurnRow, DemoRow } from '../../src/db/entities';
import { DIRS } from '../../src/common/storage';

const ME = '76561198000000001';
const OTHER = '76561198000000002';

const SAVE_ERROR = 'The answer could not be saved. The database is not reachable. Try again.';

/** A coach with a fake model, and a record of what the caller of an exchange sees. */
async function setup(...demoIds: string[]) {
  await resetDb();
  const db = await testDb();
  for (const id of demoIds) await insertDemo(db, { id });
  const demos = { match: async (_id: string) => coachMatch(ME) };
  const fake = new FakeModel();
  const coach = new CoachService(demos as any, db, fake);
  const events: string[] = [];
  /** What was stored when an exchange resolved. */
  const atDone: unknown[] = [];
  const text = (delta: string) => events.push(`text ${delta}`);
  const record = async (id: string, exchange: Promise<unknown>) => {
    try {
      await exchange;
      events.push('done');
      atDone.push(await coach.view(id));
    } catch (e) {
      events.push(`error ${(e as Error).message}`);
    }
  };
  const answer = (answerText: string | unknown[]) => {
    fake.content = (typeof answerText === 'string' ? [{ type: 'text', text: answerText }] : answerText) as any;
  };
  const report = (id: string, a: string | unknown[]) => (answer(a), record(id, coach.report(id, ME, text)));
  const chat = (id: string, question: string, a: string) => (answer(a), record(id, coach.chat(id, question, text)));
  const row = async (id: string) => (await coachStore.readReview(db.ds.manager, id)) ?? undefined;
  return { coach, db, demos, fake, events, atDone, report, chat, row };
}

const NOT_SAVED = /^error .*could not be saved/;

test('BUG-5: a review or chat answer is stored before the stream says done [TS-65]', async () => {
  const { events, atDone, report, chat, row } = await setup('ok');
  const content = [{ type: 'thinking', thinking: 't', signature: 'sig-1' }, { type: 'text', text: 'Review' }];
  await report('ok', content);
  assert.deepEqual(await row('ok'), { steamId: ME, report: 'Review', reportContent: content, chat: [] });
  await chat('ok', 'Why?', 'Because');
  assert.deepEqual(events, ['text Review', 'done', 'text Because', 'done']);
  assert.deepEqual(atDone, [
    { steamId: ME, report: 'Review', chat: [] },
    { steamId: ME, report: 'Review', chat: [{ role: 'user', text: 'Why?' }, { role: 'assistant', text: 'Because' }] },
  ]);
  assert.equal(fs.readFileSync(path.join(DIRS.reports, 'ok.md'), 'utf8'), 'Review');
});

test('chat appends and leaves reportContent unchanged [TS-66]', async () => {
  const { fake, report, chat, row } = await setup('d');
  const content = [{ type: 'thinking', thinking: 't', signature: 'sig-1' }, { type: 'text', text: 'Review' }];
  await report('d', content);
  await chat('d', 'why?', 'Because');
  const state: any = await row('d');
  assert.deepEqual(state.reportContent, content);
  assert.deepEqual(state.chat, [
    { role: 'user', content: 'why?' },
    { role: 'assistant', content: [{ type: 'text', text: 'Because' }] },
  ]);
  const second = fake.requests[1].messages;
  assert.deepEqual(second[1], { role: 'assistant', content });
  assert.equal(second[second.length - 1].content, 'why?');
});

test('chat on a review whose digest changed replays the stored blocks unchanged', async () => {
  const { demos, fake, events, report, chat } = await setup('old');
  const content = [{ type: 'thinking', thinking: 't', signature: 'sig-1' }, { type: 'text', text: 'Review' }];
  await report('old', content);
  demos.match = async () => ({ ...coachMatch(ME), map: 'de_other' });
  await chat('old', 'why?', 'Because');
  const [first, second] = fake.requests;
  assert.notDeepEqual(second.system, first.system);
  // The stored blocks go out unchanged: the API decides which ones still match.
  assert.deepEqual(second.messages[1], { role: 'assistant', content });
  assert.equal(events.at(-1), 'done');
});

test('BUG-5: a review or chat answer that cannot be stored ends with an error, not done [TS-67]', async (t) => {
  const { coach, db, events, report, chat, row } = await setup('locked');
  await report('locked', 'Review');
  const before = await coach.view('locked');
  events.length = 0;
  const writes = failWrites(t, db);
  await chat('locked', 'Why?', 'Because');
  await report('locked', 'New review');
  writes.release();
  assert.deepEqual(events.filter((e) => e.startsWith('error')), [`error ${SAVE_ERROR}`, `error ${SAVE_ERROR}`]);
  assert.equal(events.includes('done'), false);
  assert.match(events[1], NOT_SAVED);
  assert.deepEqual(await coach.view('locked'), before);
  assert.equal((await row('locked') as any).report, 'Review');
});

test('BUG-5: a review whose .md copy cannot be written is still stored', async () => {
  const { coach, events, report } = await setup('copy');
  fs.mkdirSync(path.join(DIRS.reports, 'copy.md'), { recursive: true }); // writing to a folder fails
  await report('copy', 'Review');
  assert.deepEqual(events, ['text Review', 'done']);
  assert.equal((await coach.view('copy')).report, 'Review');
});

test('BUG-7: a stored review that cannot be read is reported, and never replaced [TS-68]', async () => {
  const { coach, db, fake, events, report, chat, row } = await setup('busy');
  const stored = async () => [
    await db.repo(CoachReviewRow).find(),
    await db.repo(CoachTurnRow).find(),
    await db.repo(CoachBlockRow).find(),
  ];
  // A review without turn 0, then one whose turn 0 is a chat turn.
  const breakIt = [
    async () => {},
    () =>
      db.repo(CoachTurnRow).insert({ demoId: 'busy', ordinal: 0, kind: 'chat', role: 'user' }),
  ];
  await db.repo(CoachReviewRow).insert({ demoId: 'busy', steamId: ME, report: 'r' });
  for (const damage of breakIt) {
    await damage();
    const broken = await stored();
    events.length = 0;
    await assert.rejects(coach.view('busy'), /damaged/);
    await report('busy', 'New review');
    await chat('busy', 'How?', 'Like this');
    assert.equal(events.length, 2);
    for (const e of events) assert.match(e, /^error .*review.*damaged/);
    assert.equal(fake.requests.length, 0);
    assert.deepEqual(await stored(), broken);
  }
});

test('a connection error is never "no data" [TS-63]', async (t) => {
  const { coach, db, fake, events, report } = await setup('conn');
  const refused = Object.assign(new Error('x'), { code: 'ECONNREFUSED' });
  t.mock.method(coachStore, 'readReview', () => Promise.reject(refused));
  await assert.rejects(coach.state('conn'), (e) => e instanceof DbError);
  await report('conn', 'Review');
  assert.equal(events.length, 1);
  assert.match(events[0], /^error /);
  assert.equal(fake.requests.length, 0);
});

test('a demo deleted during the stream gives the save error and no row [TS-69]', async () => {
  const { db, fake, events, report, row } = await setup('gone');
  let release!: () => void;
  fake.gate = new Promise<void>((r) => (release = r));
  const running = report('gone', 'Review');
  await db.repo(DemoRow).delete({ id: 'gone' });
  release();
  await running;
  assert.deepEqual(events, ['text Review', `error ${SAVE_ERROR}`]);
  assert.equal(await row('gone'), undefined);
});

test('view without a row [TS-70]', async () => {
  const { coach } = await setup();
  assert.deepEqual(await coach.view('none'), { report: null, chat: [] });
});

test('BUG-8: the prompt and report routes answer 400, not 500, when the player is not in the match', async () => {
  const { CoachController } = require('../../src/coach/coach.controller');
  const demos = { match: async () => ({ players: [{ steamId: ME }] }) };
  const coach = { prompt: () => 'text', report: async () => assert.fail('must not start a report') };
  const controller = new CoachController(coach, demos);
  assert.equal(await controller.prompt('d', ME), 'text');
  for (const steamId of [OTHER, 'abc'])
    await assert.rejects(controller.prompt('d', steamId), (e: any) => e.getStatus() === 400 && /not in this match/.test(e.message));
  await assert.rejects(controller.report('d', 'abc', {} as any), (e: any) => e.getStatus() === 400);
});

test('a second request for a demo is rejected while one is running', async () => {
  const { fake, events, report, chat, row } = await setup('busy', 'other');
  await report('busy', 'Review');
  await report('other', 'Review');
  events.length = 0;
  let release!: () => void;
  fake.gate = new Promise<void>((r) => (release = r));
  const first = chat('busy', 'first?', 'One');
  await chat('busy', 'second?', 'Two');
  await report('busy', 'Again');
  assert.equal(events.filter((e) => /still answering/.test(e)).length, 2);
  const elsewhere = chat('other', 'fine?', 'Yes');
  release();
  await Promise.all([first, elsewhere]);
  assert.equal(events.filter((e) => e === 'done').length, 2);
  assert.deepEqual(((await row('busy')) as any).chat[0], { role: 'user', content: 'first?' });
  await chat('busy', 'next?', 'Three');
  assert.equal(events.at(-1), 'done');
});

test('a match that cannot be read after the stream opened ends with an error', async () => {
  const { demos, fake, events, report, chat } = await setup('queued');
  await report('queued', 'Review');
  events.length = 0;
  demos.match = async () => {
    throw new NotFoundException('Demo is queued');
  };
  await chat('queued', 'Why?', 'Because');
  await report('queued', 'Again');
  assert.deepEqual(events, ['error Demo is queued', 'error Demo is queued']);
  assert.equal(fake.requests.length, 1);
});

test('the stream sends the text, then exactly one done or error event', async (t) => {
  const { CoachController } = require('../../src/coach/coach.controller');
  const { coach, demos, fake } = await setup('sse');
  t.mock.method(console, 'error', () => {});
  const controller = new CoachController(coach, demos);
  fake.content = [{ type: 'text', text: 'Review' }];
  const call = async (run: (res: unknown) => Promise<void>) => {
    const sent: unknown[] = [];
    let ends = 0;
    await run({
      setHeader: () => {},
      flushHeaders: () => {},
      write: (line: string) => sent.push(JSON.parse(line.replace(/^data: /, ''))),
      end: () => ends++,
    });
    assert.equal(ends, 1);
    return sent;
  };
  assert.deepEqual(await call((res) => controller.chat('sse', { message: 'Why?' }, res)), [
    { type: 'error', message: 'Generate the review first.' },
  ]);
  assert.deepEqual(await call((res) => controller.report('sse', ME, res)), [
    { type: 'text', text: 'Review' },
    {
      type: 'done',
      stopReason: 'end_turn',
      truncated: false,
      model: 'm',
      usage: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 },
    },
  ]);
});
