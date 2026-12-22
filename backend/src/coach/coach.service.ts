import { Injectable } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import * as fs from 'fs';
import * as path from 'path';
import { DIRS } from '../storage';
import { Database, UnreadableRowError, isDbFailure, toDbError } from '../db/database';
import { CoachStateRow } from '../db/entities';
import { anthropicConfigured } from '../config/env';
import { DemosService } from '../demos/demos.service';
import { buildDigest } from './digest';

const MODEL = 'claude-haiku-5-5';

const SYSTEM_PROMPT = `You are an experienced Counter-Strike 2 coach reviewing one of your player's matches from demo data. Your goal is to improve their game sense: trading and spacing, timing, information gathering, rotations, utility usage, economy decisions, and positioning. Mechanics (aim) matter less here unless the data clearly points at it.

Ground rules:
- Only use facts from the match data below. Cite round numbers (e.g. "R7") for every claim. If something cannot be known from the data (like what the player saw, heard or said), say so rather than guessing.
- The death tags are heuristics computed automatically; treat them as evidence, not as truth, and look at the kill feed context.
- Be direct and specific like a real coach talking to a player who wants to improve. No filler, no generic advice that would apply to anyone.
- Use concrete CS2 terminology (trade, refrag, crossfire, swing, jiggle, default, lurk, retake, save, force buy, anti-eco).`;

const REPORT_REQUEST = `Write my match review in Markdown with these sections:
## Summary
Two or three sentences on how I played and the single biggest issue.
## Death patterns
What my deaths have in common, with round numbers. Separate bad habits from unlucky/acceptable deaths.
## Key rounds
3–5 rounds that mattered most (round swings, eco losses, lost advantages, clutches). For each: what happened, what I should have done instead.
## What went well
Short.
## Focus for next games
Exactly 3 concrete, practicable habits, each with how to practice or remember it in-game.`;

type StoredBlock = Anthropic.Beta.BetaContentBlockParam;
interface ChatTurn {
  role: 'user' | 'assistant';
  content: string | StoredBlock[];
}
interface CoachState {
  steamId: string;
  report: string;
  /** Full assistant content of the report (thinking blocks included) so later turns replay it unchanged. */
  reportContent: StoredBlock[];
  chat: ChatTurn[];
}

export interface StreamSink {
  text(delta: string): void;
  done(info: Record<string, unknown>): void;
  error(message: string): void;
}

@Injectable()
export class CoachService {
  private client: Anthropic | null = null;

  constructor(
    private readonly demos: DemosService,
    private readonly db: Database,
  ) {}

  configured(): boolean {
    return anthropicConfigured();
  }

  async state(id: string): Promise<CoachState | null> {
    let row: CoachStateRow | null;
    try {
      row = await this.db.repo(CoachStateRow).findOneBy({ demoId: id });
    } catch (e) {
      throw isDbFailure(e) ? toDbError(e, 'reading the review') : e;
    }
    if (!row) return null;
    const s: any = row.state;
    if (
      !s ||
      typeof s.steamId !== 'string' ||
      typeof s.report !== 'string' ||
      !Array.isArray(s.reportContent) ||
      !Array.isArray(s.chat)
    ) {
      throw new UnreadableRowError('review');
    }
    return s as CoachState;
  }

  /** Visible chat transcript for the UI (text only). */
  async view(id: string) {
    const s = await this.state(id);
    if (!s) return { report: null, chat: [] };
    return {
      steamId: s.steamId,
      report: s.report,
      chat: s.chat.map((t) => ({ role: t.role, text: textOf(t.content) })),
    };
  }

  /** The same instructions, match data and request the API call uses, as one text to paste into Claude.ai. */
  async prompt(id: string, steamId: string): Promise<string> {
    const digest = buildDigest(await this.demos.match(id), steamId);
    return `${SYSTEM_PROMPT}\n\n<match_data>\n${digest}\n</match_data>\n\n${REPORT_REQUEST}\n`;
  }

