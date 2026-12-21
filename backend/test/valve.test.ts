import './helpers/temp-data-dir';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { DATA_DIR, DIRS } from '../src/storage';
import { emptyState, SteamStore } from '../src/steam/steam-store';

const ME = '76561198000000001';
const CODE = 'CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2xK';
const FILE = path.join(DATA_DIR, 'steam.json');

test('store: persists to steam.json, clears, and creates no other file', () => {
  const store = new SteamStore();
  assert.deepEqual(store.get(), emptyState());

  const identity = { steamId: ME, name: 'N', signedInAt: '2026-12-21T00:00:00Z' };
  const gc = { refreshToken: 'tok', connectedAt: 'x', logonId: 7 };
  const found = { shareCode: CODE, matchId: '3230642215713767580', foundAt: '2026-12-21T00:00:00Z', status: 'pending' as const };
  store.update((s) => {
    s.identity = identity;
    s.gc = gc;
    s.matches[CODE] = found;
  });
  assert.deepEqual(new SteamStore().get(), { ...emptyState(), identity, gc, matches: { [CODE]: found } });

  store.clear();
  assert.deepEqual(store.get(), emptyState());
  assert.deepEqual(JSON.parse(fs.readFileSync(FILE, 'utf8')), emptyState());

  const dirs = Object.values(DIRS).map((d) => path.basename(d));
  assert.deepEqual(fs.readdirSync(DATA_DIR).filter((f) => !dirs.includes(f)), ['steam.json']);
});
