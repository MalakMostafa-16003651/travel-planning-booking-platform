import { expect, test } from '@playwright/test';
import { fixture, main, signIn, type Account, type Hotel } from './support';

test('only the reply author at the hotel can edit or delete a public reply', async ({ page, context, browser }) => {
  const hotel = await fixture<Hotel>('hotel');
  await fixture('seed-reviews', { hotelId: hotel.hotelId, count: 2 });
  const author = await fixture<Account>('hotel-moderator', { hotelId: hotel.hotelId });
  const colleague = await fixture<Account>('hotel-moderator', { hotelId: hotel.hotelId });
  const path = '/hotels/' + hotel.hotelId;
  const review = main(page).getByRole('article').filter({ hasText: 'Seeded review 1' });

  await signIn(page, author);
  await page.goto(path);
  await review.getByRole('button', { name: 'Reply as the hotel' }).click();
  await review.getByRole('textbox', { name: 'Reply as the hotel' }).fill('Thank you for the review.');
  await review.getByRole('button', { name: 'Save reply' }).click();
  await expect(review.getByText('Thank you for the review.')).toBeVisible();
  await expect(review.getByRole('button', { name: 'Edit reply' })).toBeVisible();
  await expect(review.getByRole('button', { name: 'Delete reply' })).toBeVisible();

  const assignment = page.waitForResponse(response => response.ok() && new URL(response.url()).pathname === '/api/hotels/me');
  const otherTab = await context.newPage();
  await signIn(otherTab, colleague);
  await otherTab.close();
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await assignment;
  const unanswered = main(page).getByRole('article').filter({ hasText: 'Seeded review 2' });
  await expect(unanswered.getByRole('button', { name: 'Reply as the hotel' })).toBeVisible();
  await expect(review.getByText('Thank you for the review.')).toBeVisible();
  await expect(review.getByRole('button', { name: 'Edit reply' })).toHaveCount(0);
  await expect(review.getByRole('button', { name: 'Delete reply' })).toHaveCount(0);

  const guest = await browser.newPage();
  try {
    await guest.goto(path);
    const publicReview = main(guest).getByRole('article').filter({ hasText: 'Seeded review 1' });
    await expect(publicReview.getByText('Thank you for the review.')).toBeVisible();
    await expect(publicReview.getByRole('button', { name: 'Edit reply' })).toHaveCount(0);
    await expect(publicReview.getByRole('button', { name: 'Delete reply' })).toHaveCount(0);
    await expect(publicReview.getByRole('button', { name: 'Report this review' })).toBeVisible();
  } finally {
    await guest.close();
  }

  await signIn(page, author);
  await page.goto(path);
  await review.getByRole('button', { name: 'Edit reply' }).click();
  await review.getByRole('textbox', { name: 'Edit your reply' }).fill('Thank you for visiting us.');
  await review.getByRole('button', { name: 'Save reply' }).click();
  await expect(review.getByText('Thank you for visiting us.')).toBeVisible();
  await review.getByRole('button', { name: 'Delete reply' }).click();
  await page.getByRole('dialog', { name: 'Delete this reply?' }).getByRole('button', { name: 'Yes, delete reply' }).click();
  await expect(review.getByRole('button', { name: 'Reply as the hotel' })).toBeVisible();
});
