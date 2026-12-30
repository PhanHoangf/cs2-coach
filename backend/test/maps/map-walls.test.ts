import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wallSegments } from '../../src/maps/map-walls';

/** A vertical quad from (x1,y1) to (x2,y2), `h` units tall, as two triangles. */
function wall(x1: number, y1: number, x2: number, y2: number, h: number, z = 0) {
  return {
    verts: [x1, y1, z, x2, y2, z, x2, y2, z + h, x1, y1, z + h],
    tris: [0, 1, 2, 0, 2, 3],
  };
}

function mesh(...parts: { verts: number[]; tris: number[] }[]) {
  const verts: number[] = [];
  const tris: number[] = [];
  for (const p of parts) {
    const base = verts.length / 3;
    verts.push(...p.verts);
    tris.push(...p.tris.map((i) => i + base));
  }
  return { verts: new Float32Array(verts), tris: new Uint32Array(tris) };
}

const walked: [number, number][] = [[0, 0]];

test('keeps a tall wall near walked ground, once', () => {
  const out = wallSegments(mesh(wall(0, 0, 200, 0, 128)), walked);
  assert.deepEqual(out, [0, 0, 200, 0]);
});

test('drops low walls, short pieces, and walls far from walked ground', () => {
  const m = mesh(
    wall(0, 0, 200, 0, 32), // too low to block a player
    wall(0, 40, 8, 40, 128), // too short: a prop
    wall(5000, 5000, 5200, 5000, 128), // outside the played area
  );
  assert.deepEqual(wallSegments(m, walked), []);
});

test('ignores floors', () => {
  const floor = { verts: [0, 0, 0, 200, 0, 0, 200, 200, 0], tris: [0, 1, 2] };
  assert.deepEqual(wallSegments(mesh(floor), walked), []);
});

test('merges the same wall given in either direction', () => {
  const out = wallSegments(mesh(wall(0, 0, 200, 0, 128), wall(200, 0, 0, 0, 128)), walked);
  assert.equal(out.length, 4);
});
