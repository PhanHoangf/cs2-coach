import '../helpers/temp-data-dir';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { DIRS } from '../../src/common/storage';
import { DemosController } from '../../src/demos/demos.controller';
import { DemosService } from '../../src/demos/demos.service';
import { MatchData } from '../../src/types';
import { aimMatch, E1, E2, kill, MATE, ME, sec, snap } from '../helpers/match-builders';

const insights = (matches: Record<string, MatchData>) =>
  new DemosController({
    readyIds: () => Object.keys(matches),
    match: async (id: string) => matches[id],
    meta: (id: string) => ({ id, uploadedAt: '2026-12-01T10:00:00.000Z', status: 'ready' }),
    list: () => [],
  } as unknown as DemosService).insights(ME);

test('insights lists where each of the player\'s deaths happened', async () => {
  const kills = [
    kill({
      tick: sec(30), victim: ME, attacker: E1, victimPlace: 'BombsiteB',
      snapshot: [snap(E1, 'CT', 900, 900), snap(ME, 'T', -120.5, 640, { z: -510, alive: false }), snap(MATE, 'T', 0, 600)],
    }),
    kill({ tick: sec(31), victim: MATE, attacker: E1 }),
    kill({ tick: sec(40), victim: E2, attacker: ME, victimSide: 'CT', attackerSide: 'T' }),
  ];
  const { demos } = await insights({ a: aimMatch({ kills }), b: aimMatch() });
  assert.deepEqual(demos.map((d) => d.spots), [
    [{ x: -120.5, y: 640, z: -510, side: 'T', place: 'BombsiteB', tags: ['untraded', 'opening', 'never_seen'] }],
    [],
  ]);
});

test('insights leaves out a death whose snapshot misses the victim, and still counts it', async () => {
  const kills = [kill({ tick: sec(30), victim: ME, attacker: E1, snapshot: [snap(E1, 'CT', 900, 900)] })];
  const { demos } = await insights({ a: aimMatch({ kills }) });
  assert.deepEqual(demos[0].spots, []);
  assert.equal(demos[0].deaths, 1);
});

test('insights carries the radar placement of every map played', async () => {
  const radars = path.join(DIRS.maps, 'radars');
  fs.mkdirSync(radars, { recursive: true });
  for (const image of ['de_nuke', 'de_nuke_lower', 'de_dust2']) fs.writeFileSync(path.join(radars, `${image}.png`), 'png');
  const r = await insights({
    a: aimMatch({ map: 'de_nuke' }),
    b: aimMatch({ map: 'de_nuke' }),
    c: aimMatch({ map: 'de_dust2' }),
    d: aimMatch({ map: 'de_mirage' }), // known, but its image is not installed
    e: aimMatch({ map: 'de_custom' }), // not a map with radar values
  });
  assert.deepEqual(r.radars, {
    de_nuke: { x: -3453, y: 2887, scale: 7, lowerBelow: -495, hasLower: true },
    de_dust2: { x: -2476, y: 3239, scale: 4.4, hasLower: false },
    de_mirage: null,
    de_custom: null,
  });
});
