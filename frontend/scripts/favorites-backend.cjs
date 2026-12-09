#!/usr/bin/env node
'use strict';

/**
 * Disposable backend for the favourites browser checks (BON-02, Osama). The same pattern as the other per-domain
 * fixtures (payments-backend.cjs, itineraries-backend.cjs; both unchanged): the real compiled Nest application on a
 * throwaway MongoDB replica set, with the reference catalog seeded so real itineraries can be created. It never
 * reads .env, Atlas, mail or Stripe.
 *
 * Build first, from backend/: npm run build && npm run build:test
 */
const { createRequire } = require('node:module');
const { join, resolve } = require('node:path');
const { randomBytes } = require('node:crypto');
const { mailEnvironment, installMailFixture } = require('./auth-mail-fixture.cjs');

const backendDirectory = resolve(__dirname, '../../backend');
const backendRequire = createRequire(join(backendDirectory, 'package.json'));
const port = Number(process.env.PORT || 3170);
const frontendOrigin = process.env.FRONTEND_ORIGIN || 'http://localhost:3171';
const PASSWORD = 'M2SmokeOnly2026'; // Disposable local accounts only.

let app;
let replicaSet;
let stopping = false;

async function stop() {
  if (stopping) return;
  stopping = true;
  await app?.close();
  await replicaSet?.stop();
}

