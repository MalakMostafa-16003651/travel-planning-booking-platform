import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';

// Person 2 (Arwa): /admin/reports and /admin/content (GEN-09, GEN-10) against the real Nest app
// and its disposable database (scripts/auth-backend.cjs). Each test registers its own travelers
// and writes its own posts and reports, so it never changes the shared fixture accounts.
const fixturePassword = 'M2SmokeOnly2026';
const travelerPassword = 'M2TravelerOnly2026';
const frontendOrigin = 'http://localhost:3101';

test.describe.configure({ timeout: 120_000 });

interface Session { page: Page; name: string; close: () => Promise<void> }

/** Runs a JSON request in the browser, through the app's /api proxy, with that page's cookies. */
async function api<T = unknown>(page: Page, path: string, method = 'GET', body?: unknown): Promise<{ status: number; data: T }> {
  return page.evaluate(async ({ path, method, body }) => {
    const response = await fetch(path, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, data: text ? JSON.parse(text) : null };
  }, { path, method, body });
}

/** A brand-new traveler, registered and signed in through the real auth API in its own browser context. */
async function traveler(browser: Browser, label: string): Promise<Session> {
  const context = await browser.newContext({ baseURL: frontendOrigin });
  const page = await context.newPage();
  await page.goto('/login');
  const name = `${label} ${randomUUID().slice(0, 8)}`;
  const email = `m2-moderation-${randomUUID()}@example.test`;
  expect((await api(page, '/api/auth/register', 'POST', { name, email, password: travelerPassword, termsAccepted: true })).status).toBe(201);
  expect((await api(page, '/api/auth/login', 'POST', { email, password: travelerPassword })).status).toBe(200);
  return { page, name, close: () => context.close() };
}

async function admin(browser: Browser): Promise<Session> {
  const context = await browser.newContext({ baseURL: frontendOrigin });
  const page = await context.newPage();
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill('smoke-administrator@example.test');
  await page.getByLabel('Password', { exact: true }).fill(fixturePassword);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(`${frontendOrigin}/admin`);
  return { page, name: 'admin', close: () => context.close() };
}

async function publishPost(author: Session, title: string): Promise<string> {
  const created = await api<{ postId: string }>(author.page, '/api/posts', 'POST', { title, content: 'A short trip report for the moderation check.', status: 'PUBLISHED' });
  expect(created.status).toBe(201);
  return created.data.postId;
}

async function report(reporter: Session, targetType: 'POST' | 'COMMENT', targetId: string) {
  expect((await api(reporter.page, '/api/reports', 'POST', { targetType, targetId, reason: `Browser check of GEN-10 by ${reporter.name}` })).status).toBe(201);
}

/** The rows of /admin/reports (with the given filters) that are about one item. */
async function reportRows(page: Page, targetId: string, query = '') {
  await page.goto(`/admin/reports${query}`);
  return page.getByRole('table', { name: 'Reports' }).locator('tbody tr').filter({ hasText: targetId });
}

async function auditFor(page: Page, action: string) {
  return (await api<{ items: { targetId: string; details?: string }[] }>(page, `/api/admin/audit-logs?action=${action}`)).data.items;
}

test('GEN-10 dismiss: an admin dismisses one report; the post stays visible and the other report stays open', async ({ page, browser }) => {
  const author = await traveler(browser, 'Author');
  const first = await traveler(browser, 'Reporter One');
  const second = await traveler(browser, 'Reporter Two');
  const moderator = await admin(browser);
  try {
    const postId = await publishPost(author, 'Dismiss check post');
    await report(first, 'POST', postId);
    await report(second, 'POST', postId);

    const rows = await reportRows(moderator.page, postId, '?targetType=POST');
    await expect(rows).toHaveCount(2);
    // The reported post links to its page; the admin opens it with /blog/{id}.
    await expect(rows.first().getByRole('link', { name: 'Preview' })).toHaveAttribute('href', `/blog/${postId}`);

    await moderator.page.getByRole('button', { name: `Dismiss report from ${first.name}` }).click();
    const dialog = moderator.page.getByRole('dialog', { name: 'Dismiss this report?' });
    await dialog.getByRole('button', { name: 'Dismiss report' }).click();
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(second.name);

    await expect(await reportRows(moderator.page, postId, '?status=DISMISSED&targetType=POST')).toHaveCount(1);
    expect((await auditFor(moderator.page, 'REPORT_DISMISSED')).some(entry => entry.details?.includes(postId))).toBe(true);

    // A guest still reads the post.
    expect((await page.request.get(`/api/posts/${postId}`)).status()).toBe(200);
  } finally {
    await Promise.all([author.close(), first.close(), second.close(), moderator.close()]);
  }
});

