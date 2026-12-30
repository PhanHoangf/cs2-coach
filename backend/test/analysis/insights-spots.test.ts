import '../helpers/temp-data-dir';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { playerStats } from '../../src/analysis/aggregate';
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

test('the match overview and insights carry the trades, clutches and places of a player', async () => {
  const kills = [
    kill({ tick: sec(30), victim: MATE, attacker: E1 }),
    kill({ tick: sec(31), victim: E1, attacker: ME, victimSide: 'CT', attackerSide: 'T' }),
    kill({ tick: sec(40), victim: ME, attacker: E2, victimPlace: 'Palace' }),
  ];
  const trades = { chances: 1, traded: 1, tradedByMates: 0, closeChances: 1, closeTraded: 1, closeUntraded: 0 };
  const clutches = [{ round: 1, side: 'T', versus: 2, kills: 1, won: false }];
  const m = aimMatch({ kills });

  const [demo] = (await insights({ a: m })).demos;
  assert.deepEqual(demo.trades, trades);
  assert.deepEqual(demo.clutches, clutches);
  assert.deepEqual(demo.places, [
    { place: 'Mid', side: 'T', kills: 1, deaths: 0 },
    { place: 'Palace', side: 'T', kills: 0, deaths: 1 },
  ]);

  const mine = playerStats(m).find((p) => p.steamId === ME)!;
  assert.deepEqual(mine.trades, trades);
  assert.deepEqual(mine.clutches, clutches);
});

test('insights carries the result of every round of the player', async () => {
  const { demos } = await insights({ a: aimMatch({}, 2) });
  const round = { side: 'T', won: false, buy: 'full', plant: null };
  assert.deepEqual(demos[0].rounds, [round, round]);
});

test('insights lists where the player\'s own grenades went off, with their side that round', async () => {
  const m = aimMatch({}, 2);
  m.rounds[1].players[0].side = 'CT';
  const at = (thrower: string, round: number) => ({ tick: sec(5), round, thrower, x: 1, y: 2, z: -3 });
  m.detonations = [
    { ...at(ME, 1), type: 'smoke' },
    { ...at(MATE, 1), type: 'flash' },
    { ...at(ME, 2), type: 'molotov' },
    { ...at(ME, 3), type: 'he' }, // a round the player isn't listed in
  ];
  const { demos } = await insights({ a: m });
  assert.deepEqual(demos[0].landings, [
    { type: 'smoke', side: 'T', x: 1, y: 2, z: -3 },
    { type: 'molotov', side: 'CT', x: 1, y: 2, z: -3 },
  ]);
  // The match overview reads the same list from the player's stats.
  assert.deepEqual(playerStats(m).find((p) => p.steamId === ME)!.landings, demos[0].landings);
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
