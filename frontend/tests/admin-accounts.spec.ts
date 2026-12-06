import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';

// Person 2 (Arwa): /admin and /admin/accounts against the real Nest app and its disposable
// database (scripts/auth-backend.cjs). Every identity here is a disposable fixture account.
// Each test registers its own traveler, so it never changes the shared fixture accounts.
const fixturePassword = 'M2SmokeOnly2026';
const frontendOrigin = 'http://localhost:3101';

test.describe.configure({ timeout: 120_000 });

function responseFor(page: Page, path: string, method: string) {
  return page.waitForResponse((response) =>
    new URL(response.url()).pathname === path && response.request().method() === method,
  );
}

async function submitLogin(page: Page, email: string, value: string) {
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(value);
  const response = responseFor(page, '/api/auth/login', 'POST');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  return response;
}

/** A brand-new traveler created through the real registration API. */
async function registerTraveler(page: Page, name: string) {
  const email = `m2-admin-target-${randomUUID()}@example.test`;
  const password = 'M2TravelerOnly2026';
  await page.goto('/login');
  const status = await page.evaluate(async (body) => {
    const response = await fetch('/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return response.status;
  }, { name, email, password, termsAccepted: true });
  expect(status).toBe(201);
  return { email, password, name };
}

async function adminPage(browser: Browser) {
  const context = await browser.newContext({ baseURL: frontendOrigin });
  const page = await context.newPage();
  await page.goto('/login');
  expect((await submitLogin(page, 'smoke-administrator@example.test', fixturePassword)).status()).toBe(200);
  await expect(page).toHaveURL(`${frontendOrigin}/admin`);
  return { page, close: () => context.close() };
}

/** Opens /admin/accounts filtered to one email and returns that single table row. */
async function accountRow(page: Page, email: string) {
  await page.goto(`/admin/accounts?search=${encodeURIComponent(email)}`);
  const table = page.getByRole('table', { name: 'Accounts' });
  await expect(table.locator('tbody tr')).toHaveCount(1);
  return table.locator('tbody tr').first();
}

test('ACC-07a: an admin sets a temporary password in /admin/accounts and the user must change it at next sign-in', async ({ page, browser }) => {
  const target = await registerTraveler(page, 'Reset Target');
  const temporaryPassword = 'M2Temporary2026';
  const newPassword = 'M2Chosen2026';
  const admin = await adminPage(browser);
  try {
    const row = await accountRow(admin.page, target.email);
    await row.getByRole('button', { name: 'Reset password for Reset Target' }).click();
    const dialog = admin.page.getByRole('dialog', { name: 'Set a temporary password for Reset Target' });
    await dialog.getByLabel('Temporary password').fill('password');
    await dialog.getByRole('button', { name: 'Set temporary password' }).click();
    await expect(dialog.getByText('Use 8–128 characters with at least one letter and one number.')).toBeVisible();
    await dialog.getByLabel('Temporary password').fill(temporaryPassword);
    const resetResponse = admin.page.waitForResponse((response) => /\/api\/admin\/users\/[a-f\d]{24}\/reset-password$/.test(new URL(response.url()).pathname));
    await dialog.getByRole('button', { name: 'Set temporary password' }).click();
    expect((await resetResponse).status()).toBe(204);
    await expect(admin.page.getByText(/Temporary password set for Reset Target/)).toBeVisible();
    await row.getByRole('button', { name: 'Reset password for Reset Target' }).click();
    await expect(dialog.getByLabel('Temporary password')).toHaveValue('');
    await admin.page.keyboard.press('Escape');

    // GEN-07: the reset is in the audit log (it never contains the password).
    const audit = await admin.page.evaluate(async () => (await fetch('/api/admin/audit-logs?action=PASSWORD_RESET')).json()) as { items: { action: string; details?: string }[] };
    expect(audit.items.length).toBeGreaterThan(0);
    expect(JSON.stringify(audit)).not.toContain(temporaryPassword);
  } finally {
    await admin.close();
  }

  // The old password no longer works; the temporary one only opens the forced-change screen.
  await page.goto('/login');
  expect((await submitLogin(page, target.email, target.password)).status()).toBe(401);
  await page.goto('/login');
  const login = await submitLogin(page, target.email, temporaryPassword);
  expect(login.status()).toBe(200);
  expect(await login.json()).toEqual({ passwordChangeRequired: true });
  await expect(page).toHaveURL(/\/account\/security\?required=1/);
  expect((await page.request.get('/api/users/me')).status()).toBe(401);
  await page.getByLabel('Current password', { exact: true }).fill(temporaryPassword);
  await page.getByLabel('New password', { exact: true }).fill(newPassword);
  const confirm = page.getByLabel('Confirm new password', { exact: true });
  if (await confirm.count()) await confirm.fill(newPassword);
  const changed = responseFor(page, '/api/auth/change-password', 'PATCH');
  await page.getByRole('button', { name: 'Change password', exact: true }).click();
  expect((await changed).status()).toBe(204);
  await expect(page).toHaveURL(/\/login\?passwordChanged=1/);
  expect((await submitLogin(page, target.email, newPassword)).status()).toBe(200);
  await expect(page).toHaveURL(`${frontendOrigin}/workspace/traveler`);
});

test('ACC-16: an admin suspends and reactivates a traveler from /admin/accounts; a suspended traveler cannot sign in', async ({ page, browser }) => {
  const target = await registerTraveler(page, 'Suspend Target');
  const admin = await adminPage(browser);
  try {
    const row = await accountRow(admin.page, target.email);
    await row.getByRole('button', { name: 'Suspend Suspend Target' }).click();
    const dialog = admin.page.getByRole('dialog', { name: 'Suspend Suspend Target?' });
    await dialog.getByLabel('Reason (optional)').fill('Browser check of ACC-16');
    await dialog.getByRole('button', { name: 'Suspend account' }).click();
    await expect(admin.page.getByText('Suspend Target is suspended.')).toBeVisible();
    await expect(row.getByText('Suspended', { exact: true })).toBeVisible();

    await page.goto('/login');
    expect((await submitLogin(page, target.email, target.password)).status()).toBe(403);

    await row.getByRole('button', { name: 'Reactivate Suspend Target' }).click();
    await admin.page.getByRole('dialog', { name: 'Reactivate Suspend Target?' }).getByRole('button', { name: 'Reactivate account' }).click();
    await expect(admin.page.getByText('Suspend Target is active again.')).toBeVisible();
    await expect(row.getByText('Active', { exact: true })).toBeVisible();

    // GEN-07: both actions are in the audit log, the suspension with its reason.
    const audit = await admin.page.evaluate(async () => (await fetch('/api/admin/audit-logs?targetType=USER')).json()) as { items: { action: string; details?: string }[] };
    const actions = audit.items.map(item => item.action);
    expect(actions).toContain('ACCOUNT_SUSPENDED');
    expect(actions).toContain('ACCOUNT_REACTIVATED');
  } finally {
    await admin.close();
  }

  await page.goto('/login');
  expect((await submitLogin(page, target.email, target.password)).status()).toBe(200);

  // GEN-01: the traveler received both notifications.
  const inbox = await page.evaluate(async () => (await fetch('/api/notifications')).json()) as { items: { type: string }[] };
  expect(inbox.items.map(item => item.type)).toEqual(expect.arrayContaining(['ACCOUNT_SUSPENDED', 'ACCOUNT_REACTIVATED']));
});

test('admin role guard: /admin pages are for administrators only, and administrators get no actions', async ({ page, browser }) => {
  // Guest: sent to sign in and back to the same filtered admin page.
  await page.goto('/admin/accounts?status=ACTIVE');
  await expect(page).toHaveURL(/\/login\?returnTo=/);

  // Traveler: page shows Access denied and the API refuses with 403.
  await page.goto('/login');
  expect((await submitLogin(page, 'smoke-traveler@example.test', fixturePassword)).status()).toBe(200);
  for (const path of ['/admin', '/admin/accounts']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: 'Access denied', exact: true })).toBeVisible();
  }
  expect((await page.request.get('/api/admin/accounts')).status()).toBe(403);

  // Administrator: /admin landing and the accounts list; an administrator row has no actions.
  const admin = await adminPage(browser);
  try {
    await admin.page.goto('/admin');
    await expect(admin.page.getByRole('heading', { name: /^Welcome,/ })).toBeVisible();
    const row = await accountRow(admin.page, 'smoke-administrator@example.test');
    await expect(row.getByText('No actions')).toBeVisible();
    await expect(row.getByRole('button')).toHaveCount(0);
    await admin.page.setViewportSize({ width: 360, height: 800 });
    expect(await admin.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    await admin.close();
  }
});

