import { expect, test } from '@playwright/test';
import { api, fixture, main, signIn, type Account, type Flight } from './support';

test('the airline moderator can retry cabins for an already-created flight', async ({ page }) => {
  await signIn(page, await fixture<Account>('user', { role: 'AIRLINE_MODERATOR' }));
  let cabinAttempts = 0;
  await page.route('**/api/flights/*/cabins', async route => {
    if (route.request().method() === 'POST' && ++cabinAttempts <= 2) {
      await route.fulfill({ status: 503, json: { message: 'Cabin service unavailable.' } });
      return;
    }
    await route.continue();
  });

  const date = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  await page.goto('/moderator/airline/flights/new');
  const content = main(page);
  await content.getByLabel('Flight number').fill('MS6754');
  await content.getByLabel('From', { exact: true }).selectOption('CAI');
  await content.getByLabel('To', { exact: true }).selectOption('DXB');
  await content.getByLabel('Departure (local time at departure airport)').fill(date + 'T08:00');
  await content.getByLabel('Arrival (local time at arrival airport)').fill(date + 'T14:00');
  await content.getByLabel('Total seats').fill('24');
  await content.getByLabel('Price per passenger (USD)').fill('123.45');
  await content.getByRole('button', { name: 'Create flight' }).click();
  await expect(page).toHaveURL(/\/moderator\/airline\/flights\/[^?]+\?cabinsFailed=1$/);
  await expect(content.getByRole('alert').filter({ hasText: 'Cabins were not saved' })).toBeVisible();

  const save = content.getByRole('button', { name: 'Save cabins', exact: true });
  await content.getByLabel('Total seats').fill('24');
  await content.getByLabel('Price per passenger (USD)').fill('123.45');
  await save.click();
  await expect(content.getByText('Cabin service unavailable.')).toBeVisible();
  await expect(content.getByLabel('Total seats')).toHaveValue('24');
  await save.click();
  await expect(content.getByRole('button', { name: 'Save cabin', exact: true })).toBeVisible();
  await expect(save).toHaveCount(0);

  const flightId = new URL(page.url()).pathname.split('/').at(-1);
  const saved = await api<{ cabins: { cabinClass: string; price: number; totalSeats: number }[] }>(page, 'GET', '/flights/' + flightId);
  expect(saved.status).toBe(200);
  expect(saved.body.cabins).toHaveLength(1);
  expect(saved.body.cabins[0]).toMatchObject({ cabinClass: 'ECONOMY', price: 12345, totalSeats: 24 });
  expect(cabinAttempts).toBe(3);
});

test('a moderator assigned to a different airline cannot manage the flight', async ({ page }) => {
  const flight = await fixture<Flight>('flight', { number: 'MS6755' });
  const airline = await fixture<{ airlineId: string }>('airline', { name: 'Other Test Air', code: 'ZZ' });
  const moderator = await fixture<Account>('user', { role: 'AIRLINE_MODERATOR', assignedAirlineId: airline.airlineId });
  await signIn(page, moderator);
  await page.goto('/moderator/airline/flights/' + flight.flightId);

  const content = main(page);
  await expect(content.getByRole('alert')).toContainText('Flight not found for your airline.');
  await expect(content.getByRole('button', { name: /Save|Cancel flight/ })).toHaveCount(0);
});

/** Creates a flight with one cabin through the form and returns its id and date, then stays on its manage page. */
async function createFlightAndOpenManage(page: import('@playwright/test').Page, number: string) {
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
  await expect(page).toHaveURL(/\/moderator\/airline\/flights\/[^?]+$/);
  await expect(content.getByRole('heading', { name: new RegExp(number) })).toBeVisible();
  return { content, date, flightId: new URL(page.url()).pathname.split('/').at(-1) };
}

test('saving new times keeps the manage page working and shows the new times', async ({ page }) => {
  await signIn(page, await fixture<Account>('user', { role: 'AIRLINE_MODERATOR' }));
  const { content, date, flightId } = await createFlightAndOpenManage(page, 'MS6756');

  await content.getByLabel('Departure (local)').fill(date + 'T10:00');
  await content.getByLabel('Arrival (local)').fill(date + 'T16:00');
  await content.getByRole('button', { name: 'Save times', exact: true }).click();

  // Regression: the PATCH answers with the stored record, which used to crash the page.
  await expect(content.getByRole('status').filter({ hasText: 'Times updated.' })).toBeVisible();
  await expect(content.getByRole('heading', { name: /MS6756/ })).toBeVisible();
  await expect(content.getByLabel('Departure (local)')).toHaveValue(date + 'T10:00');
  await expect(content.getByLabel('Arrival (local)')).toHaveValue(date + 'T16:00');

  const saved = await api<{ departureLocalDateTime: string; arrivalLocalDateTime: string }>(page, 'GET', '/flights/' + flightId);
  expect(saved.status).toBe(200);
  expect(saved.body.departureLocalDateTime.slice(0, 16)).toBe(date + 'T10:00');
  expect(saved.body.arrivalLocalDateTime.slice(0, 16)).toBe(date + 'T16:00');
});

test('saved times are not reported as updated when the page cannot refresh', async ({ page }) => {
  await signIn(page, await fixture<Account>('user', { role: 'AIRLINE_MODERATOR' }));
  const { content, date, flightId } = await createFlightAndOpenManage(page, 'MS6757');

  // From now on the flight cannot be read again, but saving still works.
  await page.route('**/api/flights/*', async route => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ status: 503, json: { message: 'Flight service unavailable.' } });
      return;
    }
    await route.continue();
  });
  await content.getByLabel('Departure (local)').fill(date + 'T10:00');
  await content.getByLabel('Arrival (local)').fill(date + 'T16:00');
  await content.getByRole('button', { name: 'Save times', exact: true }).click();

  await expect(content.getByRole('alert')).toContainText('Your times were saved, but the page could not refresh.');
  await expect(content.getByText('Times updated.')).toHaveCount(0);

  await page.unroute('**/api/flights/*');
  const saved = await api<{ departureLocalDateTime: string }>(page, 'GET', '/flights/' + flightId);
  expect(saved.status).toBe(200);
  expect(saved.body.departureLocalDateTime.slice(0, 16)).toBe(date + 'T10:00');
});
