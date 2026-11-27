// @ts-check
import { defineConfig, devices } from '@playwright/test';

/**
 * Browser checks for focused Bootstrap runs (C4). Self-contained: each spec starts its own
 * harness (a private copy of server.js plus a fake engine) on free ports. It never starts or uses
 * the app on 8080 or 8099. Requires a built `dist/` (npm run build).
 *
 *   PW_CHROME_PATH=/usr/bin/google-chrome npx playwright test -c playwright.focused.config.mjs
 */
export default defineConfig({
  testDir: './e2e/focused',
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  timeout: 120_000,
  expect: { timeout: 10_000 },
  use: {
    actionTimeout: 15_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off'
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        ...(process.env.PW_CHROME_PATH ? { launchOptions: { executablePath: process.env.PW_CHROME_PATH } } : {})
      }
    }
  ]
});
