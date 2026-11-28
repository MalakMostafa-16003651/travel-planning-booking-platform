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

test('a second review of the same reservation is refused with a clear message (HTL-23)', async ({ page }) => {
  await newTraveler(page);
  const { id } = await completedStay(page);
  expect((await api(page, 'POST', `/hotel-bookings/${id}/review`, { rating: 3 })).status).toBe(201);

  await page.goto(`/bookings/hotels/${id}`);
  const editor = main(page).getByRole('region', { name: 'Your review of this stay' });
  await editor.getByRole('radio', { name: /2 stars/ }).check();
  await editor.getByRole('button', { name: 'Publish review' }).click();
  await expect(editor.getByText('You have already reviewed this stay.')).toBeVisible();
  // Known limit until a "review of this reservation" read exists: no edit or delete after a reload.
  await expect(editor.getByRole('button', { name: 'Edit review' })).toHaveCount(0);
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