  async report(id: string, steamId: string, sink: StreamSink) {
    try {
      await this.state(id); // a stored review that can't be read must not be replaced
    } catch (e: any) {
      return sink.error(e.message);
    }
    const system = await this.system(id, steamId);
    const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: 'user', content: REPORT_REQUEST }];
    await this.run(system, messages, 'medium', sink, async (content) => {
      const report = textOf(content);
      await this.upsert(id, { steamId, report, reportContent: content, chat: [] });
      try {
        fs.writeFileSync(path.join(DIRS.reports, `${id}.md`), report);
      } catch (e) {
        console.error(`Could not save the .md copy of the review for ${id}:`, e); // the app reads the JSON file
      }
    });
  }

  async chat(id: string, message: string, sink: StreamSink) {
    let s: CoachState | null;
    try {
      s = await this.state(id);
    } catch (e: any) {
      return sink.error(e.message);
    }
    if (!s) return sink.error('Generate the review first.');
    const system = await this.system(id, s.steamId);
    const messages: Anthropic.Beta.BetaMessageParam[] = [
      { role: 'user', content: REPORT_REQUEST },
      { role: 'assistant', content: s.reportContent },
      ...s.chat.map((t) => ({ role: t.role, content: t.content }) as Anthropic.Beta.BetaMessageParam),
      { role: 'user', content: message },
    ];
    await this.run(system, messages, 'medium', sink, async (content) => {
      const chat: ChatTurn[] = [...s.chat, { role: 'user', content: message }, { role: 'assistant', content }];
      await this.upsert(id, { ...s, chat });
    });
  }

  private async upsert(id: string, state: CoachState): Promise<void> {
    await this.db.tx((t) => t.em.getRepository(CoachStateRow).upsert({ demoId: id, state: state as unknown as Record<string, any> }, ['demoId']));
  }

  private async system(id: string, steamId: string): Promise<Anthropic.Beta.BetaTextBlockParam[]> {
    const digest = buildDigest(await this.demos.match(id), steamId);
    return [
      { type: 'text', text: SYSTEM_PROMPT },
      { type: 'text', text: `<match_data>\n${digest}\n</match_data>`, cache_control: { type: 'ephemeral' } },
    ];
  }

  /** Streams the answer and stores it with `save` before it reports `done`. */
  private async run(
    system: Anthropic.Beta.BetaTextBlockParam[],
    messages: Anthropic.Beta.BetaMessageParam[],
    effort: 'medium' | 'high',
    sink: StreamSink,
    save: (content: StoredBlock[]) => Promise<void>,
  ): Promise<void> {
    try {
      this.client ??= new Anthropic();
      const stream = this.client.beta.messages.stream({
        model: MODEL,
        max_tokens: 32000,
        thinking: { type: 'adaptive' },
        output_config: { effort },
        // Server-side fallback if the primary model declines.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system,
        messages,
      });
      stream.on('text', (delta) => sink.text(delta));
      const msg = await stream.finalMessage();
      if (msg.stop_reason === 'refusal') {
        sink.error('The model declined to answer this one. Try rephrasing.');
        return;
      }
      try {
        await save(msg.content as StoredBlock[]);
      } catch (e) {
        console.error('Could not save the coach answer: ' + (e as Error).message);
        sink.error('The answer could not be saved. The database is not reachable. Try again.');
        return;
      }
      sink.done({
        stopReason: msg.stop_reason,
        truncated: msg.stop_reason === 'max_tokens',
        model: msg.model,
        usage: {
          input: msg.usage.input_tokens,
          output: msg.usage.output_tokens,
          cacheRead: msg.usage.cache_read_input_tokens ?? 0,
          cacheWrite: msg.usage.cache_creation_input_tokens ?? 0,
        },
      });
    } catch (e) {
      sink.error(describeError(e));
    }
  }
}

function textOf(content: string | StoredBlock[]): string {
  if (typeof content === 'string') return content;
  return content
    .filter((b): b is Anthropic.Beta.BetaTextBlockParam => b.type === 'text')
    .map((b) => b.text)
    .join('');
}

function describeError(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return 'Claude API credentials were rejected. Check ANTHROPIC_API_KEY in backend/.env.';
  if (e instanceof Anthropic.RateLimitError) return 'Rate limited by the Claude API. Wait a moment and try again.';
  if (e instanceof Anthropic.APIError) return `Claude API error ${e.status ?? ''}: ${e.message}`;
  const msg = String((e as Error)?.message ?? e);
  if (/api.?key|auth|credential/i.test(msg)) return 'No Claude API credentials found. Put ANTHROPIC_API_KEY=... in backend/.env (or run `ant auth login`) and restart the backend.';
  return msg;
}
