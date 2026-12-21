import * as fs from 'fs';
import * as path from 'path';

export const DATA_DIR = process.env.DATA_DIR ?? path.resolve(__dirname, '..', '..', 'data');
export const DIRS = {
  demos: path.join(DATA_DIR, 'demos'),
  parsed: path.join(DATA_DIR, 'parsed'),
  reports: path.join(DATA_DIR, 'reports'),
  tmp: path.join(DATA_DIR, 'tmp'),
};
for (const d of Object.values(DIRS)) fs.mkdirSync(d, { recursive: true });

/** Tries for a file that is read once, when the backend starts: 5 to 9 seconds, depending on the system timer. */
export const START_ATTEMPTS = 500;

/** The file exists, but its content isn't known. Never save a default over it. */
export class UnreadableFileError extends Error {
  constructor(file: string, readonly damaged: boolean, code?: string) {
    super(
      `Could not read ${path.basename(file)}` +
        (damaged
          ? '. The file is damaged. Restore it from a backup, or move it out of the data folder to go on without it.'
          : ` (${code}). Another program may be using it. Close that program and try again.`),
    );
  }
}

/**
 * Windows refuses access for a moment while another program, such as antivirus, has the file open.
 * Tries every 10 ms, then throws the last error.
 */
function retryLocked<T>(run: () => T, attempts: number): T {
  for (let attempt = 1; ; attempt++) {
    try {
      return run();
    } catch (e: any) {
      if (attempt >= attempts || !['EPERM', 'EACCES', 'EBUSY'].includes(e?.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10); // a synchronous 10 ms pause
    }
  }
}

/** Returns `fallback` only if the file doesn't exist. Throws UnreadableFileError if it can't be read or parsed. */
export function readJson<T>(file: string, fallback: T, attempts = 10): T {
  let text: string;
  try {
    text = retryLocked(() => fs.readFileSync(file, 'utf8'), attempts);
  } catch (e: any) {
    if (e?.code === 'ENOENT') return fallback;
    throw new UnreadableFileError(file, false, e?.code);
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new UnreadableFileError(file, true); // without the parser's message, which quotes the content (steam.json holds secrets)
  }
}

/** Tries for about 100 ms if the file is locked, then throws and leaves the old file as it was. */
export function writeJson(file: string, data: unknown) {
  const tmp = `${file}.tmp`;
  const text = JSON.stringify(data);
  retryLocked(() => {
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
  }, 10);
}
