import { expect, test, type Page } from '@playwright/test';
import { api, bookingUrl, dollars, fixture, main, newTraveler, room, signIn, type Account, type Hotel } from './support';

// HTL-16 and HTL-18 on /bookings/hotels/new, against the real Nest app on a disposable database.
const SCREENS = 'test-results/hotel-bookings/screens';

type Booking = { hotelBookingId: string; status: string; totalPrice: number; holdExpiresAt: string; rooms: { roomId: string; adults: number; childrenAges: number[]; subtotal: number }[] };

async function myBookings(page: Page) {
  const list = await api<{ items: Booking[]; total: number }>(page, 'GET', '/hotel-bookings');
  expect(list.status).toBe(200);
  return list.body;
}

function countHolds(page: Page) {
  const holds: string[] = [];
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/hotel-bookings') holds.push(request.url());
  });
  return holds;
}

test('a guest signs in and comes back to the same rooms (ACC-10)', async ({ page }) => {
  const hotel = await fixture<Hotel>('hotel');
  const url = bookingUrl(hotel);
  await page.goto(url);
  await expect(page).toHaveURL(/\/login\?/);
  expect(new URL(page.url()).searchParams.get('returnTo')).toBe(url);

  const account = await fixture<Account>('user');
  await main(page).getByLabel('Email').fill(account.email);
  await main(page).getByLabel('Password', { exact: true }).fill(account.password);
  await main(page).getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(url);
  await expect(main(page).getByRole('heading', { name: 'Who is staying?' })).toBeVisible();
});

test('a missing or broken selection explains itself and links to hotel search', async ({ page }) => {
  await newTraveler(page);
  for (const url of ['/bookings/hotels/new', '/bookings/hotels/new?selection=not-json', `/bookings/hotels/new?selection=${encodeURIComponent(JSON.stringify({ hotelId: 'x', roomIds: [] }))}`]) {
    await page.goto(url);
    await expect(main(page).getByText('Choose your rooms first')).toBeVisible();
    await expect(main(page).getByRole('link', { name: 'Search hotels' })).toHaveAttribute('href', '/hotels');
  }
});

test('from Lama\'s room selection to one hold for two rooms, then Hicham\'s checkout (HTL-16, HTL-18)', async ({ page }) => {
  const hotel = await fixture<Hotel>('hotel', { capacities: '2,3', prices: '12500,18000', nights: '3' });
  const [king, suite] = hotel.rooms;
  await newTraveler(page);
  const holds = countHolds(page);

  // Lama's hotel page: choose both rooms and continue (her RoomSelector builds ?selection=).
  await page.goto(`/hotels/${hotel.hotelId}?checkIn=${hotel.checkIn}&checkOut=${hotel.checkOut}&guests=1`);
  await main(page).getByRole('checkbox', { name: new RegExp(king.name) }).check();
  await main(page).getByRole('checkbox', { name: new RegExp(suite.name) }).check();
  await main(page).locator('#rs-adults').fill('3');
  await main(page).getByRole('button', { name: 'Add a child' }).click();
  await main(page).getByRole('link', { name: 'Continue to booking' }).click();
  await expect(page).toHaveURL(/\/bookings\/hotels\/new\?selection=/);
  const bookingPage = page.url();

  // Hotel, dates, nights and each room with its price.
  await expect(main(page).getByRole('heading', { name: hotel.hotelName })).toBeVisible();
  await expect(main(page).getByText('3 nights', { exact: true })).toBeVisible();
  await expect(main(page).getByText('from 15:00')).toBeVisible();
  const summary = main(page).getByRole('complementary', { name: 'Price summary' });
  await expect(summary.getByText(`3 nights × ${dollars(12500)}`)).toBeVisible();
  await expect(summary.getByText(`3 nights × ${dollars(18000)}`)).toBeVisible();
  await expect(summary.getByText(dollars(3 * 12500 + 3 * 18000))).toBeVisible();

  // The selection's 3 adults and 1 child were spread over the rooms; move the child to the suite with an age.
  const kingGroup = room(page, 1, king.name);
  const suiteGroup = room(page, 2, suite.name);
  await expect(kingGroup.getByLabel('Adults')).toHaveValue('2');
  await expect(suiteGroup.getByLabel('Adults')).toHaveValue('1');
  await expect(suiteGroup.getByLabel('Child 1', { exact: true })).toHaveValue('0');
  await suiteGroup.getByLabel('Child 1', { exact: true }).selectOption('7');
  await page.screenshot({ path: `${SCREENS}/new-booking-desktop.png`, fullPage: true });

  // A double click still sends one request; the traveler lands on checkout for the new hold.
  await main(page).getByRole('button', { name: 'Hold rooms and continue to payment' }).dblclick();
  await expect(page).toHaveURL(/\/checkout\/hotel\/[a-f\d]{24}$/);
  expect(holds).toHaveLength(1);

  const { items } = await myBookings(page);
  expect(items).toHaveLength(1);
  const [booking] = items;
  expect(page.url()).toContain(booking.hotelBookingId);
  expect(booking.status).toBe('PENDING');
  expect(booking.totalPrice).toBe(3 * 12500 + 3 * 18000);
  expect(booking.rooms.map(r => [r.roomId, r.adults, r.childrenAges])).toEqual([[king.roomId, 2, []], [suite.roomId, 1, [7]]]);
  const holdMs = new Date(booking.holdExpiresAt).getTime() - Date.now();
  expect(holdMs).toBeGreaterThan(8 * 60_000);
  expect(holdMs).toBeLessThanOrEqual(10 * 60_000);

  // Coming back to the booking page offers the running hold instead of a second one.
  await page.goto(bookingPage);
  await expect(main(page).getByText('You already hold these rooms')).toBeVisible();
  await expect(main(page).getByRole('link', { name: 'Continue to payment' })).toHaveAttribute('href', `/checkout/hotel/${booking.hotelBookingId}`);
});