test('account switch: a loaded admin page and its actions disappear when another account signs in in this browser', async ({ browser }) => {
  const admin = await adminPage(browser);
  const page = admin.page;
  // Switch the cookies of this browser without focusing the tab, as a sign-in in a second tab would.
  const switchTo = async (email: string) => {
    const response = await page.request.post('/api/auth/login', { headers: { Origin: frontendOrigin }, data: { email, password: fixturePassword } });
    expect(response.status()).toBe(200);
  };
  const regainFocus = () => page.evaluate(() => window.dispatchEvent(new Event('focus')));
  try {
    await page.goto('/admin/accounts');
    const table = page.getByRole('table', { name: 'Accounts' });
    await expect(table.locator('tbody tr').first()).toBeVisible();
    await page.getByRole('button', { name: /^Suspend / }).first().click();
    await expect(page.getByRole('dialog')).toBeVisible();

    // A traveler signs in: the admin data, the action buttons and the open dialog go away, and the
    // page is rendered again for the traveler, who is not allowed to see it.
    await switchTo('smoke-traveler@example.test');
    await regainFocus();
    await expect(table).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^(Suspend|Reactivate|Reset password) / })).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Access denied', exact: true })).toBeVisible();

    // The administrator signs in again: the page shows the admin view again.
    await switchTo('smoke-administrator@example.test');
    await regainFocus();
    await expect(table.locator('tbody tr').first()).toBeVisible();

    // Signed out elsewhere: the page is hidden and the visitor is sent to sign in.
    expect((await page.request.post('/api/auth/logout', { headers: { Origin: frontendOrigin } })).status()).toBeLessThan(300);
    await regainFocus();
    await expect(page).toHaveURL(/\/login\?/);
    await expect(table).toHaveCount(0);
  } finally {
    await admin.close();
  }
});

