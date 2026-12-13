#!/usr/bin/env node
/** Local, read-only viewer for the exact marked evaluation database. No write operations. */
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { evaluationDate, validateTarget, assertOwnedDatabase } from './target.mjs';

const HOST = '127.0.0.1';
const PORT = 3202;
const LIMIT = 25;
const TIMEOUT = 8000;
const sensitive = /password|passwd|hash|token|secret|proof|cookie|credential|private.?key|api.?key|authorization|connection.?string/i;

export const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

/** Omit credential fields at every depth; never serialize raw BSON binary payloads. */
export function redact(value, depth = 0) {
  if (depth > 15) return '[Depth limit]';
  if (value == null || typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'string') {
    if (/mongodb(?:\+srv)?:\/\/|\b(?:sk|rk)_(?:test|live)_|\bwhsec_|\bBearer\s+|\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\./i.test(value)) return '[Private value omitted]';
    return value.length > 8000 ? `${value.slice(0, 8000)}… [truncated]` : value;
  }
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : '[Invalid date]';
  if (Buffer.isBuffer(value) || value instanceof Uint8Array || value?._bsontype === 'Binary') return '[Binary data omitted]';
  if (value?._bsontype === 'ObjectId') return value.toHexString();
  if (value?._bsontype) return String(value);
  if (Array.isArray(value)) return value.slice(0, 1000).map(item => redact(item, depth + 1));
  if (typeof value !== 'object') return String(value);
  return Object.fromEntries(Object.entries(value).filter(([key]) => !sensitive.test(key)).slice(0, 1000).map(([key, item]) => [key, redact(item, depth + 1)]));
}

export function parseQuery(url, collections, ObjectId) {
  if (url.pathname !== '/') throw new Error('Not found');
  for (const key of url.searchParams.keys()) {
    if (!['collection', 'id', 'page'].includes(key) || url.searchParams.getAll(key).length !== 1) throw new Error('Invalid query');
  }
  const collection = url.searchParams.get('collection') || (collections.includes('users') ? 'users' : collections[0] || '');
  if (collection && !collections.includes(collection)) throw new Error('Invalid collection');
  const id = url.searchParams.get('id') || '';
  if (id.length > 200 || /[\u0000-\u001f]/.test(id)) throw new Error('Invalid identifier');
  const pageText = url.searchParams.get('page') || '1';
  if (!/^[1-9]\d{0,5}$/.test(pageText)) throw new Error('Invalid page');
  return { collection, id, page: Number(pageText), filter: id ? { _id: /^[a-f\d]{24}$/i.test(id) ? new ObjectId(id) : id } : {} };
}

export function allowedRequest(request) {
  if (request.method !== 'GET') return 405;
  if (!['127.0.0.1:3202', 'localhost:3202'].includes(request.headers.host)) return 403;
  const origin = request.headers.origin;
  if (origin && !['http://127.0.0.1:3202', 'http://localhost:3202'].includes(origin)) return 403;
  if (request.headers['sec-fetch-site'] === 'cross-site') return 403;
  return 200;
}