test('GEN-10 hide: hiding a reported post closes all its open reports; only the author and admins see it; unhide from Content', async ({ page, browser }) => {
  const author = await traveler(browser, 'Author');
  const first = await traveler(browser, 'Reporter One');
  const second = await traveler(browser, 'Reporter Two');
  const moderator = await admin(browser);
  try {
    const title = `Hide check post ${randomUUID().slice(0, 8)}`;
    const postId = await publishPost(author, title);
    await report(first, 'POST', postId);
    await report(second, 'POST', postId);

    const rows = await reportRows(moderator.page, postId, '?targetType=POST');
    await expect(rows).toHaveCount(2);
    await moderator.page.getByRole('button', { name: `Hide the reported post from ${first.name}` }).click();
    await moderator.page.getByRole('dialog', { name: 'Hide this post?' }).getByRole('button', { name: 'Hide post' }).click();
    await expect(rows).toHaveCount(0);
    await expect(await reportRows(moderator.page, postId, '?status=CONTENT_HIDDEN&targetType=POST')).toHaveCount(2);
    expect((await auditFor(moderator.page, 'CONTENT_HIDDEN')).some(entry => entry.targetId === postId)).toBe(true);

    // Hidden: guests and other travelers get 404; the author and the admin still see it.
    expect((await page.request.get(`/api/posts/${postId}`)).status()).toBe(404);
    expect((await api(first.page, `/api/posts/${postId}`)).status).toBe(404);
    expect((await api(author.page, `/api/posts/${postId}`)).status).toBe(200);
    await moderator.page.goto(`/blog/${postId}`);
    await expect(moderator.page.getByRole('heading', { level: 1, name: title })).toBeVisible();
    await expect(moderator.page.getByText(/Hidden by a moderator/).first()).toBeVisible();

    // "Moderate directly" opens Content with the type and ID filled in; Unhide makes it public again.
    const closed = await reportRows(moderator.page, postId, '?status=CONTENT_HIDDEN&targetType=POST');
    await closed.first().getByRole('link', { name: 'Moderate directly' }).click();
    await expect(moderator.page).toHaveURL(new RegExp(`/admin/content\\?type=post&id=${postId}$`));
    await expect(moderator.page.getByLabel('Content ID')).toHaveValue(postId);
    await moderator.page.getByRole('button', { name: 'Unhide', exact: true }).click();
    await expect(moderator.page.getByRole('status').filter({ hasText: 'The blog post is visible again.' })).toBeVisible();
    expect((await page.request.get(`/api/posts/${postId}`)).status()).toBe(200);
  } finally {
    await Promise.all([author.close(), first.close(), second.close(), moderator.close()]);
  }
});

