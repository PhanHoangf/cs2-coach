// Database side of a verification run. Run with cwd backend/ and `-r ts-node/register/transpile-only`.
//   db.cjs seed <demo|-> <runId>   migrate the run's schema, sign in one player, print them as JSON
//   db.cjs drop                    drop the run's schema
const path = require('path');
const crypto = require('crypto');
const fs = require('fs');
const backend = path.join(process.cwd(), 'src');
const req = (m) => require(require.resolve(m, { paths: [process.cwd()] }));
req('reflect-metadata');

const schema = process.env.DATABASE_SCHEMA ?? '';
if (!schema.startsWith('cs2coach_verify_')) throw new Error('refusing: not a verification schema');

async function seed(demo, runId) {
  let steamId = '76561198000000000';
  if (demo !== '-') {
    const { startParse } = require(path.join(backend, 'parser', 'parse-runner'));
    const id = crypto.createHash('sha1').update(fs.readFileSync(demo)).digest('hex').slice(0, 16);
    const mapsDir = path.join(process.env.DATA_DIR, 'maps');
    steamId = (await startParse(demo, id, { mapsDir }).result).players[0].steamId;
  }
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
