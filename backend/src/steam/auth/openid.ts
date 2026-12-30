// Steam sign-in: OpenID 2.0 against one fixed provider.

const OP_ENDPOINT = 'https://steamcommunity.com/openid/login';
const OPENID_NS = 'http://specs.openid.net/auth/2.0';
const IDENTIFIER_SELECT = 'http://specs.openid.net/auth/2.0/identifier_select';
const CLAIMED_ID_RE = /^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/;
const MUST_BE_SIGNED = ['claimed_id', 'identity', 'return_to', 'response_nonce', 'op_endpoint'];

export function buildLoginUrl(origin: string, nonce: string): string {
  const params = new URLSearchParams({
    'openid.ns': OPENID_NS,
    'openid.mode': 'checkid_setup',
    'openid.return_to': `${origin}/api/auth/steam/return?state=${nonce}`,
    'openid.realm': origin,
    'openid.identity': IDENTIFIER_SELECT,
    'openid.claimed_id': IDENTIFIER_SELECT,
  });
  return `${OP_ENDPOINT}?${params}`;
}

/** Returns the SteamID64 Steam vouches for, or null if any check fails. */
export async function verifyAssertion(params: URLSearchParams, expectedReturnTo: string, fetchFn: typeof fetch = fetch): Promise<string | null> {
  const p = (key: string) => params.get(`openid.${key}`);
  if (p('mode') !== 'id_res') return null;
  if (p('op_endpoint') !== OP_ENDPOINT) return null;
  if (p('return_to') !== expectedReturnTo) return null;
  const signed = (p('signed') ?? '').split(',');
  if (!MUST_BE_SIGNED.every((k) => signed.includes(k))) return null;
  if (p('identity') !== p('claimed_id')) return null;
  const steamId = CLAIMED_ID_RE.exec(p('claimed_id') ?? '')?.[1];
  if (!steamId) return null;

  // Send each key once, with the value checked above, so a duplicated param can't make Steam
  // validate something else.
  const body = new URLSearchParams();
  for (const key of new Set(params.keys())) if (key.startsWith('openid.')) body.set(key, params.get(key)!);
  body.set('openid.mode', 'check_authentication');
  try {
    const res = await fetchFn(OP_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(10_000),
    });
    const lines = (await res.text()).split('\n');
    return lines.includes('is_valid:true') ? steamId : null;
  } catch {
    return null;
  }
}
