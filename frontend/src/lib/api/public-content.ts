// Shared by the ISR pages and the /api proxy. Kept free of server-only imports so both can use it.

/** Cache tag on every public, cookie-free read used by an ISR page (published post, author, public itinerary). */
export const PUBLIC_CONTENT_TAG = 'public-content';

/**
 * Time-based fallback for ISR pages. Writes made through this app expire the tag at once (see the /api proxy);
 * this only bounds how stale a page can be after a change made directly against the backend (Swagger, scripts).
 */
export const PUBLIC_REVALIDATE_SECONDS = 300;

/** Backend route prefixes whose writes can change what a public page shows. */
const CONTENT_PREFIXES = ['posts', 'comments', 'itineraries', 'admin', 'reports', 'users'];

export function writeChangesPublicContent(method: string, path: string[]): boolean {
  return !['GET', 'HEAD', 'OPTIONS'].includes(method) && CONTENT_PREFIXES.includes(path[0] ?? '');
}
