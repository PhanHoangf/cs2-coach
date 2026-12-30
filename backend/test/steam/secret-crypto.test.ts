import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import {
  SECRET_KEY_SETUP_MESSAGE,
  SecretKeyError,
  decryptSecret,
  encryptSecret,
  secretKeyState,
} from '../../src/steam/state/secret-crypto';

const KEY_A = Buffer.alloc(32, 7).toString('base64');
const KEY_B = Buffer.alloc(32, 9).toString('base64');
const original = process.env.STEAM_SECRET_KEY;

function setKey(value: string | undefined): void {
  if (value === undefined) delete process.env.STEAM_SECRET_KEY;
  else process.env.STEAM_SECRET_KEY = value;
}

afterEach(() => setKey(original));

test('crypto: round trip and format [TS-14]', () => {
  setKey(KEY_A);
  const ct = encryptSecret('tok-a', 'gc.refreshToken');
  assert.match(ct, /^v1:[A-Za-z0-9+/=]+$/);
  assert.equal(Buffer.from(ct.slice(3), 'base64').length, 12 + 16 + 5);
  assert.equal(decryptSecret(ct, 'gc.refreshToken'), 'tok-a');
  assert.notEqual(ct, encryptSecret('tok-a', 'gc.refreshToken'));
});

test('crypto: tampering is refused safely [TS-15]', () => {
  setKey(KEY_A);
  const ct = encryptSecret('tok-a', 'gc.refreshToken');
  const flipped = Buffer.from(ct.slice(3), 'base64');
  flipped[flipped.length - 1] ^= 1;
  const cases = [
    () => decryptSecret(ct, 'fetch.authCode'),
    () => decryptSecret('v1:' + flipped.toString('base64'), 'gc.refreshToken'),
    () => decryptSecret('v2:' + ct.slice(3), 'gc.refreshToken'),
    () => decryptSecret('v1:AAAA', 'gc.refreshToken'),
  ];
  for (const run of cases) {
    try {
      run();
      assert.fail('expected SecretKeyError');
    } catch (err) {
      assert.ok(err instanceof SecretKeyError);
      assert.match(err.message, /STEAM_SECRET_KEY/);
      const shown = inspect(err);
      assert.ok(!shown.includes(KEY_A));
      assert.ok(!shown.includes(ct));
      assert.ok(!shown.includes(ct.slice(3)));
    }
  }
});

test('crypto: key states [TS-16]', () => {
  const b64 = (n: number) => Buffer.alloc(n, 7).toString('base64');
  const states: Array<[string | undefined, string]> = [
    [undefined, 'missing'],
    ['', 'missing'],
    ['   ', 'missing'],
    ['abc', 'malformed'],
    [Buffer.alloc(32, 7).toString('hex'), 'malformed'],
    [b64(31), 'malformed'],
    [b64(33), 'malformed'],
    ['!' + KEY_A.slice(1), 'malformed'],
    [' ' + KEY_A + '\n', 'ok'],
  ];
  for (const [value, expected] of states) {
    setKey(value);
    assert.equal(secretKeyState(), expected, `key ${JSON.stringify(value)}`);
  }
  for (const value of [undefined, 'abc']) {
    setKey(value);
    assert.throws(
      () => encryptSecret('x', 'gc.refreshToken'),
      (err: unknown) => err instanceof SecretKeyError && err.message === SECRET_KEY_SETUP_MESSAGE,
    );
  }
});

test('crypto: key is read at call time [TS-17]', () => {
  setKey(KEY_A);
  const ct = encryptSecret('tok-a', 'fetch.authCode');
  setKey(KEY_B);
  assert.throws(() => decryptSecret(ct, 'fetch.authCode'), SecretKeyError);
  setKey(KEY_A);
  assert.equal(decryptSecret(ct, 'fetch.authCode'), 'tok-a');
});
