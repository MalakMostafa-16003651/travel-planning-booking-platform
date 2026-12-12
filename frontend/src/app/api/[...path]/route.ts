import { revalidateTag } from 'next/cache';
import type { NextRequest } from 'next/server';
import { PUBLIC_CONTENT_TAG, writeChangesPublicContent } from '@/lib/api/public-content';
import { authCookies, backendUrl } from '@/lib/api/upstream';
import type { AuthenticatedUser } from '@/types/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ path: string[] }> };

function browserOrigin(request: NextRequest): string {
  const configured = process.env.FRONTEND_ORIGIN;
  if (!configured) return request.nextUrl.origin;

  const url = new URL(configured);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('FRONTEND_ORIGIN must be an HTTPS origin without credentials or a path');
  }
  return url.origin;
}

async function proxy(request: NextRequest, context: Context): Promise<Response> {
  const fail = (status: number, error: string, message: string) => Response.json(
    { statusCode: status, error, message },
    { status, headers: { 'Cache-Control': 'no-store' } },
  );
  const write = !['GET', 'HEAD', 'OPTIONS'].includes(request.method);
  try {
    // Validate against the public origin before adapting headers for the private hop.
    if (write && (request.headers.get('origin') !== browserOrigin(request) || request.headers.get('sec-fetch-site') === 'cross-site')) {
      return fail(403, 'Forbidden', 'Cross-origin request rejected');
    }
    const { path } = await context.params;
    if (path.some(segment => !segment || segment === '.' || segment === '..' || /[\\/]/u.test(segment))) {
      return fail(403, 'Forbidden', 'Invalid API path');
    }
    const origin = backendUrl();
    const target = new URL(`/api/${path.map(encodeURIComponent).join('/')}`, origin);
    target.search = request.nextUrl.search;
    const headers = new Headers();
    for (const name of ['accept', 'content-type', 'range']) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }
    headers.set('cookie', authCookies(request.headers.get('cookie') || ''));
    const expectedUser = request.headers.get('x-expected-user-id');
    const checksExpectedUser = (target.pathname === '/api/users/me' && request.method === 'PATCH') ||
  (target.pathname === '/api/airlines/me/policies' && request.method === 'PATCH') ||
  (request.method === 'POST' && ['/api/users/me/deactivate', '/api/hotel-bookings', '/api/posts', '/api/favorites'].includes(target.pathname));
    if (checksExpectedUser && expectedUser) {
      // Check the exact cookies that will authorize the write if the user switched tabs or accounts.
      const session = await fetch(new URL('/api/auth/me', origin), {
        headers: { cookie: headers.get('cookie') ?? '' },
        cache: 'no-store',
        redirect: 'manual',
        signal: AbortSignal.timeout(15000),
      });
      if (session.status === 401) return fail(401, 'Unauthorized', 'Your session has ended. Sign in to continue.');
      if (!session.ok) return fail(503, 'Service Unavailable', 'We could not confirm your session. Try again.');
      const current: AuthenticatedUser = await session.json();
      if (current.userId !== expectedUser) {
        return fail(409, 'Conflict', 'Your account changed in another tab. Reload this page before continuing.');
      }
    }
    if (write) {
      headers.set('origin', origin.origin);
      headers.set('sec-fetch-site', 'same-origin');
    }
    const upstream = await fetch(target, {
      method: request.method, headers,
      body: ['GET', 'HEAD'].includes(request.method) ? undefined : await request.arrayBuffer(),
      cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(30000),
    });
    // On-demand ISR: a successful content write (publish, edit, like, comment, hide, delete, deactivate, suspend)
    // expires every cached public page at once, so the next visitor gets a fresh render.
    if (upstream.ok && writeChangesPublicContent(request.method, path)) revalidateTag(PUBLIC_CONTENT_TAG, { expire: 0 });
    const responseHeaders = new Headers({ 'Cache-Control': 'no-store' });
    for (const name of ['content-type', 'content-disposition', 'retry-after', 'content-range', 'accept-ranges']) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders.set(name, value);
    }
    for (const cookie of upstream.headers.getSetCookie()) responseHeaders.append('Set-Cookie', cookie);
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  } catch { return fail(503, 'Service Unavailable', 'The API is temporarily unavailable. Please try again.'); }
}
export { proxy as GET, proxy as HEAD, proxy as POST, proxy as PUT, proxy as PATCH, proxy as DELETE, proxy as OPTIONS };
