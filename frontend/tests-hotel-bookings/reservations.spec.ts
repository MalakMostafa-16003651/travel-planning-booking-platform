import { expect, test, type Page } from '@playwright/test';
import { api, dollars, fixture, hold, main, newTraveler, pay, signIn, type Account, type Hotel } from './support';

// HTL-17, HTL-20 and HTL-21 on /bookings/hotels and /bookings/hotels/[id], against the real Nest app, the real
// payment endpoints and Stripe's signed webhook (only Stripe's network calls are faked).
const SCREENS = 'test-results/hotel-bookings/screens';
const TOTAL = 3 * 12500 + 3 * 18000; // Default fixture hotel: two rooms, three nights.

type Booking = { hotelBookingId: string; status: string; bookingReference?: string; refundAmount?: number; paymentId?: string };

async function booking(page: Page, id: string) {
  const read = await api<Booking>(page, 'GET', `/hotel-bookings/${id}`);
  expect(read.status).toBe(200);
  return read.body;
}

async function confirmedBooking(page: Page) {
  const hotel = await fixture<Hotel>('hotel');
  const id = await hold(page, hotel);
  await pay(page, id);
  await expect.poll(async () => (await booking(page, id)).status).toBe('CONFIRMED');
  return { hotel, id };
}

test('a pending hold shows the server timer and the payment link, then ends without a reference (HTL-18, HTL-20)', async ({ page }) => {
  await newTraveler(page);
  const hotel = await fixture<Hotel>('hotel');
  const id = await hold(page, hotel);

  await page.goto(`/bookings/hotels/${id}`);
  await expect(main(page).getByRole('heading', { name: hotel.hotelName })).toBeVisible();
  await expect(main(page).getByText('Payment pending', { exact: true }).first()).toBeVisible();
  await expect(main(page).getByText('Your rooms are held for')).toBeVisible();
  await expect(main(page).getByRole('timer')).toHaveText(/^(10:00|9:\d\d)$/);
  await expect(main(page).getByRole('link', { name: `Continue to payment · ${dollars(TOTAL)}` })).toHaveAttribute('href', `/checkout/hotel/${id}`);
  await expect(main(page).getByText('Given once your payment is confirmed')).toBeVisible();
  await expect(main(page).getByText(/HTL-[0-9A-F]{16}/)).toHaveCount(0);
  await expect(main(page).getByText(dollars(TOTAL), { exact: true })).toBeVisible();
  await page.screenshot({ path: `${SCREENS}/details-pending.png`, fullPage: true });

  await fixture('hold-ends', { booking: id });
  await page.reload();
  await expect(main(page).getByText('Your hold ended')).toBeVisible();
  await expect(main(page).getByText('Expired', { exact: true }).first()).toBeVisible();
  await expect(main(page).getByRole('link', { name: /Continue to payment/ })).toHaveCount(0);
  await expect(main(page).getByRole('link', { name: 'Choose rooms again' })).toHaveAttribute('href', `/hotels/${hotel.hotelId}`);
});

test('after the signed payment webhook the page confirms and shows the reference and payment status (HTL-17)', async ({ page }) => {
  await newTraveler(page);
  const { id } = await confirmedBooking(page);
  const stored = await booking(page, id);
  expect(stored.bookingReference).toMatch(/^HTL-[0-9A-F]{16}$/);

  await page.goto(`/bookings/hotels/${id}`);
  await expect(main(page).getByText('Your reservation is confirmed')).toBeVisible();
  await expect(main(page).getByText(stored.bookingReference!)).toBeVisible();
  await expect(main(page).getByText('Confirmed', { exact: true }).first()).toBeVisible();
  await expect(main(page).getByText('Paid', { exact: true })).toBeVisible();
  // One visible "Payment" heading (Hicham's h3); the section's h2 is for screen readers only.
  await expect(main(page).getByRole('heading', { level: 2, name: 'Payment and refund' })).toHaveClass(/sr-only/);
  await expect(main(page).getByRole('heading', { level: 3, name: 'Payment', exact: true })).toBeVisible();
  await expect(main(page).getByText('1 adult · 3 nights × EGP 125.00')).toBeVisible();
  await expect(main(page).getByRole('timer')).toHaveCount(0);
  await page.screenshot({ path: `${SCREENS}/details-confirmed.png`, fullPage: true });
});