test('capacity, adult and child-age rules show inline and nothing is sent (HTL-16)', async ({ page }) => {
  const hotel = await fixture<Hotel>('hotel', { capacities: '2,2' });
  const [first, second] = hotel.rooms;
  await newTraveler(page);
  const holds = countHolds(page);
  await page.goto(bookingUrl(hotel, undefined, { adults: 2, childrenAges: [] }));
  const one = room(page, 1, first.name);
  const two = room(page, 2, second.name);

  // Over capacity: shown at once, next to the room.
  await one.getByLabel('Adults').fill('3');
  await expect(one.getByText(`${first.name} holds at most 2 guests`)).toBeVisible();
  await expect(one.getByLabel('Adults')).toHaveAttribute('aria-invalid', 'true');

  // No adult anywhere and an empty room.
  await one.getByLabel('Adults').fill('0');
  await two.getByLabel('Adults').fill('0');
  await two.getByRole('button', { name: 'Add a child' }).click();
  await main(page).getByRole('button', { name: 'Hold rooms and continue to payment' }).click();
  await expect(main(page).getByText('At least one adult is required for the reservation.')).toBeVisible();
  await expect(one.getByText('Each room needs at least one guest')).toBeVisible();
  await expect(two.getByText('Choose an age (0-17) for every child.')).toBeVisible();
  await expect(one.getByLabel('Adults')).toBeFocused();
  await page.screenshot({ path: `${SCREENS}/new-booking-errors.png`, fullPage: true });

  // A full room cannot take another child.
  await two.getByLabel('Child 1', { exact: true }).selectOption('4');
  await two.getByLabel('Adults').fill('1');
  await expect(two.getByRole('button', { name: 'Add a child' })).toBeDisabled();
  await expect(two.getByText('This room is full.')).toBeVisible();
  expect(holds).toHaveLength(0);
  expect((await myBookings(page)).total).toBe(0);
});

test('when one room is taken meanwhile, nothing is held and the traveler chooses again (HTL-18)', async ({ page }) => {
  const hotel = await fixture<Hotel>('hotel', { capacities: '2,3' });
  const [king, suite] = hotel.rooms;
  await newTraveler(page);
  await page.goto(bookingUrl(hotel));
  await expect(main(page).getByRole('heading', { name: 'Who is staying?' })).toBeVisible();

  // Another traveler holds the suite after this page loaded.
  await fixture('rival-hold', { hotelId: hotel.hotelId, roomId: suite.roomId, checkIn: hotel.checkIn, checkOut: hotel.checkOut });
  await main(page).getByRole('button', { name: 'Hold rooms and continue to payment' }).click();
  const alert = main(page).getByRole('alert').filter({ hasText: 'These rooms could not be held' });
  await expect(alert).toBeVisible();
  await expect(alert).toContainText(`${suite.name} is not available for these dates`);
  await expect(alert).toContainText('Nothing was held');
  const again = main(page).getByRole('link', { name: 'Choose rooms again' });
  await expect(again).toHaveAttribute('href', new RegExp(`^/hotels/${hotel.hotelId}\\?checkIn=${hotel.checkIn}&checkOut=${hotel.checkOut}`));
  await page.screenshot({ path: `${SCREENS}/new-booking-conflict.png`, fullPage: true });

  // All or nothing: no reservation for this traveler and the king room is still free for everyone.
  expect((await myBookings(page)).total).toBe(0);
  const free = await api<{ items: { roomId: string }[] }>(page, 'GET', `/hotels/${hotel.hotelId}/rooms/available?checkIn=${hotel.checkIn}&checkOut=${hotel.checkOut}`);
  expect(free.body.items.map(r => r.roomId)).toEqual([king.roomId]);

  // Reloading now explains that a chosen room is gone, before any attempt.
  await page.reload();
  await expect(main(page).getByText('A room you chose is no longer free')).toBeVisible();
  await expect(main(page).getByRole('link', { name: 'Choose rooms again' })).toBeVisible();
});

