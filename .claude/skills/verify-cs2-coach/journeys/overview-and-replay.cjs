// Upload the run's demos, check Player overview against the API, then play a round in the 2D breakdown.
// Launch with two demos of different maps to prove the map filter.
module.exports = async ({ page, expect, run, shot, log }) => {
  if (!run.demos?.length) throw new Error('launch with --demo <file.dem>');
  await page.goto('/matches');
  await page.locator('input[type=file]').setInputFiles(run.demos);
  const open = page.getByRole('link', { name: /^Open / });
  await expect(open).toHaveCount(run.demos.length, { timeout: 6 * 60_000 });

  const insights = await (await page.request.get('/api/insights')).json();
  expect(insights.demos).toHaveLength(run.demos.length);
  const won = insights.demos.filter((d) => d.score.mine > d.score.theirs).length;
  const maps = [...new Set(insights.demos.map((d) => d.map))];
  log(`scores ${insights.demos.map((d) => `${d.map} ${d.score.mine}:${d.score.theirs}`).join(', ')}`);

  await page.goto('/overview');
  await expect(page.getByRole('heading', { name: 'You vs your lobbies' })).toBeVisible();
  const winRate = page.locator('.form');
  await expect(winRate.getByText(`${Math.round((won / run.demos.length) * 100)}%`, { exact: true })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Results, oldest to latest' }).getByRole('listitem'))
    .toHaveCount(run.demos.length);
  await expect(page.getByText('Opening duels', { exact: true })).toBeVisible();
  await expect(page.locator('tr.versus').first()).toBeVisible();
  await shot('overview-all-maps');

  if (maps.length > 1) {
    await page.getByRole('button', { name: /· \d+$/ }).first().click();
    await expect(page.getByRole('list', { name: 'Results, oldest to latest' }).getByRole('listitem'))
      .toHaveCount(insights.demos.filter((d) => d.map === maps[0]).length);
    await shot('overview-one-map');
  } else {
    log('one map only: the map filter was not driven');
  }

  await page.goto('/matches');
  await open.first().click();
  await page.getByRole('button', { name: '2D breakdown', exact: true }).click();
  const slider = page.getByRole('slider', { name: 'Time in round' });
  const play = page.getByRole('button', { name: 'Play', exact: true });
  await expect(play).toBeEnabled();
  await expect(page.locator('.marker')).toHaveCount(10);
  await shot('replay-start');
  await play.click();
  await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(3);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await slider.fill(String(Number(await slider.getAttribute('max')) / 2));
  await shot('replay-middle');
};
