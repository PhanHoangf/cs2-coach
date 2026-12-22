import * as fs from 'fs';
import { Readable, Transform } from 'stream';
import { pipeline } from 'stream/promises';

const unbzip2Stream = require('unbzip2-stream'); // has no type declarations

/** Valve no longer has the replay. */
export class NotFoundError extends Error {}

/**
 * Downloads a .dem.bz2 and writes the unpacked demo to `destPath`. Leaves no file behind when it fails.
 * `onProgress` gets whole percentages of the download, or null when the server doesn't send the size.
 */
export async function downloadDemo(url: string, destPath: string, onProgress: (pct: number | null) => void, signal: AbortSignal): Promise<void> {
  let unpackError: unknown;
  let received = 0;
  try {
    if (!URL.canParse(url)) throw new Error('The replay URL is invalid'); // fetch's own message would quote the URL
    const res = await fetch(url, { signal });
    if (res.status === 404) throw new NotFoundError('Replay not found');
    if (!res.ok) throw new Error(`Replay server answered HTTP ${res.status}`);

    const total = Number(res.headers.get('content-length')) || null;
    let lastPct: number | null | undefined;
    const byteCounter = new Transform({
      transform(chunk, _encoding, done) {
        received += chunk.length;
        const pct = total && Math.floor((received / total) * 100);
        if (pct !== lastPct) onProgress((lastPct = pct));
        done(null, chunk);
      },
    });
    const unpack = unbzip2Stream();
    unpack.once('error', (e: unknown) => (unpackError = e));
    await pipeline(Readable.fromWeb(res.body as any), byteCounter, unpack, fs.createWriteStream(destPath));
    if (received === 0) throw new Error('Decompression failed'); // unbzip2 ends without an error when it gets no input
  } catch (e) {
    fs.rmSync(destPath, { force: true });
    throw unpackError && e === unpackError ? new Error('Decompression failed') : e;
  }
}
