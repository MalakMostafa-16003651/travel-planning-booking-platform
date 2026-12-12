import 'server-only';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { authCookies, backendUrl } from '@/lib/api/upstream';
import { PUBLIC_CONTENT_TAG, PUBLIC_REVALIDATE_SECONDS } from '@/lib/api/public-content';
import type { AuthorProfile, MyPostItem, Page, PostDetail, PostListItem } from './types';

const TIMEOUT_MS = 15_000;

export type Loaded<T> =
  | { kind: 'ok'; data: T }
  | { kind: 'unauthenticated' }
  | { kind: 'forbidden' }
  | { kind: 'not-found' }
  | { kind: 'error'; message: string };

async function settle<T>(request: Promise<Response>): Promise<Loaded<T>> {
  let response: Response;
  try {
    response = await request;
  } catch {
    return { kind: 'error', message: 'The blog service is not responding. Please try again.' };
  }
  if (response.status === 401) return { kind: 'unauthenticated' };
  if (response.status === 403) return { kind: 'forbidden' };
  // An invalid id is a 400 from the backend; for a reader it is simply a page that does not exist.
  if (response.status === 404 || response.status === 400) return { kind: 'not-found' };
  if (!response.ok) return { kind: 'error', message: 'The blog could not be loaded. Please try again.' };
  return { kind: 'ok', data: await response.json() as T };
}

/**
 * Public reads send NO cookies and are never cached. A post can stop being public at any moment without a
 * blog change we see: a moderator hides it (GEN-10) or its author deactivates their account (ACC-12). Only a
 * fresh read guarantees the next list, tag page, home preview or author page no longer shows it.
 */
function freshPublicGet<T>(path: string): Promise<Loaded<T>> {
  return settle<T>(fetch(new URL(`/api${path}`, backendUrl()), { cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) }));
}

/**
 * ISR reads for the statically rendered public pages (published post, author page). No cookies, so the answer is
 * the same for every visitor and is safe to cache. Tagged PUBLIC_CONTENT_TAG: the /api proxy expires that tag
 * on every successful content write (publish, edit, hide, delete, deactivate, suspend), so a post that stops
 * being public is gone on the next request; the time-based revalidate only covers writes made outside the app.
 */
function cachedPublicGet<T>(path: string): Promise<Loaded<T>> {
  return settle<T>(fetch(new URL(`/api${path}`, backendUrl()), {
    next: { revalidate: PUBLIC_REVALIDATE_SECONDS, tags: [PUBLIC_CONTENT_TAG] },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }));
}

/** Viewer-specific reads: the viewer's own cookies, never cached and never shared between requests. */
async function privateGet<T>(path: string): Promise<Loaded<T>> {
  const jar = await cookies();
  return settle<T>(fetch(new URL(`/api${path}`, backendUrl()), {
    headers: { Cookie: authCookies(jar.toString()) },
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }));
}

/** BLG-02 browse (newest first) and BLG-09 search (the backend orders by likes + comments, newest on ties). */
export function loadPublicPosts({ q, tag, page }: { q?: string; tag?: string; page: number }): Promise<Loaded<Page<PostListItem>>> {
  const query = new URLSearchParams({ page: String(page) });
  if (q) query.set('q', q);
  if (tag) query.set('tag', tag);
  return freshPublicGet(`/posts?${query}`);
}

/**
 * BLG-12: public author page (ISR); each list has its own page number. When the author deactivates their account
 * (ACC-12) or is suspended, the proxy expires the cached page, so the next request answers 404.
 */
export const loadAuthor = cache((userId: string, page: number, itinerariesPage: number): Promise<Loaded<AuthorProfile>> => {
  const query = new URLSearchParams({ page: String(page), itinerariesPage: String(itinerariesPage) });
  return cachedPublicGet(`/authors/${encodeURIComponent(userId)}?${query}`);
});

/**
 * BLG-02 published post page (ISR). Read anonymously, so only a published, visible post is ever cached, with no
 * viewer data: likedByMe is false here and the like button reads the viewer's own like in the browser.
 */
export const loadPublicPost = cache((postId: string): Promise<Loaded<PostDetail>> => cachedPublicGet(`/posts/${encodeURIComponent(postId)}`));

/** Build time only: the newest published posts, prerendered by generateStaticParams. Empty if the API is down. */
export async function latestPostIds(): Promise<string[]> {
  try {
    const response = await fetch(new URL('/api/posts?page=1', backendUrl()), { next: { revalidate: PUBLIC_REVALIDATE_SECONDS, tags: [PUBLIC_CONTENT_TAG] }, signal: AbortSignal.timeout(5_000) });
    if (!response.ok) return [];
    const page = await response.json() as Page<PostListItem>;
    return page.items.map(post => post.postId);
  } catch {
    return [];
  }
}

/**
 * BLG-02 author preview (/blog/[id]/preview, dynamic). Read fresh with the viewer's cookies: the author sees their own draft or hidden post,
 * likedByMe is personal, and a post that was just hidden disappears immediately. `cache` lets
 * generateMetadata and the page share one request.
 */
export const loadPost = cache((postId: string): Promise<Loaded<PostDetail>> => privateGet(`/posts/${encodeURIComponent(postId)}`));

/** BLG-03: my posts, drafts included. */
export function loadMyPosts(page: number): Promise<Loaded<Page<MyPostItem>>> {
  return privateGet(`/posts/mine?page=${page}`);
}
