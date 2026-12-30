import type { ModelRequest } from './claude-model';
import type { CoachState } from './coach-store';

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

/** The match data is the cached system block, so later turns of a chat can hit the prompt cache. */
function systemBlocks(digest: string): ModelRequest['system'] {
  return [
    { type: 'text', text: SYSTEM_PROMPT },
    { type: 'text', text: `<match_data>\n${digest}\n</match_data>`, cache_control: { type: 'ephemeral' } },
  ];
}

export function reportRequest(digest: string): ModelRequest {
  return { system: systemBlocks(digest), messages: [{ role: 'user', content: REPORT_REQUEST }] };
}

/** Replays the report and the chat as stored, thinking blocks included, then asks `question`. */
export function chatRequest(digest: string, review: CoachState, question: string): ModelRequest {
  return {
    system: systemBlocks(digest),
    messages: [
      { role: 'user', content: REPORT_REQUEST },
      { role: 'assistant', content: review.reportContent },
      ...review.chat,
      { role: 'user', content: question },
    ],
  };
}

/** The same instructions, match data and request as one text to paste into Claude.ai. */
export function pasteablePrompt(digest: string): string {
  return `${SYSTEM_PROMPT}\n\n<match_data>\n${digest}\n</match_data>\n\n${REPORT_REQUEST}\n`;
}
