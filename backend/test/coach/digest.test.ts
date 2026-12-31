import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDigest } from '../../src/coach/digest';
import { aimMatch, hurt, kill, match, sec, shot, sighting, snap, ME, MATE, E1, START } from '../helpers/match-builders';

const at = (round: number) => START + (round - 1) * 100000 + 10 * 64;

function events(round: number) {
  const t = at(round);
  return {
    sighting: sighting({ round, player: ME, enemy: E1, start: t - 32, end: t - 2, yaw: 0, weapon: 'ak47' }),
    shot: shot({ round, tick: t, shooter: ME, yaw: 6, speed: 0, aimOff: 0 }),
    hurt: hurt({ round, tick: t, attacker: ME, victim: E1 }),
    kill: kill({ round, tick: t, attacker: ME, victim: E1 }),
  };
}

const build = (rounds: number[], withShots = true) => {
  const ev = rounds.map(events);
  const m = aimMatch(
    {
      sightings: ev.map((e) => e.sighting),
      hurts: ev.map((e) => e.hurt),
      kills: ev.map((e) => e.kill),
      shots: ev.map((e) => e.shot),
    },
    3,
  );
  if (!withShots) delete (m as { shots?: unknown }).shots;
  return m;
};

const FORBIDDEN = /time to first hit|time to kill|\bTTK\b/i;
const aimLines = (out: string) => out.split('\n').filter((l) => l.startsWith('Aim ('));

test('TS-206: digest has exactly one aim line with the six values', () => {
  const out = buildDigest(build([1, 2, 3]), ME);
  const lines = out.split('\n');
  const aim = aimLines(out);
  assert.equal(aim.length, 1);
  assert.equal(
    aim[0],
    'Aim (approximate; match value in brackets): crosshair placement 6.0° (6.0°), time to damage 500 ms (500), accuracy when aimed at a visible enemy 100% (100%), spray accuracy n/a (n/a), headshot accuracy 0% (0%), counter-strafed shots 100% (100%).',
  );
  assert.ok(lines.indexOf(aim[0]) < lines.findIndex((l) => l.startsWith('## Death patterns')));
  assert.doesNotMatch(out, FORBIDDEN);
});

test('TS-206: without geometry the sight-based values are n/a', () => {
  const m = build([1, 2, 3]);
  m.geometryId = null;
  for (const s of m.shots) s.aimOff = null;
  const out = buildDigest(m, ME);
  const aim = aimLines(out);
  assert.equal(aim.length, 1);
  assert.equal(
    aim[0],
    'Aim (approximate; match value in brackets): crosshair placement n/a (n/a), time to damage n/a (n/a), accuracy when aimed at a visible enemy n/a (n/a), spray accuracy n/a (n/a), headshot accuracy 0% (0%), counter-strafed shots n/a (n/a).',
  );
  assert.doesNotMatch(out, FORBIDDEN);
});

test('TS-206: one round gives n/a for placement and time to damage', () => {
  const out = buildDigest(build([1]), ME);
  const aim = aimLines(out);
  assert.equal(aim.length, 1);
  assert.match(aim[0], /crosshair placement n\/a \(n\/a\), time to damage n\/a \(n\/a\)/);
  assert.doesNotMatch(out, FORBIDDEN);
});

test('TS-206: no shots means no aim line and no throw', () => {
  const out = buildDigest(build([1, 2, 3], false), ME);
  assert.equal(aimLines(out).length, 0);
  assert.doesNotMatch(out, FORBIDDEN);
});

test('the eco_loss definition includes the minimum loadout value', () => {
  assert.match(buildDigest(build([1]), ME), /eco_loss = [^;.]*\$2500/);
});

test('the digest gives the trade and clutch numbers of the coached player', () => {
  const near = [snap(ME, 'T', 0, 0), snap(MATE, 'T', 100, 0)];
  const kills = [
    kill({ tick: sec(10), attacker: E1, victim: MATE, snapshot: near }),
    kill({ tick: sec(12), attacker: ME, victim: E1, attackerSide: 'T', victimSide: 'CT' }),
  ];
  const m = match(kills);
  m.rounds[0].players = m.players.map((p) => ({ steamId: p.steamId, side: p.team === 'B' ? 'T' : 'CT', equipValue: 4000, balance: 0 }));
  const out = buildDigest(m, ME);
  assert.match(out, /while I was alive\): 1\. I traded 1, another teammate traded 0\./);
  assert.match(out, /for 1 of them: I traded 1, nobody traded 0\./);
  assert.match(out, /R1 1v2 as T, 1 kill, LOST\./);
  assert.match(out, /\(YOU\) \|.*\| 1\/1 \| 0\/1 \|/);
});
