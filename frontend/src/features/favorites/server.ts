import 'server-only';
import { cookies } from 'next/headers';
import { authCookies, backendUrl } from '@/lib/api/upstream';
import type { Favorite, FavoritePage, FavoriteTargetType } from './types';

const TIMEOUT_MS = 15_000;
/** The same bound as the button's store: 200 saved items. */
const MAX_PAGES = 20;

export type Loaded<T> =
  | { kind: 'ok'; data: T }
  | { kind: 'unauthenticated' }
  | { kind: 'forbidden' }
  | { kind: 'error'; message: string };

async function loadPage(page: number): Promise<Loaded<FavoritePage>> {
  const jar = await cookies();
  let response: Response;
  try {
    response = await fetch(new URL(`/api/favorites?page=${page}`, backendUrl()), {
      headers: { Cookie: authCookies(jar.toString()) }, cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { kind: 'error', message: 'The favourites service is not responding. Please try again.' };
  }
  if (response.status === 401) return { kind: 'unauthenticated' };
  if (response.status === 403) return { kind: 'forbidden' };
  if (!response.ok) return { kind: 'error', message: 'Your favourites could not be loaded. Please try again.' };
  return { kind: 'ok', data: await response.json() as FavoritePage };
}

export interface TypedFavorites {
  items: Favorite[];
  /** Saved items of every type, as the server counts them. */
  totalSaved: number;
  /** More than MAX_PAGES server pages exist; older items are not shown. */
  truncated: boolean;
}

/**
 * The traveler's favourites of one type. GET /api/favorites has no type filter, so this reads the real server pages
 * (10 each, newest first, with the traveler's cookies, never cached) and keeps the requested type. The order and
 * every "available" flag stay exactly as the server sent them.
 */
export async function loadFavoritesOfType(type: FavoriteTargetType): Promise<Loaded<TypedFavorites>> {
  const items: Favorite[] = [];
  let totalSaved = 0;
  let truncated = false;
  for (let page = 1; ; page += 1) {
    const result = await loadPage(page);
    if (result.kind !== 'ok') return result;
    totalSaved = result.data.total;
    items.push(...result.data.items.filter(item => (type === 'hotel' ? !!item.hotelId : !!item.itineraryId)));
    if (page >= result.data.totalPages) break;
    if (page >= MAX_PAGES) { truncated = true; break; }
  }
  return { kind: 'ok', data: { items, totalSaved, truncated } };
}
