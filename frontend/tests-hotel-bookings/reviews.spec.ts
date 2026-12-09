import { expect, test, type Page } from '@playwright/test';
import { api, fixture, hold, main, newTraveler, pay, signIn, type Account, type Hotel } from './support';

// HTL-23 and HTL-24: ReviewEditor and ReviewList on a completed reservation, against the real Nest app.
const SCREENS = 'test-results/hotel-bookings/screens';

type Review = { reviewId: string; rating: number; isHidden: boolean };

/** A stay paid through the real payment path, then completed (as the completion sweep leaves it). */
async function completedStay(page: Page, hotel?: Hotel) {
  const stayHotel = hotel ?? await fixture<Hotel>('hotel', { capacities: '2' });
  const id = await hold(page, stayHotel);
  await pay(page, id);
  await expect.poll(async () => (await api<{ status: string }>(page, 'GET', `/hotel-bookings/${id}`)).body.status).toBe('CONFIRMED');
  await fixture('complete', { booking: id });
  return { hotel: stayHotel, id };
}

function countPosts(page: Page, path: string) {
  const seen: string[] = [];
  page.on('request', request => { if (request.method() === 'POST' && new URL(request.url()).pathname === `/api${path}`) seen.push(request.url()); });
  return seen;
}

test('a completed stay can be rated once, edited and deleted, and the average follows (HTL-23, HTL-24)', async ({ page }) => {
  await newTraveler(page);
  const { hotel, id } = await completedStay(page);
  const posts = countPosts(page, `/hotel-bookings/${id}/review`);
  await page.goto(`/bookings/hotels/${id}`);
  const editor = main(page).getByRole('region', { name: 'Your review of this stay' });
  const list = main(page).getByRole('region', { name: 'Guest reviews' });
  await expect(list.getByText('No ratings yet.')).toBeVisible();

  // Inline errors and no request: no rating, then text over 1000 characters.
  await editor.getByRole('button', { name: 'Publish review' }).click();
  await expect(editor.getByText('Choose a rating from 1 to 5 stars.')).toBeVisible();
  await expect(editor.getByRole('radio', { name: /1 star/ })).toBeFocused();
  await editor.getByRole('radio', { name: /4 stars/ }).check();
  await editor.getByLabel('Your review (optional)').fill('x'.repeat(1001));
  await expect(editor.getByText('1001 / 1000 characters')).toBeVisible();
  await editor.getByRole('button', { name: 'Publish review' }).click();
  await expect(editor.getByText('Keep your review to 1000 characters or fewer.')).toBeVisible();
  expect(posts).toHaveLength(0);

  // Publish once (a double click sends one request); the list shows it and the average.
  await editor.getByLabel('Your review (optional)').fill('Lovely view of the Nile and friendly staff.');
  await expect(editor.getByText('43 / 1000 characters')).toBeVisible();
  await editor.getByRole('button', { name: 'Publish review' }).dblclick();
  await expect(editor.getByText('Thank you. Your review is published.')).toBeVisible();
  expect(posts).toHaveLength(1);
  await expect(list.getByText('1 rating · average out of 5')).toBeVisible();
  await expect(list.getByText('4.0', { exact: true })).toBeVisible();
  const mine = list.getByRole('article').filter({ hasText: 'Lovely view of the Nile' });
  await expect(mine.getByText('Your review')).toBeVisible();
  await expect(mine.getByRole('img', { name: '4 out of 5 stars' })).toBeVisible();
  await expect(mine.getByRole('button', { name: /Report/ })).toHaveCount(0);
  await page.screenshot({ path: `${SCREENS}/review-published.png`, fullPage: true });

  // Edit: 5 stars and no text; the average follows.
  await editor.getByRole('button', { name: 'Edit review' }).click();
  await editor.getByRole('radio', { name: /5 stars/ }).check();
  await editor.getByLabel('Your review (optional)').fill('');
  await editor.getByRole('button', { name: 'Save changes' }).click();
  await expect(editor.getByText('Your review was updated.')).toBeVisible();
  await expect(list.getByText('5.0', { exact: true })).toBeVisible();
  await expect(list.getByText('Rating only, no written review.')).toBeVisible();

  // Delete after confirmation; the hotel is unrated again and a new review can be written.
  await editor.getByRole('button', { name: 'Delete review' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete your review?' });
  await expect(dialog.getByRole('button', { name: 'Keep review' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Yes, delete review' }).click();
  await expect(editor.getByText('Your review was deleted. You can write a new one.')).toBeVisible();
  await expect(list.getByText('No ratings yet.')).toBeVisible();
  await expect(editor.getByRole('button', { name: 'Publish review' })).toBeVisible();
  const remaining = await api<{ total: number }>(page, 'GET', `/hotels/${hotel.hotelId}/reviews`);
  expect(remaining.body.total).toBe(0);
});

test('after a reload each of two stays at the same hotel shows its own review, editable and deletable (HTL-23)', async ({ page }) => {
  await newTraveler(page);
  const hotel = await fixture<Hotel>('hotel', { capacities: '2', days: '20', nights: '2' });
  const first = await completedStay(page, hotel);
  const later = await fixture<Hotel>('hotel', { capacities: '2', days: '40', nights: '2' });
  // A second stay at the SAME hotel: same hotel and room, other dates.
  const second = await completedStay(page, { ...hotel, checkIn: later.checkIn, checkOut: later.checkOut });
  expect((await api(page, 'POST', `/hotel-bookings/${first.id}/review`, { rating: 2, comment: 'First stay: noisy street.' })).status).toBe(201);
  expect((await api(page, 'POST', `/hotel-bookings/${second.id}/review`, { rating: 5, comment: 'Second stay: perfect.' })).status).toBe(201);

  await page.goto(`/bookings/hotels/${first.id}`);
  let editor = main(page).getByRole('region', { name: 'Your review of this stay' });
  await expect(editor.getByText('First stay: noisy street.')).toBeVisible();
  await expect(editor.getByText('2 out of 5 · Fair')).toBeVisible();
  await expect(editor.getByText('Second stay: perfect.')).toHaveCount(0);

  await page.goto(`/bookings/hotels/${second.id}`);
  editor = main(page).getByRole('region', { name: 'Your review of this stay' });
  await expect(editor.getByText('Second stay: perfect.')).toBeVisible();
  await expect(editor.getByText('First stay: noisy street.')).toHaveCount(0);

  // Edit the second one after the reload; only that reservation's review changes.
  await editor.getByRole('button', { name: 'Edit review' }).click();
  await editor.getByRole('radio', { name: /4 stars/ }).check();
  await editor.getByRole('button', { name: 'Save changes' }).click();
  await expect(editor.getByText('Your review was updated.')).toBeVisible();
  await page.reload();
  await expect(main(page).getByRole('region', { name: 'Your review of this stay' }).getByText('4 out of 5 · Very good')).toBeVisible();
  expect((await api<{ rating: number }>(page, 'GET', `/hotel-bookings/${first.id}/review`)).body.rating).toBe(2);

  // Delete the first one after a reload; the second stays.
  await page.goto(`/bookings/hotels/${first.id}`);
  editor = main(page).getByRole('region', { name: 'Your review of this stay' });
  await editor.getByRole('button', { name: 'Delete review' }).click();
  await page.getByRole('dialog', { name: 'Delete your review?' }).getByRole('button', { name: 'Yes, delete review' }).click();
  await expect(editor.getByRole('button', { name: 'Publish review' })).toBeVisible();
  expect((await api(page, 'GET', `/hotel-bookings/${first.id}/review`)).status).toBe(404);
  expect((await api(page, 'GET', `/hotel-bookings/${second.id}/review`)).status).toBe(200);
});

test('a review written in another tab is loaded for editing instead of a dead end (HTL-23)', async ({ page }) => {
  await newTraveler(page);
  const { id } = await completedStay(page);
  await page.goto(`/bookings/hotels/${id}`);
  const editor = main(page).getByRole('region', { name: 'Your review of this stay' });
  await expect(editor.getByRole('button', { name: 'Publish review' })).toBeVisible();
  expect((await api(page, 'POST', `/hotel-bookings/${id}/review`, { rating: 3, comment: 'Written in another tab.' })).status).toBe(201);

  await editor.getByRole('radio', { name: /2 stars/ }).check();
  await editor.getByRole('button', { name: 'Publish review' }).click();
  await expect(editor.getByText('This stay already has your review. You can edit or delete it.')).toBeVisible();
  await expect(editor.getByText('Written in another tab.')).toBeVisible();
  await expect(editor.getByRole('button', { name: 'Edit review' })).toBeVisible();
});

test('only completed stays show the editor (HTL-23)', async ({ page }) => {
  await newTraveler(page);
  const hotel = await fixture<Hotel>('hotel', { capacities: '2' });
  const id = await hold(page, hotel);
  await pay(page, id);
  await expect.poll(async () => (await api<{ status: string }>(page, 'GET', `/hotel-bookings/${id}`)).body.status).toBe('CONFIRMED');
  await page.goto(`/bookings/hotels/${id}`);
  await expect(main(page).getByRole('heading', { name: hotel.hotelName })).toBeVisible();
  await expect(main(page).getByRole('region', { name: 'Your review of this stay' })).toHaveCount(0);
  expect((await api<{ message: string }>(page, 'POST', `/hotel-bookings/${id}/review`, { rating: 4 })).status).toBe(409);
});

test('hidden reviews, deleted users, hotel replies and reporting follow the backend (HTL-24, HTL-26, GEN-09, GEN-10)', async ({ page, browser }) => {
  const hotel = await fixture<Hotel>('hotel', { capacities: '2,2,2' });
  // Author A: a review that a moderator hides.
  const a = await newTraveler(page);
  const stayA = await completedStay(page, { ...hotel, rooms: [hotel.rooms[0]] });
  const reviewA = await api<Review>(page, 'POST', `/hotel-bookings/${stayA.id}/review`, { rating: 1, comment: 'Hidden complaint' });
  await fixture('hide-review', { review: reviewA.body.reviewId });
  // Author B: a review with the hotel's reply, then B's account is deactivated.
  const b = await newTraveler(page);
  const stayB = await completedStay(page, { ...hotel, rooms: [hotel.rooms[1]] });
  const reviewB = await api<Review>(page, 'POST', `/hotel-bookings/${stayB.id}/review`, { rating: 4, comment: 'Great breakfast' });
  await fixture('reply-review', { review: reviewB.body.reviewId, text: 'Thank you, we hope to see you again.' });
  await fixture('deactivate', { email: b.email });
  // Viewer C: a completed stay of their own, so the reviews show on their reservation page.
  await page.context().clearCookies();
  await newTraveler(page);
  const stayC = await completedStay(page, { ...hotel, rooms: [hotel.rooms[2]] });
  await page.goto(`/bookings/hotels/${stayC.id}`);
  const list = main(page).getByRole('region', { name: 'Guest reviews' });

  const byB = list.getByRole('article').filter({ hasText: 'Great breakfast' });
  await expect(byB.getByText('Deleted user')).toBeVisible();
  await expect(byB.getByText('Response from the hotel')).toBeVisible();
  await expect(byB.getByText('Thank you, we hope to see you again.')).toBeVisible();
  await expect(list.getByText('Hidden complaint')).toHaveCount(0);
  await expect(list.getByText('1 rating · average out of 5')).toBeVisible();
  await expect(list.getByText('4.0', { exact: true })).toBeVisible();
  await page.screenshot({ path: `${SCREENS}/review-list.png`, fullPage: true });

  // Arwa's ReportAction on someone else's review.
  await byB.getByRole('button', { name: 'Report this review' }).click();
  const dialog = page.getByRole('dialog', { name: 'Report this review' });
  await dialog.getByLabel('Reason').fill('Off-topic advertising');
  await dialog.getByRole('button', { name: 'Send report' }).click();
  await expect(byB.getByText('Reported. Thank you.')).toBeVisible();

  // The hidden review's author still sees it, marked, and it does not count.
  const authorPage = await browser.newPage();
  await signIn(authorPage, a as Account);
  await authorPage.goto(`/bookings/hotels/${stayA.id}`);
  const own = main(authorPage).getByRole('region', { name: 'Guest reviews' }).getByRole('article').filter({ hasText: 'Hidden complaint' });
  await expect(own.getByText('Hidden by a moderator')).toBeVisible();
  await expect(own.getByText('Your review')).toBeVisible();
  await authorPage.close();
});

test('a hidden review shown to its author disappears at once when another traveler signs in (two viewers)', async ({ page, context, browser }) => {
  const hotel = await fixture<Hotel>('hotel', { capacities: '2,2' });
  // A writes a review that a moderator hides.
  await newTraveler(page);
  const stayA = await completedStay(page, { ...hotel, rooms: [hotel.rooms[0]] });
  const hidden = await api<Review>(page, 'POST', `/hotel-bookings/${stayA.id}/review`, { rating: 1, comment: 'Private complaint by A' });
  await fixture('hide-review', { review: hidden.body.reviewId });
  // C, in a separate browser, writes a visible review of the same hotel.
  const cContext = await browser.newContext();
  const cPage = await cContext.newPage();
  const c = await newTraveler(cPage);
  const stayC = await completedStay(cPage, { ...hotel, rooms: [hotel.rooms[1]] });
  expect((await api(cPage, 'POST', `/hotel-bookings/${stayC.id}/review`, { rating: 5, comment: 'Visible praise by C' })).status).toBe(201);
  await cContext.close();

  // A sees their hidden review, marked.
  await page.goto(`/bookings/hotels/${stayA.id}`);
  const list = main(page).getByRole('region', { name: 'Guest reviews' });
  await expect(list.getByText('Private complaint by A')).toBeVisible();
  await expect(list.getByText('Visible praise by C')).toBeVisible();

  // C signs in from another tab of the same browser; A's tab regains focus.
  const other = await context.newPage();
  await signIn(other, c);
  await other.close();
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  // A's reservation, with its reviews, is replaced at once: nothing private to A remains.
  await expect(main(page).getByRole('heading', { level: 1, name: 'Reservation not found' })).toBeVisible();
  await expect(main(page).getByText('Private complaint by A')).toHaveCount(0);
  await expect(main(page).getByText('Hidden by a moderator')).toHaveCount(0);
  await expect(main(page).getByText('Your review')).toHaveCount(0);
  // On C's own stay the list is read for C: C's review, never A's hidden one.
  await page.goto(`/bookings/hotels/${stayC.id}`);
  await expect(list.getByText('Visible praise by C')).toBeVisible();
  await expect(list.getByText('Private complaint by A')).toHaveCount(0);
  await expect(list.getByText('Hidden by a moderator')).toHaveCount(0);
});

test('the completed-stay editor and list drop the previous traveler\'s hidden review, actions and in-flight save when another traveler signs in (two viewers)', async ({ page, context }) => {
  const hotel = await fixture<Hotel>('hotel', { capacities: '2' });
  const a = await newTraveler(page);
  const stay = await completedStay(page, hotel);
  const written = await api<Review>(page, 'POST', `/hotel-bookings/${stay.id}/review`, { rating: 2, comment: 'Hidden note by A' });
  expect(written.status).toBe(201);
  await fixture('hide-review', { review: written.body.reviewId });

  // A sees their own hidden review in the editor, marked, with its actions.
  await page.goto(`/bookings/hotels/${stay.id}`);
  const editor = main(page).getByRole('region', { name: 'Your review of this stay' });
  const list = main(page).getByRole('region', { name: 'Guest reviews' });
  await expect(editor.getByText('Hidden note by A')).toBeVisible();
  await expect(editor.getByText('Hidden by a moderator')).toBeVisible();
  await expect(editor.getByRole('button', { name: 'Edit review' })).toBeVisible();
  await expect(editor.getByRole('button', { name: 'Delete review' })).toBeVisible();
  await expect(list.getByText('Hidden note by A')).toBeVisible();

  // A saves an edit whose answer is held back until after the switch.
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/reviews/*', async route => {
    if (route.request().method() === 'PATCH') await gate;
    await route.continue();
  });
  await editor.getByRole('button', { name: 'Edit review' }).click();
  await editor.getByLabel('Your review (optional)').fill('Late edit by A');
  const patched = page.waitForResponse(response => response.request().method() === 'PATCH' && response.url().includes('/api/reviews/'));
  await editor.getByRole('button', { name: 'Save changes' }).click();

  // B signs in from another tab of the same browser; A's tab regains focus.
  const other = await context.newPage();
  await signIn(other, await fixture<Account>('user'));
  await other.close();
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(main(page).getByRole('heading', { level: 1, name: 'Reservation not found' })).toBeVisible();

  // The held answer for A arrives after the switch and is ignored.
  release();
  await patched;
  await page.waitForTimeout(500);
  await expect(main(page).getByRole('heading', { level: 1, name: 'Reservation not found' })).toBeVisible();
  for (const text of ['Hidden note by A', 'Late edit by A', 'Hidden by a moderator', 'Your review was updated.', '2 out of 5', 'Your review']) {
    await expect(main(page).getByText(text)).toHaveCount(0);
  }
  await expect(editor).toHaveCount(0);
  await expect(list).toHaveCount(0);
  await expect(main(page).getByRole('textbox')).toHaveCount(0);
  await expect(main(page).getByRole('radio')).toHaveCount(0);

  // A signs back in: the editor reads A's own review again, with its actions.
  await page.unroute('**/api/reviews/*');
  const back = await context.newPage();
  await signIn(back, a);
  await back.close();
  await page.bringToFront();
  await page.goto(`/bookings/hotels/${stay.id}`);
  await expect(editor.getByText('Hidden by a moderator')).toBeVisible();
  await expect(editor.getByRole('button', { name: 'Edit review' })).toBeVisible();
});

test('reporting a hotel review: a guest signs in and returns, the report is sent once, and a repeat report is explained (GEN-09)', async ({ page }) => {
  const hotel = await fixture<Hotel>('hotel', { capacities: '2' });
  await newTraveler(page);
  const stay = await completedStay(page, hotel);
  expect((await api(page, 'POST', `/hotel-bookings/${stay.id}/review`, { rating: 2, comment: 'Review to be reported' })).status).toBe(201);

  // A guest on the public hotel page: Report sends them to sign in and back to the same page.
  await page.context().clearCookies();
  const hotelPage = `/hotels/${hotel.hotelId}`;
  await page.goto(hotelPage);
  const reviews = main(page).getByRole('region', { name: 'Guest reviews' });
  const row = reviews.getByRole('article').filter({ hasText: 'Review to be reported' });
  await row.getByRole('button', { name: 'Report this review' }).click();
  await expect(page).toHaveURL(/\/login\?/);
  expect(new URL(page.url()).searchParams.get('returnTo')).toBe(hotelPage);
  const reporter = await fixture<Account>('user', { name: 'Reporting Traveler' });
  await page.getByLabel('Email').fill(reporter.email);
  await page.getByLabel('Password').fill(reporter.password);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page).toHaveURL(new RegExp(`${hotelPage}$`));

  // A successful report: a double click on Send still sends one report.
  const reports: string[] = [];
  page.on('request', request => { if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/reports') reports.push(request.url()); });
  await row.getByRole('button', { name: 'Report this review' }).click();
  const dialog = page.getByRole('dialog', { name: 'Report this review' });
  await dialog.getByLabel('Reason').fill('This review is not about the hotel.');
  await dialog.getByRole('button', { name: 'Send report' }).dblclick();
  await expect(row.getByText('Reported. Thank you.')).toBeVisible();
  expect(reports).toHaveLength(1);

  // A repeat report of the same review after a reload: the backend's one-report rule is explained, not an error.
  await page.reload();
  await row.getByRole('button', { name: 'Report this review' }).click();
  await dialog.getByLabel('Reason').fill('Reporting the same review again.');
  await dialog.getByRole('button', { name: 'Send report' }).click();
  await expect(row.getByText('You already reported this review.')).toBeVisible();
  await expect(main(page).getByRole('alert')).toHaveCount(0);
  expect(reports).toHaveLength(2);
});

test('reviews come in the backend\'s pages of ten, newest first (HTL-24, GEN-05)', async ({ page }) => {
  await newTraveler(page);
  const { hotel, id } = await completedStay(page);
  await fixture('seed-reviews', { hotelId: hotel.hotelId, count: 11 });
  await page.goto(`/bookings/hotels/${id}`);
  const list = main(page).getByRole('region', { name: 'Guest reviews' });
  await expect(list.getByRole('article')).toHaveCount(10);
  await expect(list.getByRole('article').first()).toContainText('Seeded review 11');
  await expect(list.getByText('Showing 1–10 of 11')).toBeVisible();
  await list.getByRole('button', { name: 'Next' }).click();
  await expect(list.getByRole('article')).toHaveCount(1);
  await expect(list.getByRole('article')).toContainText('Seeded review 1');
  await expect(list.getByRole('heading', { name: 'Guest reviews' })).toBeFocused();
});

test('the review widgets fit 360, 768, 1024 and 1440 px without sideways scrolling', async ({ page }) => {
  await newTraveler(page);
  const { hotel, id } = await completedStay(page);
  await fixture('seed-reviews', { hotelId: hotel.hotelId, count: 3 });
  for (const width of [360, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/bookings/hotels/${id}`);
    await expect(main(page).getByRole('region', { name: 'Guest reviews' }).getByRole('article')).toHaveCount(3);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `${SCREENS}/reviews-${width}.png`, fullPage: true });
  }
});
