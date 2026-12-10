import { Injectable, NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { DATA_DIR, DIRS, readJson, writeJson } from '../storage';
import { MATCH_DATA_VERSION, parseDemo } from '../parser/parse-demo';
import { MatchData } from '../types';

export interface DemoMeta {
  id: string;
  fileName: string;
  size: number;
  uploadedAt: string;
  status: 'queued' | 'parsing' | 'ready' | 'error';
  error?: string;
  parseMs?: number;
  map?: string;
  rounds?: number;
  scoreA?: number;
  scoreB?: number;
  /** steamIds of team A / B, so the UI can show "your" score first. */
  teamA?: string[];
  teamB?: string[];
}

const INDEX = path.join(DATA_DIR, 'index.json');

@Injectable()
export class DemosService {
  private index: Record<string, DemoMeta> = readJson(INDEX, {});
  private queue: Promise<void> = Promise.resolve();
  private cache = new Map<string, MatchData>();

  constructor() {
    // Re-queue anything interrupted by a restart, and re-parse old cache versions.
    for (const m of Object.values(this.index)) {
      if (m.status !== 'ready' && m.status !== 'error') this.enqueue(m.id);
      else if (m.status === 'ready' && readJson<{ version?: number }>(this.parsedFile(m.id), {}).version !== MATCH_DATA_VERSION) this.enqueue(m.id);
    }
  }

  list(): DemoMeta[] {
    return Object.values(this.index).sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
  }

  meta(id: string): DemoMeta {
    const m = this.index[id];
    if (!m) throw new NotFoundException('Demo not found');
    return m;
  }

  /** Moves an uploaded temp file into the library and queues it for parsing. */
  async add(tmpPath: string, originalName: string): Promise<DemoMeta> {
    const id = await hashFile(tmpPath);
    const dest = path.join(DIRS.demos, `${id}.dem`);
    if (this.index[id] && fs.existsSync(dest)) {
      fs.rmSync(tmpPath, { force: true });
      if (this.index[id].status === 'error') this.enqueue(id);
      return this.index[id];
    }
    fs.renameSync(tmpPath, dest);
    this.index[id] = {
      id,
      fileName: originalName,
      size: fs.statSync(dest).size,
      uploadedAt: new Date().toISOString(),
      status: 'queued',
    };
    this.save();
    this.enqueue(id);
    return this.index[id];
  }

  remove(id: string) {
    this.meta(id);
    for (const f of [path.join(DIRS.demos, `${id}.dem`), this.parsedFile(id), path.join(DIRS.reports, `${id}.md`), path.join(DIRS.reports, `${id}.chat.json`)])
      fs.rmSync(f, { force: true });
    delete this.index[id];
    this.cache.delete(id);
    this.save();
  }

  match(id: string): MatchData {
    const m = this.meta(id);
    if (m.status !== 'ready') throw new NotFoundException(`Demo is ${m.status}`);
    let data = this.cache.get(id);
    if (!data) {
      data = readJson<MatchData | null>(this.parsedFile(id), null)!;
      if (!data) throw new NotFoundException('Parsed data missing');
      this.cache.set(id, data);
      if (this.cache.size > 5) this.cache.delete(this.cache.keys().next().value!);
    }
    return data;
  }

  readyIds(): string[] {
    return this.list().filter((m) => m.status === 'ready').map((m) => m.id);
  }

  private parsedFile(id: string) {
    return path.join(DIRS.parsed, `${id}.json`);
  }

  private enqueue(id: string) {
    this.queue = this.queue.then(() => new Promise<void>((resolve) => setImmediate(() => { this.parse(id); resolve(); })));
  }

  private parse(id: string) {
    const m = this.index[id];
    if (!m) return;
    m.status = 'parsing';
    delete m.error;
    this.save();
    const started = Date.now();
    try {
      const buf = fs.readFileSync(path.join(DIRS.demos, `${id}.dem`));
      const data = parseDemo(buf, id);
      if (!data.rounds.length) throw new Error('No rounds found in this demo (is it a CS2 match demo?)');
      writeJson(this.parsedFile(id), data);
      this.cache.delete(id);
      const last = data.rounds[data.rounds.length - 1];
      Object.assign(m, {
        status: 'ready',
        parseMs: Date.now() - started,
        map: data.map,
        rounds: data.rounds.length,
        scoreA: last.scoreA,
        scoreB: last.scoreB,
        teamA: data.players.filter((p) => p.team === 'A').map((p) => p.steamId),
        teamB: data.players.filter((p) => p.team === 'B').map((p) => p.steamId),
      });
    } catch (e: any) {
      m.status = 'error';
      m.error = String(e?.message ?? e);
      console.error(`Parse failed for ${id}:`, e);
    }
    this.save();
  }

  private save() {
    writeJson(INDEX, this.index);
  }
}

function hashFile(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha1');
    fs.createReadStream(file)
      .on('data', (c) => h.update(c))
      .on('end', () => resolve(h.digest('hex').slice(0, 16)))
      .on('error', reject);
  });
}
