import Anthropic from '@anthropic-ai/sdk';
import type { EntityManager } from 'typeorm';
import { isObject } from '../db/checks';
import { CoachBlockRow, CoachReviewRow, CoachTurnRow } from '../db/entities';
import { ShapeError, UnreadableRowError } from '../db/errors';

export type StoredBlock = Anthropic.Beta.BetaContentBlockParam;

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string | StoredBlock[];
}

export interface CoachState {
  steamId: string;
  report: string;
  /** Full assistant content of the report (thinking blocks included) so later turns replay it unchanged. */
  reportContent: StoredBlock[];
  chat: ChatTurn[];
}

/** A chat save that no longer fits the stored review. */
export class ReviewChangedError extends Error {
  constructor() {
    super('The review changed while the answer was being written');
  }
}

/** One content block as table columns. `raw` holds the whole block when `type` is `other`. */
export interface BlockColumns {
  type: 'text' | 'thinking' | 'redacted_thinking' | 'other';
  text: string | null;
  citationsNull: boolean | null;
  thinking: string | null;
  signature: string | null;
  data: string | null;
  raw: unknown | null;
}

const NO_COLUMNS = {
  text: null,
  citationsNull: null,
  thinking: null,
  signature: null,
  data: null,
  raw: null,
};

/** True when `o` has exactly these keys, and each one holds a string. */
function hasExactStrings(o: Record<string, unknown>, keys: string[]): boolean {
  return Object.keys(o).length === keys.length && keys.every((k) => typeof o[k] === 'string');
}

/**
 * Typed columns only for blocks with exactly the modeled keys, so nothing is lost and thinking
 * signatures replay byte for byte. Everything else is kept whole in `raw`.
 */
export function encodeBlock(b: StoredBlock): BlockColumns {
  const o = b as unknown as Record<string, any>;
  if (o.type === 'text') {
    if (hasExactStrings(o, ['type', 'text'])) {
      return { ...NO_COLUMNS, type: 'text', text: o.text, citationsNull: false };
    }
    const { citations, ...rest } = o;
    if (citations === null && hasExactStrings(rest, ['type', 'text'])) {
      return { ...NO_COLUMNS, type: 'text', text: o.text, citationsNull: true };
    }
  }
  if (o.type === 'thinking' && hasExactStrings(o, ['type', 'thinking', 'signature'])) {
    return { ...NO_COLUMNS, type: 'thinking', thinking: o.thinking, signature: o.signature };
  }
  if (o.type === 'redacted_thinking' && hasExactStrings(o, ['type', 'data'])) {
    return { ...NO_COLUMNS, type: 'redacted_thinking', data: o.data };
  }
  return { ...NO_COLUMNS, type: 'other', raw: b };
}

/** The inverse of `encodeBlock`. */
export function decodeBlock(c: BlockColumns): StoredBlock {
  switch (c.type) {
    case 'text':
      return (
        c.citationsNull
          ? { type: 'text', text: c.text, citations: null }
          : { type: 'text', text: c.text }
      ) as StoredBlock;
    case 'thinking':
      return { type: 'thinking', thinking: c.thinking, signature: c.signature } as StoredBlock;
    case 'redacted_thinking':
      return { type: 'redacted_thinking', data: c.data } as StoredBlock;
    case 'other':
      return c.raw as StoredBlock;
  }
}

/** Throws `ShapeError` with the path of the first wrong field. Returns the value unchanged. */
export function checkCoachState(v: unknown): CoachState {
  if (!isObject(v)) throw new ShapeError('state');
  if (typeof v.steamId !== 'string') throw new ShapeError('steamId');
  if (typeof v.report !== 'string') throw new ShapeError('report');
  if (!Array.isArray(v.reportContent)) throw new ShapeError('reportContent');
  v.reportContent.forEach((b: unknown, i) => {
    if (!isObject(b)) throw new ShapeError(`reportContent.${i}`);
    if (typeof b.type !== 'string') throw new ShapeError(`reportContent.${i}.type`);
  });
  if (!Array.isArray(v.chat)) throw new ShapeError('chat');
  v.chat.forEach((t: unknown, i) => {
    if (!isObject(t)) throw new ShapeError(`chat.${i}`);
    if (t.role !== 'user' && t.role !== 'assistant') throw new ShapeError(`chat.${i}.role`);
    if (typeof t.content === 'string') return;
    if (!Array.isArray(t.content)) throw new ShapeError(`chat.${i}.content`);
    t.content.forEach((b: unknown, j) => {
      if (!isObject(b)) throw new ShapeError(`chat.${i}.content.${j}`);
    });
  });
  return v as unknown as CoachState;
}

/** True when the columns that `decodeBlock` reads for this type are all filled. */
function isComplete(c: BlockColumns): boolean {
  switch (c.type) {
    case 'text':
      return typeof c.text === 'string' && typeof c.citationsNull === 'boolean';
    case 'thinking':
      return typeof c.thinking === 'string' && typeof c.signature === 'string';
    case 'redacted_thinking':
      return typeof c.data === 'string';
    case 'other':
      return isObject(c.raw);
  }
}

