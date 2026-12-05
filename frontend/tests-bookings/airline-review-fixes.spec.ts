import { expect, test, type Page } from '@playwright/test';
import { fixture, main, signIn, type Account } from './support';

// PR #224 review items: blank Max extra bags, one Passengers link per flight, flights beyond the first ten,
// passenger rows bound to the selected flight, and policy saves bound to the account that loaded the form.
const ID_A = 'a'.repeat(24);
const ID_B = 'b'.repeat(24);

function flightJson(id: string, n: number) {
  return {
    flightId: id, flightNumber: `TS${String(n).padStart(4, '0')}`, airlineId: 'x', status: 'SCHEDULED',
    departureAirport: { code: 'CAI', name: 'Cairo', city: 'Cairo', country: 'Egypt', timeZone: 'Africa/Cairo' },
    arrivalAirport: { code: 'DXB', name: 'Dubai', city: 'Dubai', country: 'UAE', timeZone: 'Asia/Dubai' },
    departureLocalDateTime: '2027-01-10T08:00', arrivalLocalDateTime: '2027-01-10T14:00',
    departureUtc: '2027-01-10T06:00:00.000Z', arrivalUtc: '2027-01-10T10:00:00.000Z',
    cabins: [{ cabinId: 'c' + id.slice(1), cabinClass: 'ECONOMY', totalSeats: 20, seatsRemaining: 7, price: 12345 }],
  };
}

test('clearing Max extra bags shows a field error and sends no PATCH', async ({ page }) => {
  await signIn(page, await fixture<Account>('user', { role: 'AIRLINE_MODERATOR' }));
  let saves = 0;
  page.on('request', r => { if (r.method() === 'PATCH' && r.url().includes('/airlines/me/policies')) saves++; });
  await page.goto('/moderator/airline/policies');
  const content = main(page);
  await content.getByLabel('Price per extra bag (USD)').fill('10');
  await content.getByLabel('Max extra bags per passenger').fill('');
  await content.getByRole('button', { name: 'Save policies' }).click();
  await expect(content.getByText('Whole number, 0 or more.', { exact: true })).toBeVisible();
  expect(saves).toBe(0);
});

test('a policy save names the account that loaded the form', async ({ page }) => {
  const account = await fixture<Account>('user', { role: 'AIRLINE_MODERATOR' });
  await signIn(page, account);
  await page.goto('/moderator/airline/policies');
  const content = main(page);
  await expect(content.getByLabel('Price per extra bag (USD)')).toBeVisible();
  const me = await (await page.request.get('/api/auth/me')).json();
  const saved = page.waitForRequest(r => r.method() === 'PATCH' && r.url().includes('/api/airlines/me/policies'));
  await content.getByLabel('Price per extra bag (USD)').fill('12.5');
  await content.getByLabel('Max extra bags per passenger').fill('1');
  await content.getByRole('button', { name: 'Save policies' }).click();
  expect((await saved).headers()['x-expected-user-id']).toBe(me.userId);
});

test('a save from a form whose account has changed is refused', async ({ page }) => {
  await signIn(page, await fixture<Account>('user', { role: 'AIRLINE_MODERATOR' }));
  await page.goto('/moderator/airline/policies');
  const content = main(page);
  await expect(content.getByLabel('Price per extra bag (USD)')).toBeVisible();
  // Another account signs in on the same browser profile; the open form must not save for it.
  const airline = await fixture<{ airlineId: string }>('airline', { name: 'Switch Air', code: 'ZW' });
  const other = await fixture<Account>('user', { role: 'AIRLINE_MODERATOR', assignedAirlineId: airline.airlineId });
  // Same browser context, so the cookies are shared: this replaces the first tab's session.
  const second = await page.context().newPage();
  await signIn(second, other);
  await second.close();
  const saved = page.waitForResponse(r => r.url().includes('/api/airlines/me/policies') && r.request().method() === 'PATCH');
  await content.getByLabel('Price per extra bag (USD)').fill('99');
  await content.getByLabel('Max extra bags per passenger').fill('3');
  await content.getByRole('button', { name: 'Save policies' }).click();
  expect((await saved).status()).toBe(409);
});

