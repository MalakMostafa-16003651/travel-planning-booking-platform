import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { ConfigService } from '@nestjs/config';
import { FxRatesClient, FxRatesUnavailableError } from '../src/itineraries/currency/fx-rates.client';

const realFetch = globalThis.fetch;

function respondWith(body: unknown, status = 200): void {
  globalThis.fetch = (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
}

describe('FxRatesClient (ITN-18 currency validation)', () => {
  const client = new FxRatesClient(new ConfigService({}));

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('keeps only requested codes with positive finite rates, normalised to upper case', async () => {
    respondWith({ success: true, base: 'USD', date: '2026-11-04', rates: { eur: 0.9, EGP: 50, CHF: 0.88, GBP: 0, JPY: 'x' } });
    const result = await client.latest('USD', ['EUR', 'EGP', 'GBP', 'JPY']);
    assert.deepEqual(result.rates, { EUR: 0.9, EGP: 50 });
  });

  it('rejects rates quoted against a different base currency', async () => {
    respondWith({ success: true, base: 'EUR', rates: { USD: 1.1 } });
    await assert.rejects(client.latest('USD', ['EUR']), FxRatesUnavailableError);
  });

  it('reports provider errors and bad responses as unavailable', async () => {
    respondWith({ success: false, error: 'invalid_base' });
    await assert.rejects(client.latest('USD', ['EUR']), FxRatesUnavailableError);
    respondWith({}, 500);
    await assert.rejects(client.latest('USD', ['EUR']), FxRatesUnavailableError);
    globalThis.fetch = (async () => { throw new TypeError('network down'); }) as typeof fetch;
    await assert.rejects(client.latest('USD', ['EUR']), FxRatesUnavailableError);
  });

  it('uses an unavailable configured endpoint and keeps the API key only in its Authorization header', async () => {
    const apiKey = 'synthetic-fx-key-with-private-marker';
    const requests: Array<{ url: URL; headers: Headers }> = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      requests.push({ url: new URL(String(input)), headers: new Headers(init?.headers) });
      // Even a lower-level failure containing the credential must be replaced by the sanitized error.
      throw new TypeError(`Synthetic connection failure ${apiKey}`);
    }) as typeof fetch;
    const configured = new FxRatesClient(new ConfigService({
      FXRATES_API_URL: ' http://127.0.0.1:9/evaluation-unavailable ', FXRATES_API_KEY: apiKey,
    }));
    await assert.rejects(configured.latest('EGP', ['EGP', 'USD']), error => {
      assert.ok(error instanceof FxRatesUnavailableError);
      assert.equal(error.message, 'Exchange-rate provider unreachable');
      assert.ok(!error.message.includes(apiKey));
      return true;
    });
    assert.equal(requests.length, 1);
    const { url, headers } = requests[0];
    assert.equal(url.origin, 'http://127.0.0.1:9');
    assert.equal(url.pathname, '/evaluation-unavailable');
    assert.equal(url.searchParams.get('base'), 'EGP');
    assert.equal(url.searchParams.get('currencies'), 'EGP,USD');
    assert.equal(url.searchParams.get('format'), 'json');
    assert.ok(!url.href.includes(apiKey));
    assert.deepEqual([...url.searchParams.keys()].sort(), ['base', 'currencies', 'format']);
    assert.equal(headers.get('Authorization'), `Bearer ${apiKey}`);
  });
});
