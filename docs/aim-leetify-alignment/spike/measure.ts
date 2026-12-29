/**
 * Parse cost and size of the real parseDemo, plus the v4 invariants of TS-193 and the V-8 aim values.
 * Run from backend/:
 *   NODE_PATH=node_modules node -r ts-node/register/transpile-only \
 *     ../docs/aim-leetify-alignment/spike/measure.ts <demo.dem> [--maps <dir>] [--me <steamId>]
 *       [--runs 3]
 * Read-only: it only reads the .dem file and the map meshes. Without --maps the demo parses without
 * geometry (geometryId null, no sightings).
 */
import * as fs from 'fs';
import * as path from 'path';
import { MATCH_DATA_VERSION, parseDemo } from '../../../backend/src/parser/parse-demo';
import { VIS_STEP } from '../../../backend/src/parser/constants';
import { geometryId, geometryPath, loadWorld } from '../../../backend/src/parser/los/map-geometry';
import { matchAim } from '../../../backend/src/analysis/aim';

function arg(name: string, def?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
}

const file = process.argv[2];
if (!file || file.startsWith('--')) {
  console.error('usage: measure.ts <demo.dem> [--maps <dir>] [--me <steamId>] [--runs 3]');
  process.exit(1);
}
const runs = Number(arg('runs', '3'));
const me = arg('me');
const maps = arg('maps');
const HITGROUPS = new Set(['head', 'neck', 'chest', 'stomach', 'left_arm', 'right_arm', 'left_leg', 'right_leg', 'generic', 'other']);

const demoId = path.basename(file, '.dem');
const buf = fs.readFileSync(file);
const opts = maps ? { world: (map: string) => loadWorld(maps, map) } : {};
const times: number[] = [];
let match = parseDemo(buf, demoId, opts);
for (let i = 0; i < runs; i++) {
  const t0 = Date.now();
  match = parseDemo(buf, demoId, opts);
  times.push(Date.now() - t0);
}
const sorted = [...times].sort((a, b) => a - b);
const median = sorted[Math.floor(sorted.length / 2)];

console.log(`demo: ${demoId}  map: ${match.map}  maps: ${maps ?? '(none)'}`);
console.log(`runs ms: ${times.join(', ')}`);
console.log(`median ms: ${median}`);
console.log(`bytes: ${Buffer.byteLength(JSON.stringify(match))}`);
console.log(`maxRSS MB: ${(process.resourceUsage().maxRSS / 1024).toFixed(0)}`);
console.log(`sightings: ${match.sightings.length}  shots: ${match.shots.length}  hurts: ${match.hurts.length}`);
console.log(`MATCH_DATA_VERSION: ${MATCH_DATA_VERSION}`);

const bad: string[] = [];
if (match.version !== 4) bad.push(`version ${match.version}`);
if (maps) {
  const meshFile = geometryPath(maps, match.map);
  const expected = meshFile ? geometryId(meshFile) : null;
  if (!match.geometryId || !/^[0-9a-f]{16}$/.test(match.geometryId)) bad.push(`geometryId ${match.geometryId}`);
  else if (match.geometryId !== expected) bad.push(`geometryId ${match.geometryId} != mesh ${expected}`);
  const roundOf = new Map(match.rounds.map((r) => [r.number, r]));
  const byPair = new Map<string, { start: number; end: number }[]>();
  for (const s of match.sightings) {
    const id = `${s.round}:${s.player}>${s.enemy}@${s.start}`;
    const r = roundOf.get(s.round);
    if (!(s.start <= s.end)) bad.push(`order ${id}`);
    if (s.start % VIS_STEP !== 0 || s.end % VIS_STEP !== 0) bad.push(`grid ${id}`);
    if (!r || s.start < r.startTick || s.end > r.endTick) bad.push(`round ${id}`);
    if (!s.weapon) bad.push(`weapon ${id}`);
    const key = `${s.round}:${s.player}>${s.enemy}`;
    byPair.set(key, [...(byPair.get(key) ?? []), s]);
  }
  for (const [key, spans] of byPair) {
    spans.sort((a, b) => a.start - b.start);
    for (let i = 1; i < spans.length; i++) if (spans[i].start <= spans[i - 1].end) bad.push(`overlap ${key}@${spans[i].start}`);
  }
} else {
  if (match.geometryId !== null) bad.push(`geometryId ${match.geometryId} without --maps`);
  if (match.sightings.length !== 0) bad.push(`${match.sightings.length} sightings without --maps`);
}
for (const s of match.shots) {
  if (typeof s.ducked !== 'boolean') bad.push(`ducked ${s.tick}:${s.shooter}`);
  if (!Number.isInteger(s.speed) || s.speed < 0) bad.push(`speed ${s.tick}:${s.shooter}:${s.speed}`);
}
let heads = 0;
for (const h of match.hurts) {
  if (!HITGROUPS.has(h.hitgroup)) bad.push(`hitgroup ${h.tick}:${h.hitgroup}`);
  if (h.hitgroup === 'head') heads++;
}
if (heads === 0) bad.push('no head hurt');
console.log(bad.length ? `invariants: ${bad.length} violation(s)\n  ${bad.slice(0, 50).join('\n  ')}` : 'invariants: ok');

if (me) console.log('viewed.overall:', JSON.stringify(matchAim(match, me).viewed?.overall));