/** Puts the rows of one review back together. Turns and blocks are ordered by their ordinals. */
function assembleReview(
  review: CoachReviewRow,
  turns: CoachTurnRow[],
  blocks: CoachBlockRow[],
): CoachState {
  const damaged = () => new UnreadableRowError('review');
  const byTurn = new Map<number, StoredBlock[]>();
  for (const block of blocks) {
    if (!isComplete(block)) throw damaged();
    const list = byTurn.get(block.turnOrdinal) ?? [];
    list.push(decodeBlock(block));
    byTurn.set(block.turnOrdinal, list);
  }
  const contents = turns.map((turn, i) => {
    if (turn.ordinal !== i || turn.kind !== (i === 0 ? 'report' : 'chat')) throw damaged();
    if (turn.contentText === null) return byTurn.get(i) ?? [];
    if (i === 0 || byTurn.has(i)) throw damaged();
    return turn.contentText;
  });
  if (contents.length === 0) throw damaged();
  return {
    steamId: review.steamId,
    report: review.report,
    reportContent: contents[0] as StoredBlock[],
    chat: turns.slice(1).map((turn, i) => ({ role: turn.role, content: contents[i + 1] })),
  };
}

/**
 * The stored review of one demo, or null. One snapshot for the three reads, so that a concurrent
 * append can't show a turn without its blocks.
 */
export function readReview(manager: EntityManager, id: string): Promise<CoachState | null> {
  return manager.transaction('REPEATABLE READ', async (em) => {
    const review = await em.getRepository(CoachReviewRow).findOneBy({ demoId: id });
    if (!review) return null;
    const turns = await em
      .getRepository(CoachTurnRow)
      .find({ where: { demoId: id }, order: { ordinal: 'ASC' } });
    const blocks = await em
      .getRepository(CoachBlockRow)
      .find({ where: { demoId: id }, order: { turnOrdinal: 'ASC', ordinal: 'ASC' } });
    return assembleReview(review, turns, blocks);
  });
}

/** Replaces the whole review. Call it inside a transaction. */
export async function writeReview(em: EntityManager, id: string, state: CoachState): Promise<void> {
  const reviews = em.getRepository(CoachReviewRow);
  await reviews.delete({ demoId: id }); // the turns and blocks cascade
  await reviews.insert({ demoId: id, steamId: state.steamId, report: state.report });
  await appendTurns(em, id, 0, [
    { role: 'assistant', content: state.reportContent },
    ...state.chat,
  ]);
}

/**
 * Adds one chat exchange to the review that was read before the answer was written. Stored turns are
 * not touched. Throws `ReviewChangedError` if the review was regenerated in the meantime.
 * Call it inside a transaction.
 */
export function appendExchange(
  em: EntityManager,
  id: string,
  review: CoachState,
  question: string,
  answer: StoredBlock[],
): Promise<void> {
  // Turn 0 is the report, so the next free position is one past the chat.
  return appendTurns(em, id, review.chat.length + 1, [
    { role: 'user', content: question },
    { role: 'assistant', content: answer },
  ]);
}

/**
 * Inserts turns from `firstOrdinal` on, with their blocks. Stored turns are not touched. Throws if
 * the turn before `firstOrdinal` is gone, because the review was regenerated in the meantime.
 * Call it inside a transaction.
 */
async function appendTurns(
  em: EntityManager,
  id: string,
  firstOrdinal: number,
  turns: ChatTurn[],
): Promise<void> {
  if (firstOrdinal > 0) {
    // Locked first, in the order a regeneration locks (review, then turns), so the two can't
    // deadlock. The regeneration waits until the new turns are committed.
    const review = await em.getRepository(CoachReviewRow).findOne({
      where: { demoId: id },
      lock: { mode: 'pessimistic_read' },
    });
    // No review: a regeneration committed while this waited for the lock.
    if (!review) throw new ReviewChangedError();
    const previous = await em
      .getRepository(CoachTurnRow)
      .findOneBy({ demoId: id, ordinal: firstOrdinal - 1 });
    if (!previous) throw new ReviewChangedError();
  }
  const rows = turns.map((turn, i) => ({
    demoId: id,
    ordinal: firstOrdinal + i,
    kind: firstOrdinal + i === 0 ? ('report' as const) : ('chat' as const),
    role: turn.role,
    contentText: typeof turn.content === 'string' ? turn.content : null,
  }));
  await em.getRepository(CoachTurnRow).insert(rows);
  const blocks = turns.flatMap((turn, i) =>
    typeof turn.content === 'string'
      ? []
      : turn.content.map((block, ordinal) => ({
          demoId: id,
          turnOrdinal: firstOrdinal + i,
          ordinal,
          ...encodeBlock(block),
        })),
  );
  if (blocks.length) await em.getRepository(CoachBlockRow).insert(blocks as CoachBlockRow[]);
}
