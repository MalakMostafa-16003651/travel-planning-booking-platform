import { expect, request as playwrightRequest, test, type APIRequestContext, type Page } from '@playwright/test';

// Real production Next server, real Nest APIs, isolated MongoDB. Fixture writes simulate
// direct backend moderation/deactivation, bypassing any frontend invalidation callback.
type Account = { email: string; password: string; userId: string };
const backendPort = process.env.BLOG_E2E_BACKEND_PORT || '3130';

async function fixture<T>(control: string, values: Record<string, string | number> = {}): Promise<T> {
  const context = await playwrightRequest.newContext();
  try {
    const query = new URLSearchParams(Object.entries(values).map(([key, value]) => [key, String(value)]));
    const response = await context.post(`http://127.0.0.1:${backendPort}/__m2-blog-fixture/${control}?${query}`, {
      headers: { 'X-M2-Blog-Fixture': 'blog' },
    });
    expect(response.status()).toBe(200);
    return await response.json() as T;
  } finally { await context.dispose(); }
}

async function api(page: Page, method: string, path: string, body?: unknown) {
  return page.evaluate(async ([method, path, body]) => {
    const response = await fetch('/api' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json().catch(() => null) };
  }, [method, path, body] as const);
}

async function signIn(page: Page, user: Account) {
  await page.goto('/login');
  expect((await api(page, 'POST', '/auth/login', { email: user.email, password: user.password })).status).toBe(200);
}

async function warm(context: APIRequestContext, path: string, expectedText: string) {
  const first = await context.get(path);
  expect(first.status(), path).toBe(200);
  expect(await first.text()).toContain(expectedText);
  expect(first.headers()['x-public-rendering']).toBe('isr');
  const revision = first.headers()['x-public-content-revision'];
  expect(revision).toMatch(/^[a-f\d]{64}$/);
  const second = await context.get(path);
  expect(second.status()).toBe(200);
  expect(second.headers()['x-public-content-revision']).toBe(revision);
  // Confirms a genuine full-route cache hit, not just a custom label on a dynamic response.
  expect(second.headers()['x-nextjs-cache']).toBe('HIT');
  return revision;
}

async function unavailable(context: APIRequestContext, path: string, secret: string) {
  const variants: Record<string, string>[] = [{}, { RSC: '1', 'Next-Router-Prefetch': '1', purpose: 'prefetch' }];
  for (const headers of variants) {
    const response = await context.get(path, { headers });
    expect(response.status(), path).toBe(404);
    expect(await response.text()).not.toContain(secret);
  }
}

test('REN1 owner draft stays dynamic; cached published post and guessed internal revisions cannot bypass direct moderation', async ({ page, request }) => {
  const owner = await fixture<Account>('user', { name: 'Rendering Draft Owner' });
  const draft = (await fixture<{ postIds: string[] }>('posts', { author: owner.userId, title: 'Private draft rendering proof', status: 'DRAFT' })).postIds[0];
  const published = (await fixture<{ postIds: string[] }>('posts', { author: owner.userId, title: 'Published rendering proof' })).postIds[0];

  await unavailable(request, `/blog/${draft}`, 'Private draft rendering proof');
  await unavailable(request, `/public-content/post/${draft}/${'a'.repeat(64)}`, 'Private draft rendering proof');
  await signIn(page, owner);
  const ownerResponse = await page.goto(`/blog/${draft}`);
  expect(ownerResponse?.headers()['x-public-rendering']).toBeUndefined();
  await expect(page.getByRole('heading', { name: 'Private draft rendering proof', exact: true })).toBeVisible();
  await expect(page.getByText('Draft: only you can see it', { exact: true })).toBeVisible();

  const revision = await warm(request, `/blog/${published}`, 'Published rendering proof');
  await fixture('hide', { post: published });
  await unavailable(request, `/blog/${published}`, 'Published rendering proof');
  await unavailable(request, `/public-content/post/${published}/${revision}`, 'Published rendering proof');
  await page.goto(`/blog/${published}`);
  await expect(page.getByText('Hidden by a moderator: only the author and admins can see it', { exact: true })).toBeVisible();
});

