/** Reader and writer for the awpy-data AWMH v1 mesh format (little endian). */
export interface Mesh {
  verts: Float32Array;
  tris: Uint32Array;
}

const MAGIC = 'AWMH';
const HEADER_BYTES = 16;

export function readMesh(buf: Buffer): Mesh {
  if (
    buf.length < HEADER_BYTES ||
    buf.toString('latin1', 0, 4) !== MAGIC ||
    buf.readUInt32LE(4) !== 1
  ) {
    throw new Error('Not an AWMH v1 mesh');
  }
  const nVerts = buf.readUInt32LE(8);
  const nTris = buf.readUInt32LE(12);
  if (HEADER_BYTES + nVerts * 12 + nTris * 12 !== buf.length) {
    throw new Error('Mesh size does not match its header');
  }
  // Copy into aligned buffers, because a Buffer slice may sit at an odd byte offset.
  const verts = new Float32Array(nVerts * 3);
  const tris = new Uint32Array(nTris * 3);
  for (let i = 0; i < verts.length; i++) verts[i] = buf.readFloatLE(HEADER_BYTES + i * 4);
  const triBase = HEADER_BYTES + nVerts * 12;
  for (let i = 0; i < tris.length; i++) {
    const idx = buf.readUInt32LE(triBase + i * 4);
    if (idx >= nVerts) throw new Error('Mesh index out of range');
    tris[i] = idx;
  }
  return { verts, tris };
}

export function writeMesh(verts: Float32Array, tris: Uint32Array): Buffer {
  const buf = Buffer.alloc(HEADER_BYTES + verts.length * 4 + tris.length * 4);
  buf.write(MAGIC, 0, 'latin1');
  buf.writeUInt32LE(1, 4);
  buf.writeUInt32LE(verts.length / 3, 8);
  buf.writeUInt32LE(tris.length / 3, 12);
  for (let i = 0; i < verts.length; i++) buf.writeFloatLE(verts[i], HEADER_BYTES + i * 4);
  const triBase = HEADER_BYTES + verts.length * 4;
  for (let i = 0; i < tris.length; i++) buf.writeUInt32LE(tris[i], triBase + i * 4);
  return buf;
}
