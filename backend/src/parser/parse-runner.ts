import { spawn } from 'child_process';
import * as path from 'path';
import { ParsedDemo } from '../types';
import { MATCH_DATA_VERSION } from './constants';

export const PARSE_TIMEOUT_MS = 5 * 60_000;

const CRASHED = 'This demo crashed the parser. The file is probably damaged or not supported.';
const NO_ROUNDS = 'No rounds found in this demo (is it a CS2 match demo?)';
const TOO_SLOW = `Parsing took longer than ${PARSE_TIMEOUT_MS / 60_000} minutes and was stopped.`;

/**
 * Parses one demo in its own process, because the native parser can abort the process it runs in.
 * Uses `spawn`: ts-node-dev replaces `fork`, and an error in a forked child would stop the backend.
 * Never set `detached`: without it, Windows ends the child when the backend dies.
 */
export function startParse(
  file: string,
  demoId: string,
  opts: { timeoutMs?: number; entry?: string; mapsDir?: string } = {},
): { result: Promise<ParsedDemo>; kill(): void } {
  const entry = opts.entry ?? path.join(__dirname, `parse-child${path.extname(__filename)}`);
  const loader = entry.endsWith('.ts') ? ['-r', require.resolve('ts-node/register/transpile-only')] : [];
  const child = spawn(process.execPath, [...loader, entry, path.resolve(file), demoId, opts.mapsDir ?? ''], {
    cwd: path.resolve(__dirname, '..', '..'), // backend/, where ts-node finds tsconfig.json
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    windowsHide: true,
  });
  const kill = () => {
    child.kill('SIGKILL');
  };

  const result = new Promise<ParsedDemo>((resolve, reject) => {
    let message: any;
    let timedOut = false;
    let settled = false;
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, opts.timeoutMs ?? PARSE_TIMEOUT_MS);
    process.once('exit', kill);

    const settle = (outcome: ParsedDemo | Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      process.removeListener('exit', kill);
      if (outcome instanceof Error) reject(outcome);
      else resolve(outcome);
    };

    child.on('message', (m) => (message = m));
    child.on('error', (e) => settle(new Error(`Could not start the demo parser: ${e.message}`)));
    // setImmediate, so an IPC message that is already queued is handled first.
    child.on('close', (code, signal) =>
      setImmediate(() => {
        if (timedOut) return settle(new Error(TOO_SLOW));
        const outcome = code === 0 ? readMessage(message, demoId) : null;
        if (!outcome) console.error(`Demo parser for ${demoId} failed (exit code ${code}, signal ${signal})`);
        settle(outcome ?? new Error(CRASHED));
      }),
    );
  });
  return { result, kill };
}

/** The parsed match, the parser's own error, or null when the message is missing or invalid. */
function readMessage(message: any, demoId: string): ParsedDemo | Error | null {
  if (message?.ok === false && typeof message.error === 'string') return new Error(message.error);
  const data = message?.ok === true ? message.data : null;
  if (data?.version !== MATCH_DATA_VERSION || data.demoId !== demoId || !Array.isArray(data.rounds)) return null;
  return data.rounds.length ? data : new Error(NO_ROUNDS);
}
