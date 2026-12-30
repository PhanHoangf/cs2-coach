import { Injectable } from '@nestjs/common';
import * as crypto from 'crypto';
import * as env from '../../config/env';
import { DemosService } from '../../demos/demos.service';
import { SettingsService } from '../../settings/settings.service';
import { AuthStatus } from '../../types';
import { buildLoginUrl, verifyAssertion } from './openid';
import { QrLoginService } from '../gc/qr-login.service';
import { SteamStore, emptyState, signedOut } from '../state/steam-store';
import { playerName } from '../steam-web-api';
import { ValveService } from '../valve/valve.service';

const NONCE_TTL = 10 * 60_000;

/** Origin the browser uses. Read at call time, because .env loads after the modules. */
export function appOrigin(): string {
  return env.appOrigin();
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
    const identity = { steamId, name, signedInAt: new Date().toISOString() };
    // The account is compared inside the update, on the latest committed state.
    let switched = false;
    await this.store.update(
      (s) => {
        const previous = s.identity?.steamId ?? s.listOwner;
        if (previous !== steamId) {
          switched = true;
          return { ...emptyState(), identity };
        }
        s.identity = identity;
        s.listOwner = null;
      },
      (t) => this.settings.write(t, { steamId, name }).then(() => {}),
    );
    if (switched) {
      this.valve.reset();
      this.qr.cancel();
    }
    return true;
  }

  /** Keeps the match list and lastCheckAt (ADR-12). The store write comes first: if it fails, running work goes on. */
  async logout(): Promise<void> {
    await this.store.update(signedOut, (t) =>
      this.settings.write(t, { steamId: null, name: null }).then(() => {}),
    );
    this.valve.reset();
    this.qr.cancel();
  }

  private async resolveName(steamId: string): Promise<string> {
    return (await playerName(steamId, env.steamApiKey())) ?? (await this.nameFromDemos(steamId)) ?? steamId;
  }

  private async nameFromDemos(steamId: string): Promise<string | null> {
    const demo = this.demos.list().find((d) => d.status === 'ready' && (d.teamA?.includes(steamId) || d.teamB?.includes(steamId)));
    if (!demo) return null;
    try {
      return (await this.demos.match(demo.id)).players.find((p) => p.steamId === steamId)?.name ?? null;
    } catch {
      return null; // parsed file missing: the caller falls back to the SteamID
    }
  }
}
