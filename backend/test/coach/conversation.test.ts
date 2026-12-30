import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatRequest, pasteablePrompt, reportRequest } from '../../src/coach/conversation';
import type { CoachState, StoredBlock } from '../../src/coach/coach-store';

const content = [
  { type: 'thinking', thinking: 't', signature: 'sig-1' },
  { type: 'text', text: 'Review' },
] as StoredBlock[];

const review: CoachState = {
  steamId: 'me',
  report: 'Review',
  reportContent: content,
  chat: [
    { role: 'user', content: 'why?' },
    { role: 'assistant', content: [{ type: 'text', text: 'Because' }] },
  ],
};

test('a report request puts the digest in the cached system block', () => {
  const { system, messages } = reportRequest('DIGEST');
  assert.equal(system.length, 2);
  assert.equal(system[1].text, '<match_data>\nDIGEST\n</match_data>');
  assert.deepEqual(system[1].cache_control, { type: 'ephemeral' });
  assert.equal(messages.length, 1);
  assert.equal(messages[0].role, 'user');
});

test('a chat request replays the report request, the stored turns unchanged, then the question', () => {
  const report = reportRequest('DIGEST');
  const { system, messages } = chatRequest('DIGEST', review, 'and R7?');
  assert.deepEqual(system, report.system);
  assert.deepEqual(messages, [
    ...report.messages,
    { role: 'assistant', content },
    ...review.chat,
    { role: 'user', content: 'and R7?' },
  ]);
});

test('the pasteable prompt holds the same instructions, data and request', () => {
  const { system, messages } = reportRequest('DIGEST');
  assert.equal(pasteablePrompt('DIGEST'), `${system[0].text}\n\n${system[1].text}\n\n${messages[0].content}\n`);
});
