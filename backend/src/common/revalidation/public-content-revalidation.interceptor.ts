import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import type { Request } from 'express';
import { Observable, tap } from 'rxjs';

/** Route prefixes (after /api) whose successful writes can change what a public, statically rendered page shows. */
const CONTENT_PREFIXES = new Set(['posts', 'comments', 'itineraries', 'admin', 'reports', 'users']);

export function changesPublicContent(method: string, path: string): boolean {
  if (['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase())) return false;
  const first = path.split('?')[0].replace(/^\/api\//u, '').split('/')[0];
  return CONTENT_PREFIXES.has(first);
}

/**
 * The Next.js frontend renders published posts, author pages and public itineraries with ISR (cached HTML).
 * Writes made through the frontend's /api proxy already expire that cache. This covers every other client
 * (Swagger, scripts, Postman): after a successful content write, the backend asks the frontend to expire its
 * public-content cache. Off unless FRONTEND_REVALIDATE_URL and REVALIDATE_SECRET are both set; fire-and-forget,
 * so a frontend that is down never fails or slows an API call.
 */
@Injectable()
export class PublicContentRevalidationInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const request = context.switchToHttp().getRequest<Request>();
    if (!changesPublicContent(request.method, request.originalUrl ?? request.url)) return next.handle();
    return next.handle().pipe(tap({ next: () => void notifyFrontend() }));
  }
}

/** Never rejects. Callers in the request path ignore the promise; scripts may await it. */
export async function notifyFrontend(): Promise<void> {
  const url = process.env.FRONTEND_REVALIDATE_URL?.trim();
  const secret = process.env.REVALIDATE_SECRET?.trim();
  if (!url || !secret) return;
  await fetch(url, { method: 'POST', headers: { 'x-revalidate-secret': secret }, signal: AbortSignal.timeout(5_000) })
    .then(response => response.body?.cancel())
    .catch(() => undefined);
}
