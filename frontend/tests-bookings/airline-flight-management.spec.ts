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
