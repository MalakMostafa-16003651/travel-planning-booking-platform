import { expect, request as playwrightRequest, test, type Page } from '@playwright/test';

// Real Chromium, real Next proxy and real Nest app on a disposable database with the official
// country/city catalog. Covers ITN-01, ITN-03, ITN-05, ITN-07, ITN-08, ITN-09, ITN-20 and ACC-11.

type Account = { email: string; password: string };

async function fixture<T>(control: string, query: Record<string, string> = {}): Promise<T> {
  const context = await playwrightRequest.newContext();
  const response = await context.post(`http://127.0.0.1:3120/__m2-itinerary-fixture/${control}?${new URLSearchParams(query)}`, { headers: { 'X-M2-Itinerary-Fixture': 'itineraries' } });
  const body = await response.json();
  expect(response.status(), JSON.stringify(body)).toBe(200);
  await context.dispose();
  return body as T;
}

async function signIn(page: Page, account: Account) {
  await page.goto('/login');
  const status = await page.evaluate(async body => (await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).status, account);
  expect(status).toBe(200);
}

async function newTraveler(page: Page, name = 'Kiki Planner'): Promise<Account> {
  const account = await fixture<Account>('user', { name });
  await signIn(page, account);
  return account;
}

async function createTrip(page: Page, title: string, countries: string[]) {
  await page.goto('/itineraries/new');
  await page.getByLabel('Title').fill(title);
  for (const country of countries) await page.getByLabel(country, { exact: true }).check();
  await page.getByLabel('Start date').fill('2027-03-10');
  await page.getByRole('button', { name: 'Create itinerary' }).click();
  await expect(page).toHaveURL(/\/itineraries\/[a-f0-9]{24}\/edit/);
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  return page.url().match(/itineraries\/([a-f0-9]{24})/)![1];
}