test('GEN-02: admin date ranges explain the error on both fields', async ({ browser }) => {
  const admin = await adminPage(browser);
  const page = admin.page;
  try {
    const filters = [
      { path: '/admin/bookings', fromLabel: 'Travel from', toLabel: 'Travel to' },
      { path: '/admin/audit-logs', fromLabel: 'From', toLabel: 'To' },
      { path: '/admin/analytics', fromLabel: 'Confirmed from', toLabel: 'Confirmed to' },
    ];
    for (const { path, fromLabel, toLabel } of filters) {
      await page.goto(`${path}?from=2024-01-10&to=2024-01-05`);
      const form = page.getByRole('search');
      const from = form.getByLabel(fromLabel, { exact: true });
      const to = form.getByLabel(toLabel, { exact: true });
      await expect(from).toHaveAttribute('aria-invalid', 'true');
      await expect(from).toHaveAccessibleDescription('Choose a start date on or before the end date.');
      await expect(to).toHaveAttribute('aria-invalid', 'true');
      await expect(to).toHaveAccessibleDescription('Choose an end date on or after the start date.');
    }

    await page.goto('/admin/analytics?from=2023-01-01&to=2024-01-06');
    const form = page.getByRole('search');
    const from = form.getByLabel('Confirmed from', { exact: true });
    const to = form.getByLabel('Confirmed to', { exact: true });
    await expect(from).toHaveAttribute('aria-invalid', 'true');
    await expect(from).toHaveAccessibleDescription(/later start date.*366 days/);
    await expect(to).toHaveAttribute('aria-invalid', 'true');
    await expect(to).toHaveAccessibleDescription(/earlier end date.*366 days/);

    await from.fill('2024-01-01');
    await form.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(from).toHaveAttribute('aria-invalid', 'false');
    await expect(to).toHaveAttribute('aria-invalid', 'false');
  } finally {
    await admin.close();
  }
});
