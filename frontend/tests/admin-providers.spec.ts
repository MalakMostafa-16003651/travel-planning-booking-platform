import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

// Person 2 (Arwa): /admin/providers with Gamila's AirlineCreateForm (#193) and Lama's HotelCreateForm
// (#164), against the real Nest app and its disposable database (scripts/auth-backend.cjs, with the
// official reference cities).
const fixturePassword = 'M2SmokeOnly2026';
const frontendOrigin = 'http://localhost:3101';

test.describe.configure({ timeout: 120_000 });

async function signInAsAdmin(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill('smoke-administrator@example.test');
  await page.getByLabel('Password', { exact: true }).fill(fixturePassword);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(`${frontendOrigin}/admin`);
}

test('ACC-15: an admin adds a hotel from /admin/providers and it appears first in the Hotels list', async ({ page }) => {
  await signInAsAdmin(page);

  // Start from a filtered list that cannot show the new hotel, to prove the list is shown again.
  await page.goto('/admin/providers?type=hotel&search=no-such-hotel');
  await expect(page.getByText('No hotels match these filters').filter({ visible: true })).toBeVisible();

  const name = `M2 Admin Hotel ${randomUUID().slice(0, 8)}`;
  await page.getByRole('button', { name: 'Add a hotel' }).click();
  const form = page.getByRole('form', { name: 'Create a hotel' });

  // Lama's form checks required fields before sending.
  await form.getByRole('button', { name: 'Create hotel' }).click();
  await expect(form.getByText('Enter the hotel name.')).toBeVisible();

  await form.getByLabel('Hotel name').fill(name);
  await form.getByLabel('City').selectOption({ label: 'Cairo' });
  await form.getByLabel('Address').fill('1 Corniche El Nil');
  const created = page.waitForResponse(response => new URL(response.url()).pathname === '/api/hotels' && response.request().method() === 'POST');
  await form.getByRole('button', { name: 'Create hotel' }).click();
  const response = await created;
  expect(response.status()).toBe(201);
  const hotelId = (await response.json() as { _id: string })._id;

  await expect(page.getByRole('status').filter({ hasText: `${name} in Cairo was added.` })).toBeVisible();
  await expect(form).toHaveCount(0);
  await expect(page).toHaveURL(`${frontendOrigin}/admin/providers?type=hotel`);
  const firstRow = page.getByRole('table', { name: 'Hotels' }).locator('tbody tr').first();
  await expect(firstRow).toContainText(name);
  await expect(firstRow).toContainText('Active');

  // GEN-07: the creation is in the audit log.
  const audit = await page.evaluate(async () => (await fetch('/api/admin/audit-logs?action=HOTEL_CREATED')).json()) as { items: { targetId: string }[] };
  expect(audit.items.map(entry => entry.targetId)).toContain(hotelId);
});

test('ACC-15: an admin adds an airline from /admin/providers and it appears first in the Airlines list', async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto('/admin/providers?type=airline&search=no-such-airline');
  await expect(page.getByText('No airlines match these filters').filter({ visible: true })).toBeVisible();

  const suffix = randomUUID().replace(/[^0-9a-f]/g, '').slice(0, 5).toUpperCase();
  const code = `Z${suffix}`;
  const name = `M2 Admin Air ${suffix}`;
  await page.getByRole('button', { name: 'Add an airline' }).click();
  const form = page.getByRole('form', { name: 'Create airline' });

  // Gamila's form checks the code before sending.
  await form.getByLabel('Airline name').fill(name);
  await form.getByLabel('Airline code').fill('!');
  await form.getByRole('button', { name: 'Create airline' }).click();
  await expect(form.getByText('Use 2 to 8 capital letters or digits, for example MS.')).toBeVisible();

  await form.getByLabel('Airline code').fill(code.toLowerCase());
  await expect(form.getByLabel('Airline code')).toHaveValue(code);
  const created = page.waitForResponse(response => new URL(response.url()).pathname === '/api/airlines' && response.request().method() === 'POST');
  await form.getByRole('button', { name: 'Create airline' }).click();
  const response = await created;
  expect(response.status()).toBe(201);
  const airlineId = (await response.json() as { _id: string })._id;

  await expect(page.getByRole('status').filter({ hasText: `${name} (${code}) was added.` })).toBeVisible();
  await expect(page).toHaveURL(`${frontendOrigin}/admin/providers?type=airline`);
  const firstRow = page.getByRole('table', { name: 'Airlines' }).locator('tbody tr').first();
  await expect(firstRow).toContainText(name);
  await expect(firstRow).toContainText(code);

  // A second airline with the same code is refused inside the form.
  await page.getByRole('button', { name: 'Add an airline' }).click();
  await form.getByLabel('Airline name').fill(`${name} copy`);
  await form.getByLabel('Airline code').fill(code);
  await form.getByRole('button', { name: 'Create airline' }).click();
  await expect(form.getByText('An airline with this code already exists.')).toBeVisible();

  const audit = await page.evaluate(async () => (await fetch('/api/admin/audit-logs?action=AIRLINE_CREATED')).json()) as { items: { targetId: string }[] };
  expect(audit.items.map(entry => entry.targetId)).toContain(airlineId);
});
