import { expect, test } from '@playwright/test';
import { api, fixture, main, signIn, type Account, type Hotel } from './support';

const DAYS = 'Days before check-in';
const PERCENT = 'Refund %';
const POLICIES_PAGE = '/moderator/hotel/policies';

test('HTL-09/10 invalid policy fields block saving and retain a corrected decimal refund', async ({ page }) => {
  const hotel = await fixture<Hotel>('hotel');
  const moderator = await fixture<Account>('hotel-moderator', { hotelId: hotel.hotelId });
  await signIn(page, moderator);

  let saves = 0;
  page.on('request', request => {
    if (request.method() === 'PUT' && request.url().endsWith('/policies')) saves++;
  });
  await page.goto(POLICIES_PAGE);
  const content = main(page);
  const checkIn = content.getByLabel('Check-in time', { exact: true });
  const days = content.getByLabel(DAYS, { exact: true });
  const refunds = content.getByLabel(PERCENT, { exact: true });
  const save = content.getByRole('button', { name: 'Save policies', exact: true });

  await checkIn.fill('');
  await days.first().fill('-1');
  await days.last().fill('1.5');
  await refunds.last().fill('101');
  await save.click();
  await expect(checkIn).toHaveAccessibleDescription('Enter a valid check-in time.');
  await expect(days.first()).toHaveAttribute('aria-invalid', 'true');
  await expect(days.last()).toHaveAttribute('aria-invalid', 'true');
  await expect(refunds.last()).toHaveAccessibleDescription('Enter a refund percentage from 0 to 100.');
  expect(saves).toBe(0);

  await checkIn.fill('16:30');
  await days.first().fill('14');
  await days.last().fill('14');
  await refunds.last().fill('62.5');
  await save.click();
  await expect(days.last()).toHaveAccessibleDescription('Use a different day threshold for each tier.');
  expect(saves).toBe(0);

  await days.last().fill('7');
  await save.click();
  await expect(content.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
  expect(saves).toBe(1);

  await page.reload();
  await expect(checkIn).toHaveValue('16:30');
  await expect(days.last()).toHaveValue('7');
  await expect(refunds.last()).toHaveValue('62.5');
});

test('GEN-05 hotel policy validation reveals an invalid tier on page two and preserves both pages', async ({ page }) => {
  const hotel = await fixture<Hotel>('hotel');
  const moderator = await fixture<Account>('hotel-moderator', { hotelId: hotel.hotelId });
  await signIn(page, moderator);
  const seeded = await api(page, 'PUT', `/hotels/${hotel.hotelId}/policies`, {
    checkInTime: '15:00',
    checkOutTime: '11:00',
    cancellationTiers: Array.from({ length: 11 }, (_, index) => ({
      daysBeforeCheckIn: 11 - index,
      refundPercentage: 50,
    })),
  });
  expect(seeded.status).toBe(200);

  await page.goto(POLICIES_PAGE);
  const content = main(page);
  const days = content.getByLabel(DAYS, { exact: true });
  const refunds = content.getByLabel(PERCENT, { exact: true });
  const save = content.getByRole('button', { name: 'Save policies', exact: true });
  const pages = content.getByRole('navigation', { name: 'Cancellation tier pages' });
  const next = pages.getByRole('button', { name: 'Next', exact: true });
  const previous = pages.getByRole('button', { name: 'Previous', exact: true });

  await expect(days).toHaveCount(10);
  await refunds.first().fill('80');
  await next.click();
  await expect(days).toHaveCount(1);
  await expect(days).toHaveValue('1');
  await refunds.fill('101');
  await previous.click();
  await expect(refunds.first()).toHaveValue('80');

  await save.click();
  await expect(pages.getByText('Page 2 of 2', { exact: true })).toBeVisible();
  await expect(refunds).toHaveAttribute('aria-invalid', 'true');
  await refunds.fill('62.5');
  await save.click();
  await expect(content.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();

  await page.reload();
  await expect(days).toHaveCount(10);
  await expect(refunds.first()).toHaveValue('80');
  await next.click();
  await expect(days).toHaveValue('1');
  await expect(refunds).toHaveValue('62.5');

  await page.goto(`/hotels/${hotel.hotelId}`);
  const publicPolicy = main(page).getByRole('navigation', { name: 'Cancellation policy pages' });
  await expect(main(page).getByText('80% refund, 11+ days before check-in', { exact: true })).toBeVisible();
  await publicPolicy.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(main(page).getByText('62.5% refund, 1+ days before check-in', { exact: true })).toBeVisible();
});
