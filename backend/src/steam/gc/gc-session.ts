import { decodeShareCode } from '../share-code';

// Neither package has type declarations.
const SteamUser = require('steam-user');
const GlobalOffensive = require('globaloffensive');

// An error these libraries throw in a timer, an event or an unawaited promise ends the backend, and no
// await here can catch it. That is why the token is checked first, listeners only settle promises, and
// the cleanup below keeps its order. Never log the token or put it in an error.

const CS2_APP_ID = 730;

/** The account is playing on another computer or in another Steam client. */
export class CsRunningError extends Error {
  constructor() {
    super('CS2 is running on your account. Close it and try again.');
  }
}

/** The stored login can't be used any more. */
export class TokenError extends Error {
  constructor() {
    super('Reconnect your Steam account');
  }
}

export class GcTimeoutError extends Error {}

export interface GcSessionOptions {
  refreshToken: string;
  logonId: number;
  signal: AbortSignal;
  /** Replaced in tests. */
  deps?: { createUser?: (options: object) => any; createGc?: (user: any) => any };
  timeouts?: { logon?: number; playing?: number; gc?: number; game?: number };
}

/** Logs on to Steam without a window, connects to the CS2 servers, runs `fn` and always logs off again. */
export async function withGcSession<T>(
  opts: GcSessionOptions,
  fn: (requestGame: (shareCode: string) => Promise<any>) => Promise<T>,
): Promise<T> {
  const { refreshToken, logonId, signal } = opts;
  const createUser = opts.deps?.createUser ?? ((options) => new SteamUser(options));
  const createGc = opts.deps?.createGc ?? ((user) => new GlobalOffensive(user));
  const timeouts = { logon: 30_000, playing: 3_000, gc: 30_000, game: 15_000, ...opts.timeouts };

  if (signal.aborted) throw new Error('Cancelled');
  checkToken(refreshToken);

  // The first error ends the session. It rejects whatever is waiting, and `fn` with it.
  let failure: Error | undefined;
  let rejectEnded!: (error: Error) => void;
  const ended = new Promise<never>((_, reject) => (rejectEnded = reject));
  ended.catch(() => {});
  const end = (error: Error) => {
    failure ??= error;
    rejectEnded(failure);
  };

  /** Waits for `promise` until the session ends. After `ms`, `onTimeout` gives the result or throws. */
  const within = async <V>(promise: Promise<V>, ms: number, onTimeout: () => V): Promise<V> => {
    let timer: NodeJS.Timeout;
    const late = new Promise<void>((resolve) => (timer = setTimeout(resolve, ms))).then(onTimeout);
    try {
      const value = await Promise.race([ended, promise, late]);
      if (failure) throw failure;
      return value;
    } finally {
      clearTimeout(timer);
    }
  };

  const listeners: { emitter: any; event: string; listener: (...args: any[]) => void }[] = [];
  const listen = (emitter: any, event: string, listener: (...args: any[]) => void) => {
    emitter.on(event, listener);
    listeners.push({ emitter, event, listener });
  };

  const onAbort = () => end(new Error('Cancelled'));
  let sawLoggedOn = false;
  let startedGame = false;
  let csgo: any;

  const user = createUser({ dataDirectory: null, autoRelogin: false, renewRefreshTokens: false });
  user.webLogOn = () => {}; // we need no web cookies, and its retry can end the backend
  try {
    let loggedOnAt = 0;
    const loggedOn = new Promise<void>((resolve) => {
      listen(user, 'loggedOn', () => {
        sawLoggedOn = true;
        loggedOnAt = Date.now();
        resolve();
      });
    });
    const notPlaying = new Promise<void>((resolve) => {
      listen(user, 'playingState', (blocked: boolean) => {
        console.log('[gc] playingState', blocked, 'after', Date.now() - loggedOnAt, 'ms');
        if (blocked) end(new CsRunningError());
        else resolve();
      });
    });
    listen(user, 'error', (e: any) => end(isTokenResult(e?.eresult) ? new TokenError() : e));
    signal.addEventListener('abort', onAbort);

    user.logOn({ refreshToken, logonID: logonId });
    await within(loggedOn, timeouts.logon, () => {
      throw new GcTimeoutError('Steam is not reachable, try again later');
    });
    // Steam reports the playing state after a logon only if the account is playing elsewhere.
    await within(notPlaying, timeouts.playing, () => {
      console.log('[gc] no playingState after', Date.now() - loggedOnAt, 'ms');
    });

    csgo = createGc(user);
    listen(csgo, 'error', end);
    const connected = new Promise<void>((resolve) =>
      listen(csgo, 'connectedToGC', () => resolve()),
    );
    startedGame = true;
    user.gamesPlayed([CS2_APP_ID]); // no second argument: it would kick a running game
    await within(connected, timeouts.gc, () => {
      throw new GcTimeoutError('CS2 servers did not answer, try again later');
    });

    const requestGame = async (shareCode: string) => {
      if (failure) throw failure;
      const { matchId } = decodeShareCode(shareCode);
      let onMatchList!: (matches: any[]) => void;
      const found = new Promise<any>((resolve) => {
        onMatchList = (matches) => {
          const game = matches?.find((m) => String(m.matchid) === matchId);
          if (game) resolve(game);
        };
      });
      csgo.on('matchList', onMatchList);
      try {
        csgo.requestGame(shareCode);
        return await within(found, timeouts.game, () => {
          throw new GcTimeoutError('CS2 servers did not answer, try again later');
        });
      } finally {
        csgo.off('matchList', onMatchList);
      }
    };
    return await Promise.race([ended, fn(requestGame)]);
  } finally {
    end(new Error('Cancelled')); // stops a requestGame() that is still waiting, and any later one
    // The library repeats an unanswered logon from its own timer, even after logOff().
    user.logOn = () => {};
    if (startedGame) ignoreErrors(() => user.gamesPlayed([])); // stops the hello timer of globaloffensive
    ignoreErrors(() => user.logOff());
    // These listeners stay for good: an 'error' event without a listener ends the backend.
    user.on('error', () => {});
    csgo?.on('error', () => {});
    if (!sawLoggedOn) {
      // The answer to our logon can still arrive. The library uses the session right after this event.
      user.on('loggedOn', () => setImmediate(() => ignoreErrors(() => user.logOff())));
    }
    // Only our own: both libraries have listeners on `user` that they still need.
    for (const { emitter, event, listener } of listeners) emitter.off(event, listener);
    signal.removeEventListener('abort', onAbort);
  }
}

/** Refuses a token that the library would choke on in a callback nobody can catch. */
function checkToken(token: unknown) {
  const parts = typeof token === 'string' ? token.split('.') : [];
  if (parts.length !== 3) throw new TokenError();
  let payload: any;
  try {
    payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    throw new TokenError();
  }
  const valid =
    payload?.iss === 'steam' &&
    Array.isArray(payload.aud) &&
    payload.aud.includes('client') &&
    /^7656119\d{10}$/.test(payload.sub) &&
    (payload.exp === undefined ||
      (typeof payload.exp === 'number' && payload.exp * 1000 > Date.now()));
  if (!valid) throw new TokenError();
}

function isTokenResult(eresult: unknown): boolean {
  const { InvalidPassword, AccessDenied, Expired, Revoked } = SteamUser.EResult;
  return [InvalidPassword, AccessDenied, Expired, Revoked].includes(eresult);
}

function ignoreErrors(call: () => void) {
  try {
    call();
  } catch {
    // One failed step must not skip the rest of the cleanup.
  }
}
