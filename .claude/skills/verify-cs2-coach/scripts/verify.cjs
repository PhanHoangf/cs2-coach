// Starts, checks and stops an isolated cs2-coach instance. See ../SKILL.md.
//   verify.cjs launch [--demo <file.dem>]... [--coach]
//   verify.cjs doctor [runId]
//   verify.cjs stop [runId]
const { spawn, execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { parseEnv } = require('util');

const REPO = path.resolve(__dirname, '..', '..', '..', '..');
const BACKEND = path.join(REPO, 'backend');
const FRONTEND = path.join(REPO, 'frontend');
const RUNS = path.join(os.tmpdir(), 'cs2coach-verify');

const stateFile = (id) => path.join(RUNS, id, 'state.json');
const save = (run) => fs.writeFileSync(stateFile(run.id), JSON.stringify(run, null, 2));

/** The named run, or the only one there is. */
function loadRun(id) {
  const ids = fs.existsSync(RUNS) ? fs.readdirSync(RUNS).filter((d) => fs.existsSync(stateFile(d))) : [];
  if (!id && ids.length !== 1) throw new Error(`name a run, found: ${ids.join(', ') || 'none'}`);
  return JSON.parse(fs.readFileSync(stateFile(id ?? ids[0]), 'utf8'));
}

function testDatabaseUrl() {
  const file = parseEnv(fs.readFileSync(path.join(BACKEND, '.env'), 'utf8'));
  const url = process.env.TEST_DATABASE_URL || file.TEST_DATABASE_URL;
  if (!url) throw new Error('TEST_DATABASE_URL is not set');
  const where = (u) => { const x = new URL(u); return `${x.hostname}:${x.port || 5432}${x.pathname}`; };
  const real = process.env.DATABASE_URL || file.DATABASE_URL;
  if (real && where(real) === where(url)) throw new Error('TEST_DATABASE_URL is the same database as DATABASE_URL');
  return url;
}

/** Env of the run's processes. Set variables win over backend/.env, so blanks keep real keys out. */
function runEnv(run) {
  const env = {
    ...process.env,
    DATABASE_URL: testDatabaseUrl(),
    DATABASE_SCHEMA: run.schema,
    STEAM_SECRET_KEY: run.secret,
    DATA_DIR: run.dataDir,
    PORT: String(run.apiPort),
    HOST: '127.0.0.1',
    APP_ORIGIN: run.url,
    STEAM_API_KEY: '',
  };
  if (!run.coach) Object.assign(env, { ANTHROPIC_API_KEY: '', ANTHROPIC_AUTH_TOKEN: '' });
  return env;
}

const database = (run, ...args) =>
  execFileSync(process.execPath, ['-r', 'ts-node/register/transpile-only', path.join(__dirname, 'db.cjs'), ...args], {
    cwd: BACKEND, env: runEnv(run), encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
  });

const portFree = (port, host) =>
  new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen(port, host, () => s.close(() => resolve(true)));
  });

async function freePort(from) {
  for (let p = from; p < from + 50; p++) if ((await portFree(p, '127.0.0.1')) && (await portFree(p, '::1'))) return p;
  throw new Error(`no free port from ${from}`);
}

function start(run, name, cwd, args, env = {}) {
  const log = fs.openSync(path.join(RUNS, run.id, `${name}.log`), 'a');
  const child = spawn(process.execPath, args, { cwd, env: { ...runEnv(run), ...env }, detached: true, windowsHide: true, stdio: ['ignore', log, log] });
  child.unref();
  run.pids[name] = child.pid;
  save(run);
}

/** True only if the pid is still the process this run started (pids get reused). */
function isOurs(pid, runId) {
  try {
    const cmd = process.platform === 'win32'
      ? execFileSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}").CommandLine`], { encoding: 'utf8' })
      : execFileSync('ps', ['-p', String(pid), '-o', 'args='], { encoding: 'utf8' });
    return cmd.includes(runId);
  } catch {
    return false;
  }
}

const getJson = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`${res.status} from ${url}`);
  return res.json();
};