async function addDay(page: Page, city: string) {
  const form = page.getByRole('region', { name: 'Add a day' });
  await form.getByLabel('City').selectOption({ label: city });
  await form.getByRole('button', { name: 'Add day' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Day added.' })).toBeVisible();
}

const groupHeadings = (page: Page) => page.getByRole('list', { name: 'Itinerary days grouped by city' }).getByRole('heading', { level: 3 });

test('guests are sent to sign in and returned to their itineraries', async ({ page }) => {
  await page.goto('/itineraries');
  await expect(page).toHaveURL(/\/login\?returnTo=%2Fitineraries/);
});

test('create validates, then days are added, grouped, reordered and deleted with recalculated dates', async ({ page }) => {
  await newTraveler(page);
  await page.goto('/itineraries');
  await expect(page.getByRole('main').getByText('No itineraries yet')).toBeVisible();

  // ITN-01 inline validation before any request.
  await page.goto('/itineraries/new');
  await page.getByRole('button', { name: 'Create itinerary' }).click();
  await expect(page.getByRole('main').getByText('Enter a title.')).toBeVisible();
  await expect(page.getByRole('main').getByText('Choose at least one country.')).toBeVisible();

  const id = await createTrip(page, 'Nile and Seine', ['Egypt', 'France']);
  await expect(page.getByRole('main').getByText('Private', { exact: true })).toBeVisible();
  await expect(page.getByRole('main').getByText('No days yet', { exact: true })).toBeVisible();

  // ITN-05: the city list only offers the selected countries' catalog cities.
  const cityOptions = await page.getByRole('region', { name: 'Add a day' }).getByLabel('City').locator('option').allTextContents();
  expect(cityOptions.slice(1).sort()).toEqual(['Cairo', 'Luxor', 'Paris']);

  await addDay(page, 'Cairo');
  await addDay(page, 'Cairo');
  await addDay(page, 'Paris');
  // ITN-09: consecutive Cairo days form one group.
  await expect(groupHeadings(page)).toHaveText(['Cairo', 'Paris']);
  await expect(page.getByRole('main').getByText('Days 1–2 · 2 days')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Itinerary days grouped by city' }).getByText('Day 3 · Fri 12 Mar')).toBeVisible();

  // ITN-08 with the accessible buttons: Paris moves to day 2, splitting Cairo into two stops.
  await page.getByRole('button', { name: 'Move day 3 earlier' }).click();
  await expect(groupHeadings(page)).toHaveText(['Cairo', 'Paris', 'Cairo']);
  await expect(page.getByRole('list', { name: 'Itinerary days grouped by city' }).getByText('Day 2 · Thu 11 Mar')).toBeVisible();

  // ITN-05: edit a day's notes.
  await page.getByRole('button', { name: 'Edit day 2' }).click();
  await page.getByLabel('Notes (optional)').first().fill('Louvre in the morning');
  await page.getByRole('button', { name: 'Save day' }).click();
  await expect(page.getByRole('main').getByText('Louvre in the morning')).toBeVisible();

  // ITN-07: delete after confirmation; days renumber and groups merge again.
  await page.getByRole('button', { name: 'Delete day 2', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete day 2?' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Delete day' }).click();
  await expect(groupHeadings(page)).toHaveText(['Cairo']);
  await expect(page.getByRole('main').getByText('Days 1–2 · 2 days')).toBeVisible();

  // ITN-01: editing the start date moves the day dates.
  await page.getByRole('button', { name: 'Edit details' }).click();
  await page.getByLabel('Start date').fill('2027-04-01');
  await page.getByRole('button', { name: 'Save details' }).click();
  await expect(page.getByRole('main').getByText('Trip details saved.')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Itinerary days grouped by city' }).getByText('Day 2 · Fri 2 Apr')).toBeVisible();

  // ITN-03: the list shows it, and the read view matches.
  await page.goto('/itineraries');
  await expect(page.getByRole('link', { name: 'Nile and Seine' })).toBeVisible();
  await expect(page.getByRole('main').getByText('2 days')).toBeVisible();
  await page.getByRole('link', { name: 'Nile and Seine' }).click();
  await expect(page).toHaveURL(new RegExp(`/itineraries/${id}$`));
  await expect(page.getByRole('heading', { name: 'Day 1 · Thu 1 Apr' })).toBeVisible();
});

test('visibility controls who can read it, and only the owner can edit or delete', async ({ page, browser }) => {
  await newTraveler(page, 'Owner One');
  const id = await createTrip(page, 'Tokyo food week', ['Japan']);
  await addDay(page, 'Tokyo');

  const other = await browser.newPage();
  await newTraveler(other, 'Other Traveler');

  // ACC-11: private is owner-only, both for reading and editing.
  await other.goto(`/itineraries/${id}`);
  await expect(other.getByRole('heading', { name: /not found/i })).toBeVisible();

  // ITN-20: make public, after confirmation.
  await page.getByRole('button', { name: 'Make public' }).click();
  await page.getByRole('dialog', { name: 'Make this itinerary public?' }).getByRole('button', { name: 'Make public' }).click();
  await expect(page.getByRole('main').getByText('Itinerary is now public.')).toBeVisible();

  await other.goto(`/itineraries/${id}`);
  await expect(other.getByRole('heading', { level: 1, name: 'Tokyo food week' })).toBeVisible();
  await expect(other.getByRole('main').getByText('By Owner One')).toBeVisible();
  await expect(other.getByRole('link', { name: 'Edit itinerary' })).toHaveCount(0);
  await other.goto(`/itineraries/${id}/edit`);
  await expect(other.getByRole('heading', { name: /not found/i })).toBeVisible();

  // Setting it private removes access immediately.
  await page.getByRole('button', { name: 'Make private' }).click();
  await page.getByRole('dialog', { name: 'Make this itinerary private?' }).getByRole('button', { name: 'Make private' }).click();
  await expect(page.getByRole('main').getByText('Itinerary is now private.')).toBeVisible();
  await other.goto(`/itineraries/${id}`);
  await expect(other.getByRole('heading', { name: /not found/i })).toBeVisible();

  // ITN-01: delete after confirmation.
  await page.getByRole('button', { name: 'Delete itinerary' }).click();
  await page.getByRole('dialog', { name: 'Delete this itinerary?' }).getByRole('button', { name: 'Delete itinerary' }).click();
  await expect(page).toHaveURL(/\/itineraries\?deleted=1/);
  await expect(page.getByRole('main').getByText('The itinerary was deleted.')).toBeVisible();
  await expect(page.getByRole('main').getByText('No itineraries yet')).toBeVisible();
  await other.close();
});

test('the editor is usable at 360, 768, 1024 and 1440 px without page-wide overflow', async ({ page }) => {
  await newTraveler(page);
  await createTrip(page, 'Responsive check', ['Egypt', 'United Arab Emirates']);
  await addDay(page, 'Cairo');
  await addDay(page, 'Dubai');
  await page.getByText('Activities and budget for day 1').click();
  await page.getByRole('button', { name: 'Add activity to day 1' }).click();
  await page.getByRole('button', { name: 'Add budget entry to day 1' }).click();
  for (const width of [360, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `test-results/itineraries/editor-${width}.png`, fullPage: true });
  }
});

// ---------------------------------------------------------------- slice 2: ITN-09/10/12/14/16/18

// A real 1x1 PNG: the backend checks the file content, not only the name.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');

const grandTotal = (page: Page) => page.getByTestId('grand-total');

test('activities with photos, budget entries and transport feed backend-converted totals', async ({ page, browser }) => {
  await newTraveler(page, 'Budget Owner');
  await fixture('rates', { base: 'USD', rates: JSON.stringify({ EGP: 50, EUR: 0.9, GBP: 0.8 }) });
  const id = await createTrip(page, 'Cairo on a budget', ['Egypt']);
  await addDay(page, 'Cairo');
  await addDay(page, 'Cairo');
  await expect(grandTotal(page)).toHaveText('$0.00');

  // ITN-10: activity with the city's official attraction, times and a cost.
  await page.getByText('Activities and budget for day 1').click();
  const day1 = page.getByRole('region', { name: 'Activities for day 1' });
  await day1.getByRole('button', { name: 'Add activity to day 1' }).click();
  await day1.getByLabel('Activity title').fill('Pyramids at sunrise');
  await expect(day1.getByLabel('Attraction (optional)').locator('option')).toHaveText(['None', 'Giza Pyramids and Sphinx']);
  await day1.getByLabel('Attraction (optional)').selectOption({ label: 'Giza Pyramids and Sphinx' });
  await day1.getByLabel('Start time (optional)').fill('09:00');
  await day1.getByLabel('End time (optional)').fill('08:00');
  await day1.getByLabel('Cost (optional)').fill('25.5');
  await day1.getByRole('button', { name: 'Add activity' }).click();
  await expect(day1.getByText('End time cannot be before the start time.')).toBeVisible();
  await day1.getByLabel('End time (optional)').fill('12:00');
  await day1.getByRole('button', { name: 'Add activity' }).click();
  await expect(day1.getByText('Pyramids at sunrise', { exact: true })).toBeVisible();
  await expect(day1.getByText('09:00–12:00')).toBeVisible();
  await expect(grandTotal(page)).toHaveText('$25.50');

  // ITN-12/GEN-08: upload with progress, then remove; a non-image is refused before upload.
  const photos = day1.getByLabel('Photos for Pyramids at sunrise');
  await photos.setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(day1.getByText('Only JPG or PNG images are accepted.')).toBeVisible();
  await photos.setInputFiles({ name: 'pyramids.png', mimeType: 'image/png', buffer: PNG });
  await expect(day1.getByRole('img', { name: 'Photos for Pyramids at sunrise' })).toHaveCount(1);
  await expect(day1.getByText('1 / 5')).toBeVisible();

  // ITN-14: entries in two currencies on two days.
  const budget1 = page.getByRole('region', { name: 'Budget for day 1' });
  await budget1.getByRole('button', { name: 'Add budget entry to day 1' }).click();
  await budget1.getByLabel('Amount').fill('-3');
  await budget1.getByRole('button', { name: 'Add entry' }).click();
  await expect(budget1.getByText('Enter a non-negative amount with at most two decimals.')).toBeVisible();
  await budget1.getByLabel('Amount').fill('500');
  await budget1.getByLabel('Currency').selectOption('EGP');
  await budget1.getByLabel('Description (optional)').fill('Koshary dinners');
  await budget1.getByRole('button', { name: 'Add entry' }).click();
  await expect(budget1.getByText('Food · EGP 500.00')).toBeVisible();

  await page.getByText('Activities and budget for day 2').click();
  const budget2 = page.getByRole('region', { name: 'Budget for day 2' });
  await budget2.getByRole('button', { name: 'Add budget entry to day 2' }).click();
  await budget2.getByLabel('Category').selectOption({ label: 'Accommodation' });
  await budget2.getByLabel('Amount').fill('100');
  await budget2.getByRole('button', { name: 'Add entry' }).click();
  await expect(budget2.getByText('Accommodation · $100.00')).toBeVisible();

  // ITN-16: any catalog city, on a travel day.
  const transport = page.getByRole('region', { name: 'Intercity transport' });
  await transport.getByRole('button', { name: 'Add intercity transport' }).click();
  await transport.getByLabel('From city').selectOption('London');
  await transport.getByLabel('To city').selectOption('Cairo');
  await transport.getByLabel('Mode').selectOption({ label: 'Flight' });
  await transport.getByLabel('Travel day').selectOption({ index: 1 });
  await transport.getByLabel('Amount').fill('300');
  await transport.getByRole('button', { name: 'Add transport' }).click();
  await expect(page.getByRole('main').getByText('London → Cairo · Flight · $300.00')).toBeVisible();

  // ITN-14/18 totals come from the backend: 25.50 + 500 EGP (=10) + 100 + 300.
  await expect(grandTotal(page)).toHaveText('$435.50');
  await expect(page.getByRole('main').getByText('Subtotal $435.50')).toBeVisible();
  await expect(page.getByRole('main').getByText(/Converted with rates from/)).toBeVisible();

  // ITN-10: clearing the optional cost and times removes them from the totals.
  await day1.getByRole('button', { name: 'Edit activity Pyramids at sunrise' }).click();
  await day1.getByLabel('Cost (optional)').fill('');
  await day1.getByLabel('Start time (optional)').fill('');
  await day1.getByLabel('End time (optional)').fill('');
  await day1.getByRole('button', { name: 'Save activity' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Activity saved.' })).toBeVisible();
  await expect(day1.getByText('09:00–12:00')).toHaveCount(0);
  await expect(grandTotal(page)).toHaveText('$410.00');

  // ITN-18: another display currency; a stale cache is flagged; no rates at all is a clear error.
  await fixture('rates', { base: 'EGP', rates: JSON.stringify({ USD: 0.02 }) });
  await page.getByLabel('Show totals in').selectOption('EGP');
  await expect(grandTotal(page)).toHaveText('EGP 20,500.00');
  await fixture('rates', { base: 'EUR', rates: JSON.stringify({ USD: 1.25, EGP: 62.5 }), stale: 'true' });
  await page.getByLabel('Show totals in').selectOption('EUR');
  await expect(grandTotal(page)).toHaveText('€328.00');
  await expect(page.getByRole('note')).toContainText('last saved rates were used');
  await page.getByLabel('Show totals in').selectOption('JPY');
  await expect(page.getByRole('main').getByText(/Exchange rates are temporarily unavailable/)).toBeVisible();
  await page.getByLabel('Show totals in').selectOption('USD');
  await expect(grandTotal(page)).toHaveText('$410.00');

  // Deleting an entry recalculates.
  await budget2.getByRole('button', { name: 'Delete entry' }).click();
  await page.getByRole('dialog', { name: 'Delete this budget entry?' }).getByRole('button', { name: 'Delete entry' }).click();
  await expect(grandTotal(page)).toHaveText('$310.00');

  // ITN-21 read-only view for another traveler: activities, photo, entries and the same totals.
  await page.getByRole('button', { name: 'Make public' }).click();
  await page.getByRole('dialog', { name: 'Make this itinerary public?' }).getByRole('button', { name: 'Make public' }).click();
  await expect(page.getByRole('main').getByText('Itinerary is now public.')).toBeVisible();
  const other = await browser.newPage();
  await newTraveler(other, 'Curious Reader');
  await other.goto(`/itineraries/${id}`);
  await expect(other.getByRole('main').getByText('Pyramids at sunrise', { exact: true })).toBeVisible();
  await expect(other.getByRole('img', { name: 'Pyramids at sunrise, photo 1' })).toBeVisible();
  await expect(other.getByRole('main').getByText('Koshary dinners')).toBeVisible();
  await expect(grandTotal(other)).toHaveText('$310.00');
  await expect(other.getByRole('button', { name: /Delete|Edit/ })).toHaveCount(0);
  await other.close();

  // Remove the photo as the owner.
  await day1.getByRole('button', { name: 'Remove photos for pyramids at sunrise' }).click();
  await page.getByRole('dialog', { name: 'Remove this image?' }).getByRole('button', { name: 'Remove' }).click();
  await expect(day1.getByText('0 / 5')).toBeVisible();
});

// ---------------------------------------------------------------- slice 3: ITN-21 discovery and clone

async function call<T>(page: Page, method: string, path: string, body?: unknown): Promise<T> {
  const result = await page.evaluate(async ([m, p, b]) => {
    const response = await fetch(`/api${p}`, { method: m as string, headers: b ? { 'Content-Type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined });
    return { status: response.status, body: await response.json().catch(() => null) };
  }, [method, path, body] as const);
  expect(result.status, JSON.stringify(result.body)).toBeLessThan(300);
  return result.body as T;
}

async function seedTrip(page: Page, title: string, countries: string[], cities: string[], visibility: 'PUBLIC' | 'PRIVATE') {
  const created = await call<{ itineraryId: string }>(page, 'POST', '/itineraries', { title, countries, startDate: '2027-05-01', visibility });
  for (const city of cities) await call(page, 'POST', `/itineraries/${created.itineraryId}/days`, { city });
  return created.itineraryId;
}

const resultTitles = (page: Page) => page.getByRole('main').getByRole('list').getByRole('heading', { level: 3 });

test('guests search public itineraries by keyword, country and length; private ones never appear', async ({ page, browser }) => {
  await newTraveler(page, 'Zephyr Author');
  await seedTrip(page, 'Zephyr Nile week', ['EG'], ['Cairo', 'Cairo'], 'PUBLIC');
  await seedTrip(page, 'Zephyr Tokyo dash', ['JP'], ['Tokyo'], 'PUBLIC');
  await seedTrip(page, 'Zephyr secret plan', ['EG'], ['Cairo'], 'PRIVATE');

  const guest = await (await browser.newContext()).newPage();
  await guest.goto('/explore/itineraries?q=Zephyr');
  await expect(guest.getByRole('main').getByText('2 itineraries found')).toBeVisible();
  await expect(resultTitles(guest)).toHaveText(['Zephyr Tokyo dash', 'Zephyr Nile week']);
  await expect(guest.getByRole('main').getByText('By Zephyr Author').first()).toBeVisible();

  // Filters live in the URL (GET form).
  await guest.getByLabel('Country').selectOption({ label: 'Japan' });
  await guest.getByRole('button', { name: 'Search' }).click();
  await expect(guest).toHaveURL(/country=JP/);
  await expect(resultTitles(guest)).toHaveText(['Zephyr Tokyo dash']);

  await guest.goto('/explore/itineraries?q=Zephyr&minDays=2');
  await expect(resultTitles(guest)).toHaveText(['Zephyr Nile week']);
  await guest.goto('/explore/itineraries?q=Zephyr&sort=TITLE');
  await expect(resultTitles(guest)).toHaveText(['Zephyr Nile week', 'Zephyr Tokyo dash']);

  // Invalid range is explained, not sent.
  await guest.goto('/explore/itineraries?q=Zephyr&minDays=3&maxDays=2');
  await expect(guest.getByRole('main').getByText('Maximum days must not be less than minimum days.')).toBeVisible();

  await guest.goto('/explore/itineraries?q=NoSuchTripAnywhere');
  await expect(guest.getByRole('main').getByText('No itineraries match these filters')).toBeVisible();
  await guest.close();
});

test('a guest signs in to clone a public itinerary; the copy is private and independent; privacy revokes access', async ({ page, browser }) => {
  await newTraveler(page, 'Original Author');
  const id = await seedTrip(page, 'Quokka Cairo loop', ['EG'], ['Cairo', 'Cairo'], 'PUBLIC');
  await call(page, 'POST', `/itineraries/${id}/days/${(await call<{ days: { dayId: string }[] }>(page, 'GET', `/itineraries/${id}`)).days[0].dayId}/activities`, { title: 'Khan el-Khalili walk' });

  const context = await browser.newContext();
  const guest = await context.newPage();
  await guest.goto(`/explore/itineraries/${id}`);
  await expect(guest.getByRole('heading', { level: 1, name: 'Quokka Cairo loop' })).toBeVisible();
  await expect(guest.getByRole('main').getByText('Khan el-Khalili walk')).toBeVisible();
  await guest.getByRole('link', { name: 'Sign in to clone' }).click();
  await expect(guest).toHaveURL(/\/login\?returnTo=%2Fexplore%2Fitineraries%2F/);

  // Sign in on the login page, then the user is returned to the trip (ACC-10).
  const account = await fixture<Account>('user', { name: 'Cloning Traveler' });
  await guest.getByLabel('Email').fill(account.email);
  await guest.getByLabel('Password').fill(account.password);
  await guest.getByRole('button', { name: /sign in/i }).click();
  await expect(guest).toHaveURL(new RegExp(`/explore/itineraries/${id}$`));

  await guest.getByRole('button', { name: 'Clone to my itineraries' }).click();
  await expect(guest).toHaveURL(/\/itineraries\/[a-f0-9]{24}\/edit\?cloned=1/);
  const copyId = guest.url().match(/itineraries\/([a-f0-9]{24})/)![1];
  expect(copyId).not.toBe(id);
  await expect(guest.getByRole('main').getByText('Cloned. This private copy is yours to edit')).toBeVisible();
  await expect(guest.getByRole('main').getByText('Private', { exact: true })).toBeVisible();

  // Editing the copy does not change the original.
  await guest.getByRole('button', { name: 'Delete day 2', exact: true }).click();
  await guest.getByRole('dialog', { name: 'Delete day 2?' }).getByRole('button', { name: 'Delete day' }).click();
  await expect(guest.getByRole('main').getByText('1 of 60 days')).toBeVisible();
  await guest.goto(`/itineraries/${copyId}`);
  await expect(guest.getByRole('main').getByText('Cloned from “Quokka Cairo loop” by Original Author')).toBeVisible();
  expect((await call<{ dayCount: number }>(page, 'GET', `/itineraries/${id}`)).dayCount).toBe(2);

  // The author makes the original private: it disappears for everyone else at once.
  await call(page, 'PATCH', `/itineraries/${id}`, { visibility: 'PRIVATE' });
  await guest.goto(`/explore/itineraries/${id}`);
  await expect(guest.getByRole('heading', { name: /not found/i })).toBeVisible();
  await guest.goto('/explore/itineraries?q=Quokka');
  await expect(guest.getByRole('main').getByText('No itineraries match these filters')).toBeVisible();
  // The clone is unaffected.
  await guest.goto(`/itineraries/${copyId}`);
  await expect(guest.getByRole('heading', { level: 1, name: 'Quokka Cairo loop' })).toBeVisible();
  await context.close();
});

// ---------------------------------------------------------------- slice 4: ITN-25/26 travel search reuse

function isoDaysFromNow(days: number): string {
  const date = new Date(Date.now() + days * 86_400_000);
  return date.toISOString().slice(0, 10);
}

test('ITN-25: hotels for a city stop use the stop dates and continue into the hotel flow', async ({ page }) => {
  await newTraveler(page, 'Stay Planner');
  const start = isoDaysFromNow(40);
  const created = await call<{ itineraryId: string }>(page, 'POST', '/itineraries', { title: 'Nile and Gulf', countries: ['EG', 'AE'], startDate: start });
  const id = created.itineraryId;
  for (const city of ['Cairo', 'Cairo', 'Dubai']) await call(page, 'POST', `/itineraries/${id}/days`, { city });
  await fixture('hotel', { name: 'Zeta Nile Hotel', city: 'Cairo', countryCode: 'EG', rooms: '2' });
  await fixture('hotel', { name: 'Zeta Gulf Hotel', city: 'Dubai', countryCode: 'AE', rooms: '1' });

  await page.goto(`/itineraries/${id}/edit`);
  await page.getByRole('link', { name: 'Find hotels for Cairo' }).click();
  await expect(page).toHaveURL(new RegExp(`/itineraries/${id}/hotels\\?dayId=`));
  const main = page.getByRole('main');
  // Check-in = first day of the stop, check-out = the day after its last day (two Cairo nights).
  await expect(main.getByText(/Cairo: check-in .* \(2 nights\), 1 guest, 1 room\./)).toBeVisible();
  const nile = main.getByRole('link', { name: 'Zeta Nile Hotel' });
  await expect(nile).toBeVisible();
  await expect(nile).toHaveAttribute('href', new RegExp(`checkIn=${start}&checkOut=${isoDaysFromNowFrom(start, 2)}&guests=1&rooms=1`));
  await expect(main.getByRole('link', { name: 'Zeta Gulf Hotel' })).toHaveCount(0);

  // Inline validation, then a two-room search still finds the two-room hotel.
  await page.getByLabel('Guests').fill('1');
  await page.getByLabel('Rooms').fill('2');
  await page.getByRole('button', { name: 'Search hotels' }).click();
  await expect(main.getByText('Each room needs at least one guest.')).toBeVisible();
  await page.getByLabel('Guests').fill('3');
  await page.getByRole('button', { name: 'Search hotels' }).click();
  await expect(main.getByText(/3 guests, 2 rooms/)).toBeVisible();
  await expect(nile).toBeVisible();

  // Another stop: Dubai is day 3 only, so one night; the state survives a reload.
  await page.getByLabel('City stop').selectOption({ label: 'Dubai · day 3' });
  await page.getByLabel('Guests').fill('2');
  await page.getByLabel('Rooms').fill('1');
  await page.getByRole('button', { name: 'Search hotels' }).click();
  await expect(main.getByText(/Dubai: check-in .* \(1 night\), 2 guests, 1 room\./)).toBeVisible();
  await expect(main.getByRole('link', { name: 'Zeta Gulf Hotel' })).toBeVisible();
  await page.reload();
  await expect(main.getByRole('link', { name: 'Zeta Gulf Hotel' })).toBeVisible();
  await expect(main.getByRole('link', { name: 'Open in hotel search' })).toHaveAttribute('href', /city=Dubai/);

  // Lama's card leads into her hotel page with the same dates.
  await main.getByRole('link', { name: 'Zeta Gulf Hotel' }).click();
  await expect(page).toHaveURL(new RegExp(`/hotels/[a-f0-9]{24}\\?checkIn=${isoDaysFromNowFrom(start, 2)}`));
});

function isoDaysFromNowFrom(start: string, days: number): string {
  return new Date(Date.parse(`${start}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

test('ITN-26: flights from a chosen origin to the first city, defaulting to trip dates, with matching returns only', async ({ page }) => {
  await newTraveler(page, 'Flight Planner');
  const start = isoDaysFromNow(45);
  const last = isoDaysFromNowFrom(start, 2);
  const created = await call<{ itineraryId: string }>(page, 'POST', '/itineraries', { title: 'Cairo long weekend', countries: ['EG'], startDate: start });
  const id = created.itineraryId;
  for (const city of ['Cairo', 'Cairo', 'Cairo']) await call(page, 'POST', `/itineraries/${id}/days`, { city });
  const early = await fixture<{ flightNumber: string }>('flight', { from: 'LHR', to: 'CAI', date: start, hour: '6', number: 'MS801' });
  const late = await fixture<{ flightNumber: string; flightId: string; cabinId: string }>('flight', { from: 'LHR', to: 'CAI', date: start, hour: '20', number: 'MS805' });
  // Leaves before the late outbound lands: it may pair with the early one only.
  await fixture('flight', { from: 'CAI', to: 'LHR', date: start, hour: '22', number: 'MS900' });
  const back = await fixture<{ flightId: string; cabinId: string }>('flight', { from: 'CAI', to: 'LHR', date: last, hour: '12', number: 'MS902' });

  await page.goto(`/itineraries/${id}/edit`);
  await page.getByRole('link', { name: 'Find flights to Cairo' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Flights to Cairo' })).toBeVisible();
  // Dates are prefilled from the trip; Cairo itself is not offered as an origin.
  await expect(page.getByLabel('Departure date')).toHaveValue(start);
  await expect(page.getByLabel('Return date')).toHaveValue(last);
  await expect(page.getByLabel('From airport').locator('option', { hasText: '(CAI)' })).toHaveCount(0);

  await page.getByLabel('Infants (under 2)').fill('2');
  await page.getByLabel('From airport').selectOption('LHR');
  await page.getByRole('button', { name: 'Search flights to Cairo' }).click();
  await expect(page.getByRole('main').getByText('Each infant must travel with an adult.')).toBeVisible();
  await page.getByLabel('Infants (under 2)').fill('0');
  await page.getByRole('button', { name: 'Search flights to Cairo' }).click();

  const outbound = page.getByRole('region', { name: '1. Choose your outbound flight' });
  const inbound = page.getByRole('region', { name: '2. Choose your return flight' });
  await expect(outbound.getByText(`Nile Air · ${early.flightNumber}`)).toBeVisible();
  await expect(outbound.getByText(`Nile Air · ${late.flightNumber}`)).toBeVisible();
  await expect(inbound.getByText('Choose an outbound flight first')).toBeVisible();

  // Choosing the late outbound leaves only the return that departs after it lands.
  await outbound.locator('div.rounded-card', { hasText: `Nile Air · ${late.flightNumber}` }).getByRole('button', { name: 'Select' }).click();
  await expect(inbound.getByText('Nile Air · MS902')).toBeVisible();
  await expect(inbound.getByText('Nile Air · MS900')).toHaveCount(0);
  await inbound.getByRole('button', { name: 'Select' }).click();

  const go = page.getByRole('link', { name: 'Continue to booking' });
  const href = decodeURIComponent((await go.getAttribute('href'))!);
  expect(JSON.parse(href.split('selection=')[1])).toEqual({
    segments: [{ flightId: late.flightId, cabinId: late.cabinId }, { flightId: back.flightId, cabinId: back.cabinId }], adults: 1, children: 0, infants: 0,
  });
  // Criteria are kept in the URL.
  await expect(page).toHaveURL(/departureAirportCode=LHR&roundTrip=true/);
  for (const width of [360, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `overflow at ${width}px`).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `test-results/itineraries/trip-flights-${width}.png`, fullPage: true });
  }
  await go.click();
  await expect(page).toHaveURL(/\/bookings\/flights\/new\?selection=/);
});

// ---------------------------------------------------------------- slice 5: ITN-27/28 bonuses

test('ITN-27: link real confirmed bookings to matching days; they feed the budget once and stay owner-only', async ({ page, browser }) => {
  await newTraveler(page, 'Booking Linker');
  const start = isoDaysFromNow(50);
  const { itineraryId: id } = await call<{ itineraryId: string }>(page, 'POST', '/itineraries', { title: 'Linked Cairo', countries: ['EG'], startDate: start, visibility: 'PUBLIC' });
  for (const city of ['Cairo', 'Cairo', 'Cairo']) await call(page, 'POST', `/itineraries/${id}/days`, { city });

  // Real holds through Osama's and Ismail's APIs, then confirmed as the payment webhook would.
  const hotel = await fixture<{ hotelId: string; roomIds: string[] }>('hotel', { name: 'Linked Nile Hotel', rooms: '2', price: '9000' });
  const stay = await call<{ hotelBookingId: string }>(page, 'POST', '/hotel-bookings', {
    hotelId: hotel.hotelId, checkIn: isoDaysFromNowFrom(start, 1), checkOut: isoDaysFromNowFrom(start, 3), rooms: [{ roomId: hotel.roomIds[0], adults: 1, childrenAges: [] }],
  });
  await fixture('confirm', { type: 'HOTEL', id: stay.hotelBookingId });
  // A second, still pending hold is listed but cannot be linked.
  await call(page, 'POST', '/hotel-bookings', {
    hotelId: hotel.hotelId, checkIn: isoDaysFromNowFrom(start, 1), checkOut: isoDaysFromNowFrom(start, 2), rooms: [{ roomId: hotel.roomIds[1], adults: 1, childrenAges: [] }],
  });
  const flight = await fixture<{ flightId: string; cabinId: string; flightNumber: string }>('flight', { from: 'LHR', to: 'CAI', date: start, hour: '9', price: '15000', number: 'MS777' });
  const trip = await call<{ flightBookingId: string }>(page, 'POST', '/flight-bookings/hold', {
    segments: [{ flightId: flight.flightId, cabinId: flight.cabinId }],
    passengers: [{ fullName: 'Booking Linker', dateOfBirth: '1994-02-10', documentNumber: 'P1234567', type: 'ADULT' }],
  });
  await fixture('confirm', { type: 'FLIGHT', id: trip.flightBookingId });

  // Bookings are priced in the platform currency (EGP); this USD itinerary converts them at 50 EGP per USD.
  await fixture('rates', { base: 'USD', rates: JSON.stringify({ EGP: 50, EUR: 0.9, GBP: 0.8 }) });
  await page.goto(`/itineraries/${id}/edit`);
  const linked = page.getByRole('region', { name: 'Your booked flights and hotels' });
  await expect(grandTotal(page)).toHaveText('$0.00');

  // Hotel: only nights of the stay (days 2 and 3) are offered.
  await linked.getByRole('button', { name: 'Link a booking' }).click();
  const form = page.getByRole('form', { name: 'Link a booking' });
  await expect(form.getByText(/Only confirmed or completed bookings can be linked/)).toBeVisible();
  await form.getByRole('radio', { name: /Linked Nile Hotel · Ref ITN/ }).check();
  await expect(form.getByLabel('Itinerary day').locator('option')).toHaveCount(2);
  await form.getByLabel('Itinerary day').selectOption({ index: 1 });
  await form.getByRole('button', { name: 'Link booking' }).click();
  await expect(linked.getByText('Linked Nile Hotel', { exact: true })).toBeVisible();
  await expect(linked.getByText('Counts in budget')).toBeVisible();
  // 2 nights x EGP 90.00 = EGP 180.00 = $3.60, read live from the booking.
  await expect(grandTotal(page)).toHaveText('$3.60');
  // View booking opens Osama's reservation detail for exactly this booking.
  const hotelRow = linked.getByRole('listitem').filter({ hasText: 'Linked Nile Hotel' });
  await expect(hotelRow.getByRole('link', { name: 'View booking' })).toHaveAttribute('href', `/bookings/hotels/${stay.hotelBookingId}`);
  await hotelRow.getByRole('link', { name: 'View booking' }).click();
  await expect(page).toHaveURL(new RegExp(`/bookings/hotels/${stay.hotelBookingId}$`));
  await expect(page.getByRole('heading', { level: 1, name: 'Linked Nile Hotel' })).toBeVisible();
  await page.goBack();
  await expect(linked.getByText('Linked Nile Hotel', { exact: true })).toBeVisible();

  // Flight: only its local departure day (day 1).
  await linked.getByRole('button', { name: 'Link a booking' }).click();
  await form.getByLabel('Booking type').selectOption('FLIGHT');
  await form.getByRole('radio', { name: /MS777 LHR→CAI/ }).check();
  await expect(form.getByLabel('Itinerary day').locator('option')).toHaveText([/^Day 1 ·/]);
  await form.getByRole('button', { name: 'Link booking' }).click();
  await expect(grandTotal(page)).toHaveText('$6.60');
  // View booking opens Ismail's detail for this booking; Back shows the saved links, not the page as first
  // rendered (Next's client cache would otherwise restore "No bookings linked yet" next to a $6.60 budget).
  const flightRow = linked.getByRole('listitem').filter({ hasText: 'MS777' });
  await expect(flightRow.getByRole('link', { name: 'View booking' })).toHaveAttribute('href', `/bookings/flights/${trip.flightBookingId}`);
  await flightRow.getByRole('link', { name: 'View booking' }).click();
  await expect(page).toHaveURL(new RegExp(`/bookings/flights/${trip.flightBookingId}$`));
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/itineraries/${id}/edit$`));
  await expect(linked.getByRole('listitem')).toHaveCount(2);
  await expect(linked.getByText('No bookings linked yet', { exact: false })).toHaveCount(0);
  await expect(grandTotal(page)).toHaveText('$6.60');
  // Already-linked bookings are not offered twice.
  await linked.getByRole('button', { name: 'Link a booking' }).click();
  await expect(form.getByText(/Already linked/).first()).toBeVisible();
  await form.getByRole('button', { name: 'Cancel' }).click();

  // Moving day 1 later shows the mismatch on the flight link.
  await page.getByRole('button', { name: 'Move day 1 later' }).click();
  await expect(linked.getByText('Day no longer matches the booking dates')).toBeVisible();

  // Links are owner-only, even on a public itinerary.
  const other = await browser.newPage();
  await newTraveler(other, 'Nosy Reader');
  await other.goto(`/itineraries/${id}`);
  await expect(other.getByRole('heading', { level: 1, name: 'Linked Cairo' })).toBeVisible();
  await expect(other.getByRole('main').getByText('Linked Nile Hotel')).toHaveCount(0);
  await expect(other.getByRole('main').getByText(/MS777/)).toHaveCount(0);
  await other.close();

  // Unlinking removes it from the budget; the booking itself is untouched.
  await linked.getByRole('button', { name: 'Unlink Linked Nile Hotel' }).click();
  await page.getByRole('dialog', { name: 'Unlink this booking?' }).getByRole('button', { name: 'Unlink' }).click();
  await expect(grandTotal(page)).toHaveText('$3.00');
  expect((await call<{ status: string }>(page, 'GET', `/hotel-bookings/${stay.hotelBookingId}`)).status).toBe('CONFIRMED');
});

test('ITN-28: authorized PDF download and clear errors', async ({ page, browser }) => {
  await newTraveler(page, 'Pdf Owner');
  const id = await seedTrip(page, 'Printable Cairo', ['EG'], ['Cairo'], 'PRIVATE');
  await page.goto(`/itineraries/${id}`);
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download “Printable Cairo” as PDF' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe(`itinerary-${id}.pdf`);
  const stream = await download.createReadStream();
  const first = await new Promise<Buffer>(resolve => stream.once('data', chunk => resolve(chunk as Buffer)));
  expect(first.subarray(0, 4).toString()).toBe('%PDF');
  await expect(page.getByRole('main').getByText(`Downloaded itinerary-${id}.pdf.`)).toBeVisible();

  // Guests are asked to sign in (the endpoint needs a session); others cannot export a private trip.
  await call(page, 'PATCH', `/itineraries/${id}`, { visibility: 'PUBLIC' });
  const context = await browser.newContext();
  const guest = await context.newPage();
  await guest.goto(`/explore/itineraries/${id}`);
  await expect(guest.getByRole('link', { name: 'Sign in to download PDF' })).toBeVisible();
  await context.close();

  const other = await browser.newPage();
  await newTraveler(other, 'Pdf Stranger');
  await other.goto(`/explore/itineraries/${id}`);
  await call(page, 'PATCH', `/itineraries/${id}`, { visibility: 'PRIVATE' });
  await other.getByRole('button', { name: 'Download “Printable Cairo” as PDF' }).click();
  await expect(other.getByRole('main').getByText('This itinerary is no longer available to you, so it cannot be exported.')).toBeVisible();
  await other.close();
});

// ---------------------------------------------------------------- expired session and refresh recovery

test('an expired session mid-edit explains itself, keeps unsaved text, and recovers after signing in again', async ({ page }) => {
  const account = await newTraveler(page, 'Session Tester');
  const id = await seedTrip(page, 'Session trip', ['EG'], ['Cairo'], 'PRIVATE');
  await page.goto(`/itineraries/${id}/edit`);
  const form = page.getByRole('region', { name: 'Add a day' });
  await form.getByLabel('City').selectOption({ label: 'Cairo' });
  await form.getByLabel('Notes (optional)').fill('Felucca ride at sunset');

  // The server ends the session (idle timeout, sign-out elsewhere) while the page is open.
  await fixture('end-sessions', { email: account.email });
  await form.getByRole('button', { name: 'Add day' }).click();
  await expect(page.getByRole('main').getByText('Your session has ended. Sign in again to keep editing; unsaved text is kept on this page.')).toBeVisible();
  await expect(form.getByLabel('Notes (optional)')).toHaveValue('Felucca ride at sunset');
  await expect(page.getByRole('main').getByText('1 of 60 days')).toBeVisible();
  // The shared header reflects the ended session.
  await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in' })).toBeVisible();

  // A refresh while signed out goes to sign-in and returns to the editor afterwards (ACC-10).
  await page.reload();
  await expect(page).toHaveURL(/\/login\?returnTo=%2Fitineraries%2F[a-f0-9]{24}%2Fedit/);
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page).toHaveURL(new RegExp(`/itineraries/${id}/edit$`));

  // Nothing was half-saved; the same edit now succeeds.
  await expect(page.getByRole('main').getByText('1 of 60 days')).toBeVisible();
  await addDay(page, 'Cairo');
  await expect(page.getByRole('main').getByText('2 of 60 days')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('main').getByText('2 of 60 days')).toBeVisible();
});

// ---------------------------------------------------------------- peer review: long unbroken titles

test('a 100-character title without spaces wraps on every itinerary page at 360 px', async ({ page }) => {
  await newTraveler(page, 'Long Title Tester');
  const title = 'Supercalifragilistic'.repeat(5); // 100 characters, no spaces
  const id = await seedTrip(page, title, ['EG'], ['Cairo'], 'PUBLIC');
  const activity = 'Longactivitytitle'.repeat(7).slice(0, 120);
  const dayId = (await call<{ days: { dayId: string }[] }>(page, 'GET', `/itineraries/${id}`)).days[0].dayId;
  await call(page, 'POST', `/itineraries/${id}/days/${dayId}/activities`, { title: activity });
  await page.setViewportSize({ width: 360, height: 800 });
  for (const path of ['/itineraries', `/itineraries/${id}`, `/itineraries/${id}/edit`, `/explore/itineraries?q=${title.slice(0, 40)}`, `/explore/itineraries/${id}`, `/itineraries/${id}/hotels`]) {
    await page.goto(path);
    await expect(page.getByRole('main').getByText(title).first()).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `horizontal overflow on ${path}`).toBeLessThanOrEqual(0);
  }
});

// ---------------------------------------------------------------- follow-up: Arwa's ReportAction and Pagination

test('GEN-09: other travelers can report a public itinerary once; the owner cannot', async ({ page, browser }) => {
  await newTraveler(page, 'Reported Author');
  const id = await seedTrip(page, 'Report me trip', ['EG'], ['Cairo'], 'PUBLIC');
  await page.goto(`/explore/itineraries/${id}`);
  await expect(page.getByRole('link', { name: 'Edit your itinerary' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Report this itinerary' })).toHaveCount(0);

  const reader = await browser.newPage();
  await newTraveler(reader, 'Careful Reader');
  await reader.goto(`/explore/itineraries/${id}`);
  await reader.getByRole('button', { name: 'Report this itinerary' }).click();
  const dialog = reader.getByRole('dialog', { name: 'Report this itinerary' });
  await dialog.getByLabel('Reason').fill('bad');
  await dialog.getByRole('button', { name: 'Send report' }).click();
  await expect(dialog.getByText('Reason must be 5 to 500 characters.')).toBeVisible();
  await dialog.getByLabel('Reason').fill('Contains misleading safety advice.');
  await dialog.getByRole('button', { name: 'Send report' }).click();
  await expect(reader.getByRole('main').getByText('Reported. Thank you.')).toBeVisible();

  // The same trip seen through /itineraries/[id]: a second report is refused politely (once per item).
  await reader.goto(`/itineraries/${id}`);
  await reader.getByRole('button', { name: 'Report this itinerary' }).click();
  await reader.getByRole('dialog', { name: 'Report this itinerary' }).getByLabel('Reason').fill('Reporting it a second time.');
  await reader.getByRole('dialog', { name: 'Report this itinerary' }).getByRole('button', { name: 'Send report' }).click();
  await expect(reader.getByRole('main').getByText('You already reported this itinerary.')).toBeVisible();
  await reader.close();
});

test('GEN-09: a guest signs in to report and returns; another account signing in discards the open draft', async ({ page, browser }) => {
  await newTraveler(page, 'Switch Author');
  const id = await seedTrip(page, 'Account switch trip', ['EG'], ['Cairo'], 'PUBLIC');

  // Guest: Report sends them to sign in and back to the same itinerary (ACC-10).
  const context = await browser.newContext();
  const first = await context.newPage();
  await first.goto(`/explore/itineraries/${id}`);
  await first.getByRole('button', { name: 'Report this itinerary' }).click();
  await expect(first).toHaveURL(/\/login\?returnTo=%2Fexplore%2Fitineraries%2F/);
  const one = await fixture<Account>('user', { name: 'First Reader' });
  await first.getByLabel('Email').fill(one.email);
  await first.getByLabel('Password').fill(one.password);
  await first.getByRole('button', { name: /sign in/i }).click();
  await expect(first).toHaveURL(new RegExp(`/explore/itineraries/${id}$`));

  // First traveler opens the dialog and types a draft, but does not send it.
  await first.getByRole('button', { name: 'Report this itinerary' }).click();
  const dialog = first.getByRole('dialog', { name: 'Report this itinerary' });
  await dialog.getByLabel('Reason').fill('Draft written by the first traveler.');

  // A second traveler signs in in another tab of the same browser (the session cookie is replaced).
  const second = await context.newPage();
  await newTraveler(second, 'Second Reader');
  await second.close();

  // Back on the first tab: the session refreshes on focus and the previous account's draft is gone.
  await first.bringToFront();
  await first.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(dialog).toHaveCount(0);
  await first.getByRole('button', { name: 'Report this itinerary' }).click();
  await expect(first.getByRole('dialog', { name: 'Report this itinerary' }).getByLabel('Reason')).toHaveValue('');

  // The second traveler can now send their own report.
  await first.getByRole('dialog', { name: 'Report this itinerary' }).getByLabel('Reason').fill('Sent by the second traveler.');
  await first.getByRole('dialog', { name: 'Report this itinerary' }).getByRole('button', { name: 'Send report' }).click();
  await expect(first.getByRole('main').getByText('Reported. Thank you.')).toBeVisible();
  await context.close();
});

test('the editor is rendered with country names (no code flash) and Clone keeps its own width at 768 px', async ({ page, browser }) => {
  await newTraveler(page, 'Polish Author');
  const id = await seedTrip(page, 'Polished Cairo', ['EG'], ['Cairo'], 'PUBLIC');
  // The server-rendered editor HTML already names the country, before any client catalog request.
  const html = await (await page.request.get(`/itineraries/${id}/edit`)).text();
  expect(html).toContain('Egypt');
  expect(html).not.toMatch(/>EG<!-- -->/);

  const context = await browser.newContext({ viewport: { width: 768, height: 900 } });
  const reader = await context.newPage();
  await newTraveler(reader, 'Polish Reader');
  await reader.goto(`/explore/itineraries/${id}`);
  const clone = reader.getByRole('button', { name: 'Clone to my itineraries' });
  await expect(clone).toBeVisible();
  const width = (await clone.boundingBox())!.width;
  expect(width, 'Clone button width at 768 px').toBeLessThan(260);
  await context.close();
});

test('GEN-09/GEN-10: an admin opens a reported itinerary from /admin/reports, hides and unhides it; private trips cannot be previewed or moderated', async ({ page, browser }) => {
  await newTraveler(page, 'Reported Nile Author');
  const id = await seedTrip(page, 'Reported Nile trip', ['EG'], ['Cairo'], 'PUBLIC');

  // A traveler reports it through Arwa's ReportAction on the public page.
  const reader = await browser.newPage();
  await newTraveler(reader, 'Worried Reader');
  await reader.goto(`/explore/itineraries/${id}`);
  await reader.getByRole('button', { name: 'Report this itinerary' }).click();
  await reader.getByRole('dialog', { name: 'Report this itinerary' }).getByLabel('Reason').fill('Unsafe advice about the desert.');
  await reader.getByRole('dialog', { name: 'Report this itinerary' }).getByRole('button', { name: 'Send report' }).click();
  await expect(reader.getByRole('main').getByText('Reported. Thank you.')).toBeVisible();

  // The admin sees it in /admin/reports and the Preview link opens the itinerary admin preview route.
  const adminPage = await browser.newPage();
  await signIn(adminPage, await fixture<Account>('user', { name: 'Moderating Admin', role: 'ADMIN' }));
  await adminPage.goto('/admin/reports?targetType=ITINERARY');
  const row = adminPage.getByRole('row').filter({ hasText: id });
  await expect(row).toContainText('Unsafe advice about the desert.');
  await expect(row).toContainText('Worried Reader');
  await row.getByRole('link', { name: 'Preview' }).click();
  await expect(adminPage).toHaveURL(new RegExp(`/itineraries/${id}$`));
  await expect(adminPage.getByRole('heading', { level: 1, name: 'Reported Nile trip' })).toBeVisible();
  await expect(adminPage.getByRole('main').getByRole('button', { name: 'Clone to my itineraries' })).toHaveCount(0);
  await expect(adminPage.getByRole('main').getByRole('button', { name: 'Report this itinerary' })).toHaveCount(0);

  // "Moderate directly" prefills Content with the itinerary; hiding closes the open report.
  await adminPage.goto('/admin/reports?targetType=ITINERARY');
  await adminPage.getByRole('row').filter({ hasText: id }).getByRole('link', { name: 'Moderate directly' }).click();
  await expect(adminPage).toHaveURL(/\/admin\/content\?type=itinerary&id=/);
  await adminPage.getByRole('button', { name: 'Hide', exact: true }).click();
  await expect(adminPage.getByRole('main').getByText('The public itinerary is now hidden. 1 open report was closed.')).toBeVisible();

  // Hidden: the admin preview flags it; other travelers and search no longer see it; the author still does.
  await adminPage.goto(`/itineraries/${id}`);
  await expect(adminPage.getByRole('main').getByText('Hidden by an administrator')).toBeVisible();
  await reader.goto(`/explore/itineraries/${id}`);
  await expect(reader.getByRole('heading', { name: /not found/i })).toBeVisible();
  await reader.goto('/explore/itineraries?q=Reported+Nile');
  await expect(reader.getByRole('main').getByText('No itineraries match these filters')).toBeVisible();
  await page.goto(`/itineraries/${id}`);
  await expect(page.getByRole('main').getByText('Hidden by an administrator')).toBeVisible();

  // Unhide brings it back for everyone.
  await adminPage.goto(`/admin/content?type=itinerary&id=${id}`);
  await adminPage.getByRole('button', { name: 'Unhide' }).click();
  await expect(adminPage.getByRole('main').getByText('The public itinerary is visible again.')).toBeVisible();
  await reader.goto(`/explore/itineraries/${id}`);
  await expect(reader.getByRole('heading', { level: 1, name: 'Reported Nile trip' })).toBeVisible();

  // The owner makes it private: the Preview link now reaches a 404, and Content refuses it (ACC-11).
  await call(page, 'PATCH', `/itineraries/${id}`, { visibility: 'PRIVATE' });
  await adminPage.goto('/admin/reports?targetType=ITINERARY&status=CONTENT_HIDDEN');
  await adminPage.getByRole('row').filter({ hasText: id }).getByRole('link', { name: 'Preview' }).click();
  await expect(adminPage.getByRole('heading', { name: /not found/i })).toBeVisible();
  await adminPage.goto(`/admin/content?type=itinerary&id=${id}`);
  await adminPage.getByRole('button', { name: 'Hide', exact: true }).click();
  await expect(adminPage.getByRole('main').getByText('No public itinerary with this ID. Check the type and the ID. Private itineraries cannot be moderated.')).toBeVisible();
  await adminPage.close();
  await reader.close();
});

test('BON-02: travelers save a public itinerary; making it private leaves only a safe unavailable row', async ({ page, browser }) => {
  await newTraveler(page, 'Saved Author');
  const id = await seedTrip(page, 'Favourite Cairo loop', ['EG'], ['Cairo', 'Cairo'], 'PUBLIC');
  // The owner sees Edit, not Save.
  await page.goto(`/explore/itineraries/${id}`);
  await expect(page.getByRole('link', { name: 'Edit your itinerary' })).toBeVisible();
  await expect(page.getByRole('button', { name: /favourites/ })).toHaveCount(0);

  // Guest: Save sends them to sign in and back to the same itinerary.
  const context = await browser.newContext();
  const reader = await context.newPage();
  await reader.goto(`/explore/itineraries/${id}`);
  await reader.getByRole('button', { name: 'Save Favourite Cairo loop to favourites' }).click();
  await expect(reader).toHaveURL(/\/login\?returnTo=%2Fexplore%2Fitineraries%2F/);
  const account = await fixture<Account>('user', { name: 'Saving Traveler' });
  await reader.getByLabel('Email').fill(account.email);
  await reader.getByLabel('Password').fill(account.password);
  await reader.getByRole('button', { name: /sign in/i }).click();
  await expect(reader).toHaveURL(new RegExp(`/explore/itineraries/${id}$`));

  const save = reader.getByRole('button', { name: /Favourite Cairo loop/ }).filter({ hasText: /Save/ });
  await expect(save).toHaveAttribute('aria-pressed', 'false');
  await save.click();
  await expect(reader.getByRole('main').getByText('Saved to your favourites.')).toBeVisible();
  await expect(save).toHaveAttribute('aria-pressed', 'true');

  // The saved state is the server's: it survives a reload and shows on the other read route too.
  await reader.goto(`/itineraries/${id}`);
  await expect(reader.getByRole('button', { name: /Saved: Favourite Cairo loop/ })).toHaveAttribute('aria-pressed', 'true');
  await reader.goto('/favorites?tab=itineraries');
  await expect(reader.getByRole('main').getByRole('link', { name: 'Favourite Cairo loop' })).toBeVisible();

  // The author makes it private: the favourite stays, but shows nothing of the trip (ITN-20, ACC-11).
  await call(page, 'PATCH', `/itineraries/${id}`, { visibility: 'PRIVATE' });
  await reader.reload();
  await expect(reader.getByRole('main').getByText('This itinerary is no longer available')).toBeVisible();
  await expect(reader.getByRole('main').getByText('Favourite Cairo loop')).toHaveCount(0);
  await reader.goto(`/explore/itineraries/${id}`);
  await expect(reader.getByRole('heading', { name: /not found/i })).toBeVisible();

  // Public again: the same favourite is usable again, without saving twice.
  await call(page, 'PATCH', `/itineraries/${id}`, { visibility: 'PUBLIC' });
  await reader.goto(`/explore/itineraries/${id}`);
  await expect(reader.getByRole('button', { name: /Saved: Favourite Cairo loop/ })).toHaveAttribute('aria-pressed', 'true');
  await reader.getByRole('button', { name: /Saved: Favourite Cairo loop/ }).click();
  await expect(reader.getByRole('main').getByText('Removed from your favourites.')).toBeVisible();
  await expect(reader.getByRole('button', { name: 'Save Favourite Cairo loop to favourites' })).toHaveAttribute('aria-pressed', 'false');
  await context.close();
});

test('GEN-05: the shared Pagination pages the own-itinerary list by URL', async ({ page }) => {
  await newTraveler(page, 'Many Trips');
  for (let index = 1; index <= 11; index += 1) await seedTrip(page, `Paged trip ${String(index).padStart(2, '0')}`, ['EG'], ['Cairo'], 'PRIVATE');
  await page.goto('/itineraries');
  const pages = page.getByRole('navigation', { name: 'Itinerary pages' });
  await expect(pages.getByText('Page 1 of 2')).toBeVisible();
  await expect(pages.getByText('Showing 1–10 of 11')).toBeVisible();
  await pages.getByRole('link', { name: 'Next' }).click();
  await expect(page).toHaveURL(/\/itineraries\?page=2$/);
  await expect(page.getByRole('main').getByRole('link', { name: 'Paged trip 01' })).toBeVisible();
  await expect(pages.getByText('Showing 11–11 of 11')).toBeVisible();
});

test('GEN-05: itinerary days paginate, keep their saved order, and close an empty last page', async ({ page, browser }) => {
  await newTraveler(page, 'Long Trip Planner');
  const id = await seedTrip(page, 'Eleven days in Cairo', ['EG'], [], 'PUBLIC');
  for (let day = 1; day <= 11; day += 1) {
    await call(page, 'POST', `/itineraries/${id}/days`, { city: 'Cairo', notes: `Cairo plan ${day}` });
  }

  await page.goto(`/itineraries/${id}/edit`);
  const days = page.getByRole('list', { name: 'Itinerary days grouped by city' });
  const rows = days.getByRole('button', { name: /^Edit day \d+$/ });
  const pages = page.getByRole('navigation', { name: 'Itinerary day pages' });
  await expect(groupHeadings(page)).toHaveText(['Cairo']);
  await expect(rows).toHaveCount(10);
  await expect(pages.getByText('Page 1 of 2')).toBeVisible();
  await expect(days.getByText('Cairo plan 11', { exact: true })).toHaveCount(0);

  await page.getByText('Totals by day and city stop', { exact: true }).click();
  const budget = page.getByRole('table', { name: /Budget by day/ });
  const budgetRows = budget.getByRole('rowheader');
  const budgetPages = page.getByRole('navigation', { name: 'Budget day pages' });
  const grandTotal = await page.getByTestId('grand-total').innerText();
  await expect(budgetRows).toHaveCount(10);
  await budgetPages.getByRole('button', { name: 'Next' }).click();
  await expect(budgetRows).toHaveCount(1);
  await expect(budgetRows.first()).toHaveText(/^Day 11 /);
  await expect(page.getByTestId('grand-total')).toHaveText(grandTotal);

  // Moving the last visible day follows it onto page two after the full trip is saved.
  await days.getByRole('button', { name: 'Move day 10 later' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Day moved to position 11.' })).toBeVisible();
  await expect(pages.getByText('Page 2 of 2')).toBeVisible();
  await expect(rows).toHaveCount(1);
  await expect(days.getByText('Cairo plan 10', { exact: true })).toBeVisible();

  await page.reload();
  await expect(pages.getByText('Page 1 of 2')).toBeVisible();
  await expect(days.getByText('Cairo plan 11', { exact: true })).toBeVisible();
  await expect(days.getByText('Cairo plan 10', { exact: true })).toHaveCount(0);
  await pages.getByRole('button', { name: 'Next' }).click();
  await expect(days.getByText('Cairo plan 10', { exact: true })).toBeVisible();

  const guest = await browser.newPage();
  await guest.goto(`/explore/itineraries/${id}`);
  const publicDays = guest.getByRole('list', { name: 'Days grouped by city' });
  const publicRows = publicDays.getByRole('heading', { name: /^Day \d+ ·/ });
  const publicPages = guest.getByRole('navigation', { name: 'Itinerary day pages' });
  await expect(publicRows).toHaveCount(10);
  await expect(publicDays.getByText('Cairo plan 11', { exact: true })).toBeVisible();
  await publicPages.getByRole('link', { name: 'Next' }).click();
  await expect(guest).toHaveURL(/\/days\/2$/);
  await expect(publicRows).toHaveCount(1);
  await expect(publicDays.getByText('Cairo plan 10', { exact: true })).toBeVisible();
  await guest.close();

  await days.getByRole('button', { name: 'Delete day 11', exact: true }).click();
  await page.getByRole('dialog', { name: 'Delete day 11?' }).getByRole('button', { name: 'Delete day' }).click();
  await expect(rows).toHaveCount(10);
  await expect(pages).toHaveCount(0);
  await expect(days.getByText('Cairo plan 11', { exact: true })).toBeVisible();
});

// ---------------------------------------------------------------- GEN-10 hand-off to Arwa: admin preview routes

test('admins preview hidden public itineraries at /itineraries/[id] only; private ones stay owner-only', async ({ page, browser }) => {
  await newTraveler(page, 'Hidden Author');
  const id = await seedTrip(page, 'Moderated Cairo', ['EG'], ['Cairo'], 'PUBLIC');
  const dayId = (await call<{ days: { dayId: string }[] }>(page, 'GET', `/itineraries/${id}`)).days[0].dayId;
  await call(page, 'POST', `/itineraries/${id}/days/${dayId}/activities`, { title: 'Reported activity text' });

  const adminPage = await browser.newPage();
  const admin = await fixture<Account>('user', { name: 'Site Admin', role: 'ADMIN' });
  await signIn(adminPage, admin);
  await call(adminPage, 'PATCH', `/admin/content/itinerary/${id}/hide`);

  // The admin preview route: full read-only content, flagged as hidden, with no traveler actions.
  await adminPage.goto(`/itineraries/${id}`);
  await expect(adminPage.getByRole('heading', { level: 1, name: 'Moderated Cairo' })).toBeVisible();
  await expect(adminPage.getByRole('main').getByText('Hidden by an administrator')).toBeVisible();
  await expect(adminPage.getByRole('main').getByText('Reported activity text')).toBeVisible();
  await expect(adminPage.getByRole('main').getByText('By Hidden Author')).toBeVisible();
  await expect(adminPage.getByRole('main').getByRole('button', { name: /Clone|Report/ })).toHaveCount(0);
  await expect(adminPage.getByRole('link', { name: /Edit/ })).toHaveCount(0);
  // The anonymous public page and the editor are not admin preview routes.
  await adminPage.goto(`/explore/itineraries/${id}`);
  await expect(adminPage.getByRole('heading', { name: /not found/i })).toBeVisible();
  await adminPage.goto(`/itineraries/${id}/edit`);
  await expect(adminPage.getByRole('heading', { name: /not found/i })).toBeVisible();

  // Hidden content: still visible to its author (with the flag), not to other travelers or in search.
  await page.goto(`/itineraries/${id}`);
  await expect(page.getByRole('main').getByText('Hidden by an administrator')).toBeVisible();
  const other = await browser.newPage();
  await newTraveler(other, 'Other Reader');
  await other.goto(`/itineraries/${id}`);
  await expect(other.getByRole('heading', { name: /not found/i })).toBeVisible();
  await other.goto('/explore/itineraries?q=Moderated');
  await expect(other.getByRole('main').getByText('No itineraries match these filters')).toBeVisible();

  // Once the owner makes it private, admins cannot open it either (ACC-11).
  await call(page, 'PATCH', `/itineraries/${id}`, { visibility: 'PRIVATE' });
  await adminPage.goto(`/itineraries/${id}`);
  await expect(adminPage.getByRole('heading', { name: /not found/i })).toBeVisible();
  await adminPage.close();
  await other.close();
});


test('GEN-05 pages 11 activities in both itinerary views and clamps the editor after a delete', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await newTraveler(page, 'Activity Pager');
  const id = await seedTrip(page, 'Eleven Cairo activities', ['EG'], ['Cairo'], 'PUBLIC');
  const { days: [day] } = await call<{ days: { dayId: string }[] }>(page, 'GET', '/itineraries/' + id);
  for (let index = 1; index <= 10; index += 1) {
    await call(page, 'POST', '/itineraries/' + id + '/days/' + day.dayId + '/activities', { title: 'Cairo activity ' + index });
  }

  await page.goto('/itineraries/' + id + '/edit');
  const editorDays = page.getByRole('list', { name: 'Itinerary days grouped by city' });
  await editorDays.getByText('Activities and budget for day 1', { exact: false }).click();
  const activities = page.getByRole('region', { name: 'Activities for day 1' });
  const pager = activities.getByRole('navigation', { name: 'Activities for day 1 pages' });
  await expect(activities.getByRole('listitem')).toHaveCount(10);
  await activities.getByRole('button', { name: 'Add activity to day 1' }).click();
  await activities.getByLabel('Activity title').fill('Cairo activity 11');
  await activities.getByRole('button', { name: 'Add activity', exact: true }).click();
  await expect(pager.getByText('Page 2 of 2')).toBeVisible();
  await expect(activities.getByRole('listitem')).toHaveCount(1);

  await activities.getByRole('button', { name: 'Edit activity Cairo activity 11' }).click();
  await expect(pager.getByRole('button', { name: 'Previous' })).toBeDisabled();
  await activities.getByLabel('Activity title').fill('Cairo activity 11 updated');
  await activities.getByRole('button', { name: 'Save activity' }).click();
  await expect(activities.getByText('Cairo activity 11 updated', { exact: true })).toBeVisible();

  const guest = await browser.newPage();
  await guest.goto('/explore/itineraries/' + id);
  const guestDays = guest.getByRole('list', { name: 'Days grouped by city' });
  const guestPager = guestDays.getByRole('navigation', { name: 'Activities for day 1 pages' });
  await expect(guestPager.getByText('Page 1 of 2')).toBeVisible();
  await expect(guestDays.getByText('Cairo activity 1', { exact: true })).toBeVisible();
  await expect(guestDays.getByText('Cairo activity 11 updated', { exact: true })).toHaveCount(0);
  await guestPager.getByRole('button', { name: 'Next' }).click();
  await expect(guestDays.getByText('Cairo activity 11 updated', { exact: true })).toBeVisible();
  await expect(guestDays.getByText('Cairo activity 1', { exact: true })).toHaveCount(0);
  await guest.close();

  await activities.getByRole('button', { name: 'Delete Cairo activity 11 updated' }).click();
  await page.getByRole('dialog', { name: 'Delete this activity?' }).getByRole('button', { name: 'Delete activity' }).click();
  await expect(pager).toHaveCount(0);
  await expect(activities.getByRole('listitem')).toHaveCount(10);
  await expect(activities.getByText('Cairo activity 1', { exact: true })).toBeVisible();
});
