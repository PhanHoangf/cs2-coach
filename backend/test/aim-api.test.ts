import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NotFoundException } from '@nestjs/common';
import { DemosController } from '../src/demos/demos.controller';
import { DemosService } from '../src/demos/demos.service';
import { matchAim } from '../src/analysis/aim';
import { MatchData } from '../src/types';
import { aimMatch, hurt, kill, shot, sec, ME, E1 } from './helpers/match-builders';

const killOf = (tick: number, victim: string) =>
  kill({ tick, victim, attacker: ME, attackerSide: 'T', victimSide: 'CT' });

/** ME with 3 one-tap kills (TTK 0) and 7 missed shots: shots 3/10. */
function matchA(): MatchData {
  const ticks = [sec(10), sec(20), sec(30)];
  return aimMatch({
    shots: [
      ...ticks.map((t) => shot({ tick: t, shooter: ME })),
      ...Array.from({ length: 7 }, (_, i) => shot({ tick: sec(40) + i * 30, shooter: ME })),
    ],
    hurts: ticks.map((t) => hurt({ tick: t, attacker: ME, victim: E1 })),
    kills: ticks.map((t) => killOf(t, E1)),
  });
}

/** ME with 5 multi-hit kills of 500 ms each and 70 missed shots: shots 30/100. */
function matchB(): MatchData {
  const offsets = [0, 6, 12, 18, 26, 32];
  const starts = [10, 20, 30, 40, 50].map(sec);
  const hits = starts.flatMap((t) => offsets.map((o) => t + o));
  return aimMatch({
    shots: [
      ...hits.map((t) => shot({ tick: t, shooter: ME })),
      ...Array.from({ length: 70 }, (_, i) => shot({ tick: sec(60) + i * 30, shooter: ME })),
    ],
    hurts: hits.map((t) => hurt({ tick: t, attacker: ME, victim: E1 })),
    kills: starts.map((t) => killOf(t + 32, E1)),
  });
}

const asService = (o: object) => o as unknown as DemosService;

test('TS-126: /aim controller', async () => {
  const m = aimMatch({
    shots: [10, 20, 30].map((t) => shot({ tick: sec(t), shooter: ME })),
    hurts: [10, 20, 30].map((t) => hurt({ tick: sec(t), attacker: ME, victim: E1 })),
  });
  const ctl = new DemosController(asService({ match: async () => m }));
  assert.deepEqual(await ctl.aim('d', ME), matchAim(m, ME));
  const outside = await ctl.aim('d', 'bob');
  assert.equal(outside.viewed, null);
  const parsing = new DemosController(
    asService({
      match: async () => {
        throw new NotFoundException('Demo is parsing');
      },
    }),
  );
  await assert.rejects(parsing.aim('d', ME), (e: NotFoundException) => e.getStatus() === 404 && e.message === 'Demo is parsing');
});

test('TS-127: insights aim block', async () => {
  const matches: Record<string, MatchData> = {
    a: matchA(),
    b: matchB(),
    c: aimMatch({ players: [{ steamId: 'x', name: 'x', team: 'A' }] }),
  };
  const metas: Record<string, object> = {
    a: { id: 'a', playedAt: '2026-12-01T10:00:00.000Z', uploadedAt: '2026-12-05T10:00:00.000Z', status: 'ready' },
    b: { id: 'b', uploadedAt: '2026-12-02T10:00:00.000Z', status: 'ready' },
    c: { id: 'c', uploadedAt: '2026-12-03T10:00:00.000Z', status: 'ready' },
  };
  const list = [...Object.values(metas), { id: 'q', status: 'queued', map: 'de_inferno', teamB: [ME], uploadedAt: '2026-12-04T10:00:00.000Z' }];
  const svc = asService({
    readyIds: () => ['a', 'b', 'c'],
    match: async (id: string) => matches[id],
    meta: (id: string) => metas[id],
    list: () => list,
  });
  const r = await new DemosController(svc).insights(ME);
  assert.equal(r.demos.length, 2);
  assert.deepEqual(r.demos.map((d) => d.aim.ttk.ms), [0, 500]);
  assert.ok(r.demos[0].playedAt.startsWith('2026-12-01'));
  assert.ok(r.demos[1].playedAt.startsWith('2026-12-02'));
  assert.equal(r.aim?.overall.ttk.ms, 500);
  assert.deepEqual(r.aim?.overall.accuracy, { hits: 33, shots: 110, pct: 30 });
  assert.deepEqual(r.reanalysing, [{ id: 'q', map: 'de_inferno' }]);
  assert.ok(r.summary);

  const none = await new DemosController(
    asService({ readyIds: () => [], match: async () => matches.a, meta: () => ({}), list: () => [] }),
  ).insights(ME);
  assert.equal(none.aim, null);
  assert.deepEqual(none.demos, []);
});