async function waitFor(run) {
  const end = Date.now() + 180_000;
  while (Date.now() < end) {
    try {
      // Through the frontend proxy: proves the dev server, the proxy, the backend and the database.
      const auth = await getJson(`${run.url}/api/auth/status`);
      if (auth.name === run.player.name && (await fetch(run.url)).ok) return;
    } catch {}
    for (const [name, pid] of Object.entries(run.pids)) {
      try { process.kill(pid, 0); } catch { throw new Error(`${name} exited, see ${path.join(RUNS, run.id, name + '.log')}`); }
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error('not ready after 180s');
}

async function launch(argv) {
  const demos = argv.flatMap((a, i) => (a === '--demo' ? [path.resolve(argv[i + 1])] : []));
  for (const d of demos) if (!fs.existsSync(d)) throw new Error(`no such demo: ${d}`);
  const id = `${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
  const dir = path.join(RUNS, id);
  const apiPort = await freePort(3190);
  const webPort = await freePort(4390);
  const run = {
    id, demo: demos[0] ?? null, demos, coach: argv.includes('--coach'), apiPort, url: `http://localhost:${webPort}`,
    dataDir: path.join(dir, 'data'), schema: `cs2coach_verify_${id}`, secret: crypto.randomBytes(32).toString('base64'),
    evidence: path.join(REPO, 'test-results', 'verify', id), pids: {},
  };
  fs.mkdirSync(run.dataDir, { recursive: true });
  fs.mkdirSync(run.evidence, { recursive: true });
  save(run);
  try {
    const maps = path.join(REPO, 'data', 'maps');
    if (fs.existsSync(maps)) fs.cpSync(maps, path.join(run.dataDir, 'maps'), { recursive: true });
    else console.warn('no data/maps: aim stats will show as "–"');
    run.player = JSON.parse(database(run, 'seed', id, ...demos).trim().split('\n').pop());
    save(run);
    const proxy = path.join(dir, 'proxy.conf.json');
    fs.writeFileSync(proxy, JSON.stringify({ '/api': { target: `http://127.0.0.1:${apiPort}`, secure: false } }));
    start(run, 'backend', BACKEND, ['-r', 'ts-node/register/transpile-only', 'src/main.ts', `--verify-run=${id}`]);
    start(run, 'frontend', FRONTEND, [path.join('node_modules', '@angular', 'cli', 'bin', 'ng.js'), 'serve', '--port', String(webPort), '--proxy-config', proxy, '--live-reload=false'], { PORT: String(webPort) }); // ng serve lets PORT override --port
    await waitFor(run);
  } catch (e) {
    console.error(`launch failed, cleaning up. Logs copied to ${run.evidence}`);
    stop(run);
    throw e;
  }
  console.log(JSON.stringify({ runId: id, url: run.url, dataDir: run.dataDir, evidence: run.evidence, player: run.player }, null, 2));
}

async function doctor(run) {
  let bad = 0;
  const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) bad++; };
  for (const [name, pid] of Object.entries(run.pids)) check(isOurs(pid, run.id), `${name} process ${pid} is this run's`);
  try {
    const auth = await getJson(`${run.url}/api/auth/status`);
    check(auth.name === run.player.name, `${run.url} answers as ${auth.name}`);
    const demos = await getJson(`${run.url}/api/demos`);
    check(true, `${demos.length} demo(s): ${demos.map((d) => d.status).join(', ') || 'none'}`);
  } catch (e) {
    check(false, e.message);
  }
  console.log(`head ${execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).trim()}, coach ${run.coach ? 'ON (costs money)' : 'off'}`);
  process.exitCode = bad ? 1 : 0;
}

function stop(run) {
  for (const [name, pid] of Object.entries(run.pids)) {
    if (!isOurs(pid, run.id)) continue;
    if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    else process.kill(-pid);
    console.log(`stopped ${name} (${pid})`);
  }
  const dir = path.join(RUNS, run.id);
  for (const f of ['backend.log', 'frontend.log']) {
    if (fs.existsSync(path.join(dir, f))) fs.copyFileSync(path.join(dir, f), path.join(run.evidence, f));
  }
  database(run, 'drop');
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  console.log(`removed schema and data dir. Evidence kept in ${run.evidence}`);
}

module.exports = { loadRun };

if (require.main === module) {
  const [cmd, ...argv] = process.argv.slice(2);
  const commands = {
    launch: () => launch(argv),
    doctor: () => doctor(loadRun(argv[0])),
    stop: async () => stop(loadRun(argv[0])),
  };
  if (!commands[cmd]) {
    console.error('usage: verify.cjs launch [--demo <file.dem>]... [--coach] | doctor [runId] | stop [runId]');
    process.exit(2);
  }
  commands[cmd]().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