async function main() {
  backendRequire('reflect-metadata');
  const { MongoMemoryReplSet } = backendRequire('mongodb-memory-server');
  const { ConfigModule } = backendRequire('@nestjs/config');
  const { getConnectionToken } = backendRequire('@nestjs/mongoose');
  const { Test } = backendRequire('@nestjs/testing');
  const { Types } = backendRequire('mongoose');
  const { FakeStripe, TEST_STRIPE_CONFIG } = backendRequire('./.test-dist/test/fake-stripe.js');

  replicaSet = await MongoMemoryReplSet.create({
    binary: { downloadDir: join(backendDirectory, 'node_modules/.cache/mongodb-binaries') },
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  Object.assign(process.env, {
    MONGODB_URI: replicaSet.getUri('m2-favorites'),
    JWT_SECRET: randomBytes(48).toString('hex'),
    PORT: String(port),
    ...TEST_STRIPE_CONFIG,
    FXRATES_API_KEY: '',
    ...mailEnvironment(frontendOrigin),
  });

  const originalForRoot = ConfigModule.forRoot;
  ConfigModule.forRoot = function (options) { return originalForRoot.call(this, { ...options, ignoreEnvFile: true }); };
  let AppModule;
  try { ({ AppModule } = backendRequire('./dist/app.module.js')); } finally { ConfigModule.forRoot = originalForRoot; }
  const { configureApplication } = backendRequire('./dist/configure-application.js');
  const { PasswordService } = backendRequire('./dist/auth/password.service.js');
  const { StripeService } = backendRequire('./dist/payments/stripe.service.js');
  const { ReferenceDataService } = backendRequire('./dist/reference-data/reference-data.service.js');
  const { CurrenciesService } = backendRequire('./dist/currencies/currencies.service.js');

  const builder = Test.createTestingModule({ imports: [AppModule] });
  installMailFixture(backendRequire, builder);
  const testing = await builder.compile();
  app = testing.createNestApplication({ rawBody: true, logger: false });
  configureApplication(app);
  const connection = testing.get(getConnectionToken());
  new FakeStripe().install(app.get(StripeService));

  const controls = {
    async user({ name = 'Nour Hassan', role = 'USER' }) {
      const email = `m2-${randomBytes(6).toString('hex')}@example.test`;
      await connection.models.User.create({
        name, email, role, status: 'ACTIVE', mustChangePassword: false, termsAcceptedAt: new Date(), emailVerifiedAt: new Date(),
        passwordHash: await app.get(PasswordService).hash(PASSWORD),
      });
      return { email, password: PASSWORD };
    },
    /** An active hotel (no rooms needed to be saved). */
    async hotel({ name }) {
      const hotel = await connection.models.Hotel.create({
        name: name || `Nile View ${randomBytes(3).toString('hex')}`, city: 'Cairo', countryCode: 'EG', address: '1 Corniche', isActive: true,
        checkInTime: '15:00', checkOutTime: '11:00', cancellationTiers: [],
      });
      return { hotelId: String(hotel._id), name: hotel.name };
    },
    /** A public itinerary by its own author, written as the itineraries module stores it. */
    async itinerary({ title }) {
      const author = await controls.user({ name: 'Trip Author' });
      const user = await connection.models.User.findOne({ email: author.email }).exec();
      const start = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
      const itinerary = await connection.models.Itinerary.create({
        userId: user._id, title: title || `Cairo weekend ${randomBytes(3).toString('hex')}`, countries: ['EG'], startDate: start,
        visibility: 'PUBLIC', publishedAt: new Date(), isHidden: false, currency: 'USD', days: [],
      });
      return { itineraryId: String(itinerary._id), title: itinerary.title, authorEmail: author.email };
    },
    /** Availability changes, as the owning modules make them. */
    async 'deactivate-hotel'({ hotelId }) {
      await connection.models.Hotel.updateOne({ _id: new Types.ObjectId(hotelId) }, { $set: { isActive: false } });
      return {};
    },
    async 'make-private'({ itineraryId }) {
      await connection.models.Itinerary.updateOne({ _id: new Types.ObjectId(itineraryId) }, { $set: { visibility: 'PRIVATE' } });
      return {};
    },
    async 'hide-itinerary'({ itineraryId }) {
      await connection.models.Itinerary.updateOne({ _id: new Types.ObjectId(itineraryId) }, { $set: { isHidden: true } });
      return {};
    },
    async 'deactivate-user'({ email }) {
      await connection.models.User.updateOne({ email }, { $set: { status: 'DEACTIVATED' } });
      return {};
    },
    /** Existing saved references predate a later batch, to exercise paging past the old 200-entry cap. */
    async 'age-favorites'({ email }) {
      const user = await connection.models.User.findOne({ email }).exec();
      await connection.collection('favorites').updateMany({ userId: user._id }, { $set: { createdAt: new Date('2020-01-01T00:00:00Z') } });
      return {};
    },
    /** `count` favourites of active hotels for a traveler, oldest first, through the favorites collection. */
    async 'many-favorites'({ email, count = '11' }) {
      const user = await connection.models.User.findOne({ email }).exec();
      for (let index = 0; index < Number(count); index += 1) {
        const hotel = await controls.hotel({ name: `Saved Hotel ${String(index + 1).padStart(2, '0')}` });
        const at = new Date(Date.now() - (Number(count) - index) * 60_000);
        await connection.collection('favorites').insertOne({ userId: user._id, hotelId: new Types.ObjectId(hotel.hotelId), createdAt: at, updatedAt: at });
      }
      return {};
    },
  };

  const server = app.getHttpAdapter().getInstance();
  server.post('/__m2-favorites-fixture/:control', async (request, response) => {
    const control = controls[request.params.control];
    if (request.socket.remoteAddress !== '127.0.0.1' || request.get('X-M2-Favorites-Fixture') !== 'favorites' || !control) {
      response.sendStatus(404);
      return;
    }
    try { response.json(await control(request.query)); } catch (error) { response.status(500).json({ message: String(error && error.message) }); }
  });

  await app.init();
  await Promise.all(Object.values(connection.models).map((model) => model.init()));
  await app.get(ReferenceDataService).seedSupported();
  await app.get(CurrenciesService).seedSupported();
  await app.listen(port, '127.0.0.1');
  process.stdout.write(`Disposable favorites backend ready at http://localhost:${port}\n`);
}

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { void stop().then(() => process.exit(0)); });

void main().catch(async (error) => {
  process.stderr.write(`Favorites fixture failed to start: ${error && error.message}\n`);
  await stop();
  process.exitCode = 1;
});
