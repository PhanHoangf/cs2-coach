import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NotFoundException } from '@nestjs/common';
import { DemosController } from '../../src/demos/demos.controller';
import { DemosService } from '../../src/demos/demos.service';
import { aimMatch, ME } from '../helpers/match-builders';

const asService = (o: object) => o as unknown as DemosService;

test('/positions answers with the asked player only, with their side in each round', async () => {
  const m = aimMatch({}, 2);
  m.rounds[1].players[0].side = 'CT';
  const asked: string[][] = [];
  const at = (round: number) => ({ round, x: round, y: 2, z: -3 });
  const ctl = new DemosController(
    asService({
      match: async () => m,
      positions: async (id: string, steamId: string) => {
        asked.push([id, steamId]);
        return [at(1), at(2), at(3)]; // the player isn't listed in round 3
      },
    }),
  );
  assert.deepEqual(await ctl.positions('a', ME), {
    steamId: ME,
    positions: [
      { side: 'T', x: 1, y: 2, z: -3 },
      { side: 'CT', x: 2, y: 2, z: -3 },
    ],
  });
  assert.deepEqual(asked, [['a', ME]]);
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
