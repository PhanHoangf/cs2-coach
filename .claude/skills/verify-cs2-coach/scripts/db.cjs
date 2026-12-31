// Database side of a verification run. Run with cwd backend/ and `-r ts-node/register/transpile-only`.
//   db.cjs seed <runId> [demo...]  migrate the run's schema, sign in a player who is in every demo, print them
//   db.cjs drop                    drop the run's schema
const path = require('path');
const crypto = require('crypto');
const fs = require('fs');
const backend = path.join(process.cwd(), 'src');
const req = (m) => require(require.resolve(m, { paths: [process.cwd()] }));
req('reflect-metadata');

const schema = process.env.DATABASE_SCHEMA ?? '';
if (!schema.startsWith('cs2coach_verify_')) throw new Error('refusing: not a verification schema');

/** The first player of the first demo who is in all the others too. */
async function sharedPlayer(demos) {
  const { startParse } = require(path.join(backend, 'parser', 'parse-runner'));
  const mapsDir = path.join(process.env.DATA_DIR, 'maps');
  let shared;
  for (const demo of demos) {
    const id = crypto.createHash('sha1').update(fs.readFileSync(demo)).digest('hex').slice(0, 16);
    const ids = (await startParse(demo, id, { mapsDir }).result).players.map((p) => p.steamId);
    shared = shared ? shared.filter((s) => ids.includes(s)) : ids;
  }
  if (!shared.length) throw new Error('no player is in all of these demos');
  return shared[0];
}

async function seed(runId, ...demos) {
  const steamId = demos.length ? await sharedPlayer(demos) : '76561198000000000';
  const name = `verify-${runId}`; // shown in the sidebar, so doctor and screenshots can identify the run
  const { openDatabase } = require(path.join(backend, 'db', 'database'));
  const { SteamStore } = require(path.join(backend, 'steam', 'state', 'steam-store'));
  const { SettingsService } = require(path.join(backend, 'settings', 'settings.service'));
  const db = await openDatabase();
  const store = await SteamStore.open(db);
  const settings = await SettingsService.open(db);
  await store.update(
    (s) => void (s.identity = { steamId, name, signedInAt: new Date().toISOString() }),
    (t) => settings.write(t, { steamId, name }).then(() => {}),
  );
  await db.close();
  console.log(JSON.stringify({ steamId, name }));
}

async function drop() {
  const { DataSource } = req('typeorm');
  const ds = new DataSource({ type: 'postgres', url: process.env.DATABASE_URL, logging: false });
  await ds.initialize();
  const runner = ds.createQueryRunner();
  await runner.dropSchema(schema, true, true);
  await runner.release();
  await ds.destroy();
}

const [cmd, ...args] = process.argv.slice(2);
(cmd === 'seed' ? seed(...args) : drop()).catch((e) => {
  console.error(e.message);
  process.exit(1);
});
