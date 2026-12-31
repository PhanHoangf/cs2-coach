import type { Page } from '@playwright/test';
import type { PracticeGoal } from '../src/app/core/types';
import { richInsights, signedIn } from './support/data';
import { expect, FakeApi, test } from './support/fixtures';

/** Opens the Today page on 14 matches, one a day, and returns the practice goal section. */
async function openGoal(page: Page, api: FakeApi, goal: PracticeGoal | null) {
  api.auth(signedIn());
  api.on('GET /api/insights', { json: richInsights() });
  api.on('GET /api/goal', { json: { goal } });
  await page.goto('/');
  return page.getByRole('region', { name: 'Practice goal' });
}

test('Practice goal: starts on the focus pattern with a lower target', async ({ page, api }) => {
  const section = await openGoal(page, api, null);
  let sent: unknown;
  api.on('PUT /api/goal', (route) => {
    sent = route.request().postDataJSON();
    const goal = { tag: 'untraded', targetPct: 25, startedAt: '2026-12-31T00:00:00.000Z' };
    return { json: { goal } };
  });
  await expect(section.getByLabel('Mistake')).toHaveValue('untraded');
  await section.getByLabel('Target, % of deaths').fill('25');
  await section.getByRole('button', { name: 'Set goal' }).click();
  await expect(section).toContainText('Untraded deaths at 25% or less');
  await expect(section).toContainText('No match to judge yet');
  expect(sent).toEqual({ tag: 'untraded', targetPct: 25 });
});

test('Practice goal: judges the matches played since it was set, and can be dropped', async ({
  page,
  api,
}) => {
  const section = await openGoal(page, api, {
    tag: 'untraded',
    targetPct: 35,
    startedAt: '2026-12-11T00:00:00.000Z',
  });
  api.on('DELETE /api/goal', { json: { goal: null } });
  const matches = section.getByRole('list', { name: 'Matches since the goal' }).getByRole('link');
  await expect(matches).toHaveCount(4);
  await expect(section).toContainText('On target');
  await expect(section.locator('.goal-now')).toHaveText('30%');
  await section.getByRole('button', { name: 'Drop goal' }).click();
  await expect(section.getByRole('button', { name: 'Set goal' })).toBeVisible();
});

test('Practice goal: a failed save says so and keeps the form', async ({ page, api }) => {
  const section = await openGoal(page, api, null);
  api.expectStatus(500);
  api.on('PUT /api/goal', { status: 500 });
  await section.getByRole('button', { name: 'Set goal' }).click();
  await expect(section.getByRole('alert')).toHaveText('Could not save your goal. Try again.');
  await expect(section.getByRole('button', { name: 'Set goal' })).toBeEnabled();
});
