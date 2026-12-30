import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roundResults } from '../../src/analysis/rounds';
import { Round, Side } from '../../src/types';
import { aimMatch, E1, E2, MATE, ME } from '../helpers/match-builders';

const other = (side: Side): Side => (side === 'T' ? 'CT' : 'T');

/** A round won by CT, with ME and MATE on `side`. `buys` are the equipment values of ME, MATE, E1 and E2. */
const round = (side: Side, buys: [number, number, number, number], over: Partial<Round> = {}): Round => ({
  ...aimMatch().rounds[0],
  players: [ME, MATE, E1, E2].map((steamId, i) => ({
    steamId, side: i < 2 ? side : other(side), equipValue: buys[i], balance: 0,
  })),
  ...over,
});
const results = (rounds: Round[], who = ME) =>
  roundResults(aimMatch({ rounds: rounds.map((r, i) => ({ ...r, number: i + 1 })) }), who);
const buys = (rounds: Round[]) => results(rounds).map((r) => r.buy);

const FULL: [number, number, number, number] = [5000, 5000, 5000, 5000];
const PISTOL: [number, number, number, number] = [800, 800, 800, 800];

test('a round is won when the side the player was on won it', () => {
  assert.deepEqual(results([round('T', FULL), round('CT', FULL)]), [
    { side: 'T', won: false, buy: 'full', plant: null },
    { side: 'CT', won: true, buy: 'full', plant: null },
  ]);
  assert.deepEqual(results([round('T', FULL)], E1), [{ side: 'CT', won: true, buy: 'full', plant: null }]);
});

test('the buy is the average of the player\'s team, with the thresholds of the match pages', () => {
  assert.deepEqual(
    buys([
      round('T', FULL),
      round('T', [0, 2998, 9000, 9000]),
      round('T', [0, 3000, 0, 0]),
      round('T', [7998, 0, 9000, 9000]),
      round('T', [8000, 0, 0, 0]),
    ]),
    ['full', 'eco', 'force', 'force', 'full'],
  );
});

test('the first round and the first after a side switch are pistol rounds, but not in overtime', () => {
  assert.deepEqual(
    buys([round('T', PISTOL), round('T', PISTOL), round('CT', PISTOL), round('CT', PISTOL), round('T', FULL)]),
    ['pistol', 'eco', 'pistol', 'eco', 'full'],
  );
});

test('a player who missed the pistol round comes back to an eco, not to a pistol round', () => {
  const missed = round('CT', PISTOL);
  missed.players = missed.players.filter((p) => p.steamId !== ME);
  assert.deepEqual(buys([round('T', PISTOL), missed, round('CT', PISTOL)]), ['pistol', 'eco']);
});

test('the plant names the site, or says it is unknown', () => {
  const planted = (bombSite: string | null) => round('T', FULL, { bombPlantTick: 2000, bombSite });
  assert.deepEqual(
    results([planted('BombsiteA'), planted('BombsiteB'), planted('Ramp'), planted(null), round('T', FULL)]).map((r) => r.plant),
    ['A', 'B', 'unknown', 'unknown', null],
  );
});

test('rounds without a winner or without the player are left out', () => {
  assert.deepEqual(results([round('T', FULL, { winnerSide: null, winnerTeam: null })]), []);
  assert.deepEqual(results([round('T', FULL)], 'outsider'), []);
});
