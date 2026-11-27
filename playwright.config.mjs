// @ts-check
import { defineConfig, devices } from '@playwright/test';

/**
 * Browser smoke/e2e for ado-preflight-ui.
 * Requires a built `dist/` (npm run build). Playwright starts `node server.js`.
 * PORT defaults to 8080. Override locally when a preflight pod already owns 8080.
 */
const port = Number(process.env.PORT) || 8080;
const baseURL = process.env.PREFLIGHT_BASE_URL || `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './e2e',
  // The focused-run checks start their own harness on free ports (playwright.focused.config.mjs).
  testIgnore: '**/focused/**',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL,
    actionTimeout: 15_000,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'off'
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // Set PW_CHROME_PATH to run against an installed Chrome when Playwright's bundled browser is absent.
        ...(process.env.PW_CHROME_PATH ? { launchOptions: { executablePath: process.env.PW_CHROME_PATH } } : {})
      }
    }
  ],
  webServer: process.env.PREFLIGHT_BASE_URL
    ? undefined
    : {
        command: 'node server.js',
        url: `${baseURL}/`,
        env: { ...process.env, PORT: String(port) },
        // Default off so local runs do not reuse a stale preflight pod/server on :8080.
        reuseExistingServer: process.env.PW_REUSE_SERVER === '1',
        timeout: 120_000
      }
});
