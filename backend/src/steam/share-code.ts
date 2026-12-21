const ALPHABET = 'ABCDEFGHJKLMNOPQRSTUVWXYZabcdefhijkmnopqrstuvwxyz23456789';
/** 8 bytes match ID, 8 bytes outcome ID, 2 bytes token, all little-endian. */
const BYTE_LENGTH = 18;

export const SHARE_CODE_RE = /^CSGO(-[ABCDEFGHJKLMNOPQRSTUVWXYZabcdefhijkmnopqrstuvwxyz23456789]{5}){5}$/;
export const AUTH_CODE_RE = /^[A-Z0-9]{4}-[A-Z0-9]{5}-[A-Z0-9]{4}$/;

/** Decodes a match share code: a base-57 number, least significant character first. */
export function decodeShareCode(code: string): { matchId: string; outcomeId: string; token: string } {
  if (!SHARE_CODE_RE.test(code)) throw new Error('Invalid share code');
  let n = 0n;
  for (const c of [...code.slice(4).replace(/-/g, '')].reverse()) n = n * 57n + BigInt(ALPHABET.indexOf(c));
  const hexLength = BYTE_LENGTH * 2;
  const bytes = Buffer.from(n.toString(16).padStart(hexLength, '0').slice(-hexLength), 'hex');
  return {
    matchId: bytes.readBigUInt64LE(0).toString(),
    outcomeId: bytes.readBigUInt64LE(8).toString(),
    token: bytes.readUInt16LE(16).toString(),
  };
}
