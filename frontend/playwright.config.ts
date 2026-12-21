import { defineConfig, devices } from '@playwright/test';

// UI tests with a faked API (see e2e/support/fixtures.ts). They need no backend and never touch data/.
// Port 4311, so they can run while the app itself is open on 4310.
const PORT = 4311;

export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  fullyParallel: true,
  timeout: 20_000,
  expect: { timeout: 5_000 },
  // Short output on purpose: Claude reads it. Failures still print in full.
  reporter: 'dot',
  use: {
    ...devices['Desktop Chrome'],
    channel: 'chrome', // the installed Chrome, so there is no browser to download
    baseURL: `http://localhost:${PORT}`,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `npx ng serve --port ${PORT} --live-reload=false`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
