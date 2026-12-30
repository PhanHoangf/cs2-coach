import { CoachModel, ModelAnswer, ModelRequest } from '../../src/coach/claude-model';
import type { StoredBlock } from '../../src/coach/coach-store';
import { match } from './match-builders';

/** Answers with the next of `queue`, else with `content`, after `gate`. Records each request. */
export class FakeModel extends CoachModel {
  requests: any[] = [];
  queue: StoredBlock[][] = [];
  content: StoredBlock[] = [];
  gate: Promise<void> | null = null;

  async answer(request: ModelRequest, onText: (delta: string) => void): Promise<ModelAnswer> {
    this.requests.push(JSON.parse(JSON.stringify(request)));
    const content = this.queue.shift() ?? this.content;
    onText(content.map((b) => (b.type === 'text' ? b.text : '')).join(''));
    await this.gate;
    const usage = { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 };
    return { content, stopReason: 'end_turn', model: 'm', usage };
  }
}

/** The smallest match a digest can be built from, with `steamId` as its player. */
export const coachMatch = (steamId: string) => match([], { players: [{ steamId, name: 'me', team: 'A' }] });