test('the whole reservation is cancelled once from the server quote, with the refund shown (HTL-21)', async ({ page }) => {
  await newTraveler(page);
  const { id } = await confirmedBooking(page);
  const cancels: string[] = [];
  page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith(`/api/hotel-bookings/${id}/cancel`)) cancels.push(request.postData() ?? ''); });

  await page.goto(`/bookings/hotels/${id}`);
  await main(page).getByRole('button', { name: 'Check my refund' }).click();
  const quote = main(page).getByRole('status').filter({ hasText: 'Your refund if you cancel now' });
  await expect(quote).toContainText(dollars(TOTAL));
  await expect(quote).toContainText(`100% of ${dollars(TOTAL)}`);
  await main(page).getByRole('button', { name: 'Cancel reservation' }).click();
  const dialog = page.getByRole('dialog', { name: 'Cancel the whole reservation?' });
  await expect(dialog).toContainText(`You get ${dollars(TOTAL)} back`);
  await expect(dialog.getByRole('button', { name: 'Keep reservation' })).toBeFocused();
  await page.screenshot({ path: `${SCREENS}/details-cancel-dialog.png` });
  await dialog.getByRole('button', { name: 'Yes, cancel reservation' }).click();

  await expect(main(page).getByText('You cancelled this reservation')).toBeVisible();
  await expect(main(page).getByText(`Refund: ${dollars(TOTAL)}.`)).toBeVisible();
  await expect(main(page).getByRole('button', { name: 'Check my refund' })).toHaveCount(0);
  expect(cancels).toHaveLength(1);
  const sent = JSON.parse(cancels[0]) as Record<string, unknown>;
  expect(Object.keys(sent).sort()).toEqual(['confirmed', 'quoteToken']);
  expect(sent.confirmed).toBe(true);
  const stored = await booking(page, id);
  expect(stored.status).toBe('CANCELLED');
  expect(stored.refundAmount).toBe(TOTAL);
  await expect(main(page).getByText(/Refund pending|Refunded/).first()).toBeVisible();
});

test('an expired quote is replaced by a fresh one and nothing is cancelled until the traveler confirms again (HTL-21)', async ({ page }) => {
  await newTraveler(page);
  const { id } = await confirmedBooking(page);
  await page.goto(`/bookings/hotels/${id}`);
  await main(page).getByRole('button', { name: 'Check my refund' }).click();
  await expect(main(page).getByText('Your refund if you cancel now')).toBeVisible();

  // Send a well-formed but outdated token once, as an old tab would after five minutes.
  let tampered = false;
  await page.route(`**/api/hotel-bookings/${id}/cancel`, async route => {
    if (tampered) return route.continue();
    tampered = true;
    await route.continue({ postData: JSON.stringify({ confirmed: true, quoteToken: `1000000000000.${'0'.repeat(64)}` }) });
  });
  await main(page).getByRole('button', { name: 'Cancel reservation' }).click();
  const dialog = page.getByRole('dialog', { name: 'Cancel the whole reservation?' });
  await dialog.getByRole('button', { name: 'Yes, cancel reservation' }).click();
  await expect(dialog.getByRole('alert')).toContainText('The refund quote expired. Nothing was cancelled.');
  expect((await booking(page, id)).status).toBe('CONFIRMED');
  await expect(main(page).getByText('Your refund quote had expired, so we checked it again.')).toBeVisible();

  await dialog.getByRole('button', { name: 'Yes, cancel reservation' }).click();
  await expect(main(page).getByText('You cancelled this reservation')).toBeVisible();
  expect((await booking(page, id)).status).toBe('CANCELLED');
});

test('a lost cancel answer re-reads the server instead of claiming nothing changed (HTL-21)', async ({ page }) => {
  await newTraveler(page);
  const { id } = await confirmedBooking(page);
  await page.goto(`/bookings/hotels/${id}`);

  // 1. The request never reaches the server (network drop): the page checks and says it is still confirmed.
  await main(page).getByRole('button', { name: 'Check my refund' }).click();
  await expect(main(page).getByText('Your refund if you cancel now')).toBeVisible();
  await page.route(`**/api/hotel-bookings/${id}/cancel`, route => route.abort('connectionreset'), { times: 1 });
  await main(page).getByRole('button', { name: 'Cancel reservation' }).click();
  const dialog = page.getByRole('dialog', { name: 'Cancel the whole reservation?' });
  await dialog.getByRole('button', { name: 'Yes, cancel reservation' }).click();
  await expect(dialog.getByRole('alert')).toContainText('we checked: your reservation is still confirmed');
  expect((await booking(page, id)).status).toBe('CONFIRMED');
  await dialog.getByRole('button', { name: 'Keep reservation' }).click();

  // 2. The cancellation commits but its answer is lost (502 after the server answered): the page finds it cancelled.
  await page.reload();
  await main(page).getByRole('button', { name: 'Check my refund' }).click();
  await expect(main(page).getByText('Your refund if you cancel now')).toBeVisible();
  await page.route(`**/api/hotel-bookings/${id}/cancel`, async route => {
    await route.fetch(); // The real backend cancels.
    await route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ statusCode: 502, error: 'Bad Gateway', message: 'Upstream failed' }) });
  }, { times: 1 });
  await main(page).getByRole('button', { name: 'Cancel reservation' }).click();
  await page.getByRole('dialog', { name: 'Cancel the whole reservation?' }).getByRole('button', { name: 'Yes, cancel reservation' }).click();
  await expect(main(page).getByText('You cancelled this reservation')).toBeVisible();
  await expect(main(page).getByText(`Refund: ${dollars(TOTAL)}.`)).toBeVisible();
  await expect(page.getByText('Nothing was changed')).toHaveCount(0);
  expect((await booking(page, id)).status).toBe('CANCELLED');
});

