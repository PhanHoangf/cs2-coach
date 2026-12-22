// Usage: node capture-api.mjs <baseUrl> <outDir>
// Saves the answer of each route as { status, body } with sorted keys, so two runs can be diffed.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [baseUrl, outDir] = process.argv.slice(2);
if (!baseUrl || !outDir) {
  console.error('Usage: node capture-api.mjs <baseUrl> <outDir>');
  process.exit(2);
}

const ROUTES = {
  'auth-status': 'auth/status',
  settings: 'settings',
  demos: 'demos',
  'demos-a': 'demos/aaaaaaaaaaaaaaa1',
  'demos-a-deaths': 'demos/aaaaaaaaaaaaaaa1/deaths',
  'demos-b-deaths': 'demos/bbbbbbbbbbbbbbb2/deaths?steamId=76561198000000001',
  insights: 'insights',
  'demos-a-coach': 'demos/aaaaaaaaaaaaaaa1/coach',
  'demos-b-coach': 'demos/bbbbbbbbbbbbbbb2/coach',
  'valve-status': 'valve/status',
  'demos-unknown': 'demos/0000000000000000',
};

const sortKeys = (v) =>
  Array.isArray(v)
    ? v.map(sortKeys)
    : v && typeof v === 'object'
      ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]))
      : v;

mkdirSync(outDir, { recursive: true });
for (const [name, route] of Object.entries(ROUTES)) {
  const res = await fetch(`${baseUrl.replace(/\/$/, '')}/${route}`, { headers: { Host: '127.0.0.1:3187' } });
  const text = await res.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  writeFileSync(join(outDir, `${name}.json`), JSON.stringify(sortKeys({ status: res.status, body }), null, 2) + '\n');
  console.log(res.status, route);
}
