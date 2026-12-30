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

test('positions are sampled every second from freeze end to round end, for living players only', () => {
  const events = [freezeEnd(1), roundEnd(1, 'CT'), freezeEnd(2), roundEnd(2, 'CT')];
  const start = endOf(1) - 1000;
  const demo = source(events, () => 'CT');
  // B dies 10 s into round 1, and a spectator is there all the time.
  const ticks: DemoSource['ticks'] = (props, wanted) =>
    demo.ticks(props, wanted).flatMap((r) => [
      { ...r, X: r.tick - start + 0.4, Z: -300.2, is_alive: r.steamid === A || r.tick < start + 640 || r.tick > endOf(1) },
      ...(r.steamid === A ? [{ ...r, steamid: '9', team_num: 1 }] : []),
    ]);
  const { positions } = parseDemo({ ...demo, ticks }, 'x');
  const of = (round: number, player: string) => positions.filter((p) => p.round === round && p.player === player);

  // Rounds last 1000 ticks, so 16 samples 64 ticks apart.
  assert.deepEqual(of(1, A).map((p) => p.x), Array.from({ length: 16 }, (_, i) => i * 64));
  assert.deepEqual(of(1, A)[0], { round: 1, player: A, x: 0, y: 0, z: -300 });
  assert.equal(of(1, B).length, 10);
  assert.deepEqual([of(2, A).length, of(2, B).length], [16, 16]);
  assert.equal(positions.length, 58);
});

test('a file shorter than a demo header never reaches the native parser', () => {
  assert.throws(() => demoparserSource(Buffer.alloc(8)), /too small/);
});
