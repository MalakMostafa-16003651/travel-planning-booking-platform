import { expect, request as playwrightRequest, test, type Page } from '@playwright/test';

// BON-02 against the real Nest app on a disposable database (scripts/favorites-backend.cjs).
// /favorites runs on the production build (3171); the FavoriteButton preview runs on `next dev` (3172).
const SCREENS = 'test-results/favorites/screens';
const DEV = 'http://localhost:3172';

type Account = { email: string; password: string };
type Hotel = { hotelId: string; name: string };
type Itinerary = { itineraryId: string; title: string; authorEmail: string };
type Favorite = { favoriteId: string; hotelId?: string; itineraryId?: string; available: boolean; hotel?: unknown; itinerary?: unknown };

async function fixture<T = Record<string, never>>(control: string, query: Record<string, string | number> = {}): Promise<T> {
  const context = await playwrightRequest.newContext();
  const params = new URLSearchParams(Object.entries(query).map(([key, value]) => [key, String(value)]));
  const response = await context.post(`http://127.0.0.1:3170/__m2-favorites-fixture/${control}?${params}`, { headers: { 'X-M2-Favorites-Fixture': 'favorites' } });
  const body = await response.json();
  expect(response.status(), JSON.stringify(body)).toBe(200);
  await context.dispose();
  return body as T;
}

