import { Injectable } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import type { StoredBlock } from './coach-store';

const MODEL = 'claude-haiku-5-5';

export interface ModelRequest {
  system: Anthropic.Beta.BetaTextBlockParam[];
  messages: Anthropic.Beta.BetaMessageParam[];
}

export interface ModelAnswer {
  content: StoredBlock[];
  stopReason: string | null;
  model: string;
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number };
}

/** The model that answers the coach. */
export abstract class CoachModel {
  /** Streams the text to `onText`. Throws an `Error` whose message can be shown to the user. */
  abstract answer(request: ModelRequest, onText: (delta: string) => void): Promise<ModelAnswer>;
}

@Injectable()
export class ClaudeModel extends CoachModel {
  private client: Anthropic | null = null;

  async answer({ system, messages }: ModelRequest, onText: (delta: string) => void): Promise<ModelAnswer> {
    try {
      this.client ??= this.createClient();
      const stream = this.client.beta.messages.stream({
        model: MODEL,
        max_tokens: 32000,
        // A thinking block is only valid under the system prompt it was written with, and the digest
        // is rebuilt on each request. The API drops the blocks that no longer match.
        thinking: { type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'drop_block' } },
        output_config: { effort: 'medium' },
        // Server-side fallback if the primary model declines.
        betas: ['server-side-fallback-2026-07-01', 'thinking-binding-controls-2026-08-01'],
        fallbacks: 'default',
        system,
        messages,
      });
      stream.on('text', onText);
      const msg = await stream.finalMessage();
      return {
        content: msg.content as StoredBlock[],
        stopReason: msg.stop_reason,
        model: msg.model,
        usage: {
          input: msg.usage.input_tokens,
          output: msg.usage.output_tokens,
          cacheRead: msg.usage.cache_read_input_tokens ?? 0,
          cacheWrite: msg.usage.cache_creation_input_tokens ?? 0,
        },
      };
    } catch (e) {
      throw new Error(describeError(e));
    }
  }

  /** Test seam. */
  protected createClient(): Anthropic {
    return new Anthropic();
  }
}

function describeError(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return 'Claude API credentials were rejected. Check ANTHROPIC_API_KEY in backend/.env.';
  if (e instanceof Anthropic.RateLimitError) return 'Rate limited by the Claude API. Wait a moment and try again.';
  if (e instanceof Anthropic.APIError) return `Claude API error ${e.status ?? ''}: ${e.message}`;
  const msg = String((e as Error)?.message ?? e);
  if (/api.?key|auth|credential/i.test(msg)) return 'No Claude API credentials found. Put ANTHROPIC_API_KEY=... in backend/.env (or run `ant auth login`) and restart the backend.';
  return msg;
}
