import { Injectable, NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { DIRS } from '../storage';
import { Database, UnreadableRowError, isDbFailure, toDbError } from '../db/database';
import { DemoRow, ParsedMatchRow } from '../db/entities';
import { MATCH_DATA_VERSION } from '../parser/parse-demo';
import { geometryId, geometryPath } from '../parser/los/map-geometry';
import { startParse } from '../parser/parse-runner';
import { MatchData } from '../types';
import { fromDemoRow, toDemoRow } from './demo-codec';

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

@Injectable()
export class DemosService {
  private index: Record<string, DemoMeta> = Object.create(null);
  private queue: Promise<void> = Promise.resolve();
  private cache = new Map<string, MatchData>();
  /** The parse that is running now. */
  private current: { id: string; kill(): void } | null = null;
  /** Replaced in tests. */
  protected startParse = startParse;

  // The demo writer (ADR-5): memory is the truth, the database follows.
  private dirty = new Set<string>();
  private purge = new Set<string>();
  private gen = new Map<string, number>();
  private writer: Promise<void> = Promise.resolve();
  private flushQueued = false;
  /** Set while a failed save waits for its next try. */
  private saveTimer?: NodeJS.Timeout;

  constructor(private readonly db: Database) {}

  /** Loads the index and re-queues interrupted or outdated parses. Loads no MatchData (FR-19). */
  static async open<T extends DemosService>(this: new (db: Database) => T, db: Database): Promise<T> {
    const s = new this(db);
    await s.load();
    return s;
  }

  private async load() {
    let rows: DemoRow[];
    let parsed: ParsedMatchRow[];
    try {
      rows = await this.db.repo(DemoRow).find();
      parsed = await this.db
        .repo(ParsedMatchRow)
        .find({ select: { demoId: true, version: true, rankType: true, geometryId: true } });
    } catch (e) {
      throw isDbFailure(e) ? toDbError(e, 'reading the demos') : e;
    }
    for (const r of rows) this.index[r.id] = fromDemoRow(r);
    const stored = new Map(parsed.map((p) => [p.demoId, p]));
    // The geometry on disk now, per map, read once for this load.
    const onDisk = new Map<string, string | null>();
    const currentGeometry = (map: string | undefined): string | null => {
      if (!map) return null;
      if (!onDisk.has(map)) {
        const file = geometryPath(DIRS.maps, map);
        onDisk.set(map, file ? geometryId(file) : null);
      }
      return onDisk.get(map)!;
    };
    // Re-queue anything interrupted by a restart, and re-parse old cache versions.
    // A ready demo whose meta lost its rank type gets it back from the parsed row (no re-parse).
    for (const m of Object.values(this.index)) {
      if (m.status !== 'ready' && m.status !== 'error') this.enqueue(m.id);
      else if (m.status === 'ready') {
        const p = stored.get(m.id);
        if (
          !p ||
          p.version !== MATCH_DATA_VERSION ||
          (p.geometryId ?? null) !== currentGeometry(m.map)
        )
          this.enqueue(m.id);
        else if (typeof p.rankType === 'number' && m.rankType !== p.rankType) {
          m.rankType = p.rankType;
          this.markDirty(m.id);
        }
      }
    }
  }

  list(): DemoMeta[] {
    return Object.values(this.index).sort(byPlayedAtDesc);
  }

  has(id: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.index, id);
  }

  meta(id: string): DemoMeta {
    const m = Object.prototype.hasOwnProperty.call(this.index, id) ? this.index[id] : undefined;
    if (!m) throw new NotFoundException('Demo not found');
    return m;
  }

  /** Moves an uploaded temp file into the library and queues it for parsing. */
  async add(tmpPath: string, originalName: string, extra?: DemoExtra): Promise<DemoMeta> {
    const id = await hashFile(tmpPath);
    const dest = path.join(DIRS.demos, `${id}.dem`);
    if (this.index[id] && fs.existsSync(dest)) {
      fs.rmSync(tmpPath, { force: true });
      if (mergeExtra(this.index[id], extra, false)) this.markDirty(id);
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

  /** The parsed and coach rows go with the demo row (cascade). */
  remove(id: string) {
    this.meta(id);
    if (this.current?.id === id) this.current.kill();
    for (const f of [path.join(DIRS.demos, `${id}.dem`), path.join(DIRS.reports, `${id}.md`)])
      fs.rmSync(f, { force: true });
    delete this.index[id];
    this.cache.delete(id);
    this.purge.add(id);
    this.markDirty(id);
  }

  async match(id: string): Promise<MatchData> {
    const m = this.meta(id);
    if (m.status !== 'ready') throw new NotFoundException(`Demo is ${m.status}`);
    let data = this.cache.get(id);
    if (!data) {
      let row: ParsedMatchRow | null;
      try {
        row = await this.db
          .repo(ParsedMatchRow)
          .findOne({ where: { demoId: id }, select: { demoId: true, data: true } });
      } catch (e) {
        throw isDbFailure(e) ? toDbError(e, 'reading the parsed match') : e;
      }
      if (!row) throw new NotFoundException('Parsed data missing');
      const loaded: unknown = row.data;
      if (!loaded || typeof loaded !== 'object' || Array.isArray(loaded)) {
        throw new UnreadableRowError('parsed match');
      }
      data = loaded as MatchData;
      if (this.index[id] === m) {
        this.cache.set(id, data);
        if (this.cache.size > 5) this.cache.delete(this.cache.keys().next().value!);
      }
    }
    return data;
  }

  readyIds(): string[] {
    return this.list().filter((m) => m.status === 'ready').map((m) => m.id);
  }

  /** Resolves when the writer is idle. A pending retry timer doesn't count. */
  async whenWritten(): Promise<void> {
    let w: Promise<void>;
    do {
      w = this.writer;
      await w;
    } while (w !== this.writer);
  }

  private enqueue(id: string) {
    const m = this.index[id];
    m.status = 'queued';
    delete m.error;
    this.markDirty(id);
    // The catch keeps one failure from stopping the queue.
    this.queue = this.queue.then(() => this.parse(id)).catch((e) => console.error(`Could not save the result of ${id}:`, e));
  }

  private async parse(id: string) {
    const m = this.index[id];
    // A demo that was deleted and uploaded again while queued has two entries in the queue.
    if (m?.status !== 'queued') return;
    m.status = 'parsing';
    this.markDirty(id);
    const started = Date.now();
    let data: MatchData | null = null;
    let error: any = null;
    try {
      const run = this.startParse(path.join(DIRS.demos, `${id}.dem`), id, { mapsDir: DIRS.maps });
      this.current = { id, kill: run.kill };
      data = await run.result;
    } catch (e: any) {
      error = e;
    }
    this.current = null;
    // Deleted during the parse, and maybe uploaded again: this outcome belongs to the old entry.
    if (this.index[id] !== m) return;
    if (!data) {
      m.status = 'error';
      m.error = String(error?.message ?? error);
      console.error(`Parse failed for ${id}:`, error);
      this.markDirty(id);
      return;
    }
    const result = data;
    // On the writer chain, so the next parse waits and only one MatchData is pending.
    await this.onWriter(() => this.saveResult(id, m, result, Date.now() - started));
  }

  /** Never throws: a failed save turns the demo into an error, which the writer then stores. */
  private async saveResult(id: string, m: DemoMeta, data: MatchData, parseMs: number) {
    if (this.index[id] !== m) return;
    try {
      const last = data.rounds[data.rounds.length - 1];
      const fields: Partial<DemoMeta> = {
        status: 'ready',
        parseMs,
        map: data.map,
        rounds: data.rounds.length,
        scoreA: last.scoreA,
        scoreB: last.scoreB,
        teamA: data.players.filter((p) => p.team === 'A').map((p) => p.steamId),
        teamB: data.players.filter((p) => p.team === 'B').map((p) => p.steamId),
      };
      const rankType = typeof data.rankType === 'number' ? data.rankType : undefined;
      const purged = this.purge.has(id);
      const g = this.gen.get(id);
      const next: DemoMeta = { ...m, ...fields };
      if (rankType !== undefined) next.rankType = rankType;
      else delete next.rankType;
      await this.db.tx(async (t) => {
        const demos = t.em.getRepository(DemoRow);
        if (purged) await demos.delete({ id });
        await demos.upsert(toDemoRow(next), ['id']);
        await t.em
          .getRepository(ParsedMatchRow)
          .upsert({ demoId: id, version: data.version, rankType: rankType ?? null, geometryId: data.geometryId ?? null, data } as any, ['demoId']);
        t.afterCommit(() => {
          Object.assign(m, fields);
          if (rankType !== undefined) m.rankType = rankType;
          else delete m.rankType;
          this.cache.delete(id);
          // A remove() during the transaction keeps its purge.
          if (purged && this.index[id] === m) this.purge.delete(id);
          if (this.gen.get(id) === g) this.dirty.delete(id);
        });
      });
    } catch (e: any) {
      m.status = 'error';
      m.error = 'Could not save the parsed match: ' + String(e?.message ?? e);
      console.error(`Could not save the parsed match of ${id}: ${e?.message}`);
      this.markDirty(id);
    }
  }

  private markDirty(id: string) {
    this.gen.set(id, (this.gen.get(id) ?? 0) + 1);
    this.dirty.add(id);
    this.scheduleFlush();
  }

  /** Runs `fn` after everything that is on the writer chain. */
  private onWriter<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.writer.then(fn);
    this.writer = p.then(
      () => {},
      () => {},
    );
    return p;
  }

  private scheduleFlush() {
    clearTimeout(this.saveTimer);
    if (this.flushQueued) return;
    this.flushQueued = true;
    void this.onWriter(() => {
      this.flushQueued = false;
      return this.flush();
    });
  }

  /** Never throws: the index in memory is what counts, so a failed save only delays the write. */
  private async flush() {
    const ids = new Set([...this.purge, ...this.dirty]);
    let failed = false;
    for (const id of ids) {
      const g = this.gen.get(id);
      try {
        await this.db.tx(async (t) => {
          const demos = t.em.getRepository(DemoRow);
          const purge = this.purge.has(id);
          if (purge) await demos.delete({ id });
          const meta = this.index[id];
          if (meta) await demos.upsert(toDemoRow(meta), ['id']);
          t.afterCommit(() => {
            if (this.gen.get(id) !== g) return;
            if (purge) this.purge.delete(id);
            this.dirty.delete(id);
          });
        });
      } catch (e: any) {
        console.error(`Could not save demo ${id}, trying again in a second: ${e?.message}`);
        failed = true;
      }
    }
    if (failed) {
      this.saveTimer = setTimeout(() => this.scheduleFlush(), 1000);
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
