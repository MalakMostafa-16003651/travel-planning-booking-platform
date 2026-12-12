import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { validateEnvironment, validateJwtSecret } from '../src/config/validate-environment';

const testSecret = randomBytes(48).toString('hex');

test('uses the default port with a MongoDB URI', () => {
  const config = validateEnvironment({ MONGODB_URI: 'mongodb://127.0.0.1/test', JWT_SECRET: testSecret });
  assert.equal(config.PORT, 3000);
  assert.equal(config.PLATFORM_CURRENCY, 'USD');
  assert.ok(config.JWT_SECRET === testSecret);
});

test('normalizes supported platform currencies and rejects invalid configuration without echoing it', () => {
  const base = { MONGODB_URI: 'mongodb://127.0.0.1/test', JWT_SECRET: testSecret };
  for (const currency of ['AED', 'EGP', 'EUR', 'GBP', 'JPY', 'SAR', 'USD']) {
    assert.equal(validateEnvironment({ ...base, PLATFORM_CURRENCY: ` ${currency.toLowerCase()} ` }).PLATFORM_CURRENCY, currency);
  }
  for (const currency of ['', 'EG', 'EGPP', 'CAD', 'synthetic-private-value', 123, {}, ['EGP', 'USD']]) {
    assert.throws(() => validateEnvironment({ ...base, PLATFORM_CURRENCY: currency }), {
      message: 'PLATFORM_CURRENCY must be a supported currency code',
    });
  }
});

test('the actual booking module reads the deployment currency before module import', () => {
  const rules = resolve(__dirname, '../src/flight-bookings/flight-booking.rules.js');
  const program = 'process.stdout.write(require(process.argv[1]).PLATFORM_CURRENCY)';
  const inherited = { ...process.env };
  delete inherited.PLATFORM_CURRENCY;
  assert.equal(execFileSync(process.execPath, ['-e', program, rules], {
    env: inherited, encoding: 'utf8', windowsHide: true, timeout: 15_000,
  }), 'USD');
  assert.equal(execFileSync(process.execPath, ['-e', program, rules], {
    env: { ...inherited, PLATFORM_CURRENCY: ' egp ' }, encoding: 'utf8', windowsHide: true, timeout: 15_000,
  }), 'EGP');
});

test('normal startup loads the root environment before feature imports and preserves hosting overrides', () => {
  const directory = mkdtempSync(join(tmpdir(), 'sp1-startup-env-'));
  const backend = join(directory, 'backend');
  const envFile = join(directory, '.env');
  mkdirSync(backend);
  writeFileSync(envFile, `PLATFORM_CURRENCY=EGP\nMONGODB_URI=mongodb://127.0.0.1/synthetic-env-fixture\nJWT_SECRET=${testSecret}\n`);
  const entry = resolve(__dirname, '../src/main.js');
  // Execute the actual entry point, replacing only framework creation/listening so there are no
  // database connections, sockets, credentials from a real .env file or production side effects.
  const program = `
    const { createRequire } = require('node:module');
    const localRequire = createRequire(process.argv[1]);
    const { NestFactory } = localRequire('@nestjs/core');
    localRequire('@nestjs/common').Logger.log = () => {};
    localRequire('./configure-application.js').configureApplication = () => {};
    NestFactory.create = async () => {
      process.stdout.write(JSON.stringify({
        importedCurrency: localRequire('./flight-bookings/flight-booking.rules.js').PLATFORM_CURRENCY,
        configuredCurrency: process.env.PLATFORM_CURRENCY,
      }));
      return { enableShutdownHooks() {}, get() { return { getOrThrow() { return 0; }, get() {} }; }, async listen() {}, async close() {} };
    };
    localRequire(process.argv[1]);
  `;
  const environment = { ...process.env };
  delete environment.PLATFORM_CURRENCY;
  delete environment.MONGODB_URI;
  delete environment.JWT_SECRET;
  try {
    const run = (overrides: NodeJS.ProcessEnv = {}) => JSON.parse(execFileSync(process.execPath, ['-e', program, entry], {
      cwd: backend, env: { ...environment, ...overrides }, encoding: 'utf8', windowsHide: true, timeout: 60_000,
    }));
    assert.deepEqual(run(), { importedCurrency: 'EGP', configuredCurrency: 'EGP' });
    assert.deepEqual(run({ PLATFORM_CURRENCY: 'EUR' }), { importedCurrency: 'EUR', configuredCurrency: 'EUR' });
  } finally {
    unlinkSync(envFile);
    rmdirSync(backend);
    rmdirSync(directory);
  }
});

test('requires a non-placeholder JWT signing secret without exposing its value', () => {
  for (const secret of [undefined, '', 'short', 'a'.repeat(64), '<generate-a-random-secret-of-at-least-32-bytes>', 'replace-with-a-random-secret-before-use']) {
    assert.throws(() => validateJwtSecret(secret), {
      message: 'JWT_SECRET must be a non-placeholder secret of at least 32 bytes',
    });
  }
  assert.throws(() => validateEnvironment({ MONGODB_URI: 'mongodb://127.0.0.1/test' }), {
    message: 'JWT_SECRET must be a non-placeholder secret of at least 32 bytes',
  });
  assert.ok(validateJwtSecret(testSecret) === testSecret);
});

test('fails fast on invalid connection settings without including their values', () => {
  for (const uri of [undefined, '', 'not-a-connection-string']) {
    assert.throws(() => validateEnvironment({ MONGODB_URI: uri }), {
      message: 'MONGODB_URI must be a MongoDB connection string',
    });
  }
  for (const port of ['', 'abc', '1.5', '0', '65536']) {
    assert.throws(() => validateEnvironment({ MONGODB_URI: 'mongodb://127.0.0.1/test', PORT: port }), {
      message: 'PORT must be an integer between 1 and 65535',
    });
  }
});
