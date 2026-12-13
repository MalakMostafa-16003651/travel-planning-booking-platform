import 'server-only';
import { cache } from 'react';
import { backendUrl } from '@/lib/api/upstream';
import { CONTENT_ID, CONTENT_REVISION, contentRevision, publicApiPath, type PublicContentKind } from './revision';

/** Only anonymous public payloads enter this cache. No Cookie or Authorization is forwarded. */
const load = cache(async (kind: PublicContentKind, id: string, expected?: string) => {
  if (!CONTENT_ID.test(id) || (expected !== undefined && !CONTENT_REVISION.test(expected))) return null;
  const response = await fetch(new URL('/api' + publicApiPath(kind, id), backendUrl()), {
    headers: expected ? { 'X-Public-Content-Revision': expected } : {}, cache: 'force-cache',
    next: { revalidate: 300 }, signal: AbortSignal.timeout(15000),
  });
  if (response.status === 400 || response.status === 404) return null;
  if (!response.ok) throw new Error('Public content is temporarily unavailable. Please reload.');
  const data: unknown = await response.json();
  const revision = await contentRevision(data);
  // A change between the fresh proxy gate and this first cache fill must never enter the wrong revision.
  if (expected && revision !== expected) throw new Error('Public content changed while loading. Please reload.');
  return { data, revision };
});
export async function loadPublicSnapshot<T>(kind: PublicContentKind, id: string, expected?: string): Promise<{ data: T; revision: string } | null> {
  return await load(kind, id, expected) as { data: T; revision: string } | null;
}
