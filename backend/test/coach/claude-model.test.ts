import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ClaudeModel } from '../../src/coach/claude-model';

/** A `ClaudeModel` whose client streams one delta and then finishes with `finalMessage`. */
function model(finalMessage: () => Promise<unknown>) {
  const requests: any[] = [];
  class Fake extends ClaudeModel {
    protected createClient(): any {
      return {
        beta: {
          messages: {
            stream: (req: unknown) => {
              requests.push(req);
              return { on: (_event: string, onText: (d: string) => void) => onText('Hi'), finalMessage };
            },
          },
        },
      };
    }
  }
  return { claude: new Fake(), requests };
}

test('the request asks the API to drop stale thinking, and the answer is mapped', async () => {
  const content = [{ type: 'text', text: 'Hi' }];
  const { claude, requests } = model(async () => ({
    stop_reason: 'end_turn',
    model: 'm',
    content,
    usage: { input_tokens: 1, output_tokens: 2, cache_read_input_tokens: null },
  }));
  const deltas: string[] = [];
  const answer = await claude.answer({ system: [], messages: [] }, (d) => deltas.push(d));
  assert.deepEqual(deltas, ['Hi']);
  assert.deepEqual(answer, {
    content,
    stopReason: 'end_turn',
    model: 'm',
    usage: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
  });
  assert.deepEqual(requests[0].thinking, {
    type: 'adaptive',
    block_binding: { prefix_mismatch_behavior: 'drop_block' },
  });
  assert.ok(requests[0].betas.includes('thinking-binding-controls-2026-08-01'));
});

test('a failure is described for the user', async () => {
  const { claude } = model(async () => {
    throw new Error('Could not resolve authentication method');
  });
  await assert.rejects(claude.answer({ system: [], messages: [] }, () => {}), /ANTHROPIC_API_KEY/);
});
