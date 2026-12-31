import '../helpers/temp-data-dir';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playerStats } from '../../src/analysis/aggregate';
import { DemosController } from '../../src/demos/demos.controller';
import { DemosService } from '../../src/demos/demos.service';
import { MatchData, PlayerTally, PooledAim } from '../../src/types';
import { aimMatch, blind, E1, E2, hurt, kill, MATE, ME, sec, shot, sighting } from '../helpers/match-builders';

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

test('insights add up the player and the rest of the lobby apart, without rounding', async () => {
  const byE1 = { victimSide: 'T', attackerSide: 'CT', attacker: E1 } as const;
  const byMe = { victimSide: 'CT', attackerSide: 'T', attacker: ME } as const;
  const m = aimMatch(
    {
      kills: [
        kill({ tick: sec(10), victim: E1, headshot: true, ...byMe }),
        kill({ tick: sec(20), victim: E2, ...byMe }),
        kill({ round: 2, tick: sec(2000), victim: ME, headshot: true, ...byE1 }),
        kill({ round: 2, tick: sec(2010), victim: MATE, ...byE1 }),
      ],
      hurts: [
        hurt({ tick: sec(9), attacker: ME, victim: E1, damage: 80 }),
        hurt({ tick: sec(10), attacker: ME, victim: E1, damage: 80 }), // 100 at most
        hurt({ tick: sec(20), attacker: ME, victim: E2, damage: 33 }),
        hurt({ round: 2, tick: sec(2000), attacker: E1, victim: ME, damage: 70 }),
        hurt({ round: 2, tick: sec(2005), attacker: E2, victim: MATE, damage: 40 }),
        hurt({ round: 2, tick: sec(2006), attacker: E2, victim: E1, damage: 40 }), // a teammate
      ],
      blinds: [blind({ tick: sec(5), attacker: ME, victim: E1 }), blind({ tick: sec(6), attacker: MATE, victim: E1 })],
    },
    3,
  );
  Object.assign(m.rounds[2], { scoreA: 1, scoreB: 2 });

  const res = await insights({ a: m });
  const [demo] = res.demos;
  const pick = (t: PlayerTally) => ({
    matches: t.matches, rounds: t.roundsPlayed, kills: t.kills, deaths: t.deaths, headshots: t.headshotKills, damage: t.damage,
    opening: [t.openingKills, t.openingDeaths], flashed: t.utility.enemiesFlashed, chances: t.trades.chances,
  });
  assert.deepEqual(demo.score, { mine: 2, theirs: 1 });
  assert.deepEqual(pick(demo), {
    matches: 1, rounds: 3, kills: 2, deaths: 1, headshots: 1, damage: 133, opening: [1, 1], flashed: 1, chances: 1,
  });
  assert.deepEqual(pick(demo.lobby), {
    matches: 3, rounds: 9, kills: 2, deaths: 3, headshots: 1, damage: 110, opening: [1, 1], flashed: 1, chances: 3,
  });
});

test('the pooled aim holds the rest of the lobby apart, per map too', async () => {
  const shots = (shooter: string, hits: number, of: number) =>
    Array.from({ length: of }, (_, i) => i).flatMap((i) => ({
      shot: shot({ tick: sec(10 + i), shooter }),
      hurt: i < hits ? [hurt({ tick: sec(10 + i), attacker: shooter, victim: shooter === E1 ? ME : E1, hitgroup: 'head' })] : [],
    }));
  const fired = (list: ReturnType<typeof shots>, map: string) =>
    aimMatch({
      map,
      shots: list.map((x) => x.shot),
      hurts: list.flatMap((x) => x.hurt),
      sightings: [ME, MATE, E1].map((player) => sighting({ player, enemy: player === E1 ? ME : E1, start: sec(9), end: sec(30) })),
    });
  const res = await insights({
    a: fired([...shots(ME, 1, 4), ...shots(MATE, 4, 4), ...shots(E1, 0, 4)], 'de_a'),
    b: fired([...shots(ME, 3, 4), ...shots(E1, 1, 4)], 'de_b'),
  });
  const accuracy = (a: PooledAim | null) => [a!.overall.accuracy, a!.lobby.accuracy].map((x) => [x.hits, x.shots]);
  assert.deepEqual(accuracy(res.aim), [[4, 8], [5, 12]]);
  assert.deepEqual(accuracy(res.aimByMap.de_b), [[3, 4], [1, 4]]);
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