test('guests sign in first; another traveler\'s or a malformed reservation is simply not found (ACC-10, ACC-11)', async ({ page }) => {
  await newTraveler(page);
  const hotel = await fixture<Hotel>('hotel');
  const id = await hold(page, hotel);

  await page.context().clearCookies();
  await page.goto(`/bookings/hotels/${id}`);
  await expect(page).toHaveURL(/\/login\?/);
  expect(new URL(page.url()).searchParams.get('returnTo')).toBe(`/bookings/hotels/${id}`);

  await newTraveler(page);
  for (const path of [`/bookings/hotels/${id}`, '/bookings/hotels/not-an-id']) {
    // The status is 200, not 404: Ismail's app/bookings/loading.tsx streams the page before notFound() runs.
    // The not-found page and its noindex tag are what the traveler and crawlers get.
    await page.goto(path);
    await expect(main(page).getByRole('heading', { name: 'Reservation not found' })).toBeVisible();
    await expect(page.locator('meta[name="robots"][content*="noindex"]').first()).toBeAttached();
    await expect(main(page).getByText(hotel.hotelName)).toHaveCount(0);
  }

  await page.context().clearCookies();
  await signIn(page, await fixture<Account>('user', { role: 'ADMIN' }));
  await page.goto('/bookings/hotels');
  await expect(main(page).getByRole('heading', { name: 'Access denied' })).toBeVisible();
});

test('Upcoming, Past and Cancelled list each reservation with its details, and Expired is under Cancelled (HTL-20)', async ({ page }) => {
  test.setTimeout(150_000);
  await newTraveler(page);
  const { id: confirmedId } = await confirmedBooking(page);
  const confirmedRef = (await booking(page, confirmedId)).bookingReference!;
  const pendingHotel = await fixture<Hotel>('hotel', { capacities: '2', prices: '9000', days: '40', nights: '2' });
  await hold(page, pendingHotel);
  const expiredHotel = await fixture<Hotel>('hotel', { capacities: '2', prices: '9000', days: '50' });
  const expiredId = await hold(page, expiredHotel);
  await fixture('hold-ends', { booking: expiredId });
  const { hotel: pastHotel, id: pastId } = await confirmedBooking(page);
  await fixture('complete', { booking: pastId });

  await page.goto('/bookings/hotels');
  await expect(main(page).getByRole('link', { name: 'Upcoming' })).toHaveAttribute('aria-current', 'page');
  const upcoming = main(page).getByRole('article');
  await expect(upcoming).toHaveCount(2);
  const first = upcoming.filter({ hasText: confirmedRef });
  await expect(first).toContainText('Confirmed');
  await expect(first).toContainText('Deluxe King, Family Suite · 2 guests');
  await expect(first).toContainText(dollars(TOTAL));
  await expect(upcoming.filter({ hasText: pendingHotel.hotelName })).toContainText('Payment pending');
  await expect(upcoming.filter({ hasText: pendingHotel.hotelName }).getByRole('link', { name: /Finish reservation/ })).toBeVisible();
  await page.screenshot({ path: `${SCREENS}/list-upcoming.png`, fullPage: true });

  await main(page).getByRole('link', { name: 'Past' }).click();
  await expect(page).toHaveURL(/group=PAST/);
  await expect(main(page).getByRole('article')).toHaveCount(1);
  await expect(main(page).getByRole('article')).toContainText(pastHotel.hotelName);
  await expect(main(page).getByRole('article')).toContainText('Completed');

  // The backend lists an ended hold under Cancelled once its one-minute expiry sweep marks it EXPIRED.
  await expect.poll(async () => (await booking(page, expiredId)).status, { timeout: 90_000, intervals: [5_000] }).toBe('EXPIRED');
  await main(page).getByRole('link', { name: 'Cancelled' }).click();
  await expect(page).toHaveURL(/group=CANCELLED/);
  await expect(main(page).getByRole('article').filter({ hasText: expiredHotel.hotelName })).toContainText('Expired');
});

