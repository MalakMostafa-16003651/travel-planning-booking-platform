export type PublicContentKind = 'post' | 'author' | 'itinerary';
export const CONTENT_ID = /^[a-f\d]{24}$/i;
export const CONTENT_REVISION = /^[a-f\d]{64}$/;
export function publicApiPath(kind: PublicContentKind, id: string): string {
  return kind === 'post' ? '/posts/' + encodeURIComponent(id) : kind === 'author' ? '/authors/' + encodeURIComponent(id)
    : '/itineraries/public/' + encodeURIComponent(id);
}
export function canonicalContentPath(kind: PublicContentKind, id: string): string {
  return kind === 'post' ? '/blog/' + id : kind === 'author' ? '/authors/' + id : '/explore/itineraries/' + id;
}
/** The entire anonymous payload is revisioned, including visible comments, attached plans and author lists. */
export async function contentRevision(value: unknown): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
export function canonicalContentRoute(pathname: string): { kind: PublicContentKind; id: string } | null {
  const routes = [['post', /^\/blog\/([a-f\d]{24})\/?$/i], ['author', /^\/authors\/([a-f\d]{24})\/?$/i],
    ['itinerary', /^\/explore\/itineraries\/([a-f\d]{24})\/?$/i]] as const;
  for (const [kind, pattern] of routes) { const match = pattern.exec(pathname); if (match) return { kind, id: match[1] }; }
  return null;
}
