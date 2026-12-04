import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { api, confirmed, fixture, main, newTraveler, signIn, type Account, type Flight } from './support';

// FLT-29: the airline moderator's passenger and booking list per flight, with CSV export, on the disposable backend.
const baseURL = 'http://localhost:3111';

/** Creates a flight with one Economy cabin through the moderator's own form, so the flight belongs to this moderator. */
async function createFlight(page: Page, number: string): Promise<Flight> {
  const date = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  await page.goto('/moderator/airline/flights/new');
  const content = main(page);
  await content.getByLabel('Flight number').fill(number);
  await content.getByLabel('From', { exact: true }).selectOption('CAI');
  await content.getByLabel('To', { exact: true }).selectOption('DXB');
  await content.getByLabel('Departure (local time at departure airport)').fill(date + 'T08:00');
  await content.getByLabel('Arrival (local time at arrival airport)').fill(date + 'T14:00');
  await content.getByLabel('Total seats').fill('24');
  await content.getByLabel('Price per passenger (USD)').fill('123.45');
  await content.getByRole('button', { name: 'Create flight' }).click();
  // Wait for the Manage page itself: the address also matches /flights/new until the redirect happens.
  await expect(page).toHaveURL(/\/moderator\/airline\/flights\/(?!new)[^/?]+$/);
  await expect(content.getByRole('heading', { name: new RegExp(number) })).toBeVisible();
  const flightId = new URL(page.url()).pathname.split('/').at(-1)!;
  const detail = await api<{ cabins: { cabinId: string }[] }>(page, 'GET', `/flights/${flightId}`);
  expect(detail.status).toBe(200);
  return { flightId, cabinId: detail.body.cabins[0].cabinId, date, flightNumber: number };
}

test('the passenger list shows a confirmed booking and the CSV download contains it', async ({ page, browser }) => {
  await signIn(page, await fixture<Account>('user', { role: 'AIRLINE_MODERATOR' }));
  const flight = await createFlight(page, 'MS6802');

  // A traveler books and pays for that flight.
  const travelerContext = await browser.newContext({ baseURL });
  const traveler = await travelerContext.newPage();
  await newTraveler(traveler);
  await confirmed(traveler, [flight]);
  await travelerContext.close();

  await page.goto('/moderator/airline/passengers?flightId=' + flight.flightId);
  const content = main(page);
  await expect(content.getByRole('table')).toBeVisible();
  const row = content.getByRole('row').filter({ hasText: 'Nour Hassan' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Economy');
  const reference = (await row.getByRole('cell').first().innerText()).trim();
  expect(reference).toMatch(/^[A-Z2-9]{8}$/);

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    content.getByRole('button', { name: 'Download CSV' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe(`passengers-${flight.flightId}.csv`);
  const csv = await readFile(await download.path(), 'utf8');
  expect(csv).toContain(reference);
  expect(csv).toContain('Nour Hassan');
});

test('a flight without bookings says so, and another airline cannot read its bookings or CSV', async ({ page, browser }) => {
  await signIn(page, await fixture<Account>('user', { role: 'AIRLINE_MODERATOR' }));
  const flight = await createFlight(page, 'MS6803');

  await page.goto('/moderator/airline/passengers?flightId=' + flight.flightId);
  await expect(main(page).getByText('No bookings yet')).toBeVisible();
  await expect(main(page).getByRole('button', { name: 'Download CSV' })).toHaveCount(0);

  const airline = await fixture<{ airlineId: string }>('airline', { name: 'Other Passenger Air', code: 'ZQ' });
  const otherAccount = await fixture<Account>('user', { role: 'AIRLINE_MODERATOR', assignedAirlineId: airline.airlineId });
  const context = await browser.newContext({ baseURL });
  const other = await context.newPage();
  await signIn(other, otherAccount);
  const list = await api(other, 'GET', `/flights/${flight.flightId}/bookings`);
  expect(list.status).toBeGreaterThanOrEqual(400);
  const csv = await api(other, 'GET', `/flights/${flight.flightId}/bookings/export.csv`);
  expect(csv.status).toBeGreaterThanOrEqual(400);
  await context.close();
});
