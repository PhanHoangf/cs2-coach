// Ctrl+C reaches this process too. Ignoring it keeps the child from ending before the backend.
process.on('SIGINT', () => {});

import * as fs from 'fs';
import { parseDemo } from './parse-demo';

const [file, demoId] = process.argv.slice(2);

let msg: { ok: true; data: unknown } | { ok: false; error: string };
try {
  msg = { ok: true, data: parseDemo(fs.readFileSync(file), demoId) };
} catch (e: any) {
  msg = { ok: false, error: String(e?.message ?? e) };
}
process.send!(msg, () => process.exit(0));
