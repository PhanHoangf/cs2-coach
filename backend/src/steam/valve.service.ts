import { BadGatewayException, BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { DemoMeta, DemosService } from '../demos/demos.service';
import { DIRS } from '../storage';
import { ValveMatchStatus, ValveMatchView, ValveMode, ValveStatus } from '../types';
import { downloadDemo, NotFoundError } from './download';
import { CsRunningError, GcTimeoutError, TokenError, withGcSession } from './gc-session';
import { QrLoginService } from './qr-login.service';
import { SECRET_KEY_SETUP_MESSAGE, secretKeyState } from './secret-crypto';
import { AUTH_CODE_RE, decodeShareCode, SHARE_CODE_RE } from './share-code';
import { isInterrupted, SteamState, SteamStore, StoredValveMatch } from './steam-store';
import { nextShareCode } from './steam-web-api';
import * as env from '../config/env';

/** CS2 rank type from the parsed demo (ADR-7). Any other value, or none, shows as "mode unknown". */
export const RANK_TYPE_MODES: Record<number, ValveMode> = { 11: 'premier', 12: 'competitive', 7: 'wingman' };

/** Wingman is 2v2. */
const WINGMAN_PLAYERS = 4;

/** Ends a check that got stuck, whatever Steam does. */
const CHECK_CAP = 3 * 60_000;
/** Most share codes one check reads. The next check goes on from there. */
const MAX_NEW_CODES = 200;
/** Pause between two match requests to the CS2 servers. */
const REQUEST_GAP = 1_000;
/** Pause between two tries to save the Steam state while the database is unreachable. */
const SAVE_RETRY = 1_000;

/** Unfinished downloads in data/tmp, which also holds uploads that must stay. */
const PART_FILE = /^valve-.*\.part$/;

export function maskAuthCode(code: string): string {
  return `${code.slice(0, 4)}-*****-**${code.slice(-2)}`;
}

export function classifyMatch(m: Pick<StoredValveMatch, 'demoUrl' | 'playerCount'>): { status: ValveMatchStatus; mode: ValveMode | null } {
  if (!m.demoUrl) return { status: 'expired', mode: null };
  if (m.playerCount && m.playerCount <= WINGMAN_PLAYERS) return { status: 'skipped', mode: 'wingman' };
  return { status: 'available', mode: null };
}

function newMatch(shareCode: string): StoredValveMatch {
  return { shareCode, matchId: decodeShareCode(shareCode).matchId, foundAt: new Date().toISOString(), status: 'pending' };
}

/** What we keep of a match from the CS2 servers. The last round holds the demo URL and the players. */
function readGame(game: any): Partial<StoredValveMatch> {
  const rounds = game.roundstatsall ?? [];
  const last = rounds[rounds.length - 1];
  const details = {
    playedAt: game.matchtime ? new Date(game.matchtime * 1000).toISOString() : undefined,
    demoUrl: last?.map || undefined,
    gameType: last?.reservation?.game_type,
    playerCount: last?.reservation?.account_ids?.length,
  };
  const rankings: any[] = last?.reservation?.rankings ?? [];
  const ids = rankings.map((r) => r?.rank_type_id).filter((id) => typeof id === 'number' && Number.isFinite(id) && id > 0);
  const rankTypes = [...new Set<number>(ids)].sort((a, b) => a - b);
  const { status, mode } = classifyMatch(details);
  return { ...details, rankTypes, status, mode: mode ?? undefined };
}

/** Lists every field by hand, so a backend-only one such as demoUrl can't reach the API. */
export function toView(m: StoredValveMatch, demo?: Pick<DemoMeta, 'map' | 'rankType' | 'status'>): ValveMatchView {
  return {
    shareCode: m.shareCode,
    matchId: m.matchId,
    status: m.status,
    playedAt: m.playedAt,
    mode: (demo?.status === 'ready' && demo.rankType != null ? RANK_TYPE_MODES[demo.rankType] : undefined) ?? m.mode ?? null,
    map: demo?.map,
    demoId: m.demoId,
    error: m.error,
    parsing: demo?.status === 'queued' || demo?.status === 'parsing' ? true : undefined,
  };
}

@Injectable()
export class ValveService {
  /** Replaced in tests. */
  protected nextCode = nextShareCode;
  protected gcSession = withGcSession;
  protected download = downloadDemo;
  private checking = false;
  private checkAbort: AbortController | null = null;
  /** The refresh token the running check logs on with. */
  private checkToken: string | null = null;
  private activeDownload: ValveStatus['download'] = null;
  private queue: string[] = [];
  /** True while a worker is going through the queue. */
  private working = false;
  private dlAbort: AbortController | null = null;
  /** Changes when the account does, so work that started before can tell its result is outdated. */
  private epoch = 0;

  constructor(private readonly store: SteamStore, private readonly demos: DemosService, private readonly qr: QrLoginService) {
    // Downloads don't survive a restart. The user starts them again.
    // Only the matches that were interrupted now: a download requested while the save waits for a lock must stay.
    const interrupted = Object.values(store.get().matches).filter(isInterrupted).map((m) => m.shareCode);
    if (interrupted.length)
      void this.saveWithRetry(this.epoch, (s) => {
        for (const code of interrupted) if (s.matches[code] && isInterrupted(s.matches[code])) s.matches[code].status = 'available';
      });
    this.deletePartFiles();
  }

  async status(): Promise<ValveStatus> {
    await this.skipDeleted();
    const { gc, fetch, lastCheckAt, lastError, matches } = this.store.get();
    return {
      setup: { apiKey: !!env.steamApiKey(), matchHistory: !!fetch.authCode && !!fetch.latestShareCode, account: !!gc },
      authCodeMasked: fetch.authCode && maskAuthCode(fetch.authCode),
      latestShareCode: fetch.latestShareCode,
      lastCheckAt,
      checking: this.checking,
      connectPending: this.qr.pending(),
      lastError,
      download: this.activeDownload,
      matches: Object.values(matches)
        .sort((a, b) => (b.playedAt ?? b.foundAt).localeCompare(a.playedAt ?? a.foundAt))
        .map((m) => toView(m, this.linkedDemo(m))),
    };
  }

  /** Stores the match-history codes after Steam accepts them. */
  async saveConfig(authCode: string, shareCode: string): Promise<ValveStatus> {
    if (this.checking) throw new ConflictException('A check is running');
    if (typeof authCode !== 'string' || !AUTH_CODE_RE.test(authCode)) throw new BadRequestException('Match-history code must look like XXXX-XXXXX-XXXX');
    if (typeof shareCode !== 'string' || !SHARE_CODE_RE.test(shareCode))
      throw new BadRequestException('Share code must look like CSGO-xxxxx-xxxxx-xxxxx-xxxxx-xxxxx');
    const key = env.steamApiKey();
    if (!key) throw new BadRequestException('Add STEAM_API_KEY to backend/.env and restart the backend');
    if (secretKeyState() !== 'ok') throw new BadRequestException(SECRET_KEY_SETUP_MESSAGE);

    const epoch = this.epoch;
    const next = await this.nextCode(key, this.store.get().identity!.steamId, authCode, shareCode);
    if (epoch !== this.epoch) throw new ConflictException('Your account changed, try again');
    if (this.checking) throw new ConflictException('A check is running'); // it started during the call to Steam
    if (next.kind === 'badAuthCode') throw new BadRequestException('Steam rejected the match-history code');
    if (next.kind === 'badShareCode') throw new BadRequestException("That share code doesn't belong to your account or is invalid");
    if (next.kind === 'unavailable') throw new BadGatewayException('Steam is not reachable, try again later');

    await this.store.update((s) => {
      if (epoch !== this.epoch) throw new ConflictException('Your account changed, try again');
      if (this.checking) throw new ConflictException('A check is running');
      s.fetch = { authCode, latestShareCode: shareCode };
      s.matches[shareCode] ??= newMatch(shareCode);
      s.lastError = null;
    });
    return await this.status();
  }

  /** Starts looking for new matches in the background, unless a check is already running. */
  async startCheck(): Promise<{ started: boolean; status: ValveStatus }> {
    const { setup } = await this.status();
    if (!setup.apiKey || !setup.matchHistory || !setup.account) throw new BadRequestException('Finish setup first');
    if (this.checking) return { started: false, status: await this.status() };

    const epoch = this.epoch;
    this.checking = true;
    this.checkAbort = new AbortController();
    this.runCheck(this.checkAbort, epoch).catch((e) => {
      if (epoch !== this.epoch) return;
      // Steam refused the token the check logged on with. A login approved meanwhile replaced it, and that one is fine.
      if (e instanceof TokenError && this.store.get().gc?.refreshToken !== this.checkToken) return;
      const message = this.store.redact(String(e?.message ?? e));
      const log = !(e instanceof CsRunningError || e instanceof TokenError); // the user can fix these two
      // A failed save is logged too. The chain never rejects, because that would end the backend.
      void this.store
        .update(this.ifCurrent(epoch, (s) => {
          if (e instanceof TokenError) s.gc = null;
          s.lastError = message;
        }))
        .then(
          () => log,
          () => true,
        )
        .then((l) => {
          if (l) console.warn('[valve] check failed:', message);
        });
    });
    return { started: true, status: await this.status() };
  }

  /** Puts a match in the download queue. */
  async requestDownload(shareCode: string): Promise<ValveStatus> {
    await this.skipDeleted();
    await this.store.update((s) => {
      const m = Object.prototype.hasOwnProperty.call(s.matches, shareCode) ? s.matches[shareCode] : undefined;
      if (!m) throw new NotFoundException('Unknown match');
      if (m.status !== 'available' && m.status !== 'failed') throw new ConflictException(`This match is ${m.status}`);
      m.status = 'queued';
      delete m.error;
    });
    this.queue.push(shareCode);
    if (!this.working) void this.runQueue(this.epoch);
    return await this.status();
  }

  /** Drops the work of the account that is leaving. Never throws and leaves the store alone. */
  reset() {
    this.epoch++;
    this.checkAbort?.abort();
    this.checking = false;
    this.dlAbort?.abort();
    this.activeDownload = null;
    this.queue = [];
    this.working = false;
    this.deletePartFiles();
  }

  /** Downloads one match at a time. Never rejects. Ends early once `epoch` is outdated. */
  private async runQueue(epoch: number) {
    this.working = true;
    while (epoch === this.epoch && this.queue.length) await this.downloadMatch(this.queue.shift()!, epoch);
    if (epoch === this.epoch) this.working = false;
  }

  private async downloadMatch(shareCode: string, epoch: number) {
    const known = this.store.get().matches[shareCode];
    if (!known) return;
    const { matchId, playedAt, demoUrl } = known;
    // The epoch in the name keeps an outdated download from deleting the file of a new one.
    const part = path.join(DIRS.tmp, `valve-${matchId}-${epoch}.dem.part`);
    const abort = new AbortController();
    this.dlAbort = abort;
    this.activeDownload = { shareCode, pct: 0 };
    if (!(await this.saveWithRetry(epoch, (s) => {
        if (s.matches[shareCode]) s.matches[shareCode].status = 'downloading';
      }))) return;

    let outcome: Partial<StoredValveMatch>;
    try {
      if (!demoUrl) throw new Error('No demo URL, run Check now again');
      const onProgress = (pct: number | null) => {
        if (epoch === this.epoch && this.activeDownload) this.activeDownload.pct = pct;
      };
      await this.download(demoUrl, part, onProgress, abort.signal);
      if (epoch !== this.epoch) return;
      const demo = await this.demos.add(part, `match730_${matchId}.dem`, { source: 'valve', shareCode, playedAt });
      outcome = { status: 'added', demoId: demo.id };
    } catch (e: any) {
      if (e instanceof NotFoundError) outcome = { status: 'expired' };
      else outcome = { status: 'failed', error: this.store.redact(String(e?.message ?? e)) };
    } finally {
      this.deletePart(part);
    }
    if (await this.saveWithRetry(epoch, (s) => {
        if (s.matches[shareCode]) Object.assign(s.matches[shareCode], outcome);
      })) this.activeDownload = null;
  }

  /**
   * For saves outside a request, where an error would end the backend. Never rejects: while the database
   * can't be written, it tries again every second. False if the account changed before the save, and then nothing is written.
   */
  private async saveWithRetry(epoch: number, fn: (s: SteamState) => void): Promise<boolean> {
    for (let attempt = 1; epoch === this.epoch; attempt++) {
      try {
        let applied = false;
        await this.store.update(
          this.ifCurrent(epoch, (s) => {
            applied = true;
            fn(s);
          }),
        );
        return applied;
      } catch (e: any) {
        if (attempt === 1) console.warn('[valve] could not save the Steam state, trying again every second:', this.store.redact(String(e?.message ?? e)));
      }
      await new Promise((resolve) => setTimeout(resolve, SAVE_RETRY));
    }
    return false;
  }

  /**
   * Work queued before an account change can reach the store after the switch. The epoch is checked again
   * inside the serialized update, on the latest state, and an outdated update changes nothing.
   */
  private ifCurrent(epoch: number, fn: (s: SteamState) => void): (s: SteamState) => void {
    return (s) => {
      if (epoch === this.epoch) fn(s);
    };
  }

  /** Never throws. */
  private deletePartFiles() {
    try {
      for (const name of fs.readdirSync(DIRS.tmp)) if (PART_FILE.test(name)) this.deletePart(path.join(DIRS.tmp, name));
    } catch (e: any) {
      console.warn('[valve] could not list the unfinished downloads:', e?.message);
    }
  }

  /** Never throws. */
  private deletePart(file: string) {
    try {
      fs.rmSync(file, { force: true });
    } catch (e: any) {
      console.warn('[valve] could not delete an unfinished download:', e?.message);
    }
  }

  /** `epoch` is the one the check started with. Once it is outdated, the check must not write anything. */
  private async runCheck(abort: AbortController, epoch: number) {
    const timer = setTimeout(() => abort.abort(), CHECK_CAP).unref();
    try {
      const completed = await this.walkShareCodes(abort.signal, epoch);
      if (completed && epoch === this.epoch) await this.resolvePending(abort.signal, epoch);
    } finally {
      clearTimeout(timer);
      if (epoch === this.epoch) this.checking = false;
    }
  }

  /** Stores every match after the newest known one. False if the check has to end here. */
  private async walkShareCodes(signal: AbortSignal, epoch: number): Promise<boolean> {
    for (let i = 0; i < MAX_NEW_CODES; i++) {
      if (signal.aborted) throw new Error('Cancelled');
      const { identity, fetch } = this.store.get();
      const next = await this.nextCode(env.steamApiKey()!, identity!.steamId, fetch.authCode!, fetch.latestShareCode!);
      if (epoch !== this.epoch) return false;
      if (next.kind === 'none') break;
      if (next.kind !== 'next') {
        await this.store.update(this.ifCurrent(epoch, (s) => {
          if (next.kind === 'badAuthCode') {
            s.fetch.authCode = null;
            s.lastError = 'Re-enter your match-history code';
          } else if (next.kind === 'badShareCode') {
            s.fetch.latestShareCode = null;
            s.lastError = 'Steam rejected the saved share code. Re-enter it.';
          } else s.lastError = 'Steam is not reachable, try again later';
        }));
        return false;
      }
      await this.store.update(this.ifCurrent(epoch, (s) => {
        s.matches[next.code] ??= newMatch(next.code);
        s.fetch.latestShareCode = next.code;
      }));
      if (epoch !== this.epoch) return false;
    }
    await this.store.update(this.ifCurrent(epoch, (s) => {
      s.lastCheckAt = new Date().toISOString();
      s.lastError = null;
    }));
    return epoch === this.epoch;
  }

  /** Opens one Steam session for all pending matches, or none if nothing is pending. */
  private async resolvePending(signal: AbortSignal, epoch: number) {
    const { gc, matches } = this.store.get();
    const pending = Object.values(matches).filter((m) => m.status === 'pending').map((m) => m.shareCode);
    if (!pending.length) return;
    this.checkToken = gc!.refreshToken;
    await this.gcSession({ refreshToken: gc!.refreshToken, logonId: gc!.logonId, signal }, async (requestGame) => {
      for (const [i, shareCode] of pending.entries()) {
        if (i > 0) await new Promise((resolve) => setTimeout(resolve, REQUEST_GAP));
        if (epoch !== this.epoch) return;
        if (signal.aborted) throw new Error('Cancelled');
        let game: any;
        try {
          game = await requestGame(shareCode);
        } catch (e) {
          if (e instanceof GcTimeoutError) continue; // stays pending for the next check
          throw e; // the session has ended
        }
        if (epoch !== this.epoch) return;
        const resolved = readGame(game);
        console.log('[valve] match', matches[shareCode].matchId, 'gameType', resolved.gameType, 'players', resolved.playerCount, 'rankTypes', resolved.rankTypes?.length ? resolved.rankTypes.join(',') : 'none');
        await this.store.update(this.ifCurrent(epoch, (s) => {
          if (s.matches[shareCode]) Object.assign(s.matches[shareCode], resolved);
        }));
      }
    });
  }

  /** Marks matches whose demo was deleted from the library. Saves only on a change, because the status is polled. */
  private async skipDeleted(): Promise<void> {
    const isDeleted = (m: StoredValveMatch) => m.status === 'added' && !(m.demoId && this.demos.has(m.demoId));
    if (!Object.values(this.store.get().matches).some(isDeleted)) return;
    await this.store.update((s) => {
      for (const m of Object.values(s.matches)) if (isDeleted(m)) m.status = 'skipped';
    });
  }

  private linkedDemo(m: StoredValveMatch): DemoMeta | undefined {
    if (!m.demoId) return undefined;
    try {
      return this.demos.meta(m.demoId);
    } catch {
      return undefined; // the demo was deleted
    }
  }
}
