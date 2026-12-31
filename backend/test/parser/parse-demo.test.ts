import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoparserSource, type DemoSource, type Row } from '../../src/parser/demo-source';
import { parseDemo } from '../../src/parser/parse-demo';

const A = '76561198000000001';
const B = '76561198000000002';

/** The end tick of round `n`. Rounds are 2000 ticks apart and start 1000 ticks before their end. */
const endOf = (n: number) => n * 2000;

const roundEnd = (n: number, winner: 'T' | 'CT', extra: Row = {}): Row => ({
  event_name: 'round_end', tick: endOf(n), winner, reason: 8, total_rounds_played: n, ...extra,
});
const freezeEnd = (n: number): Row => ({ event_name: 'round_freeze_end', tick: endOf(n) - 1000 });

/** A demo with these events, where A is on `sideOfA` (given the round) and B on the other side. */
function source(events: Row[], sideOfA: (round: number) => 'T' | 'CT'): DemoSource {
  const team = (side: 'T' | 'CT') => (side === 'T' ? 2 : 3);
  return {
    header: () => ({ map_name: 'de_test' }),
    events: () => events,
    ticks: (_props, ticks) =>
      ticks.flatMap((tick) => {
        const a = sideOfA(Math.ceil((tick + 1) / 2000));
        return [
          { tick, steamid: A, name: 'a', team_num: team(a), is_alive: true, X: 0, Y: 0 },
          { tick, steamid: B, name: 'b', team_num: team(a === 'T' ? 'CT' : 'T'), is_alive: true, X: 100, Y: 0 },
        ];
      }),
    columns: () => null,
  };
}

const rounds = (n: number, winner: (round: number) => 'T' | 'CT') =>
  Array.from({ length: n }, (_, i) => [freezeEnd(i + 1), roundEnd(i + 1, winner(i + 1))]).flat();

test('teams and scores follow the side swaps through halftime and overtime', () => {
  // A starts CT, swaps at round 13, and in overtime swaps every three rounds.
  const sideOfA = (r: number): 'T' | 'CT' => (r <= 12 ? 'CT' : r <= 27 ? 'T' : 'CT');
  const m = parseDemo(source(rounds(30, sideOfA), sideOfA), 'x');
  assert.deepEqual(m.players.map((p) => [p.steamId, p.team]), [[A, 'A'], [B, 'B']]);
  assert.equal(m.rounds.length, 30);
  assert.deepEqual([m.rounds[29].scoreA, m.rounds[29].scoreB], [30, 0]);
});

test('a repeated round end counts once, and the last one wins', () => {
  const events = [
    freezeEnd(1), roundEnd(1, 'T'), roundEnd(1, 'CT', { tick: endOf(1) + 10 }),
    freezeEnd(2), roundEnd(2, 'CT'),
  ];
  const m = parseDemo(source(events, () => 'CT'), 'x');
  assert.equal(m.rounds.length, 2);
  assert.equal(m.rounds[0].winnerSide, 'CT');
});

test('warmup deaths and round ends are dropped', () => {
  const death = (tick: number, warmup: boolean): Row => ({
    event_name: 'player_death', tick, is_warmup_period: warmup, user_steamid: B, attacker_steamid: A,
    user_team_num: 2, attacker_team_num: 3, weapon: 'ak47',
  });
  const events = [
    death(200, true),
    roundEnd(1, 'T', { tick: 300, is_warmup_period: true }),
    freezeEnd(1), death(endOf(1) - 500, false), roundEnd(1, 'CT'),
  ];
  const m = parseDemo(source(events, () => 'CT'), 'x');
  assert.equal(m.rounds.length, 1);
  assert.deepEqual(m.kills.map((k) => [k.round, k.victim, k.attacker]), [[1, B, A]]);
});

