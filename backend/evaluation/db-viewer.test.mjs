import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import { allowedRequest, createViewer, escapeHtml, parseQuery, redact } from './db-viewer.mjs';

class ObjectId { constructor(value) { this.value = value; } }
const get = (url, options = {}) => new Promise((resolve, reject) => {
  const outgoing = request(url, { ...options, headers: { Host: '127.0.0.1:3202' } }, response => {
    let body = '';
    response.setEncoding('utf8');
    response.on('data', chunk => { body += chunk; });
    response.on('end', () => resolve({ status: response.statusCode, headers: { get: name => response.headers[name] ?? null }, text: async () => body }));
  });
  outgoing.on('error', reject);
  outgoing.end();
});

test('viewer removes nested credentials and binary, escapes database-controlled text', () => {
  const sanitized = redact({ passwordHash: 'hidden1', nested: { accessToken: 'hidden2', proof: 'hidden3', cookie: 'hidden4', secret: 'hidden5', email: 'eval.u1@example.com' }, list: [{ Password: 'hidden6', safe: '<script>' }], url: 'mongodb+srv://user:pass@cluster/db', content: 'whsec_private', binary: Buffer.from('hidden7') });
  const serialized = JSON.stringify(sanitized);
  assert.doesNotMatch(serialized, /hidden\d|user:pass|whsec_private|passwordHash|accessToken/i);
  assert.equal(sanitized.nested.email, 'eval.u1@example.com');
  assert.equal(escapeHtml(sanitized.list[0].safe), '&lt;script&gt;');
  assert.equal(escapeHtml('"\'&'), '&quot;&#39;&amp;');
});

test('only allowlisted collections and exact identifier filters reach MongoDB', () => {
  const query = parseQuery(new URL('http://localhost/?collection=users&id=abcdef123456abcdef123456&page=2'), ['users'], ObjectId);
  assert.ok(query.filter._id instanceof ObjectId);
  assert.equal(query.page, 2);
  assert.deepEqual(parseQuery(new URL('http://localhost/?collection=users&id=%7B%22%24ne%22%3Anull%7D'), ['users'], ObjectId).filter, { _id: '{"$ne":null}' });
  for (const value of ['?collection=other', '?collection=users&collection=other', '?page=0', '?page=-1', '?page=1.2', '?filter=%7B%7D']) assert.throws(() => parseQuery(new URL(`http://localhost/${value}`), ['users'], ObjectId));
});

test('only local same-origin GET requests are accepted', () => {
  const request = { method: 'GET', headers: { host: '127.0.0.1:3202' } };
  assert.equal(allowedRequest(request), 200);
  assert.equal(allowedRequest({ ...request, method: 'POST' }), 405);
  assert.equal(allowedRequest({ ...request, headers: { host: 'attacker.example:3202' } }), 403);
  assert.equal(allowedRequest({ ...request, headers: { ...request.headers, origin: 'https://attacker.example' } }), 403);
});

test('server limits reads, sanitizes output, rejects writes and fails closed if ownership disappears', async () => {
  let owned = true;
  const calls = [];
  const marker = { _id: 'sp1-final-evaluation', evaluationDate: '2026-12-13', database: 'travel-booking-eval-2026-12-13' };
  const database = {
    databaseName: marker.database,
    listCollections() { return { async toArray() { return [{ name: 'users' }]; } }; },
    collection(name) {
      return {
        async countDocuments() { return 26; },
        find(filter) {
          const call = { name, filter }; calls.push(call);
          return { sort() { return this; }, skip(value) { call.skip = value; return this; }, limit(value) { call.limit = value; return this; }, async toArray() { return name === '_evaluation_setup' ? (owned ? [marker] : []) : [{ _id: '<img src=x>', password: 'never-display-this', profile: { refreshToken: 'never-display-this' } }]; } };
        },
      };
    },
  };
  const server = await createViewer({ database, date: marker.evaluationDate, ObjectId });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}`;
  try {
    const response = await get(`${url}/?collection=users&page=2`);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /Page 2 of 2/);
    assert.doesNotMatch(html, /never-display-this|<img src=x>/);
    assert.match(html, /&lt;img src=x&gt;/);
    assert.equal(response.headers.get('cache-control'), 'no-store, private, max-age=0');
    assert.match(response.headers.get('content-security-policy'), /default-src 'none'/);
    assert.equal(response.headers.get('access-control-allow-origin'), null);
    assert.ok(calls.some(call => call.name === 'users' && call.limit === 25 && call.skip === 25));
    assert.equal((await get(url, { method: 'POST' })).status, 405);
    owned = false;
    assert.equal((await get(url)).status, 503);
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});
