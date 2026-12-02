import { expect, test } from '@playwright/test';
import { fixture, signIn, type Account } from './support';

test('airline flights restore filters and paging and ignore malformed page values', async ({ page }) => {
  for (let index = 0; index < 12; index += 1) {
    await fixture('flight', { number: 'MS' + (8800 + index) });
  }
  await signIn(page, await fixture<Account>('user', { role: 'AIRLINE_MODERATOR' }));
  const path = '/moderator/airline/flights';

  await page.goto(path + '?status=SCHEDULED');
  await expect(page.getByLabel('Status', { exact: true })).toHaveValue('SCHEDULED');
  await expect(page.getByText('Page 1 of 2', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page).toHaveURL(url => url.searchParams.get('status') === 'SCHEDULED' && url.searchParams.get('page') === '2');
  await expect(page.getByText('Page 2 of 2', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('Page 2 of 2', { exact: true })).toBeVisible();
  await page.goBack();
  await expect(page.getByText('Page 1 of 2', { exact: true })).toBeVisible();

  for (const malformed of ['Infinity', '1.5', '1e99']) {
    await page.goto(path + '?status=SCHEDULED&page=' + malformed);
    await expect(page.getByLabel('Status', { exact: true })).toHaveValue('SCHEDULED');
    await expect(page.getByText('Page 1 of 2', { exact: true })).toBeVisible();
  }
  await page.goto(path + '?status=SCHEDULED&page=9');
  await expect(page.getByText('This page does not exist', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Go to page 1' }).click();
  await expect(page.getByText('Page 1 of 2', { exact: true })).toBeVisible();
});
