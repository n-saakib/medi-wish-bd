import { defineConfig } from '@playwright/test';
import { apiUrl, closureSweepVariable, frontendUrl } from './tests/browser/testApi';

/** Browser checks on the installed stable Chrome and Edge against the locked test environment. */
export default defineConfig({
  testDir: './tests/browser',
  globalSetup: './tests/browser/testApi.ts',
  workers: 1,
  forbidOnly: true,
  // Ticket 47: with the closure-sweep opt-in set the jar completes every waiting closure, so only the `@t47-sweep`
  // specs may run; a command-line `--grep` replaces this value, so the sweep command names it itself.
  ...(process.env[closureSweepVariable] ? { grep: /@t47-sweep/ } : {}),
  timeout: 120_000,
  reporter: 'list',
  use: { baseURL: frontendUrl, trace: 'off', video: 'off', screenshot: 'off' },
  projects: [
    { name: 'chrome', use: { channel: 'chrome' } },
    // A server rule or a stubbed failure cannot differ between two Chromium browsers, so those cases run once.
    { name: 'msedge', use: { channel: 'msedge' }, grepInvert: /@chrome-only/ },
  ],
  webServer: {
    command: `npm run build && npm run start -- --hostname 127.0.0.1 --port ${new URL(frontendUrl).port}`,
    url: frontendUrl,
    reuseExistingServer: false,
    timeout: 300_000,
    env: {
      // Ticket 65: the suites read English, so the server defaults to English; a spec opts in to Bangla with a NEXT_LOCALE cookie.
      MEDI_WISH_DEFAULT_LOCALE: process.env.MEDI_WISH_DEFAULT_LOCALE ?? 'en',
      MEDI_WISH_SERVER_API_URL: apiUrl,
      MEDI_WISH_SITE_URL: frontendUrl,
      NEXT_PUBLIC_MEDI_WISH_API_URL: apiUrl,
    },
  },
});
