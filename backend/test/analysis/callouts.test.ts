import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeStats } from '../../src/analysis/callouts';
import { Kill } from '../../src/types';
import { E1, E2, kill, match, MATE, ME, sec, snap } from '../helpers/match-builders';

const places = (kills: Kill[]) => placeStats(match(kills), ME);
const myKill = (p: Partial<Kill> = {}) =>
  kill({
    tick: sec(10), attacker: ME, victim: E1, attackerSide: 'T', victimSide: 'CT', victimPlace: 'BombsiteA',
    snapshot: [snap(ME, 'T', 0, 0, { place: 'Palace' }), snap(E1, 'CT', 500, 0, { place: 'BombsiteA' })], ...p,
  });
const myDeath = (p: Partial<Kill> = {}) => kill({ tick: sec(20), attacker: E1, victim: ME, victimPlace: 'Palace', ...p });

test('a kill counts where the player stood, a death where they died', () => {
  assert.deepEqual(places([myKill(), myKill({ victim: E2 }), myDeath(), myDeath({ victimPlace: 'Connector' })]), [
    { place: 'Palace', side: 'T', kills: 2, deaths: 1 },
    { place: 'Connector', side: 'T', kills: 0, deaths: 1 },
  ]);
});

test('the same place is kept apart per side', () => {
  const onCt = myKill({ attackerSide: 'CT', victimSide: 'T', snapshot: [snap(ME, 'CT', 0, 0, { place: 'Palace' })] });
  assert.deepEqual(places([myKill(), onCt, myDeath({ victimSide: 'CT', attackerSide: 'T' })]), [
    { place: 'Palace', side: 'T', kills: 1, deaths: 0 },
    { place: 'Palace', side: 'CT', kills: 1, deaths: 1 },
  ]);
});

test('team kills are not kills, but every death counts, also to a teammate or the world', () => {
  assert.deepEqual(
    places([
      myKill({ victim: MATE, victimSide: 'T' }),
      myDeath({ attacker: MATE, attackerSide: 'T' }),
      myDeath({ attacker: null, attackerSide: null }),
    ]),
    [{ place: 'Palace', side: 'T', kills: 0, deaths: 2 }],
  );
});

test('a kill whose snapshot misses the player, and a death without a place, count at an unnamed place', () => {
  assert.deepEqual(places([myKill({ snapshot: [snap(E1, 'CT', 500, 0)] }), myDeath({ victimPlace: '' })]), [
    { place: '', side: 'T', kills: 1, deaths: 1 },
  ]);
});

test('kills and deaths of others are left out', () => {
  assert.deepEqual(places([kill({ tick: sec(5), attacker: E1, victim: MATE }), myKill({ attacker: MATE })]), []);
});
