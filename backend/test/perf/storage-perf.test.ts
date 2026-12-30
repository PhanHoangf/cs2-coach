// FR-16 timings and output snapshot [RDM-TS-38]. Opt-in: `npm test` doesn't pick up this folder.
// It uses only surfaces that exist before and after the relational change, so both runs compare.
//   PERF_DEMO      a .dem file, or a folder (the demo with the most rounds is used). Unset = skipped.
//   PERF_OUT       output folder outside the repo, because the dumps contain player names.
//   PERF_MAPS_DIR  map geometry, default <repo>/data/maps.
import '../helpers/temp-data-dir';
import { testDb } from '../helpers/temp-database';
import { test } from 'node:test';
import * as assert from 'node:assert';
import * as fs from 'fs';
import * as path from 'path';
import { DemosController } from '../../src/demos/demos.controller';
import { DemosService } from '../../src/demos/demos.service';
import { startParse } from '../../src/parser/parse-runner';
import { DIRS } from '../../src/common/storage';
import { MatchData } from '../../src/types';

const REPO = path.resolve(__dirname, '..', '..', '..');
const DEMOS = 20;

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return Math.round(s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2);
}

async function timed(run: () => Promise<unknown>): Promise<number> {
  const start = performance.now();
  await run();
  return performance.now() - start;
}

/** Object keys sorted, so that a diff shows changed values and not a changed key order. */
function writeDump(file: string, value: unknown, omit?: string) {
  const replacer = (key: string, v: unknown) => {
    if (key === omit) return undefined;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
    return Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)));
  };
  fs.writeFileSync(file, JSON.stringify(value, replacer, 2) + '\n');
}

/** Parses the demo, or every demo of the folder, and keeps the one with the most rounds. */
async function parseLongest(input: string, mapsDir: string) {
  const files = fs.statSync(input).isDirectory()
    ? fs
        .readdirSync(input)
        .filter((f) => f.toLowerCase().endsWith('.dem'))
        .sort()
        .map((f) => path.join(input, f))
    : [input];
  let best: { file: string; data: MatchData } | undefined;
  for (const file of files) {
    let data: MatchData;
    try {
      data = await startParse(file, 'f'.repeat(16), { mapsDir }).result;
    } catch (e: any) {
      console.log(`Skipped ${path.basename(file)}: ${e.message}`);
      continue;
    }
    console.log(`Parsed ${path.basename(file)}: ${data.map}, ${data.rounds.length} rounds`);
    if (!best || data.rounds.length > best.data.rounds.length) best = { file, data };
  }
  assert.ok(best, 'no demo could be parsed');
  return best;
}

const skip = process.env.PERF_DEMO ? false : 'PERF_DEMO is not set';

test('FR-16: save, load and insights timings and output snapshot [RDM-TS-38]', { skip }, async (t) => {
  assert.ok(process.env.PERF_OUT, 'PERF_OUT is required');
  const out = path.resolve(process.env.PERF_OUT);
  const fromRepo = path.relative(REPO, out);
  assert.ok(
    fromRepo.startsWith('..') || path.isAbsolute(fromRepo),
    'PERF_OUT must be outside the repo',
  );
  const mapsDir = path.resolve(process.env.PERF_MAPS_DIR ?? path.join(REPO, 'data', 'maps'));

  const { file, data } = await parseLongest(path.resolve(process.env.PERF_DEMO!), mapsDir);
  const base: MatchData = JSON.parse(JSON.stringify(data));
  const counts = {
    rounds: base.rounds.length,
    kills: base.kills.length,
    snapshots: base.kills.reduce((n, k) => n + k.snapshot.length, 0),
    hurts: base.hurts.length,
    shots: base.shots.length,
    sightings: base.sightings.length,
  };
  console.log(
    `Using ${path.basename(file)}, geometryId=${base.geometryId}, ${JSON.stringify(counts)}`,
  );

  class FixedParser extends DemosService {
    protected startParse = ((_file: string, id: string) => ({
      result: Promise.resolve({ ...base, demoId: id }),
      kill() {},
    })) as any;
  }

  const db = await testDb();
  const tx = db.tx.bind(db) as (...args: any[]) => Promise<any>;
  let txMs: number[] = [];
  t.mock.method(db, 'tx', (async (...args: any[]) => {
    const start = performance.now();
    try {
      return await tx(...args);
    } finally {
      txMs.push(performance.now() - start);
    }
  }) as any);

  const service = await FixedParser.open(db);
  const settle = async () => {
    await (service as any).queue;
    await service.whenWritten();
    await (service as any).queue;
    await service.whenWritten();
  };
  const ids: string[] = [];
  const saves: number[] = [];
  for (let i = 0; i < DEMOS; i++) {
    const tmp = path.join(DIRS.tmp, `perf-${i}.tmp`);
    fs.writeFileSync(tmp, `perf-${i}`);
    txMs = [];
    const { id } = await service.add(tmp, `perf-${i}.dem`);
    await settle();
    assert.equal(service.meta(id).status, 'ready', service.meta(id).error);
    ids.push(id);
    // The longest transaction of a parse is the one that saves the match.
    saves.push(Math.max(...txMs));
  }

  const clearCache = () => (service as any).cache.clear();
  const loads: number[] = [];
  for (let i = 0; i < 5; i++) {
    clearCache();
    loads.push(await timed(() => service.match(ids[0])));
  }
  clearCache();
  assert.deepStrictEqual(await service.match(ids[0]), { ...base, demoId: ids[0] });

  const controller = new DemosController(service);
  const sid = base.players[0].steamId;
  const insightsRuns: number[] = [];
  let insights: unknown;
  for (let i = 0; i < 3; i++) {
    clearCache();
    insightsRuns.push(await timed(async () => (insights = await controller.insights(sid))));
  }

  const timings = {
    demoRounds: counts.rounds,
    counts,
    saveMsMedian: median(saves),
    saveMsMax: Math.round(Math.max(...saves)),
    loadMsMedian: median(loads),
    insightsMsMedian: median(insightsRuns),
  };
  fs.mkdirSync(out, { recursive: true });
  writeDump(path.join(out, 'timings.json'), timings);
  writeDump(path.join(out, 'deaths.json'), await controller.deaths(ids[0], sid));
  writeDump(path.join(out, 'aim.json'), await controller.aim(ids[0], sid));
  writeDump(path.join(out, 'insights.json'), insights, 'playedAt');
  console.log(
    `PERF save_ms=${timings.saveMsMedian} load_ms=${timings.loadMsMedian} ` +
      `insights_ms=${timings.insightsMsMedian} rounds=${timings.demoRounds}`,
  );
});
