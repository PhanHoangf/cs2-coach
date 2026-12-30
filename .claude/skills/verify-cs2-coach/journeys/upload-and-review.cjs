// Upload the run's demo through the UI, open the match, look at deaths and stats.
const fs = require('fs');
const path = require('path');

module.exports = async ({ page, expect, run, shot, log }) => {
  if (!run.demo) throw new Error('launch with --demo <file.dem>');
  await page.goto('/matches');
  await expect(page.getByRole('heading', { name: 'Your matches' })).toBeVisible();
  await expect(page.getByText('No demos yet.')).toBeVisible();
  await shot('empty-library');

  await page.locator('input[type=file]').setInputFiles(run.demo);
  const open = page.getByRole('link', { name: /^Open / });
  await expect(open).toBeVisible({ timeout: 6 * 60_000 });
  await shot('parsed');

  const demos = await (await page.request.get('/api/demos')).json();
  expect(demos.map((d) => d.status)).toEqual(['ready']);
  expect(fs.existsSync(path.join(run.dataDir, 'demos', `${demos[0].id}.dem`))).toBe(true);
  log(`stored demo ${demos[0].id} in the run's data dir, status ready`);

  await open.click();
  await expect(page.getByRole('heading', { name: 'Scoreboard' })).toBeVisible();
  await shot('match-overview');

  await page.getByRole('button', { name: 'My deaths' }).click();
  await expect(page.getByRole('list', { name: 'Deaths in this match' })).toBeVisible();
  await shot('deaths');

  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  await expect(page.locator('app-aim-tab table').first()).toBeVisible();
  await shot('stats');
};
