import { expect, test, type Locator } from '@playwright/test';
import { api, fixture, main, signIn, type Account, type Flight } from './support';

// FLT-08 and FLT-09 (airline policies) and assigned-airline isolation, against the disposable backend.
const baseURL = 'http://localhost:3111';
const PRICE = 'Price per extra bag (USD)';
const MAX = 'Max extra bags per passenger';
const DAYS = 'Days before departure (at least)';
const PERCENT = 'Refund %';

/** A moderator on an airline created just for this test, so saving policies never changes the shared fixture airline other specs book on. */
async function ownAirlineModerator(code: string) {
  const airline = await fixture<{ airlineId: string }>('airline', { name: `Policy Air ${code}`, code });
  return fixture<Account>('user', { role: 'AIRLINE_MODERATOR', assignedAirlineId: airline.airlineId });
}

/** Removes every refund tier so each test starts from the same form. */
async function clearTiers(content: Locator) {
  const remove = content.getByRole('button', { name: 'Remove tier 1' });
  while (await remove.count()) await remove.click();
}

async function addTier(content: Locator, days: string, percent: string) {
  await content.getByRole('button', { name: 'Add tier' }).click();
  await content.getByLabel(DAYS).last().fill(days);
  await content.getByLabel(PERCENT).last().fill(percent);
}

test('invalid policy input shows field errors and sends nothing', async ({ page }) => {
  await signIn(page, await ownAirlineModerator('ZA'));
  let saves = 0;
  page.on('request', request => {
    if (request.method() === 'PATCH' && request.url().includes('/airlines/me/policies')) saves++;
  });
  await page.goto('/moderator/airline/policies');
  const content = main(page);
  await expect(content.getByLabel(PRICE)).toBeVisible();
  await clearTiers(content);

  await content.getByLabel(PRICE).fill('0');
  await content.getByLabel(MAX).fill('-1');
  await addTier(content, '', '101');   // blank days and a percent above 100
  await addTier(content, '7', '50');
  await addTier(content, '7', '25');   // the same day threshold twice
  await content.getByRole('button', { name: 'Save policies' }).click();

  await expect(content.getByText('Price per extra bag must be above 0.', { exact: true })).toBeVisible();
  await expect(content.getByText('Whole number, 0 or more.', { exact: true })).toBeVisible();
  await expect(content.getByText('Whole days, 0 or more.', { exact: true })).toBeVisible();
  await expect(content.getByText('0 to 100.', { exact: true })).toBeVisible();
  await expect(content.getByText('Each day threshold must be unique.', { exact: true })).toBeVisible();
  expect(saves).toBe(0);
});

test('policies are saved and shown again after a reload', async ({ page }) => {
  await signIn(page, await ownAirlineModerator('ZB'));
  await page.goto('/moderator/airline/policies');
  const content = main(page);
  await expect(content.getByLabel(PRICE)).toBeVisible();
  await clearTiers(content);

  await content.getByLabel(PRICE).fill('50');
  await content.getByLabel(MAX).fill('2');
  await addTier(content, '14', '100');
  await addTier(content, '7', '50');
  const saved = page.waitForResponse(response => response.url().includes('/api/airlines/me/policies') && response.request().method() === 'PATCH');
  await content.getByRole('button', { name: 'Save policies' }).click();
  expect((await saved).status()).toBe(200);
  await expect(content.getByRole('status').filter({ hasText: 'Policies saved.' })).toBeVisible();

  await page.reload();
  await expect(content.getByLabel(PRICE)).toHaveValue('50');
  await expect(content.getByLabel(MAX)).toHaveValue('2');
  // The page lists the tiers with the highest day threshold first.
  await expect(content.getByLabel(DAYS)).toHaveCount(2);
  await expect(content.getByLabel(DAYS).nth(0)).toHaveValue('14');
  await expect(content.getByLabel(PERCENT).nth(0)).toHaveValue('100');
  await expect(content.getByLabel(DAYS).nth(1)).toHaveValue('7');
  await expect(content.getByLabel(PERCENT).nth(1)).toHaveValue('50');
});

test('a moderator of another airline sees its own policies and cannot open this airline\'s passengers', async ({ page, browser }) => {
  const flight = await fixture<Flight>('flight', { number: 'MS6801' });
  await signIn(page, await ownAirlineModerator('ZC'));
  await page.goto('/moderator/airline/policies');
  await expect(main(page).getByLabel(PRICE)).toBeVisible();
  await main(page).getByLabel(PRICE).fill('50');
  await main(page).getByLabel(MAX).fill('2');
  await main(page).getByRole('button', { name: 'Save policies' }).click();
  await expect(main(page).getByRole('status').filter({ hasText: 'Policies saved.' })).toBeVisible();

  const airline = await fixture<{ airlineId: string }>('airline', { name: 'Other Policy Air', code: 'ZP' });
  const otherAccount = await fixture<Account>('user', { role: 'AIRLINE_MODERATOR', assignedAirlineId: airline.airlineId });
  const context = await browser.newContext({ baseURL });
  const other = await context.newPage();
  await signIn(other, otherAccount);

  // Its own policies, not the first airline's.
  await other.goto('/moderator/airline/policies');
  await expect(main(other).getByLabel(PRICE)).toBeVisible();
  await expect(main(other).getByLabel(PRICE)).not.toHaveValue('50');

  // The first airline's flight: an error and no passenger data.
  await other.goto('/moderator/airline/passengers?flightId=' + flight.flightId);
  await expect(main(other).getByRole('alert')).toBeVisible();
  await expect(main(other).getByRole('table')).toHaveCount(0);
  await expect(main(other).getByText('Download CSV')).toHaveCount(0);
  await context.close();
});

test('GEN-05 airline policy pages preserve unsaved tiers and persist the complete policy', async ({ page }) => {
  await signIn(page, await ownAirlineModerator('ZS'));
  const seeded = await api(page, 'PATCH', '/airlines/me/policies', {
    baggagePolicy: { pricePerExtraBag: 5000, maxExtraBagsPerPassenger: 2 },
    cancellationTiers: Array.from({ length: 11 }, (_, index) => ({
      daysBeforeDeparture: 11 - index,
      refundPercentage: 50,
    })),
  });
  expect(seeded.status).toBe(200);

  await page.goto('/moderator/airline/policies');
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
  await refunds.fill('25');
  await save.click();
  await expect(content.getByRole('status').filter({ hasText: 'Policies saved.' })).toBeVisible();

  await page.reload();
  await expect(days).toHaveCount(10);
  await expect(refunds.first()).toHaveValue('80');
  await next.click();
  await expect(days).toHaveValue('1');
  await expect(refunds).toHaveValue('25');
});
