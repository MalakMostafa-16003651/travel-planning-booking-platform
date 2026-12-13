#!/usr/bin/env node
/** Official SP1 evaluation setup. Only a separately named, marked database is writable. */
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluationDate, dateOffset, validateTarget, assertOwnedDatabase } from './target.mjs';
import { assertStableEvaluationState, resetEvaluationDatabase } from './reset.mjs';
import { authenticateEvaluationMode } from './authentication.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const backend = resolve(here, '..');
const require = createRequire(join(backend, 'package.json'));
const args = process.argv.slice(2);
const mode = args[0] && !args[0].startsWith('-') ? args[0] : 'plan';
const option = name => {
  const inline = args.find(value => value.startsWith(`${name}=`));
  const index = args.indexOf(name);
  return inline ? inline.slice(name.length + 1) : index >= 0 ? args[index + 1] : undefined;
};

function saveJson(path, value) {
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, path);
}
function cleanError(error) {
  return String(error?.message || error).replace(/mongodb(?:\+srv)?:\/\/\S+/g, '[private MongoDB URI]').replace(/(?:sk|rk)_(?:test|live)_[A-Za-z0-9]+/g, '[private Stripe key]');
}

async function main() {
  const date = evaluationDate(option('--date'));
  if (!['plan', 'seed', 'verify', 'refresh', 'reset', 'serve'].includes(mode)) throw new Error('Use plan, seed, verify, refresh, reset or serve.');
  if (mode === 'plan') {
    const requirements = JSON.parse(readFileSync(join(here, 'requirements.json'), 'utf8'));
    console.log(JSON.stringify({ evaluationDate: date, timeZone: 'Africa/Cairo', database: `travel-booking-eval-${date}`, currency: 'EGP', rows: requirements.length, outbound: dateOffset(date, 5), return: dateOffset(date, 9), hotel: [dateOffset(date, 5), dateOffset(date, 8)], ephemeral: ['U4', 'S1', 'HOLD-F5'], externalPayments: 'Real Stripe test PaymentIntents only; no fake IDs or synthetic webhooks.' }, null, 2));
    return;
  }

  const { parse } = require('dotenv');
  const envFile = option('--env-file');
  const privateConfig = envFile ? parse(readFileSync(resolve(envFile))) : {};
  const config = { ...privateConfig, ...process.env };
  const uri = config.EVAL_MONGODB_URI;
  const target = validateTarget(uri, date, config.PROTECTED_MONGODB_URI);
  if (!/^sk_test_[A-Za-z0-9]+$/.test(config.STRIPE_SECRET_KEY || '')) throw new Error('Configure a real Stripe sandbox secret key in the private evaluation environment. Live keys and placeholders are refused.');
  if (!existsSync(join(backend, 'dist/app.module.js'))) throw new Error('Build the backend before running the evaluation setup.');

  const directory = join(here, '.local', target.database);
  mkdirSync(directory, { recursive: true });
  const stateFile = join(directory, 'state.json');
  const journalFile = join(directory, 'reset-journal.json');
  const resetJournal = existsSync(journalFile) ? JSON.parse(readFileSync(journalFile, 'utf8')) : undefined;
  let state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : {
    evaluationDate: date, database: target.database, runId: randomBytes(12).toString('hex'),
    password: `Eval-${randomBytes(14).toString('base64url')}a7!`,
    jwtSecret: randomBytes(48).toString('base64url'),
  };
  for (const key of ['accounts', 'airlines', 'flights', 'hotels', 'rooms', 'bookings', 'itineraries', 'posts']) state[key] ||= {};
  if (state.evaluationDate !== date || state.database !== target.database) throw new Error('The private state does not match this evaluation date/database.');
  state.targetHost ||= target.host;
  if (state.targetHost !== target.host) throw new Error('The private evaluation state belongs to another database host.');
  saveJson(stateFile, state);
  const Stripe = require('stripe');
  const stripe = new Stripe(config.STRIPE_SECRET_KEY);
  const { MongoClient } = require('mongoose').mongo;
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 15_000 });
  try {
    await client.connect();
    const database = client.db();
    if (database.databaseName !== target.database) throw new Error('Connected database differs from the validated target.');
    let marker = await database.collection('_evaluation_setup').findOne({ _id: 'sp1-final-evaluation' });
    const collections = await database.listCollections({}, { nameOnly: true }).toArray();
    if (!marker && collections.length) throw new Error('This nonempty database has no evaluation ownership marker. Use a fresh separate database.');
    if (mode === 'reset') {
      state = await resetEvaluationDatabase({
        database, date, host: target.host, state, journal: resetJournal,
        saveJournal: journal => saveJson(journalFile, journal),
        saveState: next => saveJson(stateFile, next),
        async closePayments(journal) {
          // A refunded test payment cannot be revived by restoring MongoDB fields. This phase
          // finishes and is journaled before any documents are cleared; retries are idempotent.
          for await (const payment of database.collection('payments').find({ stripePaymentIntentId: { $type: 'string' } })) {
            const intent = await stripe.paymentIntents.retrieve(payment.stripePaymentIntentId);
            if (intent.livemode) throw new Error('Reset refused: a payment is not in Stripe test mode.');
            if (intent.status === 'succeeded') {
              const charge = typeof intent.latest_charge === 'string' ? await stripe.charges.retrieve(intent.latest_charge) : intent.latest_charge;
              if (charge && charge.amount_refunded < charge.amount) await stripe.refunds.create({ payment_intent: intent.id }, { idempotencyKey: `eval-reset-${journal.fromRunId}-${intent.id}` });
            } else if (!['canceled', 'processing'].includes(intent.status)) await stripe.paymentIntents.cancel(intent.id);
            else if (intent.status === 'processing') throw new Error('A test payment is still processing; rerun reset when it settles.');
          }
        },
      });
      marker = await database.collection('_evaluation_setup').findOne({ _id: 'sp1-final-evaluation' });
    } else if (marker) {
      assertStableEvaluationState({ database: database.databaseName, date, host: target.host, state, marker, journal: resetJournal });
    }
    if (!marker && !['seed', 'reset'].includes(mode)) throw new Error('Seed this evaluation database before verifying, refreshing or serving it.');
    if (!marker) await database.collection('_evaluation_setup').insertOne({ _id: 'sp1-final-evaluation', database: target.database, evaluationDate: date, createdAt: new Date(), runId: state.runId });
    else assertOwnedDatabase(database.databaseName, marker, date);
  } finally { await client.close(); }

  // Set configuration BEFORE loading AppModule and its platform-currency constant.
  Object.assign(process.env, {
    ...privateConfig, MONGODB_URI: uri, PLATFORM_CURRENCY: 'EGP', JWT_SECRET: state.jwtSecret,
    STRIPE_SECRET_KEY: config.STRIPE_SECRET_KEY, PORT: config.EVAL_PORT || '3200',
    FRONTEND_ORIGIN: config.EVAL_FRONTEND_ORIGIN || 'http://localhost:3201',
    // The seed uses already-verified synthetic accounts and sends no account mail.
    EMAIL_VERIFICATION_REQUIRED: mode === 'serve' ? (config.EMAIL_VERIFICATION_REQUIRED || 'true') : 'false',
    ...(mode === 'serve' ? {} : { SMTP_HOST: '', SMTP_PORT: '', SMTP_USER: '', SMTP_PASS: '', SMTP_FROM: '',
      MAILTRAP_SANDBOX_TOKEN: '', MAILTRAP_SANDBOX_INBOX_ID: '', MAILTRAP_SANDBOX_FROM: '' }),
  });
  require('reflect-metadata');
  const { ConfigModule } = require('@nestjs/config');
  const originalForRoot = ConfigModule.forRoot;
  ConfigModule.forRoot = function (options) { return originalForRoot.call(this, { ...options, ignoreEnvFile: true }); };
  let AppModule;
  try { ({ AppModule } = require('./dist/app.module.js')); } finally { ConfigModule.forRoot = originalForRoot; }
  const { NestFactory } = require('@nestjs/core');
  const { getConnectionToken } = require('@nestjs/mongoose');
  let app;
  try {
    app = await NestFactory.create(AppModule, { rawBody: true, logger: false, abortOnError: false });
    require('./dist/configure-application.js').configureApplication(app);
    await app.listen(mode === 'serve' ? Number(process.env.PORT) : 0, '127.0.0.1');
  } catch (error) {
    await app?.close();
    await require('mongoose').disconnect();
    throw error;
  }
  const connection = app.get(getConnectionToken());
  const origin = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  const apiUrl = path => `${origin}${path.startsWith('/api/') ? path : `/api${path.startsWith('/') ? path : `/${path}`}`}`;
  async function responseBody(response, method, path) {
    const text = await response.text();
    const data = text ? JSON.parse(text) : null;
    if (!response.ok) {
      const error = new Error(`${method} ${path}: HTTP ${response.status}: ${JSON.stringify(data?.message || data)}`);
      error.status = response.status;
      error.details = data?.errors;
      throw error;
    }
    return data;
  }
  const ctx = {
    app, connection, state, stripe, evaluationDate: date, password: state.password, directory,
    date: offset => dateOffset(date, offset),
    save: () => saveJson(stateFile, state),
    async api(method, path, body, cookie) {
      const response = await fetch(apiUrl(path), { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(cookie ? { cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
      return responseBody(response, method, path);
    },
    async login(account) {
      const response = await fetch(apiUrl('/auth/login'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: account.email, password: account.password }) });
      const data = await responseBody(response, 'POST', '/auth/login');
      account.token = response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
      account.id ||= data?.user?.id || data?.user?._id || data?.userId;
      return account;
    },
    async upload(path, field, bytes, filename, cookie) {
      const form = new FormData();
      form.append(field, new Blob([bytes]), filename);
      const response = await fetch(apiUrl(path), { method: 'POST', headers: cookie ? { cookie } : {}, body: form });
      return responseBody(response, 'POST', path);
    },
  };
  ctx.createPendingPayment = async (type, id, account) => {
    await ctx.api('GET', `/bookings/${type}/${id}/policies`, undefined, account.token);
    await ctx.api('POST', `/bookings/${type}/${id}/accept-policies`, { accepted: true }, account.token);
    return ctx.api('POST', '/payments', { bookingType: type, bookingId: id }, account.token);
  };
  ctx.payBooking = async (type, id, account) => {
    const created = await ctx.createPendingPayment(type, id, account);
    const intent = await stripe.paymentIntents.confirm(created.payment.stripePaymentIntentId, { payment_method: 'pm_card_visa' });
    if (intent.livemode || intent.currency !== 'egp' || intent.status !== 'succeeded') throw new Error('Stripe did not confirm the expected real EGP test payment.');
    // Production's payment read reconciles directly with Stripe and confirms the
    // booking. No event objects, fake IDs or synthetic webhook signatures are used.
    const payment = await ctx.api('GET', `/payments/${created.payment._id}`, undefined, account.token);
    const path = type === 'hotel' ? `/hotel-bookings/${id}` : `/flight-bookings/${id}`;
    const booking = await ctx.api('GET', path, undefined, account.token);
    if (booking.status !== 'CONFIRMED' || payment.status !== 'SUCCEEDED') throw new Error('A paid booking was not confirmed by the actual application.');
    return { booking, payment, stripePaymentIntentId: intent.id };
  };
  ctx.settleRefunds = async () => {
    for (const refund of await connection.models.Refund.find({ status: 'PENDING' }).lean()) await ctx.api('GET', `/refunds/${refund._id}`, undefined, state.accounts.A1.token);
  };

  try {
    const { evaluationAssets, createMediaFixtures, seedContent, seedAdminEvidence } = await import('./content.mjs');
    ctx.assets = evaluationAssets();
    ctx.hotelPhotoBytes = ctx.assets.images.slice(0, 3);
    const media = await createMediaFixtures(join(directory, 'media'));
    ctx.mediaManifest = media.manifest;
    state.mediaManifest = media.manifest;
    const evidenceFile = join(directory, 'evidence.json');
    ctx.evidence = existsSync(evidenceFile) ? JSON.parse(readFileSync(evidenceFile, 'utf8')) : {};
    ctx.revision = ctx.evidence.revision;
    const references = app.get(require('./dist/reference-data/reference-data.service.js').ReferenceDataService);
    if (['seed', 'reset'].includes(mode)) {
      await references.seedSupported();
      await app.get(require('./dist/airports/airports.service.js').AirportsService).seedPredefined();
      await app.get(require('./dist/currencies/currencies.service.js').CurrenciesService).seedSupported();
    }
    const catalog = require('./dist/reference-data/reference-seeds.js');
    ctx.refs = { countries: catalog.COUNTRY_SEEDS, cities: catalog.CITY_SEEDS, attractions: catalog.ATTRACTION_SEEDS,
      airports: require('./dist/airports/airport-seeds.js').AIRPORT_SEEDS,
      currencies: require('./dist/currencies/currency-seeds.js').SUPPORTED_CURRENCY_SEEDS };
    const { seedAccountsAndFlights, refreshTimes } = await import('./accounts-flights.mjs');
    const { seedHotels, seedBookingsAndReviews, refreshHolds } = await import('./hotels-bookings.mjs');
    if (['seed', 'reset'].includes(mode)) {
      await seedAccountsAndFlights(ctx); ctx.save();
      await seedHotels(ctx); ctx.save();
      await seedBookingsAndReviews(ctx); ctx.save();
      await seedContent(ctx); ctx.save();
      await seedAdminEvidence(ctx); ctx.save();
      try {
        await app.get(require('./dist/itineraries/currency/exchange-rates.service.js').ExchangeRatesService).conversionTable('EGP', ['USD']);
        state.fxCheckedAt = new Date().toISOString();
      } catch (error) { state.fxIssue = cleanError(error); }
      ctx.save();
    } else await authenticateEvaluationMode(ctx, mode);
    if (mode === 'refresh') {
      await refreshTimes(ctx); await refreshHolds(ctx);
      await app.get(require('./dist/itineraries/currency/exchange-rates.service.js').ExchangeRatesService).conversionTable('EGP', ['USD']);
      ctx.save();
    }
    if (mode === 'serve') {
      console.log(`Evaluation API running on port ${process.env.PORT}; database ${target.database}; currency EGP.`);
      for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void app.close().then(() => process.exit(0)); });
      await new Promise(() => {});
    }
    const live = state.liveInputs;
    if (live?.registrationEmail && live?.moderatorEmail && live?.moderatorTemporaryPassword) {
      state.livePreparation = { registrationEmail: live.registrationEmail, moderatorEmail: live.moderatorEmail, temporaryPassword: live.moderatorTemporaryPassword };
      live.hotel ||= { name: 'Evaluation Live Hotel H3', city: 'cairo', countryCode: 'EG', address: '303 Evaluation Street, Cairo', starClass: 4, amenities: ['Wi-Fi'] };
      live.logoPath = media.manifest.find(value => value.filename === 'airline-logo.png')?.path;
      live.photoPath = media.manifest.find(value => value.filename === 'valid.jpg')?.path;
      const available = !await connection.models.Airline.exists({ code: live.airline.code }) && !await connection.models.Hotel.exists({ name: live.hotel.name });
      ctx.evidence.liveProviderInputs = { prepared: Boolean(available && live.logoPath && live.photoPath), inputs: live };
    }
    const fxProcedure = resolve(here, '../../docs/evaluation/FX_FAILURE.md');
    if (existsSync(fxProcedure)) ctx.evidence.fxFailureTest = { prepared: true, path: fxProcedure };
    const credentials = ['Seed ID,Role,Email,Password', ...Object.entries(state.accounts).filter(([, value]) => value.email).map(([key, value]) => [key, value.role, value.email, value.password].map(value => `"${String(value ?? '').replaceAll('"', '""')}"`).join(','))];
    if (state.livePreparation) credentials.push(...[
      ['LIVE-REGISTRATION', 'NOT YET CREATED', state.livePreparation.registrationEmail, state.password],
      ['LIVE-MODERATOR', 'NOT YET CREATED', state.livePreparation.moderatorEmail, state.livePreparation.temporaryPassword],
    ].map(row => row.map(value => `"${String(value).replaceAll('"', '""')}"`).join(',')));
    writeFileSync(join(directory, 'evaluator-accounts.csv'), `${credentials.join('\n')}\n`, { mode: 0o600 });
    if (existsSync(join(here, 'verify.mjs'))) {
      const result = { ...await (await import('./verify.mjs')).verifyEvaluation(ctx),
        runId: state.runId, evaluationDate: date, verifiedAt: new Date().toISOString() };
      saveJson(join(directory, 'readiness.json'), result);
      console.log(JSON.stringify(result.counts));
    }
    ctx.save();
    console.log(`Private account list and readiness results: ${directory}`);
  } finally { await app.close(); }
}

main().catch(error => { console.error(cleanError(error)); process.exitCode = 1; });
