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
