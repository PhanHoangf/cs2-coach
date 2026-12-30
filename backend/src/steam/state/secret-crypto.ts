import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import * as env from '../../config/env';

export type SecretField = 'gc.refreshToken' | 'fetch.authCode';

export const SECRET_KEY_SETUP_MESSAGE =
  'Add a valid STEAM_SECRET_KEY to backend/.env and restart the backend (see README.md)';
const DECRYPT_MESSAGE =
  'The stored Steam secrets cannot be decrypted with STEAM_SECRET_KEY. Set the key they were saved with, or see README.md "Lost STEAM_SECRET_KEY".';

const PREFIX = 'v1:';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_PATTERN = /^[A-Za-z0-9+/]{43}=$/;

/** Message always names STEAM_SECRET_KEY and never carries the key or a ciphertext. */
export class SecretKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SecretKeyError';
  }
}

/** Read at call time so tests and a changed .env behave. */
export function secretKeyState(): 'ok' | 'missing' | 'malformed' {
  const raw = (env.steamSecretKey() ?? '').trim();
  if (!raw) return 'missing';
  return KEY_PATTERN.test(raw) ? 'ok' : 'malformed';
}

function readKey(): Buffer {
  return Buffer.from((env.steamSecretKey() ?? '').trim(), 'base64');
}

export function encryptSecret(plain: string, field: SecretField): string {
  if (secretKeyState() !== 'ok') throw new SecretKeyError(SECRET_KEY_SETUP_MESSAGE);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', readKey(), iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(field, 'utf8'));
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64');
}

export function decryptSecret(ciphertext: string, field: SecretField): string {
  if (secretKeyState() !== 'ok' || !ciphertext.startsWith(PREFIX)) {
    throw new SecretKeyError(DECRYPT_MESSAGE);
  }
  const payload = Buffer.from(ciphertext.slice(PREFIX.length), 'base64');
  if (payload.length < IV_BYTES + TAG_BYTES + 1) throw new SecretKeyError(DECRYPT_MESSAGE);
  try {
    const decipher = createDecipheriv('aes-256-gcm', readKey(), payload.subarray(0, IV_BYTES), {
      authTagLength: TAG_BYTES,
    });
    decipher.setAAD(Buffer.from(field, 'utf8'));
    decipher.setAuthTag(payload.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
    const plain = Buffer.concat([
      decipher.update(payload.subarray(IV_BYTES + TAG_BYTES)),
      decipher.final(),
    ]);
    return plain.toString('utf8');
  } catch {
    throw new SecretKeyError(DECRYPT_MESSAGE);
  }
}
