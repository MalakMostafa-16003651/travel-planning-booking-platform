import { defineConfig, devices } from '@playwright/test';

// Favourites (BON-02, Osama) on their own disposable backend.
// From frontend/, after `npm --prefix ../backend run build`, `npm --prefix ../backend run build:test` and `npm run build`:
// npx playwright test -c playwright.favorites.config.ts
// /favorites runs on the production build (3171). FavoriteButton is not mounted on a production page until Lama and Kiki
// add it, so its checks use the development preview /dev/ui/favorites on a `next dev` server (3172), same backend.
const baseURL = 'http://localhost:3171';

export default defineConfig({
  testDir: './tests-favorites',
  outputDir: './test-results/favorites',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 20_000 },
  reporter: 'list',
  use: {
    baseURL,
    channel: process.env.PLAYWRIGHT_CHANNEL,
    // Same override as playwright.checkout.config.ts, for a preinstalled Chromium (Kiki's suggestion on #181).
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {},
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'node scripts/favorites-backend.cjs',
      url: 'http://localhost:3170/api/docs-json',
      env: { PORT: '3170' },
      reuseExistingServer: false,
      timeout: 180_000,
    },
    {
      command: 'node node_modules/next/dist/bin/next start --hostname localhost --port 3171',
      url: baseURL,
      env: { BACKEND_URL: 'http://localhost:3170' },
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: 'node node_modules/next/dist/bin/next dev --hostname localhost --port 3172',
      url: 'http://localhost:3172/login',
      env: { BACKEND_URL: 'http://localhost:3170' },
      reuseExistingServer: false,
      timeout: 180_000,
    },
  ],
});
