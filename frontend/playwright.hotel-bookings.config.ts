import { defineConfig, devices } from '@playwright/test';

// Hotel booking journeys (Osama, Person 6) run on their own disposable backend.
// From frontend/, after `npm --prefix ../backend run build`, `npm --prefix ../backend run build:test` and `npm run build`:
// npx playwright test -c playwright.hotel-bookings.config.ts
const baseURL = 'http://localhost:3161';

export default defineConfig({
  testDir: './tests-hotel-bookings',
  outputDir: './test-results/hotel-bookings',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
  use: {
    baseURL,
    channel: process.env.PLAYWRIGHT_CHANNEL,
    // Same override as playwright.checkout.config.ts, for a preinstalled Chromium.
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {},
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'node scripts/hotel-bookings-backend.cjs',
      url: 'http://localhost:3160/api/docs-json',
      env: { PORT: '3160' },
      reuseExistingServer: false,
      timeout: 180_000,
    },
    {
      command: 'node node_modules/next/dist/bin/next start --hostname localhost --port 3161',
      url: baseURL,
      env: { BACKEND_URL: 'http://localhost:3160' },
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
