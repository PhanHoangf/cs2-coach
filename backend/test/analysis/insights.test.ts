import '../helpers/temp-data-dir';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playerStats } from '../../src/analysis/aggregate';
import { DemosController } from '../../src/demos/demos.controller';
import { DemosService } from '../../src/demos/demos.service';
import { MatchData } from '../../src/types';
import { aimMatch, E1, E2, kill, MATE, ME, sec } from '../helpers/match-builders';

const insights = (matches: Record<string, MatchData>) =>
  new DemosController({
    readyIds: () => Object.keys(matches),
    match: async (id: string) => matches[id],
    meta: (id: string) => ({ id, uploadedAt: '2026-12-01T10:00:00.000Z', status: 'ready' }),
    list: () => [],
  } as unknown as DemosService).insights(ME);

test('the match overview and insights carry the trades, clutches, places and rounds of a player', async () => {
  const kills = [
    kill({ tick: sec(30), victim: MATE, attacker: E1 }),
    kill({ tick: sec(31), victim: E1, attacker: ME, victimSide: 'CT', attackerSide: 'T' }),
    kill({ tick: sec(40), victim: ME, attacker: E2, victimPlace: 'Palace' }),
  ];
  const trades = { chances: 1, traded: 1, tradedByMates: 0, closeChances: 1, closeTraded: 1, closeUntraded: 0 };
  const clutches = [{ round: 1, side: 'T', versus: 2, kills: 1, won: false }];
  const places = [
    { place: 'Mid', side: 'T', kills: 1, deaths: 0 },
    { place: 'Palace', side: 'T', kills: 0, deaths: 1 },
  ];
  const rounds = [{ side: 'T', won: false, buy: 'full', plant: null }];
  const m = aimMatch({ kills });

  const [demo] = (await insights({ a: m })).demos;
  assert.deepEqual(demo.trades, trades);
  assert.deepEqual(demo.clutches, clutches);
  assert.deepEqual(demo.places, places);
  assert.deepEqual(demo.rounds, rounds);

  const mine = playerStats(m).find((p) => p.steamId === ME)!;
  assert.deepEqual(mine.trades, trades);
  assert.deepEqual(mine.clutches, clutches);
  assert.deepEqual(mine.places, places);
  assert.deepEqual(mine.rounds, rounds);
});

test('a match carries where a player\'s own grenades went off, with their side that round', () => {
  const m = aimMatch({}, 2);
  m.rounds[1].players[0].side = 'CT';
  const at = (thrower: string, round: number) => ({ tick: sec(5), round, thrower, x: 1, y: 2, z: -3 });
  m.detonations = [
    { ...at(ME, 1), type: 'smoke' },
    { ...at(MATE, 1), type: 'flash' },
    { ...at(ME, 2), type: 'molotov' },
    { ...at(ME, 3), type: 'he' }, // a round the player isn't listed in
  ];
  assert.deepEqual(playerStats(m).find((p) => p.steamId === ME)!.landings, [
    { type: 'smoke', side: 'T', x: 1, y: 2, z: -3 },
    { type: 'molotov', side: 'CT', x: 1, y: 2, z: -3 },
  ]);
});
