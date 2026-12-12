import { expect, test } from '@playwright/test';
import { main } from './support';

// Flexible dates strip on the flight results page. The API is mocked so the fares are exact.
const FROM = '2027-01-07';   // chosen date 2027-01-10 minus 3 days
const TO = '2027-01-13';     // chosen date plus 3 days
const search = '/flights?departureAirportCode=CAI&arrivalAirportCode=DXB&departureDate=2027-01-10&adults=1';

test.beforeEach(async ({ page }) => {
  // The results themselves are not what is tested here: an empty page keeps the strip the only moving part.
  await page.route(url => new URL(url).pathname === '/api/flights/search', route => route.fulfill({ json: { items: [], page: 1, pageSize: 10, total: 0, totalPages: 0 } }));
});

test('shows 7 dates around the chosen one with their lowest fares, and highlights the chosen date', async ({ page }) => {
  let requested = '';
  await page.route('**/api/flights/search/fares*', route => {
    requested = new URL(route.request().url()).search;
    return route.fulfill({ json: [{ date: '2027-01-08', lowestFare: 25000 }, { date: '2027-01-10', lowestFare: 31000 }, { date: '2027-01-13', lowestFare: 29900 }] });
  });
  await page.goto(search);
  const strip = main(page).getByRole('navigation', { name: 'Flexible dates' });
  await expect(strip.getByRole('link')).toHaveCount(7);
  await expect(strip.getByRole('link').nth(1)).toContainText('EGP 250.00');
  await expect(strip.getByRole('link').nth(3)).toContainText('EGP 310.00');
  await expect(strip.getByRole('link').nth(6)).toContainText('EGP 299.00');
  await expect(strip.getByRole('link').nth(0)).toContainText('—');      // a day without flights
  await expect(strip.locator('[aria-current="date"]')).toHaveCount(1);
  await expect(strip.getByRole('link').nth(3)).toHaveAttribute('aria-current', 'date');
  expect(requested).toContain(`from=${FROM}`);
  expect(requested).toContain(`to=${TO}`);
  expect(requested).toContain('departureAirportCode=CAI');
  expect(requested).toContain('arrivalAirportCode=DXB');
});

test('clicking a date preserves applied filters and restarts the search on page one', async ({ page }) => {
  await page.route('**/api/flights/search/fares*', route => route.fulfill({ json: [{ date: '2027-01-12', lowestFare: 20000 }] }));
  await page.goto(search + '&sortBy=duration&minPrice=150&maxPrice=350&page=4');
  const strip = main(page).getByRole('navigation', { name: 'Flexible dates' });
  await expect(strip.getByRole('link').nth(5)).toContainText('EGP 200.00');
  const nextDateRequest = page.waitForRequest(request => {
    const url = new URL(request.url());
    return url.pathname === '/api/flights/search' && url.searchParams.get('departureDate') === '2027-01-12';
  });
  await strip.getByRole('link').nth(5).click();
  await expect(page).toHaveURL(/departureDate=2027-01-12/);
  const chosen = new URL(page.url()).searchParams;
  expect(Object.fromEntries(chosen)).toMatchObject({
    departureAirportCode: 'CAI', sortBy: 'duration', minPrice: '150', maxPrice: '350',
  });
  expect(chosen.has('page')).toBe(false);
  const requested = new URL((await nextDateRequest).url()).searchParams;
  expect(Object.fromEntries(requested)).toMatchObject({
    sortBy: 'duration', minPrice: '15000', maxPrice: '35000', page: '1',
  });
  // The strip is now centred on the new date.
  await expect(strip.getByRole('link').nth(3)).toHaveAttribute('aria-current', 'date');
  await expect(strip.getByRole('link').nth(3)).toContainText('Tue');
});

test('the results still load when the fares cannot be loaded', async ({ page }) => {
  await page.route('**/api/flights/search/fares*', route => route.fulfill({ status: 503, json: { message: 'Service unavailable' } }));
  await page.goto(search);
  const content = main(page);
  await expect(content.getByText('fares unavailable right now')).toBeVisible();
  await expect(content.getByRole('navigation', { name: 'Flexible dates' }).getByRole('link')).toHaveCount(7);
  await expect(content.getByText('No flights found')).toBeVisible();
});
