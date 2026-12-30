import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import { EAuthTokenPlatformType, LoginSession } from 'steam-session';
import { ConnectStatus } from '../../types';
import { SECRET_KEY_SETUP_MESSAGE, SecretKeyError, secretKeyState } from '../state/secret-crypto';
import { SteamStore } from '../state/steam-store';

// Never log the QR URL, the session or its token: each of them gives access to the account.

/** How long one QR code can be approved. */
const CODE_TTL = 120_000;
/** Ends a login that got stuck, whatever the session does. */
const FLOW_CAP = 5 * 60_000;

interface Flow {
  id: string;
  state: ConnectStatus['state'];
  qrUrl?: string;
  expiresAt?: string;
  error?: string;
  /** Only until the flow ends. */
  session?: LoginSession;
  cap?: NodeJS.Timeout;
}

const isOpen = (flow: Flow) => flow.state === 'waiting' || flow.state === 'scanned';

function toStatus({ id, state, qrUrl, expiresAt, error }: Flow): ConnectStatus {
  return { flowId: id, state, qrUrl, expiresAt, error };
}

/** Connects the Steam account that fetches demos, with a QR code approved in the Steam app. One login at a time. */
@Injectable()
export class QrLoginService {
  private flow: Flow | null = null;

  constructor(private readonly store: SteamStore) {}

  /** Replaced in tests. */
  protected createSession(): LoginSession {
    return new LoginSession(EAuthTokenPlatformType.SteamClient);
  }

  async start(acknowledged: boolean): Promise<ConnectStatus> {
    if (!acknowledged) throw new BadRequestException('Acknowledge the warning first');
    if (secretKeyState() !== 'ok') throw new BadRequestException(SECRET_KEY_SETUP_MESSAGE);
    this.cancel();

    const session = this.createSession();
    session.loginTimeout = CODE_TTL;
    const flow: Flow = { id: crypto.randomUUID(), state: 'waiting', session };
    flow.cap = setTimeout(() => this.stop(flow), FLOW_CAP).unref();
    this.flow = flow;
    this.listen(flow, session);

    try {
      const { qrChallengeUrl } = await session.startWithQR();
      if (isOpen(flow)) {
        flow.qrUrl = qrChallengeUrl;
        flow.expiresAt = new Date(Date.now() + CODE_TTL).toISOString();
      } else {
        cancelSession(session); // the session forgets a cancel that came before it had started
      }
    } catch (e: any) {
      if (isOpen(flow)) this.finish(flow, 'failed', this.store.redact(e?.message));
    }
    return toStatus(flow);
  }

  get(id: string): ConnectStatus {
    if (this.flow?.id !== id) throw new NotFoundException('Unknown login');
    return toStatus(this.flow);
  }

  /** Cancels the pending login, if there is one. A login that already ended keeps its result. */
  cancel(id?: string): ConnectStatus | null {
    if (id !== undefined && this.flow?.id !== id) throw new NotFoundException('Unknown login');
    if (!this.flow) return null;
    this.stop(this.flow);
    return toStatus(this.flow);
  }

  pending(): boolean {
    return !!this.flow && isOpen(this.flow);
  }

  /** A flow is always ended before another one replaces it, so events only count while it is open. */
  private listen(flow: Flow, session: LoginSession) {
    const whileOpen = (handle: () => void) => () => {
      if (isOpen(flow)) handle();
    };
    session.on('remoteInteraction', whileOpen(() => (flow.state = 'scanned')));
    session.on('authenticated', whileOpen(() => void this.approve(flow, session)));
    session.on('timeout', whileOpen(() => this.finish(flow, 'expired')));
    session.on('error', (e: any) => {
      if (isOpen(flow)) this.finish(flow, 'failed', this.store.redact(e?.message));
    });
  }

  /** Never rejects, because an error that leaves an event handler would end the backend. */
  private async approve(flow: Flow, session: LoginSession) {
    if (session.steamID.getSteamID64() !== this.store.get().identity?.steamId) {
      this.finish(flow, 'rejected', 'This is not the account you signed in with');
      return;
    }
    try {
      await this.store.update((s) => {
        // Sign-out or an account switch can land between the check above and this serialized write.
        if (s.identity?.steamId !== session.steamID.getSteamID64()) throw new AccountChangedError();
        s.gc = { refreshToken: session.refreshToken, connectedAt: new Date().toISOString(), logonId: crypto.randomInt(1, 2 ** 32) };
      });
      if (isOpen(flow)) this.finish(flow, 'approved');
    } catch (e) {
      if (!isOpen(flow)) return;
      if (e instanceof AccountChangedError) {
        this.finish(flow, 'rejected', 'This is not the account you signed in with');
        return;
      }
      this.finish(flow, 'failed', e instanceof SecretKeyError ? e.message : 'Could not save the login, try again');
    }
  }

  private stop(flow: Flow) {
    if (!isOpen(flow)) return;
    const { session } = flow;
    this.finish(flow, 'cancelled');
    cancelSession(session);
  }

  private finish(flow: Flow, state: ConnectStatus['state'], error?: string) {
    clearTimeout(flow.cap);
    Object.assign(flow, { state, error, qrUrl: undefined, expiresAt: undefined, session: undefined });
  }
}

class AccountChangedError extends Error {}

/** Never throws, because sign-out and an account switch depend on it. */
function cancelSession(session: LoginSession) {
  try {
    session.cancelLoginAttempt();
  } catch {
    // The flow has ended, so its events are ignored anyway.
  }
}
