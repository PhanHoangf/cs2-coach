import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NotFoundException } from '@nestjs/common';
import { DemosController } from '../../src/demos/demos.controller';
import { DemosService } from '../../src/demos/demos.service';
import { Track } from '../../src/types';
import { aimMatch, ME, sec } from '../helpers/match-builders';

const asService = (o: object) => o as unknown as DemosService;

/** `length` samples whose x is the sample's index in the round. */
const track = (round: number, start: number, length: number): Track => {
  const fill = (n: number) => Array(length).fill(n);
  return { round, player: ME, start, x: fill(0).map((_, i) => start + i), y: fill(2), z: fill(-3), yaw: fill(90) };
};

test('/positions answers with one position per second of the asked player, with their side in each round', async () => {
  const m = aimMatch({}, 2);
  m.rounds[1].players[0].side = 'CT';
  const asked: unknown[] = [];
  const ctl = new DemosController(
    asService({
      match: async () => m,
      tracks: async (...args: unknown[]) => {
        asked.push(args);
        return [track(1, 0, 6), track(2, 7, 2), track(3, 0, 4)]; // the player isn't listed in round 3
      },
    }),
  );
  assert.deepEqual(await ctl.positions('a', ME), {
    steamId: ME,
    positions: [
      { side: 'T', x: 0, y: 2, z: -3 },
      { side: 'T', x: 4, y: 2, z: -3 },
      { side: 'CT', x: 8, y: 2, z: -3 },
    ],
  });
  assert.deepEqual(asked, [['a', { player: ME }]]);
});

test('/positions of a demo that is not ready is a 404', async () => {
  const ctl = new DemosController(
    asService({
      match: async () => {
        throw new NotFoundException('Demo is parsing');
      },
    }),
  );
  await assert.rejects(ctl.positions('a', ME), (e: NotFoundException) => e.getStatus() === 404);
});

test('/replay answers with the tracks and landed grenades of one round', async () => {
  const m = aimMatch({}, 2);
  const landed = (round: number) => ({ tick: sec(5), round, thrower: ME, type: 'smoke' as const, x: 1, y: 2, z: 3 });
  m.detonations = [landed(1), landed(2)];
  const asked: unknown[] = [];
  const ctl = new DemosController(
    asService({
      match: async () => m,
      tracks: async (...args: unknown[]) => {
        asked.push(args);
        return [track(2, 0, 2)];
      },
    }),
  );
  assert.deepEqual(await ctl.replay('a', 2), {
    round: 2,
    stepSec: 0.25,
    tracks: [{ player: ME, start: 0, x: [0, 1], y: [2, 2], z: [-3, -3], yaw: [90, 90] }],
    detonations: [landed(2)],
  });
  assert.deepEqual(asked, [['a', { round: 2 }]]);
  await assert.rejects(ctl.replay('a', 3), (e: NotFoundException) => e.getStatus() === 404);
});
