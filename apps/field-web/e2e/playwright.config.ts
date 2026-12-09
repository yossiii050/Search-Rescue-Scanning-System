import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

/**
 * S8-27 field E2E: WebKit with the iPhone device profile (393x852, the baseline B frame),
 * against the Vite dev server (the developer panel at /__dev drives the loopback fixture).
 * The config lives here because the app root configs are frozen for the UI lane (OQ-103).
 */
// eslint-disable-next-line import-x/no-default-export -- Playwright requires a default export.
export default defineConfig({
  testDir: import.meta.dirname,
  outputDir: path.join(import.meta.dirname, '.results'),
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5199',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'iphone-webkit',
      use: {
        ...devices['iPhone 14 Pro'],
        viewport: { width: 393, height: 852 },
      },
    },
  ],
  webServer: {
    command: 'npm run dev -- --port 5199 --strictPort',
    url: 'http://localhost:5199',
    cwd: path.join(import.meta.dirname, '..'),
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
