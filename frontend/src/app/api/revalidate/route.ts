import { timingSafeEqual } from 'node:crypto';
import { revalidateTag } from 'next/cache';
import type { NextRequest } from 'next/server';
import { PUBLIC_CONTENT_TAG } from '@/lib/api/public-content';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * On-demand ISR for writes that did not pass through the /api proxy (Swagger, scripts): the backend calls this
 * after a successful content write. Needs REVALIDATE_SECRET on both sides; without it the route is closed (404).
 */
export async function POST(request: NextRequest): Promise<Response> {
  const secret = process.env.REVALIDATE_SECRET?.trim();
  const given = request.headers.get('x-revalidate-secret') ?? '';
  const ok = !!secret && given.length === secret.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret));
  if (!ok) return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  revalidateTag(PUBLIC_CONTENT_TAG, { expire: 0 });
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
}
