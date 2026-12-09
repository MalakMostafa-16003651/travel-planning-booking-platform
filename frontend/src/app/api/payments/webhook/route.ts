import { backendUrl } from '@/lib/api/upstream';

export const runtime = 'nodejs';

const cacheControl = { 'Cache-Control': 'no-store' };

export async function POST(request: Request): Promise<Response> {
  const signature = request.headers.get('stripe-signature');
  if (!signature) {
    return Response.json(
      { statusCode: 400, error: 'Bad Request', message: 'Stripe signature is required.' },
      { status: 400, headers: cacheControl },
    );
  }

  try {
    // Stripe signs the exact bytes. Stream them to Nest, which verifies the signature.
    const options = {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': signature },
      body: request.body,
      duplex: 'half',
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(30_000),
    } as const;
    const upstream = await fetch(new URL('/api/payments/webhook', backendUrl()), options);
    const headers = new Headers(cacheControl);
    const contentType = upstream.headers.get('content-type');
    if (contentType) headers.set('Content-Type', contentType);
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch {
    return Response.json(
      { statusCode: 503, error: 'Service Unavailable', message: 'The webhook service is temporarily unavailable.' },
      { status: 503, headers: cacheControl },
    );
  }
}