async function api<T>(page: Page, method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> {
  return page.evaluate(async ([m, p, b]) => {
    const response = await fetch(`/api${p}`, { method: m as string, headers: b ? { 'Content-Type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined });
    return { status: response.status, body: await response.json().catch(() => null) };
  }, [method, path, body] as const) as Promise<{ status: number; body: T }>;
}

async function signIn(page: Page, account: Account, origin = '') {
  await page.goto(`${origin}/login`);
  expect((await api(page, 'POST', '/auth/login', account)).status).toBe(200);
}

async function traveler(page: Page, origin = ''): Promise<Account> {
  const account = await fixture<Account>('user');
  await signIn(page, account, origin);
  return account;
}

async function mine(page: Page) {
  return (await api<{ items: Favorite[]; total: number }>(page, 'GET', '/favorites')).body;
}

const main = (page: Page) => page.locator('#main-content');

test('FavoriteButton saves and removes a hotel and an itinerary with a pressed state and one request per click', async ({ page }) => {
  const hotel = await fixture<Hotel>('hotel');
  const trip = await fixture<Itinerary>('itinerary');
  await traveler(page, DEV);
  const posts: string[] = [];
  page.on('request', request => { if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/favorites') posts.push(request.url()); });

  await page.goto(`${DEV}/dev/ui/favorites?hotelId=${hotel.hotelId}&itineraryId=${trip.itineraryId}`);
  const saveHotel = main(page).getByRole('button', { name: 'Save Preview hotel to favourites' });
  await expect(saveHotel).toHaveAttribute('aria-pressed', 'false');
  await saveHotel.dblclick();
  const savedHotel = main(page).getByRole('button', { name: /Saved: Preview hotel/ });
  await expect(savedHotel).toHaveAttribute('aria-pressed', 'true');
  await expect(main(page).getByText('Saved to your favourites.')).toBeVisible();
  expect(posts).toHaveLength(1);

  await main(page).getByRole('button', { name: 'Save Preview itinerary to favourites' }).click();
  await expect(main(page).getByRole('button', { name: /Saved: Preview itinerary/ })).toHaveAttribute('aria-pressed', 'true');
  expect((await mine(page)).total).toBe(2);
  await page.screenshot({ path: `${SCREENS}/button-saved.png` });

  // The pressed state survives a reload (it comes from the real saved list) and the keyboard can toggle it.
  await page.reload();
  await expect(savedHotel).toHaveAttribute('aria-pressed', 'true');
  await savedHotel.focus();
  await page.keyboard.press('Enter');
  await expect(saveHotel).toHaveAttribute('aria-pressed', 'false');
  await expect(main(page).getByText('Removed from your favourites.')).toBeVisible();
  const left = await mine(page);
  expect(left.total).toBe(1);
  expect(left.items[0].itineraryId).toBe(trip.itineraryId);
});

test('a guest is sent to sign in and back; other roles see no button; a saved-elsewhere target corrects itself', async ({ page }) => {
  const hotel = await fixture<Hotel>('hotel');
  const preview = `/dev/ui/favorites?hotelId=${hotel.hotelId}`;
  await page.goto(`${DEV}${preview}`);
  await main(page).getByRole('button', { name: 'Save Preview hotel to favourites' }).click();
  await expect(page).toHaveURL(/\/login\?/);
  expect(new URL(page.url()).searchParams.get('returnTo')).toBe(preview);

  await signIn(page, await fixture<Account>('user', { role: 'HOTEL_MODERATOR' }), DEV);
  await page.goto(`${DEV}${preview}`);
  await expect(main(page).getByRole('heading', { name: /Hotel/ })).toBeVisible();
  await expect(main(page).getByRole('button', { name: /favourites/ })).toHaveCount(0);

  // Saved in another tab after this page loaded: the 409 is explained and the button shows the real state.
  await page.context().clearCookies();
  await traveler(page, DEV);
  await page.goto(`${DEV}${preview}`);
  await expect(main(page).getByRole('button', { name: 'Save Preview hotel to favourites' })).toBeEnabled();
  expect((await api(page, 'POST', '/favorites', { hotelId: hotel.hotelId })).status).toBe(201);
  await main(page).getByRole('button', { name: 'Save Preview hotel to favourites' }).click();
  await expect(main(page).getByText('Already in your favourites.')).toBeVisible();
  await expect(main(page).getByRole('button', { name: /Saved: Preview hotel/ })).toHaveAttribute('aria-pressed', 'true');
});

test('/favorites lists hotels and public itineraries in tabs and removes after confirmation (BON-02)', async ({ page }) => {
  const hotel = await fixture<Hotel>('hotel', { name: 'Nile View Favourite' });
  const trip = await fixture<Itinerary>('itinerary', { title: 'Cairo and Luxor in four days' });
  await traveler(page);
  expect((await api(page, 'POST', '/favorites', { hotelId: hotel.hotelId })).status).toBe(201);
  expect((await api(page, 'POST', '/favorites', { itineraryId: trip.itineraryId })).status).toBe(201);

  await page.goto('/favorites');
  await expect(main(page).getByRole('link', { name: 'Hotels' })).toHaveAttribute('aria-current', 'page');
  await expect(main(page).getByRole('article')).toHaveCount(1);
  await expect(main(page).getByRole('link', { name: 'Nile View Favourite' })).toHaveAttribute('href', `/hotels/${hotel.hotelId}`);
  await expect(main(page).getByText('Cairo, EG')).toBeVisible();
  await page.screenshot({ path: `${SCREENS}/favorites-hotels.png`, fullPage: true });

  await main(page).getByRole('link', { name: 'Public itineraries' }).click();
  await expect(page).toHaveURL(/tab=itineraries/);
  await expect(main(page).getByRole('link', { name: 'Cairo and Luxor in four days' })).toHaveAttribute('href', `/explore/itineraries/${trip.itineraryId}`);

  await main(page).getByRole('button', { name: 'Remove' }).click();
  const dialog = page.getByRole('dialog', { name: 'Remove from favourites?' });
  await expect(dialog.getByRole('button', { name: 'Keep it' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Yes, remove' }).click();
  await expect(main(page).getByText('No saved itineraries')).toBeVisible();
  expect((await mine(page)).total).toBe(1);
});

test('unavailable targets show a safe row with no content and can still be removed (BON-02)', async ({ page }) => {
  const hotel = await fixture<Hotel>('hotel', { name: 'Closed Hotel Secret Name' });
  const privateTrip = await fixture<Itinerary>('itinerary', { title: 'Private Trip Secret Title' });
  const hiddenTrip = await fixture<Itinerary>('itinerary', { title: 'Hidden Trip Secret Title' });
  const goneAuthorTrip = await fixture<Itinerary>('itinerary', { title: 'Deactivated Author Secret Title' });
  await traveler(page);
  for (const body of [{ hotelId: hotel.hotelId }, { itineraryId: privateTrip.itineraryId }, { itineraryId: hiddenTrip.itineraryId }, { itineraryId: goneAuthorTrip.itineraryId }]) {
    expect((await api(page, 'POST', '/favorites', body)).status).toBe(201);
  }
  await fixture('deactivate-hotel', { hotelId: hotel.hotelId });
  await fixture('make-private', { itineraryId: privateTrip.itineraryId });
  await fixture('hide-itinerary', { itineraryId: hiddenTrip.itineraryId });
  await fixture('deactivate-user', { email: goneAuthorTrip.authorEmail });

  await page.goto('/favorites');
  await expect(main(page).getByText('This hotel is no longer available')).toBeVisible();
  await expect(main(page).getByText(/Secret/)).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('Closed Hotel Secret Name');

  await page.goto('/favorites?tab=itineraries');
  await expect(main(page).getByText('This itinerary is no longer available')).toHaveCount(3);
  await expect(page.locator('body')).not.toContainText(/Secret Title/);
  await page.screenshot({ path: `${SCREENS}/favorites-unavailable.png`, fullPage: true });

  await main(page).getByRole('button', { name: 'Remove' }).first().click();
  await page.getByRole('dialog', { name: 'Remove from favourites?' }).getByRole('button', { name: 'Yes, remove' }).click();
  await expect(main(page).getByText('This itinerary is no longer available')).toHaveCount(2);
});

test('more than ten saved hotels page through with the page in the URL; guests and other roles are handled', async ({ page }) => {
  const account = await traveler(page);
  await fixture('many-favorites', { email: account.email, count: 11 });
  await page.goto('/favorites');
  await expect(main(page).getByRole('article')).toHaveCount(10);
  await expect(main(page).getByRole('article').first()).toContainText('Saved Hotel 11');
  await expect(main(page).getByText('Page 1 of 2')).toBeVisible();
  await main(page).getByRole('link', { name: 'Next' }).click();
  await expect(page).toHaveURL(/\/favorites\?page=2$/);
  await expect(main(page).getByRole('article')).toHaveCount(1);
  await page.reload();
  await expect(main(page).getByRole('article')).toContainText('Saved Hotel 01');
  await page.goto('/favorites?page=7');
  await expect(main(page).getByText('This page is empty')).toBeVisible();

  await page.context().clearCookies();
  await page.goto('/favorites?tab=itineraries');
  await expect(page).toHaveURL(/\/login\?/);
  expect(new URL(page.url()).searchParams.get('returnTo')).toBe('/favorites?tab=itineraries');
  await signIn(page, await fixture<Account>('user', { role: 'ADMIN' }));
  await page.goto('/favorites');
  await expect(main(page).getByRole('heading', { name: 'Access denied' })).toBeVisible();
});

test('/favorites reaches older hotels and itineraries beyond 200 mixed entries using real filtered pages', async ({ page }) => {
  test.setTimeout(180_000);
  const oldHotel = await fixture<Hotel>('hotel', { name: 'Old saved hotel beyond 200' });
  const oldTrip = await fixture<Itinerary>('itinerary', { title: 'Old saved itinerary beyond 200' });
  const account = await traveler(page);
  expect((await api(page, 'POST', '/favorites', { hotelId: oldHotel.hotelId })).status).toBe(201);
  expect((await api(page, 'POST', '/favorites', { itineraryId: oldTrip.itineraryId })).status).toBe(201);
  await fixture('age-favorites', { email: account.email });
  await fixture('many-favorites', { email: account.email, count: 205 });

  const mixed = await api<{ total: number; pageSize: number }>(page, 'GET', '/favorites');
  expect(mixed.body.total).toBe(207); expect(mixed.body.pageSize).toBe(10);
  await page.goto('/favorites?page=21');
  await expect(main(page).getByText('Page 21 of 21')).toBeVisible();
  await expect(main(page).getByRole('article')).toHaveCount(6);
  await expect(main(page).getByRole('link', { name: oldHotel.name })).toHaveAttribute('href', `/hotels/${oldHotel.hotelId}`);
  await page.reload();
  await expect(main(page).getByRole('link', { name: oldHotel.name })).toBeVisible();

  await main(page).getByRole('link', { name: 'Public itineraries' }).click();
  await expect(page).toHaveURL(/tab=itineraries/);
  await expect(main(page).getByRole('article')).toHaveCount(1);
  await expect(main(page).getByRole('link', { name: oldTrip.title })).toHaveAttribute('href', `/explore/itineraries/${oldTrip.itineraryId}`);
  await expect(main(page).getByText('Showing your 200 most recent favourites.')).toHaveCount(0);
  await fixture('make-private', { itineraryId: oldTrip.itineraryId });
  await page.reload();
  await expect(main(page).getByText('This itinerary is no longer available')).toBeVisible();
  await expect(main(page).getByText(oldTrip.title)).toHaveCount(0);
  await main(page).getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('dialog', { name: 'Remove from favourites?' }).getByRole('button', { name: 'Yes, remove' }).click();
  await expect(main(page).getByText('No saved itineraries')).toBeVisible();
});

test('/favorites drops the previous traveler\'s saved items at once when another traveler signs in, and reads the new one\'s (two viewers)', async ({ page, context }) => {
  const hotelA = await fixture<Hotel>('hotel', { name: 'Saved by traveler A' });
  const hotelB = await fixture<Hotel>('hotel', { name: 'Saved by traveler B' });
  const b = await fixture<Account>('user');
  const other = await context.newPage();
  await signIn(other, b);
  expect((await api(other, 'POST', '/favorites', { hotelId: hotelB.hotelId })).status).toBe(201);
  await traveler(page);
  expect((await api(page, 'POST', '/favorites', { hotelId: hotelA.hotelId })).status).toBe(201);

  await page.goto('/favorites');
  await expect(main(page).getByRole('link', { name: 'Saved by traveler A' })).toBeVisible();

  // B signs in from another tab of the same browser; A's tab regains focus.
  await signIn(other, b);
  await other.close();
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(main(page).getByRole('link', { name: 'Saved by traveler B' })).toBeVisible();
  await expect(main(page).getByText('Saved by traveler A')).toHaveCount(0);
  await expect(main(page).getByRole('article')).toHaveCount(1);
});

test('FavoriteButton drops the previous traveler\'s saved state and their late save/remove answers after a switch (two viewers)', async ({ page, context }) => {
  const shared = await fixture<Hotel>('hotel');
  const fresh = await fixture<Hotel>('hotel');
  const a = await traveler(page, DEV);
  const b = await fixture<Account>('user');
  expect((await api(page, 'POST', '/favorites', { hotelId: shared.hotelId })).status).toBe(201);
  const other = await context.newPage();
  await signIn(other, b, DEV);
  expect((await api(other, 'POST', '/favorites', { hotelId: shared.hotelId })).status).toBe(201);
  await other.close();
  await signIn(page, a, DEV);

  // Remove: A removes `shared`, but the answer is held until B has signed in. B also saved it, so it stays saved.
  let releaseRemove!: () => void;
  const removeGate = new Promise<void>(resolve => { releaseRemove = resolve; });
  await page.route('**/api/favorites/*', async route => {
    // Sent at once, as A; only the answer is held back.
    if (route.request().method() !== 'DELETE') return route.continue();
    const response = await route.fetch();
    await removeGate;
    await route.fulfill({ response });
  });
  await page.goto(`${DEV}/dev/ui/favorites?hotelId=${shared.hotelId}`);
  const savedShared = main(page).getByRole('button', { name: /Saved: Preview hotel/ });
  await expect(savedShared).toHaveAttribute('aria-pressed', 'true');
  const removed = page.waitForResponse(response => response.request().method() === 'DELETE');
  await savedShared.click();
  const switchTo = async (account: Account) => {
    const tab = await context.newPage();
    await signIn(tab, account, DEV);
    await tab.close();
    await page.bringToFront();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  };
  await switchTo(b);
  releaseRemove();
  await removed;
  await page.waitForTimeout(500);
  await expect(savedShared).toHaveAttribute('aria-pressed', 'true');
  await expect(main(page).getByText('Removed from your favourites.')).toHaveCount(0);
  await expect(main(page).getByText('It was already removed.')).toHaveCount(0);
  await page.unroute('**/api/favorites/*');

  // Save: back as A, a save of `fresh` is held until B signs in again. B's button shows B's real state, not A's save.
  await switchTo(a);
  let releaseSave!: () => void;
  const saveGate = new Promise<void>(resolve => { releaseSave = resolve; });
  await page.route('**/api/favorites', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    const response = await route.fetch();
    await saveGate;
    await route.fulfill({ response });
  });
  await page.goto(`${DEV}/dev/ui/favorites?hotelId=${fresh.hotelId}`);
  const saveFresh = main(page).getByRole('button', { name: 'Save Preview hotel to favourites' });
  await expect(saveFresh).toBeEnabled();
  const saved = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/favorites');
  await saveFresh.click();
  await switchTo(b);
  releaseSave();
  await saved;
  await page.waitForTimeout(500);
  await expect(main(page).getByText('Saved to your favourites.')).toHaveCount(0);
  const bHasFresh = (await mine(page)).items.some(item => item.hotelId === fresh.hotelId);
  await expect(main(page).getByRole('button', { name: /Preview hotel/ })).toHaveAttribute('aria-pressed', String(bHasFresh));
  expect(bHasFresh).toBe(false);
});

test('FavoriteButton shows the right state for an item saved beyond the first 200 favourites and can remove it', async ({ page }) => {
  const account = await traveler(page, DEV);
  await fixture('many-favorites', { email: account.email, count: 205 });
  const oldest = await api<{ items: Favorite[]; totalPages: number }>(page, 'GET', '/favorites?page=21');
  expect(oldest.body.totalPages).toBe(21);
  const target = oldest.body.items[oldest.body.items.length - 1].hotelId!;

  await page.goto(`${DEV}/dev/ui/favorites?hotelId=${target}`);
  const button = main(page).getByRole('button', { name: /Saved: Preview hotel/ });
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await button.click();
  await expect(main(page).getByRole('button', { name: 'Save Preview hotel to favourites' })).toHaveAttribute('aria-pressed', 'false');
  await expect(main(page).getByText('Removed from your favourites.')).toBeVisible();
  expect((await mine(page)).total).toBe(204);
});

/** The browser's account changes in another tab while this tab has not noticed yet (its session read is held back). */
async function switchUnnoticed(page: Page, to: Account) {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/auth/me', async route => { await gate; await route.continue(); });
  const other = await page.context().newPage();
  await signIn(other, to, DEV);
  await other.close();
  return release;
}

test('FavoriteButton sends the opener\'s account with a save and handles the proxy\'s "account changed" refusal', async ({ page }) => {
  const hotel = await fixture<Hotel>('hotel');
  await traveler(page, DEV);
  const opener = (await api<{ userId: string }>(page, 'GET', '/auth/me')).body.userId;
  await page.goto(`${DEV}/dev/ui/favorites?hotelId=${hotel.hotelId}`);
  const save = main(page).getByRole('button', { name: 'Save Preview hotel to favourites' });
  await expect(save).toBeEnabled();

  const release = await switchUnnoticed(page, await fixture<Account>('user'));
  // The refusal the API proxy sends when the cookies no longer belong to the expected user (see route.ts).
  const sent: (string | null)[] = [];
  await page.route('**/api/favorites', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    sent.push(route.request().headers()['x-expected-user-id'] ?? null);
    await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ statusCode: 409, error: 'Conflict', message: 'Your account changed in another tab. Reload this page before continuing.' }) });
  });
  await save.click();
  await expect(main(page).getByText('Your account changed in another tab. Nothing was saved.')).toBeVisible();
  expect(sent).toEqual([opener]);
  await expect(main(page).getByText('Already in your favourites.')).toHaveCount(0);
  await expect(main(page).getByRole('button', { name: /Preview hotel/ })).toHaveAttribute('aria-pressed', 'false');

  // The session is read again: the button now follows the account signed in, which has saved nothing.
  release();
  await page.unroute('**/api/favorites');
  await expect(main(page).getByText('Your account changed in another tab. Nothing was saved.')).toHaveCount(0);
  await expect(save).toBeEnabled();
  await expect(save).toHaveAttribute('aria-pressed', 'false');
  expect((await mine(page)).total).toBe(0);
});

test('a save from a button opened by A is refused by the server once B is signed in on the same browser', async ({ page }) => {
  const hotel = await fixture<Hotel>('hotel');
  const a = await traveler(page, DEV);
  await page.goto(`${DEV}/dev/ui/favorites?hotelId=${hotel.hotelId}`);
  const save = main(page).getByRole('button', { name: 'Save Preview hotel to favourites' });
  await expect(save).toBeEnabled();

  const release = await switchUnnoticed(page, await fixture<Account>('user'));
  const answered = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/favorites');
  await save.click();
  expect((await answered).status()).toBe(409);
  await expect(main(page).getByText('Your account changed in another tab. Nothing was saved.')).toBeVisible();
  release();
  // Nothing was saved for B (signed in now) or for A.
  await expect(save).toHaveAttribute('aria-pressed', 'false');
  expect((await mine(page)).items.some(item => item.hotelId === hotel.hotelId)).toBe(false);
  await signIn(page, a, DEV);
  expect((await mine(page)).total).toBe(0);
});

test('/favorites fits 360, 768, 1024 and 1440 px without sideways scrolling', async ({ page }) => {
  const hotel = await fixture<Hotel>('hotel', { name: 'A hotel with a rather long name to check wrapping on phones' });
  await traveler(page);
  expect((await api(page, 'POST', '/favorites', { hotelId: hotel.hotelId })).status).toBe(201);
  for (const width of [360, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/favorites');
    await expect(main(page).getByRole('article')).toHaveCount(1);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `${SCREENS}/favorites-${width}.png`, fullPage: true });
  }
});