/** Creates a flight through the moderator's own form, so it belongs to this moderator. */
async function createFlight(page: Page, number: string) {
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
  await expect(page).toHaveURL(/\/moderator\/airline\/flights\/(?!new)[^/?]+$/);
  await expect(content.getByRole('heading', { name: new RegExp(number) })).toBeVisible();
}

test('every flight has exactly one Passengers link', async ({ page }) => {
  await signIn(page, await fixture<Account>('user', { role: 'AIRLINE_MODERATOR' }));
  await createFlight(page, 'MS6811');
  await createFlight(page, 'MS6812');
  await page.goto('/moderator/airline/flights');
  const content = main(page);
    // One Manage link per flight, so exactly one Passengers link per flight means the counts match
  // and no Passengers link points to the same flight twice.
  await expect(content.getByRole('link', { name: 'Manage' }).first()).toBeVisible();
  const manage = await content.getByRole('link', { name: 'Manage' }).count();
  expect(manage).toBeGreaterThanOrEqual(2);
  await expect(content.getByRole('link', { name: 'Passengers' })).toHaveCount(manage);
  const hrefs = await content.getByRole('link', { name: 'Passengers' }).evaluateAll(links => links.map(l => l.getAttribute('href')));
  expect(new Set(hrefs).size).toBe(hrefs.length);
});

test('a flight on the second selector page is reachable and shows remaining seats', async ({ page }) => {
  await signIn(page, await fixture<Account>('user', { role: 'AIRLINE_MODERATOR' }));
  const all = Array.from({ length: 11 }, (_, i) => flightJson(i === 10 ? ID_B : (String.fromCharCode(97 + i).repeat(24)), i + 1));
  await page.route('**/api/flights/mine*', route => {
    const p = Number(new URL(route.request().url()).searchParams.get('page') ?? '1');
    route.fulfill({ json: { items: all.slice((p - 1) * 10, p * 10), page: p, pageSize: 10, total: 11, totalPages: 2 } });
  });
  await page.route('**/api/flights/*/bookings*', route => route.fulfill({ json: { items: [], page: 1, pageSize: 10, total: 0 } }));
  await page.goto('/moderator/airline/passengers?flightId=' + ID_B);
  const content = main(page);
  await expect(content.getByLabel('Flight')).toHaveValue(ID_B);
  await expect(content.getByLabel('Flight')).toContainText('TS0011');
  await expect(content.getByText('7 left', { exact: false })).toBeVisible();
});

test('rows of the previous flight are cleared while the next loads, and after a failed load', async ({ page }) => {
  await signIn(page, await fixture<Account>('user', { role: 'AIRLINE_MODERATOR' }));
  await page.route('**/api/flights/mine*', route => route.fulfill({ json: { items: [flightJson(ID_A, 1), flightJson(ID_B, 2)], page: 1, pageSize: 10, total: 2, totalPages: 1 } }));
  const row = (ref: string) => ({ flightBookingId: ref, bookingReference: ref, passengerNames: ['Nour Hassan'], cabinClass: 'ECONOMY', seatCount: 1, status: 'CONFIRMED' });
  await page.route(`**/api/flights/${ID_A}/bookings*`, route => route.fulfill({ json: { items: [row('AAAAAAAA')], page: 1, pageSize: 10, total: 1 } }));
  await page.route(`**/api/flights/${ID_B}/bookings*`, async route => {
    await new Promise(r => setTimeout(r, 1500));
    await route.fulfill({ status: 503, json: { message: 'Service unavailable' } });
  });
  await page.goto('/moderator/airline/passengers?flightId=' + ID_A);
  const content = main(page);
  await expect(content.getByText('AAAAAAAA')).toBeVisible();
  await content.getByLabel('Flight').selectOption(ID_B);
  // While B loads, A's rows and CSV button are gone.
  await expect(content.getByText('AAAAAAAA')).toHaveCount(0);
  await expect(content.getByRole('button', { name: 'Download CSV' })).toHaveCount(0);
  // After B fails, still nothing from A.
  await expect(content.getByRole('alert')).toBeVisible();
  await expect(content.getByText('AAAAAAAA')).toHaveCount(0);
  await expect(content.getByRole('button', { name: 'Download CSV' })).toHaveCount(0);
});
