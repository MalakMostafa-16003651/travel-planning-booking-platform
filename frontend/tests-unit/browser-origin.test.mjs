import test from 'node:test';
import assert from 'node:assert/strict';
import { allowsBrowserWrite, browserOrigin } from '../src/lib/api/browser-origin.ts';

test('explicit loopback origins preserve the configured role host despite NextURL localhost normalization', () => {
  for (const host of ['localhost', '127.0.0.1', '127.0.0.2', '127.0.0.3', '127.255.255.254', '[::1]']) {
    const origin = `http://${host}:3204`;
    assert.equal(browserOrigin(origin, 'http://localhost:3204'), origin);
    assert.equal(allowsBrowserWrite(origin, 'same-origin', origin, 'http://localhost:3204'), true);
  }
});

test('local role instances authorize only their exact configured scheme, host and port', () => {
  const configured = 'http://127.0.0.2:3204';
  for (const incoming of ['http://localhost:3204', 'http://127.0.0.1:3204', 'http://127.0.0.3:3204',
    'http://127.0.0.2:3205', 'https://127.0.0.2:3204', 'https://untrusted.example', 'null', null]) {
    assert.equal(allowsBrowserWrite(incoming, 'same-origin', configured, 'http://localhost:3204'), false);
  }
  assert.equal(allowsBrowserWrite(configured, 'cross-site', configured, 'http://localhost:3204'), false);
  assert.equal(allowsBrowserWrite(configured, null, configured, 'http://localhost:3204'), true);
});

test('HTTP remote hosts and ambiguous configured URLs remain rejected', () => {
  for (const configured of ['http://example.com:3204', 'http://192.168.1.1:3204', 'http://0.0.0.0:3204',
    'http://128.0.0.1:3204', 'http://127.0.0.1.example.com:3204', 'http://localhost.example.com:3204',
    'http://localhost:3204/path', 'https://example.com/path', 'http://user:password@localhost:3204',
    'http://localhost:3204?redirect=elsewhere', 'http://localhost:3204#fragment', 'file:///localhost']) {
    assert.throws(() => browserOrigin(configured, 'http://localhost:3204'));
  }
});

test('HTTPS deployments and the original unconfigured origin behavior stay exact', () => {
  assert.equal(browserOrigin('https://travel.example', 'http://localhost:3204'), 'https://travel.example');
  assert.equal(allowsBrowserWrite('https://travel.example', 'same-origin', 'https://travel.example', 'http://localhost:3204'), true);
  assert.equal(allowsBrowserWrite('https://other.example', 'same-origin', 'https://travel.example', 'http://localhost:3204'), false);
  assert.equal(allowsBrowserWrite('http://localhost:3201', 'same-origin', undefined, 'http://localhost:3201'), true);
  assert.equal(allowsBrowserWrite(null, null, undefined, 'http://localhost:3201'), false);
});
