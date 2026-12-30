import { BadGatewayException, BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { DemoMeta, DemosService } from '../../demos/demos.service';
import { DIRS } from '../../common/storage';
import { ValveMatchStatus, ValveMatchView, ValveMode, ValveStatus } from '../../types';
import { AccountScope } from './account-scope';
import { downloadDemo, NotFoundError } from './download';
import { classifyMatch, isInterrupted, moveMatch } from './match-transitions';
import { CsRunningError, GcTimeoutError, TokenError, withGcSession } from '../gc/gc-session';
import { QrLoginService } from '../gc/qr-login.service';
import { SECRET_KEY_SETUP_MESSAGE, secretKeyState } from '../state/secret-crypto';
import { AUTH_CODE_RE, decodeShareCode, SHARE_CODE_RE } from '../share-code';
import { SteamStore, StoredValveMatch } from '../state/steam-store';
import { nextShareCode } from '../steam-web-api';
import * as env from '../../config/env';

/** CS2 rank type from the parsed demo (ADR-7). Any other value, or none, shows as "mode unknown". */
export const RANK_TYPE_MODES: Record<number, ValveMode> = { 11: 'premier', 12: 'competitive', 7: 'wingman' };

/** Ends a check that got stuck, whatever Steam does. */
const CHECK_CAP = 3 * 60_000;
/** Most share codes one check reads. The next check goes on from there. */
const MAX_NEW_CODES = 200;
/** Pause between two match requests to the CS2 servers. */
const REQUEST_GAP = 1_000;

/** Unfinished downloads in data/tmp, which also holds uploads that must stay. */
const PART_FILE = /^valve-.*\.part$/;

export function maskAuthCode(code: string): string {
  return `${code.slice(0, 4)}-*****-**${code.slice(-2)}`;
}

export { classifyMatch } from './match-transitions';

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
  /** Replaced when the account changes, so work that started before can tell its result is outdated. */
  private scope: AccountScope;

  constructor(private readonly store: SteamStore, private readonly demos: DemosService, private readonly qr: QrLoginService) {
    this.scope = new AccountScope(store, 0);
    // Downloads don't survive a restart. The user starts them again.
    // Only the matches that were interrupted now: a download requested while the save waits for a lock must stay.
    const interrupted = Object.values(store.get().matches).filter(isInterrupted).map((m) => m.shareCode);
    if (interrupted.length)
      void this.scope.updateWithRetry((s) => {
        for (const code of interrupted) if (s.matches[code] && isInterrupted(s.matches[code])) moveMatch(s.matches[code], 'available');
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

    const scope = this.scope;
    const next = await this.nextCode(key, this.store.get().identity!.steamId, authCode, shareCode);
    if (!scope.current) throw new ConflictException('Your account changed, try again');
    if (this.checking) throw new ConflictException('A check is running'); // it started during the call to Steam
    if (next.kind === 'badAuthCode') throw new BadRequestException('Steam rejected the match-history code');
    if (next.kind === 'badShareCode') throw new BadRequestException("That share code doesn't belong to your account or is invalid");
    if (next.kind === 'unavailable') throw new BadGatewayException('Steam is not reachable, try again later');

    await this.store.update((s) => {
      if (!scope.current) throw new ConflictException('Your account changed, try again');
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

    const scope = this.scope;
    this.checking = true;
    this.checkAbort = new AbortController();
    this.runCheck(this.checkAbort, scope).catch((e) => {
      if (!scope.current) return;
      // Steam refused the token the check logged on with. A login approved meanwhile replaced it, and that one is fine.
      if (e instanceof TokenError && this.store.get().gc?.refreshToken !== this.checkToken) return;
      const message = this.store.redact(String(e?.message ?? e));
      const log = !(e instanceof CsRunningError || e instanceof TokenError); // the user can fix these two
      // A failed save is logged too. The chain never rejects, because that would end the backend.
      void scope
        .update((s) => {
          if (e instanceof TokenError) s.gc = null;
          s.lastError = message;
        })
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
      if (!moveMatch(m, 'queued')) throw new ConflictException(`This match is ${m.status}`);
      delete m.error;
    });
    this.queue.push(shareCode);
    if (!this.working) void this.runQueue(this.scope);
    return await this.status();
  }

  /** Drops the work of the account that is leaving. Never throws and leaves the store alone. */
  reset() {
    this.scope.leave();
    this.scope = new AccountScope(this.store, this.scope.id + 1);
    this.checkAbort?.abort();
    this.checking = false;
    this.dlAbort?.abort();
    this.activeDownload = null;
    this.queue = [];
    this.working = false;
    this.deletePartFiles();
  }

  /** Downloads one match at a time. Never rejects. Ends early once the account is left. */
  private async runQueue(scope: AccountScope) {
    this.working = true;
    while (scope.current && this.queue.length) await this.downloadMatch(this.queue.shift()!, scope);
    if (scope.current) this.working = false;
  }

  private async downloadMatch(shareCode: string, scope: AccountScope) {
    const known = this.store.get().matches[shareCode];
    if (!known) return;
    const { matchId, playedAt, demoUrl } = known;
    // The scope in the name keeps an outdated download from deleting the file of a new one.
    const part = path.join(DIRS.tmp, `valve-${matchId}-${scope.id}.dem.part`);
    const abort = new AbortController();
    this.dlAbort = abort;
    this.activeDownload = { shareCode, pct: 0 };
    if (!(await scope.updateWithRetry((s) => {
        if (s.matches[shareCode]) moveMatch(s.matches[shareCode], 'downloading');
      }))) return;

    let outcome: Partial<StoredValveMatch> & Pick<StoredValveMatch, 'status'>;
    try {
      if (!demoUrl) throw new Error('No demo URL, run Check now again');
      const onProgress = (pct: number | null) => {
        if (scope.current && this.activeDownload) this.activeDownload.pct = pct;
      };
      await this.download(demoUrl, part, onProgress, abort.signal);
      if (!scope.current) return;
      const demo = await this.demos.add(part, `match730_${matchId}.dem`, { source: 'valve', shareCode, playedAt });
      outcome = { status: 'added', demoId: demo.id };
    } catch (e: any) {
      if (e instanceof NotFoundError) outcome = { status: 'expired' };
      else outcome = { status: 'failed', error: this.store.redact(String(e?.message ?? e)) };
    } finally {
      this.deletePart(part);
    }
    if (await scope.updateWithRetry((s) => {
        if (s.matches[shareCode]) moveMatch(s.matches[shareCode], outcome.status, outcome);
      })) this.activeDownload = null;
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

  /** `scope` is the one the check started in. Once it is left, the check must not write anything. */
  private async runCheck(abort: AbortController, scope: AccountScope) {
    const timer = setTimeout(() => abort.abort(), CHECK_CAP).unref();
    try {
      const completed = await this.walkShareCodes(abort.signal, scope);
      if (completed && scope.current) await this.resolvePending(abort.signal, scope);
    } finally {
      clearTimeout(timer);
      if (scope.current) this.checking = false;
    }
  }

  /** Stores every match after the newest known one. False if the check has to end here. */
  private async walkShareCodes(signal: AbortSignal, scope: AccountScope): Promise<boolean> {
    for (let i = 0; i < MAX_NEW_CODES; i++) {
      if (signal.aborted) throw new Error('Cancelled');
      const { identity, fetch } = this.store.get();
      const next = await this.nextCode(env.steamApiKey()!, identity!.steamId, fetch.authCode!, fetch.latestShareCode!);
      if (!scope.current) return false;
      if (next.kind === 'none') break;
      if (next.kind !== 'next') {
        await scope.update((s) => {
          if (next.kind === 'badAuthCode') {
            s.fetch.authCode = null;
            s.lastError = 'Re-enter your match-history code';
          } else if (next.kind === 'badShareCode') {
            s.fetch.latestShareCode = null;
            s.lastError = 'Steam rejected the saved share code. Re-enter it.';
          } else s.lastError = 'Steam is not reachable, try again later';
        });
        return false;
      }
      await scope.update((s) => {
        s.matches[next.code] ??= newMatch(next.code);
        s.fetch.latestShareCode = next.code;
      });
      if (!scope.current) return false;
    }
    await scope.update((s) => {
      s.lastCheckAt = new Date().toISOString();
      s.lastError = null;
    });
    return scope.current;
  }

  /** Opens one Steam session for all pending matches, or none if nothing is pending. */
  private async resolvePending(signal: AbortSignal, scope: AccountScope) {
    const { gc, matches } = this.store.get();
    const pending = Object.values(matches).filter((m) => m.status === 'pending').map((m) => m.shareCode);
    if (!pending.length) return;
    this.checkToken = gc!.refreshToken;
    await this.gcSession({ refreshToken: gc!.refreshToken, logonId: gc!.logonId, signal }, async (requestGame) => {
      for (const [i, shareCode] of pending.entries()) {
        if (i > 0) await new Promise((resolve) => setTimeout(resolve, REQUEST_GAP));
        if (!scope.current) return;
        if (signal.aborted) throw new Error('Cancelled');
        let game: any;
        try {
          game = await requestGame(shareCode);
        } catch (e) {
          if (e instanceof GcTimeoutError) continue; // stays pending for the next check
          throw e; // the session has ended
        }
        if (!scope.current) return;
        const resolved = readGame(game);
        console.log('[valve] match', matches[shareCode].matchId, 'gameType', resolved.gameType, 'players', resolved.playerCount, 'rankTypes', resolved.rankTypes?.length ? resolved.rankTypes.join(',') : 'none');
        await scope.update((s) => {
          if (s.matches[shareCode]) moveMatch(s.matches[shareCode], resolved.status!, resolved);
        });
      }
    });
  }

  /** Marks matches whose demo was deleted from the library. Saves only on a change, because the status is polled. */
  private async skipDeleted(): Promise<void> {
    const isDeleted = (m: StoredValveMatch) => m.status === 'added' && !(m.demoId && this.demos.has(m.demoId));
    if (!Object.values(this.store.get().matches).some(isDeleted)) return;
    await this.store.update((s) => {
      for (const m of Object.values(s.matches)) if (isDeleted(m)) moveMatch(m, 'skipped');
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
