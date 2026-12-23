import { existsSync } from 'node:fs'
import { defineConfig } from '@playwright/test'

// A cloud session has Chromium already; elsewhere Playwright's own browser is used.
const ready = [process.env.PLAYWRIGHT_CHROMIUM_PATH, '/opt/pw-browsers/chromium'].find(
  (p): p is string => Boolean(p) && existsSync(p as string),
)

// The stories make their own people, shops and orders, so they can run side by side and on a database with or without
// sample data. Each story chooses its own screens (see `open` in tests/e2e/kit.ts): most of Creed is used on a phone.
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  timeout: 90_000,
  retries: 0,
  reporter: [['list']],
  expect: { timeout: 15_000 },
  use: {
    baseURL: 'http://127.0.0.1:3000',
    trace: 'retain-on-failure',
    // a stuck step fails with its own name instead of using up the time of the whole story
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    launchOptions: ready ? { executablePath: ready } : {},
  },
  webServer: [
    {
      // GitHub builds in a step of its own
      command: `${process.env.CI ? '' : 'pnpm build && '}pnpm start -H 127.0.0.1 -p 3000`,
      url: 'http://127.0.0.1:3000/',
      reuseExistingServer: true,
      timeout: 240_000,
    },
    {
      // a stand-in for Paystack: it signs its messages with the same test key the app checks
      command: 'node --env-file=.env.local scripts/fake-paystack.mjs',
      url: 'http://127.0.0.1:3002/health',
      reuseExistingServer: true,
      timeout: 30_000,
    },
  ],
})