test('REN1 fresh revisions remove an attached private itinerary and hidden author-list entries, including copied ISR URLs', async ({ page, request }) => {
  const owner = await fixture<Account>('user', { name: 'Rendering Attachment Owner' });
  const itinerary = await fixture<{ itineraryId: string }>('itinerary', { author: owner.userId, title: 'Public attachment privacy proof' });
  const post = (await fixture<{ postIds: string[] }>('posts', { author: owner.userId, title: 'Attachment rendering proof' })).postIds[0];
  await signIn(page, owner);
  expect((await api(page, 'PATCH', `/posts/${post}/itinerary`, { itineraryId: itinerary.itineraryId })).status).toBe(200);
  const postRevision = await warm(request, `/blog/${post}`, 'Public attachment privacy proof');
  const authorRevision = await warm(request, `/authors/${owner.userId}`, 'Public attachment privacy proof');
  const itineraryRevision = await warm(request, `/explore/itineraries/${itinerary.itineraryId}`, 'Public attachment privacy proof');

  expect((await api(page, 'PATCH', `/itineraries/${itinerary.itineraryId}`, { visibility: 'PRIVATE' })).status).toBe(200);
  for (const path of [`/blog/${post}`, `/public-content/post/${post}/${postRevision}`,
    `/authors/${owner.userId}`, `/public-content/author/${owner.userId}/${authorRevision}`]) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(200);
    expect(await response.text()).not.toContain('Public attachment privacy proof');
  }
  await unavailable(request, `/explore/itineraries/${itinerary.itineraryId}`, 'Public attachment privacy proof');
  await unavailable(request, `/public-content/itinerary/${itinerary.itineraryId}/${itineraryRevision}`, 'Public attachment privacy proof');
  await fixture('hide', { post });
  const author = await request.get(`/public-content/author/${owner.userId}/${authorRevision}`);
  expect(author.status()).toBe(200);
  expect(await author.text()).not.toContain('Attachment rendering proof');
});

test('REN1 deactivation closes warmed post, author and itinerary canonical/internal HTML and RSC paths', async ({ request }) => {
  const owner = await fixture<Account>('user', { name: 'Rendering Deactivation Owner' });
  const post = (await fixture<{ postIds: string[] }>('posts', { author: owner.userId, title: 'Deactivation post privacy proof' })).postIds[0];
  const itinerary = await fixture<{ itineraryId: string }>('itinerary', { author: owner.userId, title: 'Deactivation trip privacy proof' });
  const routes = [
    ['post', post, `/blog/${post}`, 'Deactivation post privacy proof'],
    ['author', owner.userId, `/authors/${owner.userId}`, 'Rendering Deactivation Owner'],
    ['itinerary', itinerary.itineraryId, `/explore/itineraries/${itinerary.itineraryId}`, 'Deactivation trip privacy proof'],
  ] as const;
  const revisions = await Promise.all(routes.map(([, , path, title]) => warm(request, path, title)));
  await fixture('deactivate', { user: owner.userId });
  for (let index = 0; index < routes.length; index++) {
    const [kind, id, path, title] = routes[index];
    await unavailable(request, path, title);
    await unavailable(request, `/public-content/${kind}/${id}/${revisions[index]}`, title);
  }
});

test('REN1 author pagination keeps the canonical query and reads the correct second page dynamically', async ({ page }) => {
  const owner = await fixture<Account>('user', { name: 'Rendering Paginated Owner' });
  await fixture('posts', { author: owner.userId, count: 11, title: 'Rendering paginated story' });
  await page.goto(`/authors/${owner.userId}`);
  await expect(page.getByRole('heading', { name: 'Rendering Paginated Owner', exact: true })).toBeVisible();
  await page.getByRole('navigation', { name: 'Post pages' }).getByRole('link', { name: 'Next', exact: true }).click();
  await expect(page).toHaveURL(`/authors/${owner.userId}?page=2`);
  await expect(page.getByRole('navigation', { name: 'Post pages' }).getByText('Page 2 of 2', { exact: true })).toBeVisible();
  await expect(page.locator('#main-content').getByRole('article')).toHaveCount(1);
});
