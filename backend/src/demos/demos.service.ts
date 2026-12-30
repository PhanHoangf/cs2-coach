import { Injectable, NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { DIRS } from '../common/storage';
import { Database, isDbFailure, toDbError } from '../db/database';
import { DemoRow } from '../db/entities';
import { loadMatch, loadTracks, readParsedIndex } from '../match-data/match-store';
import { MATCH_DATA_VERSION } from '../parser/constants';
import { geometryId, geometryPath } from '../parser/los/map-geometry';
import { startParse } from '../parser/parse-runner';
import { MatchData, ParsedDemo } from '../types';
import { fromDemoRow } from './demo-codec';
import { DemoWriter } from './demo-writer';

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

  private readonly writer: DemoWriter;

  constructor(private readonly db: Database) {
    this.writer = new DemoWriter(db, (id) => this.index[id]);
  }

  /** Loads the index and re-queues interrupted or outdated parses. Loads no MatchData (FR-19). */
  static async open<T extends DemosService>(this: new (db: Database) => T, db: Database): Promise<T> {
    const s = new this(db);
    await s.load();
    return s;
  }

  private async load() {
    let rows: DemoRow[];
    let parsed: Awaited<ReturnType<typeof readParsedIndex>>;
    try {
      rows = await this.db.repo(DemoRow).find();
      parsed = await readParsedIndex(this.db.ds.manager);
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
          this.writer.changed(m.id);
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
      if (mergeExtra(this.index[id], extra, false)) this.writer.changed(id);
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
    this.writer.deleted(id);
  }

  async match(id: string): Promise<MatchData> {
    const m = this.meta(id);
    if (m.status !== 'ready') throw new NotFoundException(`Demo is ${m.status}`);
    let data = this.cache.get(id);
    if (!data) {
      const loaded = await this.reading('the parsed match', () => loadMatch(this.db.ds.manager, id));
      if (!loaded) throw new NotFoundException('Parsed data missing');
      data = loaded;
      if (this.index[id] === m) {
        this.cache.set(id, data);
        if (this.cache.size > 5) this.cache.delete(this.cache.keys().next().value!);
      }
    }
    return data;
  }

  /** How one player moved in a parsed match, or everyone in one round. Not cached: each is asked for about once. */
  tracks(id: string, of: { player: string } | { round: number }) {
    return this.reading('the tracks', () => loadTracks(this.db.ds.manager, id, of));
  }

  private async reading<T>(what: string, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (e) {
      throw isDbFailure(e) ? toDbError(e, `reading ${what}`) : e;
    }
  }

  readyIds(): string[] {
    return this.list().filter((m) => m.status === 'ready').map((m) => m.id);
  }

  /** Resolves when everything written so far is stored or waiting for a retry. */
  whenWritten(): Promise<void> {
    return this.writer.idle();
  }

  private enqueue(id: string) {
    const m = this.index[id];
    m.status = 'queued';
    delete m.error;
    this.writer.changed(id);
    // The catch keeps one failure from stopping the queue.
    this.queue = this.queue.then(() => this.parse(id)).catch((e) => console.error(`Could not save the result of ${id}:`, e));
  }

  private async parse(id: string) {
    const m = this.index[id];
    // A demo that was deleted and uploaded again while queued has two entries in the queue.
    if (m?.status !== 'queued') return;
    m.status = 'parsing';
    this.writer.changed(id);
    const file = path.join(DIRS.demos, `${id}.dem`);
    if (!fs.existsSync(file)) {
      m.status = 'error';
      m.error = `The demo file is missing (data/demos/${id}.dem). Upload it again.`;
      this.writer.changed(id);
      return;
    }
    const started = Date.now();
    let data: ParsedDemo | null = null;
    let error: any = null;
    try {
      const run = this.startParse(file, id, { mapsDir: DIRS.maps });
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
      this.writer.changed(id);
      return;
    }
    // Awaited, so the next parse waits and only one MatchData is pending.
    await this.saveResult(id, m, data, Date.now() - started);
  }

  /** Never rejects: a failed save turns the demo into an error, which the writer then stores. */
  private saveResult(id: string, m: DemoMeta, data: ParsedDemo, parseMs: number): Promise<void> {
    return this.writer.saveParsed(
      id,
      () => {
        if (this.index[id] !== m) return null;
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
        const apply = (meta: DemoMeta) => {
          Object.assign(meta, fields);
          if (rankType !== undefined) meta.rankType = rankType;
          else delete meta.rankType;
          return meta;
        };
        const committed = () => {
          apply(m);
          this.cache.delete(id);
        };
        return { next: apply({ ...m }), data, committed };
      },
      (e) => {
        m.status = 'error';
        m.error = 'Could not save the parsed match: ' + e.message;
        console.error(`Could not save the parsed match of ${id}: ${e.message}`);
        this.writer.changed(id);
      },
    );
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
