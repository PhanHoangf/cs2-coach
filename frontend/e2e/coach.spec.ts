import type { Page } from '@playwright/test';
import { deaths, DEMO_ID, match, ME, OUTSIDER, players, signedIn } from './support/data';
import { expect, test, type FakeApi } from './support/fixtures';

const MATCH = `GET /api/demos/${DEMO_ID}`;
const COACH = `${MATCH}/coach`;
const STORED = { steamId: ME, report: 'Stored review.', chat: [] };

/**
 * Answers the coach POSTs inside the page, so a stream can stay open and arrive in pieces, which
 * a faked route can't do.
 */
async function fakeStreams(page: Page) {
  await page.addInitScript(() => {
    const posts: string[] = [];
    let open: ReadableStreamDefaultController<Uint8Array>;
    const realFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = String(input);
      if (init?.method !== 'POST' || !url.includes('/coach/')) return realFetch(input, init);
      posts.push(url.slice(url.lastIndexOf('/') + 1));
      return new Response(new ReadableStream<Uint8Array>({ start: (c) => void (open = c) }));
    };
    Object.assign(window, {
      posts,
      emit: (event: unknown) => open.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`)),
      end: () => open.close(),
      drop: () => open.error(new Error('connection lost')),
    });
  });
  const run = (script: string) => page.evaluate(script);
  return {
    posts: () => run('window.posts'),
    text: (text: string) => run(`window.emit(${JSON.stringify({ type: 'text', text })})`),
    done: () => run('window.emit({ type: "done" }); window.end()'),
    drop: () => run('window.drop()'),
  };
}

async function openCoach(page: Page, api: FakeApi, stored: object) {
  api.auth(signedIn());
  api.on(MATCH, { json: match() });
  api.on(`${MATCH}/deaths`, { json: deaths(ME) });
  api.on('GET /api/coach/status', { json: { configured: true } });
  api.on('GET /api/demos', { json: [] });
  api.on('GET /api/insights', { json: { steamId: ME, demos: [], summary: {}, aim: null, reanalysing: [] } });
  api.on(COACH, { json: stored });
  const streams = await fakeStreams(page);
  await page.goto(`/match/${DEMO_ID}`);
  await coachTab(page);
  return streams;
}

const coachTab = (page: Page) => page.getByRole('button', { name: 'Coach', exact: true }).click();

async function leaveTabAndReturn(page: Page) {
  await page.getByRole('button', { name: 'Overview' }).click();
  await expect(page.locator('app-coach-tab')).toHaveCount(0);
  await coachTab(page);
}

/** Leaves the match page without a reload, then comes back. */
async function leavePageAndReturn(page: Page) {
  await page.getByRole('link', { name: '← All matches' }).click();
  await expect(page.locator('app-match')).toHaveCount(0);
  await page.goBack();
  await coachTab(page);
}

test('TS-213: a chat question and its answer survive leaving the tab and the page', async ({ page, api }) => {
  const streams = await openCoach(page, api, STORED);
  const input = page.getByPlaceholder(/Ask the coach/);
  await input.fill('Why did I die?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();

  await leaveTabAndReturn(page);
  await expect(page.locator('.msg.user')).toHaveText('Why did I die?');
  await expect(page.getByText('Thinking…')).toBeVisible();
  await expect(input).toHaveCount(0);

  await streams.text('You peeked ');
  await leavePageAndReturn(page);
  await expect(page.locator('.msg').last()).toHaveText('You peeked');
  await expect(input).toHaveCount(0);
  await expect(page.locator('.sugg button')).toHaveCount(0);

  await leaveTabAndReturn(page);
  await streams.text('alone.');
  await expect(page.locator('.msg').last()).toHaveText('You peeked alone.');
  api.on(COACH, {
    json: { ...STORED, chat: [{ role: 'user', text: 'Why did I die?' }, { role: 'assistant', text: 'You peeked alone.' }] },
  });
  await streams.done();
  await expect(input).toBeVisible();
  await leaveTabAndReturn(page);
  await expect(page.locator('.msg')).toHaveText(['Why did I die?', 'You peeked alone.']);
  expect(await streams.posts()).toEqual(['chat']);
});

test('TS-214: a report being generated survives leaving the tab and the page', async ({ page, api }) => {
  const streams = await openCoach(page, api, { report: null, chat: [] });
  await page.getByRole('button', { name: 'Generate review' }).click();

  await leaveTabAndReturn(page);
  await expect(page.getByText('Watching your match… this takes a minute.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Generate review' })).toHaveCount(0);

  await streams.text('Trade ');
  await leavePageAndReturn(page);
  await expect(page.getByText('Trade', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Regenerate' })).toHaveCount(0);

  await streams.text('more.');
  await expect(page.getByText('Trade more.')).toBeVisible();
  api.on(COACH, { json: { ...STORED, report: 'Trade more.' } });
  await streams.done();
  await expect(page.getByRole('button', { name: 'Regenerate' })).toBeVisible();
  expect(await streams.posts()).toEqual(['report']);
});

test('TS-215: an answer that fails while the user is away is reported, and sending works again', async ({ page, api }) => {
  const streams = await openCoach(page, api, STORED);
  await page.locator('.sugg button').first().click();
  await page.getByRole('button', { name: 'Overview' }).click();
  await streams.drop();
  await coachTab(page);
  await expect(page.getByText('The connection to the backend was lost.')).toBeVisible();
  await expect(page.locator('.msg')).toHaveCount(0);
  await expect(page.getByPlaceholder(/Ask the coach/)).toBeVisible();
});

test('TS-216: viewing another player cannot start a second request for the demo', async ({ page, api }) => {
  api.auth(signedIn(OUTSIDER));
  api.on(MATCH, { json: match() });
  api.on(`${MATCH}/deaths`, { json: deaths(players[0].steamId) });
  api.on('GET /api/coach/status', { json: { configured: true } });
  api.on(COACH, { json: { report: null, chat: [] } });
  const streams = await fakeStreams(page);
  await page.goto(`/match/${DEMO_ID}`);
  await page.locator('.pbtn').first().click();
  await coachTab(page);
  await page.getByRole('button', { name: 'Generate review' }).click();
  await streams.text('About the first player.');

  await page.getByRole('button', { name: /Viewing as/ }).click();
  await page.locator('.pbtn').nth(1).click();
  await coachTab(page);
  await expect(page.getByRole('button', { name: 'Generate review' })).toBeDisabled();
  await expect(page.getByText('About the first player.')).toHaveCount(0);
  await streams.done();
  await expect(page.getByRole('button', { name: 'Generate review' })).toBeEnabled();
});