test('each grenade type lands where its event says, in tick order, without warmup and unknown throwers', () => {
  const at = (event_name: string, tick: number, extra: Row = {}): Row => ({
    event_name, tick, user_steamid: A, x: 10.4, y: -20.6, z: -300.2, ...extra,
  });
  const live = endOf(1) - 500;
  const events = [
    at('flashbang_detonate', 100, { is_warmup_period: true }),
    freezeEnd(1), roundEnd(1, 'CT'), freezeEnd(2), roundEnd(2, 'CT'),
    at('decoy_started', live + 5),
    at('inferno_startburn', live + 4, { user_steamid: B }),
    at('hegrenade_detonate', live + 3),
    at('flashbang_detonate', live + 2),
    at('smokegrenade_detonate', live + 1),
    at('flashbang_detonate', live + 6, { user_steamid: null }),
    at('flashbang_detonate', endOf(2) - 1),
  ];
  const m = parseDemo(source(events, () => 'CT'), 'x');
  assert.deepEqual(m.detonations.map((d) => [d.tick - live, d.round, d.thrower, d.type]), [
    [1, 1, A, 'smoke'],
    [2, 1, A, 'flash'],
    [3, 1, A, 'he'],
    [4, 1, B, 'molotov'],
    [5, 1, A, 'decoy'],
    [2499, 2, A, 'flash'],
  ]);
  const { x, y, z } = m.detonations[0];
  assert.deepEqual([x, y, z], [10, -21, -300]);
});

test('tracks sample living players four times a second from freeze end to round end', () => {
  const events = [freezeEnd(1), roundEnd(1, 'CT'), freezeEnd(2), roundEnd(2, 'CT')];
  const start = endOf(1) - 1000;
  const demo = source(events, () => 'CT');
  // B is dead from 10 s to 12 s into round 1, and a spectator is there all the time.
  const dead = (tick: number) => tick >= start + 640 && tick < start + 768;
  const ticks: DemoSource['ticks'] = (props, wanted) =>
    demo.ticks(props, wanted).flatMap((r) => [
      { ...r, X: r.tick - start + 0.4, Z: -300.2, yaw: -89.6, is_alive: r.steamid === A || !dead(r.tick) },
      ...(r.steamid === A ? [{ ...r, steamid: '9', team_num: 1 }] : []),
    ]);
  const { tracks } = parseDemo({ ...demo, ticks }, 'x');

  // Rounds last 1000 ticks, so 63 samples 16 ticks apart.
  assert.deepEqual(tracks.map((t) => [t.round, t.player, t.start, t.x.length]), [
    [1, A, 0, 63],
    [1, B, 0, 40],
    [1, B, 48, 15],
    [2, A, 0, 63],
    [2, B, 0, 63],
  ]);
  assert.deepEqual(tracks[0].x, Array.from({ length: 63 }, (_, i) => i * 16));
  assert.equal(tracks[2].x[0], 768);
  assert.deepEqual([tracks[0].y[0], tracks[0].z[0], tracks[0].yaw[0]], [0, -300, -90]);
  for (const t of tracks) assert.deepEqual([t.y.length, t.z.length, t.yaw.length], Array(3).fill(t.x.length));
});

test('a file shorter than a demo header never reaches the native parser', () => {
  assert.throws(() => demoparserSource(Buffer.alloc(8)), /too small/);
});

test('a hit counts the health it took, not the damage the demo reports', () => {
  const roundStart = (n: number): Row => ({ event_name: 'round_start', tick: endOf(n) - 1200 });
  const hit = (tick: number, dmg_health: number, health: number): Row => ({
    event_name: 'player_hurt', tick, user_steamid: B, attacker_steamid: A, dmg_health, health, weapon: 'ak47',
  });
  const events = [
    roundStart(1), freezeEnd(1), hit(1100, 60, 40), hit(1200, 130, 0), roundEnd(1, 'CT'),
    // Every round starts at full health. 23 reported, 24 taken.
    roundStart(2), freezeEnd(2), hit(3100, 23, 76), roundEnd(2, 'CT'),
  ];
  const m = parseDemo(source(events, () => 'CT'), 'x');
  assert.deepEqual(m.hurts.map((h) => h.damage), [60, 40, 24]);
});

test('the speed of a shot comes from how far the shooter moved just before it', () => {
  const fire = (tick: number): Row => ({ event_name: 'weapon_fire', tick, user_steamid: A, weapon: 'weapon_ak47' });
  const events = [freezeEnd(1), fire(1100), fire(1300), roundEnd(1, 'CT')];
  const demo = source(events, () => 'CT');
  // A runs along X at 2 units a tick (128 units/s). The demo's own velocity is not to be trusted:
  // it depends on which other ticks are read with it.
  const ticks: DemoSource['ticks'] = (props, wanted) =>
    demo.ticks(props, wanted).map((r) => ({ ...r, X: r.tick * 2, velocity_X: 700, velocity_Y: 0 }));
  const m = parseDemo({ ...demo, ticks }, 'x');
  assert.deepEqual(m.shots.map((s) => s.speed), [128, 128]);
});
