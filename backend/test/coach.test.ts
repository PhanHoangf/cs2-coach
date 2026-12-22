import './helpers/temp-data-dir';
import { lockFile, lockReads } from './helpers/lock-file';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { CoachService, StreamSink } from '../src/coach/coach.service';
import { DIRS } from '../src/storage';

const ME = '76561198000000001';
const OTHER = '76561198000000002';

/** A coach whose Claude always answers with `answer`, and a sink that records what the browser gets. */
function setup() {
  const coach = new CoachService({} as any);
  const fake = { answer: '' };
  Object.assign(coach, {
    system: () => [],
    client: {
      beta: {
        messages: {
          stream: () => ({
            on: (_event: string, onText: (delta: string) => void) => onText(fake.answer),
            finalMessage: async () => ({ stop_reason: 'end_turn', model: 'm', usage: {}, content: [{ type: 'text', text: fake.answer }] }),
          }),
        },
      },
    },
  });
  const events: string[] = [];
  /** What was stored at the moment of `done`. */
  const atDone: unknown[] = [];
  const sink = (id: string): StreamSink => ({
    text: (delta) => events.push(`text ${delta}`),
    done: () => {
      events.push('done');
      atDone.push(coach.view(id));
    },
    error: (message) => events.push(`error ${message}`),
  });
  const report = (id: string, answer: string) => ((fake.answer = answer), coach.report(id, ME, sink(id)));
  const chat = (id: string, question: string, answer: string) => ((fake.answer = answer), coach.chat(id, question, sink(id)));
  return { coach, events, atDone, report, chat };
}

const NOT_SAVED = /^error .*could not be saved/;

test('BUG-5: a review or chat answer is stored before the stream says done', async () => {
  const { events, atDone, report, chat } = setup();
  await report('ok', 'Review');
  await chat('ok', 'Why?', 'Because');
  assert.deepEqual(events, ['text Review', 'done', 'text Because', 'done']);
  assert.deepEqual(atDone, [
    { steamId: ME, report: 'Review', chat: [] },
    { steamId: ME, report: 'Review', chat: [{ role: 'user', text: 'Why?' }, { role: 'assistant', text: 'Because' }] },
  ]);
  assert.equal(fs.readFileSync(path.join(DIRS.reports, 'ok.md'), 'utf8'), 'Review');
});

test('BUG-5: a review or chat answer that cannot be stored ends with an error, not done', async (t) => {
  const { coach, events, report, chat } = setup();
  await report('locked', 'Review');
  const before = coach.view('locked');
  events.length = 0;
  lockFile(t, 'locked.chat.json');
  await chat('locked', 'Why?', 'Because');
  await report('locked', 'New review');
  assert.equal(events.length, 4);
  assert.equal(events[0], 'text Because');
  assert.match(events[1], NOT_SAVED);
  assert.equal(events[2], 'text New review');
  assert.match(events[3], NOT_SAVED);
  assert.deepEqual(coach.view('locked'), before);
});

test('BUG-5: a short lock does not lose the answer', async (t) => {
  const { coach, events, report } = setup();
  lockFile(t, 'short.chat.json', 2);
  await report('short', 'Review');
  assert.deepEqual(events, ['text Review', 'done']);
  assert.equal(coach.view('short').report, 'Review');
});

test('BUG-5: a review whose .md copy cannot be written is still stored', async () => {
  const { coach, events, report } = setup();
  fs.mkdirSync(path.join(DIRS.reports, 'copy.md')); // writing to a folder fails
  await report('copy', 'Review');
  assert.deepEqual(events, ['text Review', 'done']);
  assert.equal(coach.view('copy').report, 'Review');
});

test('BUG-7: a stored review that cannot be read is reported, and never replaced', async (t) => {
  const { coach, events, report, chat } = setup();
  await report('busy', 'Review');
  await chat('busy', 'Why?', 'Because');
  const before = coach.view('busy');
  const unreadable = async (reason: RegExp) => {
    events.length = 0;
    assert.throws(() => coach.view('busy'), reason);
    await report('busy', 'New review');
    await chat('busy', 'How?', 'Like this');
    assert.equal(events.length, 2);
    for (const e of events) assert.match(e, reason);
  };
  const lock = lockReads(t, 'busy.chat.json');
  await unreadable(/Could not read busy\.chat\.json \(EBUSY\)/);
  lock.release();
  assert.deepEqual(coach.view('busy'), before);

  const file = path.join(DIRS.reports, 'busy.chat.json');
  fs.writeFileSync(file, '{"steamId":');
  await unreadable(/is damaged/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{"steamId":');
});

test('BUG-8: the prompt and report routes answer 400, not 500, when the player is not in the match', async () => {
  const { CoachController } = require('../src/coach/coach.controller');
  const demos = { match: () => ({ players: [{ steamId: ME }] }) };
  const coach = { prompt: () => 'text', report: async () => assert.fail('must not start a report') };
  const controller = new CoachController(coach, demos, { get: () => ({ steamId: OTHER }) });
  assert.equal(controller.prompt('d', ME), 'text');
  for (const steamId of [OTHER, 'abc'])
    assert.throws(() => controller.prompt('d', steamId), (e: any) => e.getStatus() === 400 && /not in this match/.test(e.message));
  await assert.rejects(controller.report('d', { steamId: 'abc' }, {} as any), (e: any) => e.getStatus() === 400);
});