const headers = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store, private, max-age=0',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
};
const page = (title, body) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>body{font:16px system-ui;margin:24px;background:#f6f8fb;color:#17263b}h1{font-size:25px;margin-bottom:8px}main{max-width:1200px;margin:auto}small,.note{color:#48576b}form,article,aside{background:white;padding:18px;border:1px solid #d6deea;border-radius:10px;margin:16px 0}label{display:inline-block;margin:6px 14px 6px 0}select,input,button{font:inherit;padding:7px;max-width:100%}input{width:240px}button{background:#163f76;color:white;border:0;border-radius:5px;cursor:pointer}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.5 ui-monospace,monospace}details{border-top:1px solid #e3e8ef;padding:12px 0}summary{cursor:pointer;font-weight:600}table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:5px 9px;border-bottom:1px solid #e3e8ef}.grid{display:grid;grid-template-columns:260px minmax(0,1fr);gap:18px}a{color:#164d92}.pages{display:flex;gap:20px;margin:16px 0}@media(max-width:750px){.grid{display:block}body{margin:12px}}</style><main>${body}</main></html>`;
const urlFor = (query, pageNumber) => `/?${new URLSearchParams({ collection: query.collection, ...(query.id ? { id: query.id } : {}), page: String(pageNumber) })}`;

export async function createViewer({ database, date, ObjectId }) {
  const assertMarker = async () => {
    const [marker] = await database.collection('_evaluation_setup').find({ _id: 'sp1-final-evaluation' }, { maxTimeMS: TIMEOUT }).limit(1).toArray();
    assertOwnedDatabase(database.databaseName, marker, date);
    if (marker.resetTransition) throw new Error('Evaluation reset is unfinished');
  };
  await assertMarker();
  return createServer(async (request, response) => {
    const send = (status, html) => { response.writeHead(status, { ...headers, ...(status === 405 ? { Allow: 'GET' } : {}) }); response.end(html); };
    const permitted = allowedRequest(request);
    if (permitted !== 200) return send(permitted, page('Request refused', '<h1>Request refused</h1><p>This local viewer accepts same-origin GET requests only.</p>'));
    let query;
    try {
      await assertMarker();
      const entries = await database.listCollections({}, { nameOnly: true, maxTimeMS: TIMEOUT }).toArray();
      const names = entries.map(entry => entry.name).sort();
      try { query = parseQuery(new URL(request.url, 'http://127.0.0.1:3202'), names, ObjectId); }
      catch { return send(400, page('Invalid query', '<h1>Invalid query</h1><p>Choose a listed collection, an exact identifier, and a positive page number.</p><a href="/">Return to viewer</a>')); }
      const counts = await Promise.all(names.map(async name => ({ name, count: await database.collection(name).countDocuments({}, { maxTimeMS: TIMEOUT }) })));
      const total = query.collection ? (query.id ? await database.collection(query.collection).countDocuments(query.filter, { maxTimeMS: TIMEOUT }) : counts.find(item => item.name === query.collection).count) : 0;
      const lastPage = Math.max(1, Math.ceil(total / LIMIT));
      if (query.page > lastPage) return send(400, page('Invalid page', '<h1>Page outside current results</h1><a href="/">Return to viewer</a>'));
      const documents = query.collection ? await database.collection(query.collection).find(query.filter, { maxTimeMS: TIMEOUT }).sort({ _id: 1 }).skip((query.page - 1) * LIMIT).limit(LIMIT).toArray() : [];
      // A reset beginning during the reads must also fail closed before responding.
      await assertMarker();
      const options = names.map(name => `<option${name === query.collection ? ' selected' : ''}>${escapeHtml(name)}</option>`).join('');
      const rows = counts.map(({ name, count }) => `<tr><td><a href="/?${escapeHtml(new URLSearchParams({ collection: name }).toString())}">${escapeHtml(name)}</a></td><td>${count}</td></tr>`).join('');
      const cards = documents.map(document => `<details open><summary>${escapeHtml(redact(document._id))}</summary><pre>${escapeHtml(JSON.stringify(redact(document), null, 2))}</pre></details>`).join('') || '<p>No documents match.</p>';
      send(200, page('Evaluation database viewer', `<h1>Evaluation database viewer</h1><p>${escapeHtml(database.databaseName)} · ${escapeHtml(date)} · <strong>Read only</strong></p><p class="note">Live database reads. Credentials and binary payloads are omitted. Maximum 25 documents per page.</p><form method="get" action="/"><label>Collection <select name="collection">${options}</select></label><label>Exact _id <input name="id" value="${escapeHtml(query.id)}" maxlength="200" placeholder="ObjectId or string"></label><button>View documents</button></form><div class="grid"><aside><h2>Collections (${names.length})</h2><table><thead><tr><th>Name</th><th>Count</th></tr></thead><tbody>${rows}</tbody></table></aside><article><h2>${escapeHtml(query.collection || 'No collections')}</h2><p>${total} matching documents · Page ${query.page} of ${lastPage}</p><nav class="pages">${query.page > 1 ? `<a href="${escapeHtml(urlFor(query, query.page - 1))}">Previous 25</a>` : ''}${query.page < lastPage ? `<a href="${escapeHtml(urlFor(query, query.page + 1))}">Next 25</a>` : ''}</nav>${cards}</article></div><small>Reload to refresh. This viewer has no database mutation actions.</small>`));
    } catch {
      send(503, page('Viewer unavailable', '<h1>Evaluation database unavailable</h1><p>The database read or evaluation ownership check could not be completed. No database details are logged.</p>'));
    }
  });
}

async function main() {
  const args = process.argv.slice(2);
  const option = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
  if (args.some((value, index) => index % 2 === 0 ? !['--date', '--env-file'].includes(value) : value.startsWith('--')) || args.length % 2) throw new Error('Invalid arguments');
  const date = evaluationDate(option('--date'));
  const require = createRequire(join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json'));
  const { parse } = require('dotenv');
  const envFile = option('--env-file');
  const config = { ...(envFile ? parse(await readFile(resolve(envFile))) : {}), ...process.env };
  const target = validateTarget(config.EVAL_MONGODB_URI, date, config.PROTECTED_MONGODB_URI);
  const { MongoClient, ObjectId } = require('mongoose').mongo;
  const client = new MongoClient(config.EVAL_MONGODB_URI, { serverSelectionTimeoutMS: 15000, maxPoolSize: 3 });
  try {
    await client.connect();
    const database = client.db();
    if (database.databaseName !== target.database) throw new Error('Wrong database');
    const server = await createViewer({ database, date, ObjectId });
    server.requestTimeout = 30000;
    server.headersTimeout = 10000;
    server.on('error', async () => { console.error('Evaluation viewer could not bind its local port.'); await client.close(); process.exitCode = 1; });
    server.listen(PORT, HOST, () => console.log(`Read-only evaluation viewer ready at http://${HOST}:${PORT} (${target.database}).`));
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { server.close(async () => { await client.close(); process.exit(0); }); });
  } catch { await client.close(); throw new Error('Viewer startup refused'); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(() => { console.error('Evaluation viewer unavailable. Check the private configuration, exact date/database ownership marker and local port.'); process.exitCode = 1; });
}
