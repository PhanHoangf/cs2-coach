import { MatchOverview, PlayerInfo, ReplayResponse, Round } from '../../../core/types';
import { viewedPlayer } from '../../../shared/viewed-player';
import { roundReplay } from './replay';

const players: PlayerInfo[] = [
  { steamId: 'me', name: 'Kim', team: 'A' },
  { steamId: 'mate', name: 'Mo', team: 'A' },
  { steamId: 'foe', name: 'Ed', team: 'B' },
];

const RATE = 64;
const START = 1000;
/** The tick `sec` seconds after freeze end. */
const tick = (sec: number) => START + sec * RATE;

type Kill = MatchOverview['kills'][number];
const kill = (sec: number, attacker: string | null, victim: string, over: Partial<Kill> = {}) =>
  ({
    round: 1,
    tick: tick(sec),
    attacker,
    victim,
    weapon: 'ak47',
    victimPlace: 'Palace',
    ...over,
  }) as Kill;

/** A match with one round of 10 seconds that team A wins. */
const match = (kills: Kill[] = [], round: Partial<Round> = {}) =>
  ({
    tickRate: RATE,
    players,
    kills,
    rounds: [
      {
        number: 1,
        startTick: START,
        endTick: tick(10),
        winnerTeam: 'A',
        bombPlantTick: null,
        bombSite: null,
        ...round,
      },
    ],
  }) as unknown as MatchOverview;

const track = (player: string, over: Partial<ReplayResponse['tracks'][number]> = {}) => ({
  player,
  start: 0,
  x: [0, 100],
  y: [0, -40],
  z: [0, 8],
  yaw: [0, 0],
  ...over,
});
/** Samples every half second. */
const moves = (
  tracks: ReplayResponse['tracks'],
  detonations: ReplayResponse['detonations'] = [],
) => ({ stepSec: 0.5, tracks, detonations });

const open = (m: MatchOverview, me: string | null = 'me') =>
  roundReplay(m, 1, viewedPlayer(m, me, 'me')!)!;

describe('roundReplay', () => {
  it('is null for a round the match does not have', () => {
    const m = match();
    expect(roundReplay(m, 2, viewedPlayer(m, 'me', null)!)).toBeNull();
  });

  it('places everyone between two samples, the viewed player last', () => {
    const frame = open(match()).frame(moves([track('me'), track('foe'), track('mate')]), 0.125);
    expect(frame.players.map((p) => [p.name, p.who, p.alive])).toEqual([
      ['Mo', 'team', true],
      ['Ed', 'enemy', true],
      ['You', 'viewed', true],
    ]);
    expect(frame.players[2]).toMatchObject({ x: 25, y: -10, z: 2 });
  });

  it('turns the short way round', () => {
    const yawAt = (yaw: number[]) =>
      open(match()).frame(moves([track('me', { yaw })]), 0.25).players[0].yaw;
    expect(yawAt([10, 50])).toBe(30);
    expect(yawAt([170, -170])).toBe(180);
    expect(yawAt([-170, 170])).toBe(-180);
  });

  it('marks a victim dead from the kill on, where they fell and below the living', () => {
    const replay = open(match([kill(0.75, 'foe', 'me'), kill(0.5, 'me', 'mate')]));
    const at = (sec: number) =>
      replay
        .frame(moves([track('me'), track('mate'), track('foe', { x: Array(20).fill(7) })]), sec)
        .players.map((p) => [p.name, p.alive, Math.round(p.x)]);
    expect(at(0.7)).toEqual([
      ['Mo', false, 100],
      ['Ed', true, 7],
      ['You', true, 100],
    ]);
    expect(at(0.75)[2]).toEqual(['You', false, 100]);
    expect(at(9)[2]).toEqual(['You', false, 100]);
  });

  it('shows a player who left the game as gone, and one who came back again', () => {
    const replay = open(match());
    const twice = moves([track('me'), track('me', { start: 10, x: [500, 500] })]);
    const at = (sec: number) => replay.frame(twice, sec).players.map((p) => [p.alive, p.x])[0];
    expect(at(0.9)).toEqual([true, 100]);
    expect(at(3)).toEqual([false, 100]);
    expect(at(5)).toEqual([true, 500]);
    // Not there yet.
    expect(replay.frame(moves([track('me', { start: 2 })]), 0.5).players).toEqual([]);
  });

  it('draws a smoke for 20 seconds, a fire for 7 and a flash for a moment', () => {
    const replay = open(match([], { endTick: tick(60) }));
    const landed = (type: 'smoke' | 'molotov' | 'flash') => ({
      type,
      tick: tick(2),
      round: 1,
      thrower: 'me',
      x: 1,
      y: 2,
      z: 3,
    });
    const all = moves([], [landed('smoke'), landed('molotov'), landed('flash')]);
    const at = (sec: number) => replay.frame(all, sec).grenades.map((g) => g.type);
    expect(at(1.9)).toEqual([]);
    expect(at(2)).toEqual(['smoke', 'molotov', 'flash']);
    expect(at(3)).toEqual(['smoke', 'molotov']);
    expect(at(9)).toEqual(['smoke']);
    expect(at(22)).toEqual([]);
  });

  it('leaves out what happened before the round started', () => {
    const replay = open(match([kill(-5, 'foe', 'me')]));
    const smoke = {
      type: 'smoke' as const,
      tick: tick(-5),
      round: 1,
      thrower: 'foe',
      x: 1,
      y: 2,
      z: 3,
    };
    const frame = replay.frame(moves([track('me')], [smoke]), 0);
    expect(frame.players[0].alive).toBe(true);
    expect(frame.grenades).toEqual([]);
    expect(replay.events.map((e) => e.text)).toEqual([
      'Round starts',
      'Round ends, your team wins',
    ]);
  });

  it('lists the kills and the plant between the start and the end, in order', () => {
    const m = match(
      [
        kill(3, 'me', 'foe'),
        kill(6, 'foe', 'me', { victimPlace: '' }),
        kill(12, null, 'mate', { weapon: 'world' }), // after the round
      ],
      { bombPlantTick: tick(5), bombSite: 'BombsiteA' },
    );
    expect(open(m).seconds).toBe(10);
    expect(open(m).events).toEqual([
      { sec: 0, text: 'Round starts' },
      { sec: 3, text: 'You kill Ed at Palace (ak47)' },
      { sec: 5, text: 'The bomb is planted at BombsiteA' },
      { sec: 6, text: 'Ed kills you (ak47)' },
      { sec: 10, text: 'Round ends, your team wins' },
      { sec: 10, text: 'Mo dies at Palace (world)' },
    ]);
    const mate = moves([track('mate', { x: Array(20).fill(0) })]);
    expect(open(m).frame(mate, 9.9).players[0].alive).toBe(true);
    expect(open(m).frame(mate, 10).players[0].alive).toBe(false);
  });

  it('names the viewed player when it is someone else', () => {
    const replay = open(match([kill(3, 'foe', 'me')], { winnerTeam: 'B' }), null);
    expect(replay.events.map((e) => e.text).slice(1)).toEqual([
      'Ed kills Kim at Palace (ak47)',
      'Round ends, the enemy wins',
    ]);
    expect(replay.frame(moves([track('me')]), 0).players[0].name).toBe('Kim');
  });
});