test('a closed room, a past check-in and an unknown hotel each get a friendly page', async ({ page }) => {
  const hotel = await fixture<Hotel>('hotel', { capacities: '2' });
  await newTraveler(page);

  await page.goto(bookingUrl({ ...hotel, checkIn: '2020-01-01', checkOut: '2020-01-03' }));
  await expect(main(page).getByText('These dates have passed')).toBeVisible();

  await page.goto(bookingUrl({ ...hotel, hotelId: 'a'.repeat(24) }));
  await expect(main(page).getByText('This hotel is not available')).toBeVisible();

  await fixture('close-room', { roomId: hotel.rooms[0].roomId });
  await page.goto(bookingUrl(hotel));
  await expect(main(page).getByText('This room is no longer free')).toBeVisible();
});

test('only verified travelers get the hold button; other roles are denied', async ({ page }) => {
  const hotel = await fixture<Hotel>('hotel', { capacities: '2' });
  await newTraveler(page, { verified: 'false' });
  await page.goto(bookingUrl(hotel));
  await expect(main(page).getByText('Verify your email before booking.')).toBeVisible();
  await expect(main(page).getByRole('button', { name: 'Hold rooms and continue to payment' })).toHaveCount(0);

  await page.context().clearCookies();
  await signIn(page, await fixture<Account>('user', { role: 'HOTEL_MODERATOR' }));
  await page.goto(bookingUrl(hotel));
  await expect(main(page).getByRole('heading', { name: 'Access denied' })).toBeVisible();
});

test('a page opened as traveler A never holds rooms for traveler B (account switch)', async ({ page, context }) => {
  const hotel = await fixture<Hotel>('hotel', { capacities: '2,3' });
  await newTraveler(page);
  const holds = countHolds(page);
  await page.goto(bookingUrl(hotel, undefined, { adults: 2, childrenAges: [] }));
  const first = room(page, 1, hotel.rooms[0].name);
  await first.getByLabel('Adults').fill('2');

  // B signs in from another tab of the same browser; A's tab regains focus.
  const other = await context.newPage();
  const b = await fixture<Account>('user');
  await signIn(other, b);
  await other.close();
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(main(page).getByText('Your account changed').first()).toBeVisible();
  await expect(first.getByLabel('Adults')).toHaveValue('1'); // A's guests are cleared.
  await expect(main(page).getByRole('button', { name: 'Hold rooms and continue to payment' })).toBeDisabled();
  expect(holds).toHaveLength(0);

  // Reloading shows the page for B, who can hold for themselves.
  await main(page).getByRole('button', { name: 'Reload for the current account' }).click();
  await expect(main(page).getByText('Your account changed')).toHaveCount(0);
  await expect(main(page).getByRole('button', { name: 'Hold rooms and continue to payment' })).toBeEnabled();
});

test('a switch the page has not noticed yet is caught right before the hold is sent', async ({ page }) => {
  const hotel = await fixture<Hotel>('hotel', { capacities: '2' });
  const a = await newTraveler(page);
  const holds = countHolds(page);
  await page.goto(bookingUrl(hotel, undefined, { adults: 1, childrenAges: [] }));
  await expect(main(page).getByRole('button', { name: 'Hold rooms and continue to payment' })).toBeEnabled();

  // B's cookies replace A's without a focus event, so the page still shows A's draft.
  const b = await fixture<Account>('user');
  expect((await api(page, 'POST', '/auth/login', b)).status).toBe(200);
  await main(page).getByRole('button', { name: 'Hold rooms and continue to payment' }).click();
  await expect(main(page).getByText('Your account changed').first()).toBeVisible();
  expect(holds).toHaveLength(0);
  expect((await myBookings(page)).total).toBe(0); // B has nothing held,
  await signIn(page, a);
  expect((await myBookings(page)).total).toBe(0); // and neither has A.
});

test('the booking page fits 360, 768, 1024 and 1440 px without sideways scrolling', async ({ page }) => {
  const hotel = await fixture<Hotel>('hotel', { capacities: '2,3' });
  await newTraveler(page);
  for (const width of [360, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(bookingUrl(hotel, undefined, { adults: 2, childrenAges: [5] }));
    await expect(main(page).getByRole('heading', { name: 'Who is staying?' })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `${SCREENS}/new-booking-${width}.png`, fullPage: true });
  }
  // Keyboard: from a room's adults field, Tab reaches that room's child age next (2 adults and 1 child spread
  // as one adult per room, the child in the first room with space).
  const first = room(page, 1, hotel.rooms[0].name);
  await first.getByLabel('Adults').focus();
  await page.keyboard.press('Tab');
  await expect(first.getByLabel('Child 1', { exact: true })).toBeFocused();
});
