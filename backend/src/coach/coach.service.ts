import { Injectable } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import * as fs from 'fs';
import * as path from 'path';
import { DIRS } from '../common/storage';
import { Database, DbError, isDbFailure, toDbError } from '../db/database';
import { anthropicConfigured } from '../config/env';
import { DemosService } from '../demos/demos.service';
import { CoachModel, ModelAnswer, ModelRequest } from './claude-model';
import { chatRequest, pasteablePrompt, reportRequest } from './conversation';
import { buildDigest } from './digest';
import {
  appendExchange,
  readReview,
  writeReview,
  CoachState,
  ReviewChangedError,
  StoredBlock,
} from './coach-store';

/** What a finished exchange reports about its answer. */
export interface ExchangeInfo {
  stopReason: string | null;
  truncated: boolean;
  model: string;
  usage: ModelAnswer['usage'];
}

/**
 * Owns a coach exchange: one request to the coach, its streamed answer and the stored result.
 * `report` and `chat` resolve once the answer is stored. Otherwise they throw an `Error` whose
 * message can be shown to the user, and the stored review is unchanged.
 */
@Injectable()
export class CoachService {
  /** Demos with an exchange running. */
  private readonly running = new Set<string>();

  constructor(
    private readonly demos: DemosService,
    private readonly db: Database,
    private readonly model: CoachModel,
  ) {}

  configured(): boolean {
    return anthropicConfigured();
  }

  async state(id: string): Promise<CoachState | null> {
    try {
      return await readReview(this.db.ds.manager, id);
    } catch (e) {
      throw isDbFailure(e) ? toDbError(e, 'reading the review') : e;
    }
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

  async prompt(id: string, steamId: string): Promise<string> {
    return pasteablePrompt(await this.digest(id, steamId));
  }

  /** Writes a new review of the demo, which replaces the stored one and its chat. */
  report(id: string, steamId: string, onText: (delta: string) => void): Promise<ExchangeInfo> {
    return this.exclusive(id, async () => {
      await this.state(id); // a stored review that can't be read must not be replaced
      const request = reportRequest(await this.digest(id, steamId));
      return this.exchange(request, onText, (content) => this.saveReport(id, steamId, content));
    });
  }

  /** Answers a question about the stored review and adds both to its chat. */
  chat(id: string, question: string, onText: (delta: string) => void): Promise<ExchangeInfo> {
    return this.exclusive(id, async () => {
      const review = await this.state(id);
      if (!review) throw new Error('Generate the review first.');
      const request = chatRequest(await this.digest(id, review.steamId), review, question);
      return this.exchange(request, onText, (content) =>
        this.db.tx((t) => appendExchange(t.em, id, review, question, content)),
      );
    });
  }

  /**
   * One exchange per demo at a time: two would take the same chat position, and only one answer
   * could be stored.
   */
  private async exclusive<T>(id: string, run: () => Promise<T>): Promise<T> {
    if (this.running.has(id)) {
      throw new Error('The coach is still answering for this match. Wait, then reload the page.');
    }
    this.running.add(id);
    try {
      return await run();
    } finally {
      this.running.delete(id);
    }
  }

  /** Asks the model and stores the answer with `save`. */
  private async exchange(
    request: ModelRequest,
    onText: (delta: string) => void,
    save: (content: StoredBlock[]) => Promise<void>,
  ): Promise<ExchangeInfo> {
    const { content, stopReason, model, usage } = await this.model.answer(request, onText);
    if (stopReason === 'refusal') {
      throw new Error('The model declined to answer this one. Try rephrasing.');
    }
    try {
      await save(content);
    } catch (e) {
      console.error('Could not save the coach answer: ' + (e as Error).message);
      // 23505: another chat answer or report was saved first.
      const conflict = e instanceof ReviewChangedError || (e instanceof DbError && e.code === '23505');
      const reason = conflict
        ? 'The review changed, reload and try again.'
        : 'The database is not reachable. Try again.';
      throw new Error(`The answer could not be saved. ${reason}`);
    }
    return { stopReason, truncated: stopReason === 'max_tokens', model, usage };
  }

  private async saveReport(id: string, steamId: string, content: StoredBlock[]) {
    const report = textOf(content);
    const state: CoachState = { steamId, report, reportContent: content, chat: [] };
    await this.db.tx((t) => writeReview(t.em, id, state));
    try {
      fs.writeFileSync(path.join(DIRS.reports, `${id}.md`), report);
    } catch (e) {
      console.error(`Could not save the .md copy of the review for ${id}:`, e); // the app reads the database
    }
  }

  private async digest(id: string, steamId: string): Promise<string> {
    return buildDigest(await this.demos.match(id), steamId);
  }
}

function textOf(content: string | StoredBlock[]): string {
  if (typeof content === 'string') return content;
  return content
    .filter((b): b is Anthropic.Beta.BetaTextBlockParam => b.type === 'text')
    .map((b) => b.text)
    .join('');
}