test('GEN-10 comments: a reported comment previews on its post; after delete the report has no link', async ({ page, browser }) => {
  const author = await traveler(browser, 'Author');
  const reporter = await traveler(browser, 'Reporter');
  const moderator = await admin(browser);
  try {
    const postId = await publishPost(author, 'Comment check post');
    const comment = await api<{ commentId: string }>(reporter.page, `/api/posts/${postId}/comments`, 'POST', { content: 'A comment that will be reported.' });
    expect(comment.status).toBe(201);
    const commentId = comment.data.commentId;
    await report(author, 'COMMENT', commentId);

    let rows = await reportRows(moderator.page, commentId, '?targetType=COMMENT');
    await expect(rows).toHaveCount(1);
    // The backend adds the comment's post (#192), so Preview opens the post at its comments.
    const preview = rows.first().getByRole('link', { name: 'Preview' });
    await expect(preview).toHaveAttribute('href', `/blog/${postId}#comments`);
    await preview.click();
    await expect(moderator.page).toHaveURL(new RegExp(`/blog/${postId}#comments$`));
    await expect(moderator.page.getByText('A comment that will be reported.')).toBeVisible();

    rows = await reportRows(moderator.page, commentId, '?targetType=COMMENT');
    await rows.first().getByRole('button', { name: `Delete the reported comment from ${author.name}` }).click();
    await moderator.page.getByRole('dialog', { name: 'Delete this comment?' }).getByRole('button', { name: 'Delete comment' }).click();
    await expect(rows).toHaveCount(0);
    const closed = await reportRows(moderator.page, commentId, '?status=CONTENT_DELETED&targetType=COMMENT');
    await expect(closed).toHaveCount(1);
    // The comment no longer exists, so there is nothing to open: no broken link.
    await expect(closed.first().getByRole('link', { name: 'Preview' })).toHaveCount(0);
    expect((await auditFor(moderator.page, 'CONTENT_DELETED')).some(entry => entry.targetId === commentId)).toBe(true);

    const comments = await (await page.request.get(`/api/posts/${postId}/comments`)).json() as { items: { commentId: string }[] };
    expect(comments.items.map(item => item.commentId)).not.toContain(commentId);
  } finally {
    await Promise.all([author.close(), reporter.close(), moderator.close()]);
  }
});

test('GEN-10 direct moderation: /admin/content hides and deletes a post without any report', async ({ page, browser }) => {
  const author = await traveler(browser, 'Author');
  const moderator = await admin(browser);
  try {
    const postId = await publishPost(author, 'Direct moderation post');
    const tab = moderator.page;
    await tab.goto('/admin/content');
    await tab.getByLabel('Content type').selectOption({ label: 'Blog post' });

    // A wrong ID is caught before anything is sent.
    let sent = 0;
    tab.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/admin/content/')) sent += 1; });
    await tab.getByLabel('Content ID').fill('not-an-id');
    await tab.getByRole('button', { name: 'Hide', exact: true }).click();
    await expect(tab.getByText('Enter the 24-character ID, for example 6650f1c2a9b8e4d3c2b1a090.')).toBeVisible();
    // Enter in the field does nothing: every action needs a click.
    await tab.getByLabel('Content ID').fill(postId);
    await tab.getByLabel('Content ID').press('Enter');
    expect(sent).toBe(0);

    await tab.getByRole('button', { name: 'Hide', exact: true }).click();
    await expect(tab.getByRole('status').filter({ hasText: 'The blog post is now hidden.' })).toBeVisible();
    expect((await page.request.get(`/api/posts/${postId}`)).status()).toBe(404);

    // Delete asks again; Cancel keeps the post.
    await tab.getByRole('button', { name: 'Delete…' }).click();
    const confirm = tab.getByRole('dialog', { name: 'Delete this blog post?' });
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(confirm).toBeHidden();
    expect((await api(author.page, `/api/posts/${postId}`)).status).toBe(200);
    await tab.getByRole('button', { name: 'Delete…' }).click();
    await confirm.getByRole('button', { name: 'Delete blog post' }).click();
    await expect(tab.getByRole('status').filter({ hasText: 'The blog post was deleted.' })).toBeVisible();
    expect((await api(author.page, `/api/posts/${postId}`)).status).toBe(404);

    // The ID is gone now: the page explains the 404.
    await tab.getByRole('button', { name: 'Hide', exact: true }).click();
    await expect(tab.getByText(/No blog post with this ID/)).toBeVisible();

    await tab.setViewportSize({ width: 360, height: 800 });
    expect(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    await Promise.all([author.close(), moderator.close()]);
  }
});

test('GEN-10 role guard: travelers cannot open /admin/reports or /admin/content, or call the moderation API', async ({ browser }) => {
  const user = await traveler(browser, 'Traveler');
  try {
    for (const path of ['/admin/reports', '/admin/content']) {
      await user.page.goto(path);
      await expect(user.page.getByRole('heading', { name: 'Access denied', exact: true })).toBeVisible();
    }
    expect((await api(user.page, '/api/admin/reports')).status).toBe(403);
    expect((await api(user.page, '/api/admin/content/post/6650f1c2a9b8e4d3c2b1a090/hide', 'PATCH')).status).toBe(403);
  } finally {
    await user.close();
  }
});
