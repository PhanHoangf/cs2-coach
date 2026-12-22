import { Injectable, NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { DATA_DIR, DIRS, readJson, START_ATTEMPTS, writeJson } from '../storage';
import { MATCH_DATA_VERSION } from '../parser/parse-demo';
import { startParse } from '../parser/parse-runner';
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
  /** Missing means 'upload'. */
  source?: 'upload' | 'valve';
  shareCode?: string;
  playedAt?: string; // ISO
  rankType?: number; // raw CS2 rank type from MatchData (ADR-7)
}

export type DemoExtra = Pick<DemoMeta, 'source' | 'shareCode' | 'playedAt'>;

/** Copies fetch details onto a demo. An existing demo keeps its source and only gets missing fields. */
export function mergeExtra(meta: DemoMeta, extra: DemoExtra | undefined, isNew: boolean): boolean {
  if (!extra) return false;
  const patch: DemoExtra = {};
  if (isNew && extra.source) patch.source = extra.source;
  if (extra.shareCode && (isNew || !meta.shareCode)) patch.shareCode = extra.shareCode;
  if (extra.playedAt && (isNew || !meta.playedAt)) patch.playedAt = extra.playedAt;
  Object.assign(meta, patch);
  return Object.keys(patch).length > 0;
}

type DemoDates = Pick<DemoMeta, 'playedAt' | 'uploadedAt'>;

export function byPlayedAtDesc(a: DemoDates, b: DemoDates): number {
  return (b.playedAt ?? b.uploadedAt).localeCompare(a.playedAt ?? a.uploadedAt);
}

const INDEX = path.join(DATA_DIR, 'index.json');

@Injectable()
export class DemosService {
  private index: Record<string, DemoMeta> = readJson(INDEX, {}, START_ATTEMPTS);
  private queue: Promise<void> = Promise.resolve();
  private cache = new Map<string, MatchData>();
  /** Set while a failed save of the index waits for its next try. */
  private saveTimer?: NodeJS.Timeout;
  /** The parse that is running now. */
  private current: { id: string; kill(): void } | null = null;
  /** Replaced in tests. */
  protected startParse = startParse;

  constructor() {
    // Re-queue anything interrupted by a restart, and re-parse old cache versions.
    // A ready demo whose index entry lost its rank type gets it back from the parsed file (no re-parse).
    let changed = false;
    for (const m of Object.values(this.index)) {
      if (m.status !== 'ready' && m.status !== 'error') this.enqueue(m.id);
      else if (m.status === 'ready') {
        const parsed = this.readParsed(m.id);
        if (parsed.stale) this.enqueue(m.id);
        else if (parsed.rankType !== undefined && m.rankType !== parsed.rankType) {
          m.rankType = parsed.rankType;
          changed = true;
        }
      }
    }
    if (changed) this.save();
  }

  list(): DemoMeta[] {
    return Object.values(this.index).sort(byPlayedAtDesc);
  }

  has(id: string): boolean {
    return !!this.index[id];
  }

  meta(id: string): DemoMeta {
    const m = this.index[id];
    if (!m) throw new NotFoundException('Demo not found');
    return m;
  }

  /** Moves an uploaded temp file into the library and queues it for parsing. */
  async add(tmpPath: string, originalName: string, extra?: DemoExtra): Promise<DemoMeta> {
    const id = await hashFile(tmpPath);
    const dest = path.join(DIRS.demos, `${id}.dem`);
    if (this.index[id] && fs.existsSync(dest)) {
      fs.rmSync(tmpPath, { force: true });
      if (mergeExtra(this.index[id], extra, false)) this.save();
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
    mergeExtra(this.index[id], extra, true);
    this.enqueue(id);
    return this.index[id];
  }

  remove(id: string) {
    this.meta(id);
    if (this.current?.id === id) this.current.kill();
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

  /**
   * Whether the parsed file is missing, damaged or from another version, and its rank type if it has one.
   * `rankType` is undefined when the file has none (or could not be read).
   */
  private readParsed(id: string): { stale: boolean; rankType?: number } {
    try {
      const p = readJson<{ version?: number; rankType?: number | null }>(this.parsedFile(id), {});
      return {
        stale: p.version !== MATCH_DATA_VERSION,
        rankType: typeof p.rankType === 'number' ? p.rankType : undefined,
      };
    } catch (e: any) {
      console.error(`${e.message} (parsed match)`);
      return { stale: !!e.damaged }; // a locked file is probably fine, and match() reads it again later
    }
  }

  private enqueue(id: string) {
    const m = this.index[id];
    m.status = 'queued';
    delete m.error;
    this.save();
    // The catch keeps one failure from stopping the queue.
    this.queue = this.queue.then(() => this.parse(id)).catch((e) => console.error(`Could not save the result of ${id}:`, e));
  }

  private async parse(id: string) {
    const m = this.index[id];
    // A demo that was deleted and uploaded again while queued has two entries in the queue.
    if (m?.status !== 'queued') return;
    m.status = 'parsing';
    const started = Date.now();
    let data: MatchData | null = null;
    let error: any = null;
    try {
      this.save();
      const run = this.startParse(path.join(DIRS.demos, `${id}.dem`), id);
      this.current = { id, kill: run.kill };
      data = await run.result;
    } catch (e: any) {
      error = e;
    }
    this.current = null;
    // Deleted during the parse, and maybe uploaded again: this outcome belongs to the old entry.
    if (this.index[id] !== m) return;
    try {
      if (!data) throw error;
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
      if (typeof data.rankType === 'number') m.rankType = data.rankType;
      else delete m.rankType;
    } catch (e: any) {
      m.status = 'error';
      m.error = String(e?.message ?? e);
      console.error(`Parse failed for ${id}:`, e);
    }
    this.save();
  }

  /** Never throws: the index in memory is what counts, so a locked file only delays the save. */
  private save() {
    clearTimeout(this.saveTimer);
    try {
      writeJson(INDEX, this.index);
    } catch (e) {
      console.error('Could not save index.json, trying again in a second:', e);
      this.saveTimer = setTimeout(() => this.save(), 1000);
      this.saveTimer.unref();
    }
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
