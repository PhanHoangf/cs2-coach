import * as fs from 'fs';
import * as path from 'path';

export const DATA_DIR = process.env.DATA_DIR ?? path.resolve(__dirname, '..', '..', 'data');
export const DIRS = {
  demos: path.join(DATA_DIR, 'demos'),
  parsed: path.join(DATA_DIR, 'parsed'),
  reports: path.join(DATA_DIR, 'reports'),
  replays: path.join(DATA_DIR, 'replays'),
  tmp: path.join(DATA_DIR, 'tmp'),
};
for (const d of Object.values(DIRS)) fs.mkdirSync(d, { recursive: true });

export function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

export function writeJson(file: string, data: unknown) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}
