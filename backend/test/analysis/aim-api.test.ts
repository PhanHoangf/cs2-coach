import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NotFoundException } from '@nestjs/common';
import { DemosController } from '../../src/demos/demos.controller';
import { DemosService } from '../../src/demos/demos.service';
import { collectAimSamples, matchAim, summarizeAim } from '../../src/analysis/aim';
import { MatchData, PooledAim } from '../../src/types';
import { aimMatch, blind, hurt, shot, sighting, sec, ME, E1 } from '../helpers/match-builders';

/** Inferno with geometry: ME hits 3 fresh sights (ttd 500 ms) and misses 7 shots inside one window: shots 3/10. */
function matchA(): MatchData {
  const ticks = [sec(10), sec(20), sec(30)];
  const miss = Array.from({ length: 7 }, (_, i) => sec(40) + i * 30);
  return aimMatch({
    geometryId: 'gA',
    map: 'de_inferno',
    sightings: [
      ...ticks.map((t) => sighting({ player: ME, enemy: E1, start: t - 32, end: t })),
      sighting({ player: ME, enemy: E1, start: sec(40), end: miss[miss.length - 1] }),
    ],
    shots: [...ticks, ...miss].map((t) => shot({ tick: t, shooter: ME, aimOff: 0 })),
    hurts: ticks.map((t) => hurt({ tick: t, attacker: ME, victim: E1 })),
  });
}

/** Nuke without geometry: ME lands 30 of 100 shots, but none count as in sight. */
function matchB(): MatchData {
  const starts = [10, 20, 30, 40, 50].map(sec);
  const hits = starts.flatMap((t) => [0, 6, 12, 18, 26, 32].map((o) => t + o));
  return aimMatch({
    geometryId: null,
    map: 'de_nuke',
    shots: [
      ...hits.map((t) => shot({ tick: t, shooter: ME })),
      ...Array.from({ length: 70 }, (_, i) => shot({ tick: sec(60) + i * 30, shooter: ME })),
    ],
    hurts: hits.map((t) => hurt({ tick: t, attacker: ME, victim: E1 })),
  });
}

const asService = (o: object) => o as unknown as DemosService;

test('TS-205: /aim controller and insights', async () => {
  const a = matchA();
  const b = matchB();
  const byId: Record<string, MatchData> = { a, b };
  const aimCtl = new DemosController(asService({ match: async (id: string) => byId[id] }));
  const ra = await aimCtl.aim('a', ME);
  assert.deepEqual(ra, matchAim(a, ME));
  assert.equal(ra.mapData, true);
  assert.equal((await aimCtl.aim('b', ME)).mapData, false);
  assert.equal((await aimCtl.aim('a', 'bob')).viewed, null);
  const parsing = new DemosController(
    asService({
      match: async () => {
        throw new NotFoundException('Demo is parsing');
      },
    }),
  );
  await assert.rejects(parsing.aim('d', ME), (e: NotFoundException) => e.getStatus() === 404 && e.message === 'Demo is parsing');

  const matches: Record<string, MatchData> = {
    ...byId,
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
  assert.deepEqual(r.demos.map((d) => d.mapData), [true, false]);
  assert.deepEqual(r.noMapData, [{ id: 'b', map: 'de_nuke' }]);
  assert.ok(r.demos[0].playedAt.startsWith('2026-12-01'));
  assert.ok(r.demos[1].playedAt.startsWith('2026-12-02'));
  const own = summarizeAim([collectAimSamples(a, ME)]).overall;
  assert.deepEqual(r.aim?.overall.ttd, own.ttd);
  assert.deepEqual(r.aim?.overall.accuracy, own.accuracy);
  assert.deepEqual(r.aim?.overall.accuracy, { hits: 3, shots: 10, pct: 30 });
  assert.equal(r.aim?.overall.headAccuracy.hits, 33);
  assert.deepEqual(Object.keys(r.aimByMap), ['de_inferno', 'de_nuke']);
  const mine = ({ overall, byClass }: PooledAim) => ({ overall, byClass });
  assert.deepEqual(mine(r.aimByMap.de_inferno), summarizeAim([collectAimSamples(a, ME)]));
  assert.deepEqual(mine(r.aimByMap.de_nuke), summarizeAim([collectAimSamples(b, ME)]));
  assert.deepEqual(r.reanalysing, [{ id: 'q', map: 'de_inferno' }]);
  assert.ok(r.summary);

  const none = await new DemosController(
    asService({ readyIds: () => [], match: async () => matches.a, meta: () => ({}), list: () => [] }),
  ).insights(ME);
  assert.equal(none.aim, null);
  assert.deepEqual(none.aimByMap, {});
  assert.deepEqual(none.demos, []);
  assert.deepEqual(none.noMapData, []);
});

test('the match overview and insights carry the utility of a player', async () => {
  const m = aimMatch({
    blinds: [blind({ tick: sec(10), attacker: ME, victim: E1, duration: 3 })],
    hurts: [hurt({ tick: sec(12), attacker: ME, victim: E1, weapon: 'hegrenade', damage: 40 })],
  });
  const ctl = new DemosController(
    asService({
      readyIds: () => ['a'],
      match: async () => m,
      meta: () => ({ id: 'a', uploadedAt: '2026-12-01T10:00:00.000Z', status: 'ready' }),
      list: () => [],
    }),
  );
  const expected = {
    flashesThrown: 0, enemiesFlashed: 1, enemyBlindSec: 3, teammatesFlashed: 0, teammateBlindSec: 0, killFlashes: 0,
    heDamage: 40, fireDamage: 0, teamDamage: 0,
  };
  const overview = await ctl.get('a');
  assert.deepEqual(overview.stats?.find((p) => p.steamId === ME)?.utility, expected);
  assert.equal(overview.rules?.blindMinSec, 0.5);
  assert.deepEqual((await ctl.insights(ME)).demos.map((d) => d.utility), [expected]);
});

test('insights skips a demo that is deleted or re-queued while it loads', async () => {
  const ready = new Set(['gone', 'queued', 'a']);
  const svc = asService({
    readyIds: () => [...ready],
    match: async (id: string) => {
      if (id === 'a') return matchA();
      ready.delete(id);
      // A deleted demo can still hand out the data it had already loaded.
      if (id === 'gone') return matchA();
      throw new NotFoundException('Demo is queued');
    },
    meta: (id: string) => {
      if (!ready.has(id)) throw new NotFoundException('Demo not found');
      return { id, uploadedAt: '2026-12-01T10:00:00.000Z', status: 'ready' };
    },
    list: () => [],
  });
  const r = await new DemosController(svc).insights(ME);
  assert.deepEqual(r.demos.map((d) => d.id), ['a']);
  assert.equal(r.summary.totalDeaths, 0);
});

test('insights still fails when a ready demo cannot be read', async () => {
  const svc = asService({
    readyIds: () => ['a'],
    match: async () => {
      throw new NotFoundException('Parsed data missing');
    },
    list: () => [],
  });
  await assert.rejects(new DemosController(svc).insights(ME), /Parsed data missing/);
});
