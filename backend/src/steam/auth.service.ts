import { Injectable } from '@nestjs/common';
import * as crypto from 'crypto';
import { DemosService } from '../demos/demos.service';
import { Settings, SettingsService } from '../settings/settings.service';
import { AuthStatus } from '../types';
import { buildLoginUrl, verifyAssertion } from './openid';
import { QrLoginService } from './qr-login.service';
import { SteamState, SteamStore, signedOut } from './steam-store';
import { playerName } from './steam-web-api';
import { ValveService } from './valve.service';

const NONCE_TTL = 10 * 60_000;

/** Origin the browser uses. Read at call time, because .env loads after the modules. */
export function appOrigin(): string {
  return (process.env.APP_ORIGIN ?? 'http://localhost:4310').replace(/\/$/, '');
}

/** Single-use sign-in nonces, kept in memory. */
export class NonceStore {
  private expiry = new Map<string, number>();

  issue(now = Date.now()): string {
    for (const [n, expires] of this.expiry) if (expires < now) this.expiry.delete(n);
    const nonce = crypto.randomBytes(16).toString('hex');
    this.expiry.set(nonce, now + NONCE_TTL);
    return nonce;
  }

  consume(nonce: string, now = Date.now()): boolean {
    const expires = this.expiry.get(nonce);
    this.expiry.delete(nonce);
    return expires !== undefined && now <= expires;
  }
}

@Injectable()
export class AuthService {
  private nonces = new NonceStore();

  constructor(
    private readonly store: SteamStore,
    private readonly settings: SettingsService,
    private readonly demos: DemosService,
    private readonly valve: ValveService,
    private readonly qr: QrLoginService,
  ) {}

  status(): AuthStatus {
    const id = this.store.get().identity;
    return { signedIn: !!id, steamId: id?.steamId ?? null, name: id?.name ?? null };
  }

  loginUrl(): string {
    return buildLoginUrl(appOrigin(), this.nonces.issue());
  }

  /** Verifies the redirect back from Steam and signs in. Changes nothing when it returns false. */
  async handleReturn(originalUrl: string): Promise<boolean> {
    const params = new URLSearchParams(originalUrl.split('?')[1] ?? '');
    const state = params.get('state') ?? '';
    if (!this.nonces.consume(state)) return false;
    const steamId = await verifyAssertion(params, `${appOrigin()}/api/auth/steam/return?state=${state}`);
    if (!steamId) return false;
    const name = await this.resolveName(steamId);
    // Read after the last await, so a sign-in that finished in the meantime counts too.
    const s = this.store.get();
    const previous = s.identity?.steamId ?? s.listOwner;
    const identity = { steamId, name, signedInAt: new Date().toISOString() };
    this.withPlayer({ steamId, name }, () => {
      if (previous !== steamId) this.clearAccount(identity);
      else
        this.store.update((x) => {
          x.identity = identity;
          x.listOwner = null;
        });
    });
    return true;
  }

  /** Keeps the match list and lastCheckAt (ADR-12). The store write comes first: if it throws, running work goes on. */
  logout() {
    this.withPlayer({ steamId: null, name: null }, () => {
      this.store.update(signedOut);
      this.valve.reset();
      this.qr.cancel();
    });
  }

  /** Changes settings.json and steam.json together: if steam.json can't be saved, settings.json is put back. */
  private withPlayer(player: Settings, saveAccount: () => void) {
    const before = this.settings.get();
    this.settings.set(player);
    try {
      saveAccount();
    } catch (e) {
      this.settings.set(before);
      throw e;
    }
  }

  /** Account switch only: removes everything that belongs to the previous account. Demos and reports stay. */
  private clearAccount(next: SteamState['identity'] = null) {
    this.store.clear(next); // first: if it throws, sign-out or the switch fails and running work must go on
    this.valve.reset();
    this.qr.cancel();
  }

  private async resolveName(steamId: string): Promise<string> {
    return (await playerName(steamId, process.env.STEAM_API_KEY)) ?? this.nameFromDemos(steamId) ?? steamId;
  }

  private nameFromDemos(steamId: string): string | null {
    const demo = this.demos.list().find((d) => d.status === 'ready' && (d.teamA?.includes(steamId) || d.teamB?.includes(steamId)));
    if (!demo) return null;
    try {
      return this.demos.match(demo.id).players.find((p) => p.steamId === steamId)?.name ?? null;
    } catch {
      return null; // parsed file missing: the caller falls back to the SteamID
    }
  }
}
