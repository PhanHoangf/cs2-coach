// Runs one journey in the installed Chrome against a launched run.
//   drive.cjs <journey.cjs> [runId]
// A journey is `module.exports = async ({ page, expect, run, shot, log }) => {}`.
const fs = require('fs');
const path = require('path');
const { loadRun } = require('./verify.cjs');
const { chromium, expect } = require(path.resolve(__dirname, '..', '..', '..', '..', 'frontend', 'node_modules', '@playwright', 'test'));

(async () => {
  const [file, runId] = process.argv.slice(2);
  const journey = require(path.resolve(file));
  const run = loadRun(runId);
  const out = path.join(run.evidence, path.basename(file, '.cjs'));
  fs.mkdirSync(out, { recursive: true });
  const lines = [];
  const problems = [];
  const log = (s) => { lines.push(s); console.log(s); };

  const browser = await chromium.launch({ channel: 'chrome' });
  const context = await browser.newContext({ baseURL: run.url, viewport: { width: 1280, height: 900 } });
  await context.tracing.start({ screenshots: true, snapshots: true });
  const page = await context.newPage();
  page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  page.on('response', (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.request().method()} ${r.url()}`));

  let n = 0;
  /** Screenshot plus ARIA snapshot of the current state. */
  const shot = async (name) => {
    const base = path.join(out, `${String(++n).padStart(2, '0')}-${name}`);
    await page.screenshot({ path: `${base}.png`, fullPage: true });
    fs.writeFileSync(`${base}.aria.yml`, await page.locator('body').ariaSnapshot());
    log(`shot ${base}.png`);
  };

  try {
    await journey({ page, expect, run, shot, log });
    if (problems.length) throw new Error(`browser problems:\n${problems.join('\n')}`);
    log('PASS');
  } catch (e) {
    log(`FAIL ${e.message}`);
    problems.forEach(log);
    await shot('failure').catch(() => {});
    process.exitCode = 1;
  } finally {
    await context.tracing.stop({ path: path.join(out, 'trace.zip') });
    await browser.close();
    fs.writeFileSync(path.join(out, 'result.txt'), lines.join('\n') + '\n');
  }
})();
