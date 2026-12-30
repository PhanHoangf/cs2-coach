// Ctrl+C reaches this process too. Ignoring it keeps the child from ending before the backend.
process.on('SIGINT', () => {});

import * as fs from 'fs';
import { demoparserSource } from './demo-source';
import { parseDemo } from './parse-demo';
import { loadWorld } from './los/map-geometry';

const [file, demoId, mapsDir] = process.argv.slice(2);

let msg: { ok: true; data: unknown } | { ok: false; error: string };
try {
  const world = mapsDir ? (map: string) => loadWorld(mapsDir, map) : undefined;
  msg = { ok: true, data: parseDemo(demoparserSource(fs.readFileSync(file)), demoId, { world }) };
} catch (e: any) {
  msg = { ok: false, error: String(e?.message ?? e) };
}
process.send!(msg, () => process.exit(0));
