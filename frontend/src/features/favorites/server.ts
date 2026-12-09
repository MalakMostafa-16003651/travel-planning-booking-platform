import 'server-only';
import { cookies } from 'next/headers';
import { authCookies, backendUrl } from '@/lib/api/upstream';
import type { FavoritePage, FavoriteTargetType } from './types';

const TIMEOUT_MS = 15_000;

export type Loaded<T> =
  | { kind: 'ok'; data: T }
  | { kind: 'unauthenticated' }
  | { kind: 'forbidden' }
  | { kind: 'error'; message: string };

/** One real server page for the selected tab. No combined-list scan or client-side truncation. */
export async function loadFavoritesOfType(type: FavoriteTargetType, page = 1): Promise<Loaded<FavoritePage>> {
  const jar = await cookies();
  let response: Response;
  try {
    response = await fetch(new URL(`/api/favorites?${new URLSearchParams({ type, page: String(page) })}`, backendUrl()), {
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
