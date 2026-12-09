import { defineConfig, devices } from '@playwright/test';

// Checkout journeys (PAY-01..PAY-04) on their own disposable backend (scripts/payments-backend.cjs).
// From frontend/, after `npm --prefix ../backend run build && npm --prefix ../backend run build:test`:
//   npx playwright test -c playwright.checkout.config.ts
// The Next server is built here with a placeholder publishable key, because NEXT_PUBLIC_ values are
// fixed at build time. The browser never reaches Stripe: the spec serves a fake Stripe.js.
// Own ports, so this suite can run at the same time as the itinerary suite (3120/3121). Move them with
// CHECKOUT_E2E_BACKEND_PORT / CHECKOUT_E2E_FRONTEND_PORT when 3140/3141 are taken.
const backendPort = process.env.CHECKOUT_E2E_BACKEND_PORT || '3140';
const frontendPort = process.env.CHECKOUT_E2E_FRONTEND_PORT || '3141';
const baseURL = `http://localhost:${frontendPort}`;

export default defineConfig({
  testDir: './tests-checkout',
  outputDir: './test-results/checkout',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
  use: {
    baseURL,
    channel: process.env.PLAYWRIGHT_CHANNEL,
    // Optional: a preinstalled Chromium when Playwright's own download is not available.
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {},
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'node scripts/payments-backend.cjs',
      url: `http://localhost:${backendPort}/api/docs-json`,
      env: { PORT: backendPort, FRONTEND_ORIGIN: baseURL },
      reuseExistingServer: false,
      timeout: 180_000,
    },
    {
      command: `node node_modules/next/dist/bin/next build && node node_modules/next/dist/bin/next start --hostname localhost --port ${frontendPort}`,
      url: baseURL,
      env: { BACKEND_URL: `http://localhost:${backendPort}`, NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: 'pk_test_checkout_e2e_placeholder' },
      reuseExistingServer: false,
      timeout: 400_000,
    },
  ],
});
