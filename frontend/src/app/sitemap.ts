import type { MetadataRoute } from 'next';
import { backendUrl } from '@/lib/api/upstream';
import { PUBLIC_CONTENT_TAG } from '@/lib/api/public-content';

// Rendering: ISR, like the public pages it lists. Rebuilt at most hourly, or when the proxy expires public content.
export const revalidate = 3600;

function origin(): string {
  try { return new URL(process.env.FRONTEND_ORIGIN || 'http://localhost:3001').origin; } catch { return 'http://localhost:3001'; }
}

async function publicIds<T>(path: string, pick: (item: T) => string): Promise<string[]> {
  try {
    const response = await fetch(new URL(`/api${path}`, backendUrl()), { next: { revalidate: 3600, tags: [PUBLIC_CONTENT_TAG] }, signal: AbortSignal.timeout(5_000) });
    if (!response.ok) return [];
    const page = await response.json() as { items?: T[] };
    return (page.items ?? []).map(pick);
  } catch {
    return [];
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = origin();
  const [posts, itineraries] = await Promise.all([
    publicIds<{ postId: string }>('/posts?page=1', item => item.postId),
    publicIds<{ itineraryId: string }>('/itineraries/public/search?page=1', item => item.itineraryId),
  ]);
  return [
    ...['', '/blog', '/explore/itineraries', '/flights', '/hotels'].map(path => ({ url: `${base}${path}` })),
    ...posts.map(id => ({ url: `${base}/blog/${encodeURIComponent(id)}` })),
    ...itineraries.map(id => ({ url: `${base}/explore/itineraries/${encodeURIComponent(id)}` })),
  ];
}
