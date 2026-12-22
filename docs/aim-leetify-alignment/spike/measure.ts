/**
 * Parse cost and size of the real parseDemo, plus the v4 invariants of TS-155 and the V-8 aim values.
 * Run from backend/:
 *   NODE_PATH=node_modules node -r ts-node/register/transpile-only \
 *     ../docs/aim-leetify-alignment/spike/measure.ts <demo.dem> [--me <steamId>] [--runs 3]
 *       [--lookback 1.0] [--flag-late 0.5]
 * Read-only: it only reads the .dem file.
 */
import * as fs from 'fs';
import * as path from 'path';
import { MATCH_DATA_VERSION, parseDemo } from '../../../backend/src/parser/parse-demo';
import { matchAim } from '../../../backend/src/analysis/aim';

function arg(name: string, def?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
}

const file = process.argv[2];
if (!file || file.startsWith('--')) {
  console.error('usage: measure.ts <demo.dem> [--me <steamId>] [--runs 3]');
  process.exit(1);
}
const runs = Number(arg('runs', '3'));
const me = arg('me');
const lookbackSec = Number(arg('lookback', '1'));
const flagLateSec = Number(arg('flag-late', '0.5'));
const HITGROUPS = new Set(['head', 'neck', 'chest', 'stomach', 'left_arm', 'right_arm', 'left_leg', 'right_leg', 'generic', 'other']);

const demoId = path.basename(file, '.dem');
const buf = fs.readFileSync(file);
const times: number[] = [];
let match = parseDemo(buf, demoId);
for (let i = 0; i < runs; i++) {
  const t0 = Date.now();
  match = parseDemo(buf, demoId);
  times.push(Date.now() - t0);
}
times.sort((a, b) => a - b);
const median = times[Math.floor(times.length / 2)];

console.log(`demo: ${demoId}`);
console.log(`runs ms: ${times.join(', ')}`);
console.log(`median ms: ${median}`);
console.log(`bytes: ${Buffer.byteLength(JSON.stringify(match))}`);
console.log(`MATCH_DATA_VERSION: ${MATCH_DATA_VERSION}`);

if (match.version < 4) {
  console.log('invariants: skipped (version < 4)');
} else {
  const tick = match.tickRate;
  const bad: string[] = [];
  for (const s of match.sightings as any[]) {
    const fs0 = s.firstSight;
    const flag = s.flagStart;
    const late = s.lateHit;
    const id = `${s.round}:${s.player}>${s.enemy}@${flag}`;
    if (!(fs0 <= flag && flag <= s.end)) bad.push(`order ${id}`);
    const cap = late === undefined ? lookbackSec : lookbackSec + flagLateSec;
    if (fs0 < flag - cap * tick) bad.push(`lookback ${id}`);
    if (late !== undefined && !(fs0 < late && late < flag)) bad.push(`lateHit ${id}`);
  }
  for (const s of match.shots as any[]) if (typeof s.ducked !== 'boolean') bad.push(`ducked ${s.tick}:${s.shooter}`);
  let heads = 0;
  for (const h of match.hurts as any[]) {
    if (!HITGROUPS.has(h.hitgroup)) bad.push(`hitgroup ${h.tick}:${h.hitgroup}`);
    if (h.hitgroup === 'head') heads++;
  }
  if (heads === 0) bad.push('no head hurt');
  if (match.version !== 4) bad.push(`version ${match.version}`);
  console.log(bad.length ? `invariants: ${bad.length} violation(s)\n  ${bad.slice(0, 50).join('\n  ')}` : 'invariants: ok');
}

if (me) console.log('viewed.overall:', JSON.stringify(matchAim(match, me).viewed?.overall));
