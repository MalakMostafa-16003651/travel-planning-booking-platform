import { NextResponse, type NextRequest } from 'next/server';
import { backendUrl } from '@/lib/api/upstream';
import { canonicalContentRoute, contentRevision, publicApiPath, type PublicContentKind } from '@/features/public-content/revision';

function privateResponse(response: NextResponse) {
  response.headers.set('Cache-Control', 'private, no-store');
  response.headers.set('Vary', 'Cookie');
  return response;
}
function fail(status: number) {
  const title = status === 404 ? 'Page not found' : 'Service unavailable';
  const message = status === 404 ? 'This page is not available.' : 'The content service is temporarily unavailable. Please try again.';
  const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>' + title + '</title></head><body><main><h1>' + title + '</h1><p>' + message + '</p><a href="/">Return home</a></main></body></html>';
  return privateResponse(new NextResponse(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } }));
}
/** Runs for HTML, RSC, prefetch and direct internal renderer requests. Nothing bypasses the public read. */
export async function proxy(request: NextRequest) {
  let route = canonicalContentRoute(request.nextUrl.pathname);
  const internal = /^\/public-content\/(post|author|itinerary)\/([a-f\d]{24})\/([a-f\d]{64})\/?$/i.exec(request.nextUrl.pathname);
  if (internal) route = { kind: internal[1] as PublicContentKind, id: internal[2] };
  if (!route) return request.nextUrl.pathname.startsWith('/public-content/') ? fail(404) : NextResponse.next();
  if (!['GET', 'HEAD'].includes(request.method)) return fail(404);
  const { kind, id } = route;
  const signedIn = ['__Host-accessToken', '__Host-refreshToken', '__Host-passwordChangeToken'].some(name => request.cookies.has(name));
  // Cookie-bearing requests retain the existing authenticated no-store view. Pagination remains a dynamic read.
  const paginated = kind === 'author' ? ['page', 'itinerariesPage'].some(key => Number(request.nextUrl.searchParams.get(key)) > 1)
    : kind === 'itinerary' && Number(request.nextUrl.searchParams.get('dayPage')) > 1;
  if (signedIn || paginated) {
    const url = request.nextUrl.clone();
    const section = kind === 'post' ? 'blog' : kind === 'author' ? 'authors' : 'itineraries';
    url.pathname = '/content-view/' + section + '/' + id;
    return privateResponse(NextResponse.rewrite(url));
  }
  try {
    // No incoming cookies, Authorization, or user-controlled upstream headers are used.
    const response = await fetch(new URL('/api' + publicApiPath(kind, id), backendUrl()), {
      cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(15000),
    });
    if (response.status === 400 || response.status === 404) return fail(404);
    if (!response.ok) return fail(503);
    const revision = await contentRevision(await response.json());
    const target = '/public-content/' + kind + '/' + id + '/' + revision;
    const url = request.nextUrl.clone(); url.pathname = target;
    const result = internal && request.nextUrl.pathname === target ? NextResponse.next() : NextResponse.rewrite(url);
    result.headers.set('X-Public-Content-Revision', revision);
    result.headers.set('X-Public-Rendering', 'isr');
    return privateResponse(result);
  } catch { return fail(503); }
}
export const config = { matcher: ['/blog/:path*', '/authors/:path*', '/explore/itineraries/:path*', '/public-content/:path*'] };
