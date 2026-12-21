import { SHARE_CODE_RE } from './share-code';

// Request URLs here can carry the API key: never log them or put them in an error.

const PROFILE_TIMEOUT = 5_000;

/** Display name from the Web API when a key is set, else from the public profile. */
export async function playerName(steamId: string, key: string | undefined, fetchFn: typeof fetch = fetch): Promise<string | null> {
  if (key) {
    try {
      const query = new URLSearchParams({ key, steamids: steamId });
      const res = await fetchFn(`https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/?${query}`, { signal: AbortSignal.timeout(PROFILE_TIMEOUT) });
      const name = ((await res.json()) as any)?.response?.players?.[0]?.personaname;
      if (name) return name;
    } catch {
      // fall through to the public profile
    }
  }
  try {
    const res = await fetchFn(`https://steamcommunity.com/profiles/${steamId}?xml=1`, { signal: AbortSignal.timeout(PROFILE_TIMEOUT) });
    return /<steamID><!\[CDATA\[(.*?)\]\]><\/steamID>/.exec(await res.text())?.[1] || null;
  } catch {
    return null;
  }
}

const MATCH_HISTORY_TIMEOUT = 10_000;

export type NextShareCode =
  | { kind: 'next'; code: string }
  | { kind: 'none' }
  | { kind: 'badAuthCode' }
  | { kind: 'badShareCode' }
  | { kind: 'unavailable'; status?: number };

/** The share code that follows `knownCode` in the player's match history. Never throws. */
export async function nextShareCode(
  key: string,
  steamId: string,
  authCode: string,
  knownCode: string,
  fetchFn: typeof fetch = fetch,
): Promise<NextShareCode> {
  try {
    const query = new URLSearchParams({ key, steamid: steamId, steamidkey: authCode, knowncode: knownCode });
    const res = await fetchFn(`https://api.steampowered.com/ICSGOPlayers_730/GetNextMatchSharingCode/v1?${query}`, {
      signal: AbortSignal.timeout(MATCH_HISTORY_TIMEOUT),
    });
    if (res.status === 202) return { kind: 'none' };
    if (res.status === 403) return { kind: 'badAuthCode' };
    if (res.status === 412) return { kind: 'badShareCode' };
    if (res.status !== 200) return { kind: 'unavailable', status: res.status };
    const code = ((await res.json()) as any)?.result?.nextcode;
    if (code === 'n/a') return { kind: 'none' };
    return SHARE_CODE_RE.test(code) ? { kind: 'next', code } : { kind: 'unavailable', status: res.status };
  } catch {
    // The error can contain the URL with the key, so it isn't passed on.
    return { kind: 'unavailable' };
  }
}
