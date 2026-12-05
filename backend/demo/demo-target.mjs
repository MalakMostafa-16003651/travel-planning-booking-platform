// Decides whether DEMO_MONGODB_URI is a separate demo database, before anything connects.
// The root .env is read with dotenv.parse, the same parser the app uses (@nestjs/config), so the
// guard and the app can never read MONGODB_URI differently (spaces around "=", quotes, comments).

import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const backendDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { parse } = createRequire(join(backendDir, 'package.json'))('dotenv');

/** "mongodb+srv://u:p@host/db?x" → { host, db }, without keeping the credentials. Null when it is not one. */
export function parseMongo(uri) {
  const match = /^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?([^/?]+)\/([^?]*)/.exec(typeof uri === 'string' ? uri.trim() : '');
  if (!match) return null;
  let db;
  try { db = decodeURIComponent(match[2]); } catch { return null; }
  return { host: match[1].toLowerCase(), db };
}

/**
 * Null when DEMO_MONGODB_URI may be used, otherwise the reason it may not.
 * `rootEnvText` is the root .env file's text, or null when there is none.
 */
export function demoTargetRefusal(demoUri, rootEnvText) {
  const demo = parseMongo(demoUri);
  if (!demo || !demo.db) return 'Set DEMO_MONGODB_URI to a MongoDB connection string that ends with a database name, for example /travel-booking-demo.';
  if (!/demo/i.test(demo.db)) return `Refusing: the database name "${demo.db}" does not contain "demo". Use a separate database such as travel-booking-demo.`;
  const teamUri = rootEnvText == null ? undefined : parse(rootEnvText).MONGODB_URI;
  const team = parseMongo(teamUri);
  if (team && team.db === demo.db && team.host === demo.host) {
    return 'Refusing: DEMO_MONGODB_URI points at the same database as MONGODB_URI in the root .env (the team database).';
  }
  return null;
}

export function demoDatabaseName(demoUri) {
  return parseMongo(demoUri)?.db ?? null;
}