test('more than ten reservations use real server pages with the page in the URL (HTL-20, GEN-05)', async ({ page }) => {
  const account = await newTraveler(page);
  await fixture('many-holds', { email: account.email, count: 11 });

  await page.goto('/bookings/hotels');
  await expect(main(page).getByRole('article')).toHaveCount(10);
  await expect(main(page).getByText('Page 1 of 2')).toBeVisible();
  await expect(main(page).getByText('Showing 1–10 of 11')).toBeVisible();
  await main(page).getByRole('link', { name: 'Next' }).click();
  await expect(page).toHaveURL(/\/bookings\/hotels\?page=2$/);
  await expect(main(page).getByRole('article')).toHaveCount(1);
  await page.reload();
  await expect(main(page).getByText('Page 2 of 2')).toBeVisible();

  await page.goto('/bookings/hotels?page=9');
  await expect(main(page).getByText('This page is empty')).toBeVisible();
  await expect(main(page).getByRole('link', { name: 'Go to the first page' })).toHaveAttribute('href', '/bookings/hotels');

  await page.goto('/bookings/hotels?group=CANCELLED');
  await expect(main(page).getByText('Nothing cancelled')).toBeVisible();
});

test('the reservation page hides the previous traveler\'s booking and a late refund quote when another traveler signs in (two viewers)', async ({ page, context }) => {
  const hotel = await fixture<Hotel>('hotel');
  await newTraveler(page);
  const id = await hold(page, hotel);
  await pay(page, id);
  await expect.poll(async () => (await booking(page, id)).status).toBe('CONFIRMED');
  const reference = (await booking(page, id)).bookingReference!;

  // A sees their confirmed reservation with its actions.
  await page.goto(`/bookings/hotels/${id}`);
  await expect(main(page).getByRole('heading', { level: 1, name: hotel.hotelName })).toBeVisible();
  await expect(main(page).getByText(reference)).toBeVisible();
  await expect(main(page).getByText('Paid and confirmed')).toBeVisible();

  // A asks for a refund quote; it is sent at once, as A, but the answer is held until after the switch.
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/hotel-bookings/*/cancellation-quote', async route => {
    const response = await route.fetch();
    await gate;
    await route.fulfill({ response });
  });
  const quoted = page.waitForResponse(response => response.url().includes('/cancellation-quote'));
  await main(page).getByRole('button', { name: 'Check my refund' }).click();

  // B signs in from another tab of the same browser; A's tab regains focus.
  const other = await context.newPage();
  await signIn(other, await fixture<Account>('user'));
  await other.close();
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(main(page).getByRole('heading', { level: 1, name: 'Reservation not found' })).toBeVisible();

  // The held quote for A arrives and changes nothing.
  release();
  await quoted;
  await page.waitForTimeout(500);
  await expect(main(page).getByRole('heading', { level: 1, name: 'Reservation not found' })).toBeVisible();
  for (const text of [hotel.hotelName, reference, hotel.rooms[0].name, hotel.rooms[1].name, dollars(TOTAL), 'Paid and confirmed', 'Your refund if you cancel now', 'Cancellation policy for this reservation']) {
    await expect(main(page).getByText(text)).toHaveCount(0);
  }
  await expect(main(page).getByRole('button', { name: /Check my refund|Cancel reservation|Keep reservation/ })).toHaveCount(0);
});

test('reservation details stay hidden while the browser confirms the owner', async ({ page }) => {
  await newTraveler(page);
  const { hotel, id } = await confirmedBooking(page);
  let release!: () => void;
  const checking = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/auth/me', async route => {
    await checking;
    await route.continue();
  });

  try {
    await page.goto(`/bookings/hotels/${id}`);
    await expect(main(page).getByText('Checking the signed-in account…')).toBeVisible();
    await expect(main(page).getByRole('heading', { name: hotel.hotelName })).toHaveCount(0);
    await expect(main(page).getByRole('button', { name: 'Check my refund' })).toHaveCount(0);
  } finally {
    release();
  }
  await expect(main(page).getByRole('heading', { name: hotel.hotelName })).toBeVisible();
  await expect(main(page).getByRole('button', { name: 'Check my refund' })).toBeVisible();
});

test('details and list fit 360, 768, 1024 and 1440 px without sideways scrolling', async ({ page }) => {
  await newTraveler(page);
  const { id } = await confirmedBooking(page);
  for (const width of [360, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [name, path] of [['details', `/bookings/hotels/${id}`], ['list', '/bookings/hotels']] as const) {
      await page.goto(path);
      await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `horizontal overflow on ${name} at ${width}px`).toBeLessThanOrEqual(0);
      await page.screenshot({ path: `${SCREENS}/${name}-${width}.png`, fullPage: true });
    }
  }
});
