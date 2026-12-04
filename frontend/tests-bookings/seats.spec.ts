import { expect, test, type Page } from '@playwright/test';
import { api, confirmed, fixture, hold, main, newTraveler, noSidewaysScroll, pay, type Flight } from './support';

// FLT-28 (bonus): Gamila's SeatSelector (PR #193) mounted on the booking page, which loads the seat map and
// saves every flight of the booking together.

type SeatMap = { selections: { flightId: string; passengerId: string; seatNumber: number }[] };

const family = [
  { fullName: 'Nour Hassan', dateOfBirth: '1990-04-12', documentNumber: 'A12345678', type: 'ADULT' },
  { fullName: 'Layla Hassan', dateOfBirth: '2018-06-01', documentNumber: 'C99887766', type: 'CHILD' },
  { fullName: 'Baby Hassan', dateOfBirth: '2025-11-01', documentNumber: 'I11223344', type: 'INFANT' },
];

const leg = (page: Page, name: 'Outbound' | 'Return') => main(page).getByRole('region', { name: new RegExp(`^${name} seats`) });
// The travelers being chosen for are toggle buttons in their own group (aria-pressed), not radios.
const traveler = (region: ReturnType<typeof leg>, name?: RegExp) => region.getByRole('group', { name: 'Choose a seat for' }).getByRole('button', name ? { name } : {});
const seat = (region: ReturnType<typeof leg>, n: number) => region.getByRole('button', { name: new RegExp(`^Seat ${n},`) });

let pageErrors: string[] = [];
test.beforeEach(({ page }) => {
  pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && /hydrat|Minified React/i.test(message.text())) pageErrors.push(message.text()); });
});
test.afterEach(() => { expect(pageErrors).toEqual([]); });

test.describe('FLT-28: seat selection', () => {
  test('a round trip saves both flights together, and changing one never clears the other', async ({ page }) => {
    const outbound = await fixture<Flight>('flight', { days: 60 });
    const inbound = await fixture<Flight>('flight', { from: 'DXB', to: 'CAI', days: 67 });
    await newTraveler(page);
    const id = await hold(page, [outbound, inbound], family);
    await pay(page, 'flight', id);
    await page.goto(`/bookings/flights/${id}`);

    const out = leg(page, 'Outbound');
    const back = leg(page, 'Return');
    await expect(out).toBeVisible();
    // Infants have no seat, so only the adult and the child can be chosen for.
    await expect(traveler(out)).toHaveCount(2);
    await expect(traveler(out, /Baby/)).toHaveCount(0);

    await seat(out, 3).click(); // Nour, then the selector moves on to Layla
    await seat(out, 4).click();
    await traveler(back, /Nour/).click();
    await seat(back, 7).click();
    await main(page).getByRole('button', { name: 'Save seats' }).click();
    await expect(main(page).getByText('Seats saved.')).toBeVisible();

    await page.reload();
    await expect(seat(leg(page, 'Outbound'), 3)).toHaveAttribute('aria-label', /Nour/);
    await expect(seat(leg(page, 'Outbound'), 4)).toHaveAttribute('aria-label', /Layla/);
    await expect(seat(leg(page, 'Return'), 7)).toHaveAttribute('aria-label', /Nour/);

    // Change only the return flight. The outbound seats must survive the save.
    await traveler(leg(page, 'Return'), /Nour/).click();
    await seat(leg(page, 'Return'), 9).click();
    await main(page).getByRole('button', { name: 'Save seats' }).click();
    await expect(main(page).getByText('Seats saved.')).toBeVisible();
    const saved = await api<SeatMap>(page, 'GET', `/flight-bookings/${id}/seat-map`);
    const seats = saved.body.selections.map(({ flightId, seatNumber }) => `${flightId === outbound.flightId ? 'out' : 'back'}:${seatNumber}`).sort();
    expect(seats).toEqual(['back:9', 'out:3', 'out:4']);
  });

  test('a seat another traveler holds is taken, and losing a race reloads the map', async ({ page, browser }) => {
    const flight = await fixture<Flight>('flight', { days: 61 });
    await newTraveler(page);
    const id = await hold(page, [flight]);
    await page.goto(`/bookings/flights/${id}`);
    const region = leg(page, 'Outbound').or(main(page).getByRole('region', { name: /^Your seats/ }));
    await expect(region).toBeVisible();

    const other = await (await browser.newContext()).newPage();
    await newTraveler(other);
    const otherId = await hold(other, [flight]);
    const map = await api<SeatMap & { segments: unknown }>(other, 'GET', `/flight-bookings/${otherId}/seat-map`);
    expect(map.status).toBe(200);
    const booking = await api<{ passengers: { passengerId: string }[] }>(other, 'GET', `/flight-bookings/${otherId}`);
    // The other traveler takes seat 5 after this page loaded its map.
    expect((await api(other, 'PUT', `/flight-bookings/${otherId}/seats`, { selections: [{ flightId: flight.flightId, passengerId: booking.body.passengers[0].passengerId, seatNumber: 5 }] })).status).toBe(200);
    await other.context().close();

    await seat(region, 5).click();
    await main(page).getByRole('button', { name: 'Save seats' }).click();
    await expect(main(page).getByText('Your seats were not saved')).toBeVisible();
    await expect(seat(region, 5)).toHaveAttribute('aria-label', /taken/);
    await seat(region, 6).click();
    await main(page).getByRole('button', { name: 'Save seats' }).click();
    await expect(main(page).getByText('Seats saved.')).toBeVisible();
  });

  test('a booking whose flights have left shows no seat picker', async ({ page }) => {
    const flight = await fixture<Flight>('flight', { days: 2 });
    await newTraveler(page);
    const id = await confirmed(page, [flight]);
    await fixture('departs', { flight: flight.flightId });
    await page.goto(`/bookings/flights/${id}`);
    await expect(main(page).getByRole('heading', { name: 'Seats', exact: true })).toHaveCount(0);
  });

  for (const width of [360, 1440]) {
    test(`fits at ${width} pixels`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const flight = await fixture<Flight>('flight', { days: 62, seats: 40 });
      await newTraveler(page);
      const id = await confirmed(page, [flight]);
      await page.goto(`/bookings/flights/${id}`);
      await expect(main(page).getByRole('button', { name: 'Save seats' })).toBeVisible();
      await noSidewaysScroll(page);
      await page.screenshot({ path: `test-results/bookings-screens/seats-${width}.png`, fullPage: true });
    });
  }
});
