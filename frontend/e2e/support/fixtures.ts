import { test as base, expect, type Page, type Route } from '@playwright/test';
import type { AuthStatus } from '../../src/app/core/types';
import { valveStatus } from './data';

type Reply = { status?: number; json?: unknown };
type Handler = Reply | ((route: Route) => Reply | Promise<Reply | void> | void);

/**
 * Fakes the backend in the browser. Set answers with `api.on('GET /api/demos', { json: [] })`; the query string is ignored.
 * A call with no answer set fails the test, so nothing can reach a real backend by accident.
 */
export class FakeApi {
  /** Every API call so far, such as "GET /api/demos?x=1". */
  readonly calls: string[] = [];
  readonly problems: string[] = [];
  /** When true, every call fails as if the backend were stopped. */
  down = false;
  private handlers = new Map<string, Handler>([
    ['GET /api/valve/status', { json: valveStatus() }],
    ['GET /api/demos', { json: [] }],
    ['GET /api/goal', { json: { goal: null } }],
  ]);
  private expectedStatuses = new Set<number>();

  on(key: string, handler: Handler) {
    this.handlers.set(key, handler);
  }
  auth(status: AuthStatus) {
    this.on('GET /api/auth/status', { json: status });
  }
  /** An HTTP error status is a test failure unless it is announced here. */
  expectStatus(status: number) {
    this.expectedStatuses.add(status);
  }

  async install(page: Page) {
    page.on('pageerror', (e) => this.problems.push(`Uncaught error: ${e.message}`));
    page.on('console', (m) => {
      // Failed requests are covered by the status check below.
      if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) this.problems.push(`Console error: ${m.text()}`);
    });
    page.on('response', (r) => {
      if (r.status() >= 400 && !this.expectedStatuses.has(r.status())) {
        this.problems.push(`Unexpected ${r.status()}: ${r.request().method()} ${r.url()}`);
      }
    });
    await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
      const url = new URL(route.request().url());
      const key = `${route.request().method()} ${url.pathname}`;
      this.calls.push(key + url.search);
      if (this.down) return route.abort('connectionrefused');
      const handler = this.handlers.get(key);
      if (!handler) {
        this.problems.push(`No fake answer for ${key}`);
        return route.abort();
      }
      const reply = typeof handler === 'function' ? await handler(route) : handler;
      if (reply) await route.fulfill({ status: reply.status ?? 200, json: reply.json ?? null });
    });
  }
}

/** Use this `test` in every spec: it fakes the API and fails on console errors and unexpected HTTP errors. */
export const test = base.extend<{ api: FakeApi }>({
  api: [
    async ({ page }, use) => {
      const api = new FakeApi();
      await api.install(page);
      await use(api);
      expect(api.problems, 'console errors, HTTP errors or calls with no fake answer').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };
