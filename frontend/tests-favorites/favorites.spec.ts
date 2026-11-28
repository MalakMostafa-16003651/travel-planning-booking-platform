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
