#!/usr/bin/env node
'use strict';

/**
 * Disposable backend for the hotel booking browser checks (HTL-16, HTL-18). The same pattern as Hicham's
 * payments-backend.cjs and Ismail's flight-bookings-backend.cjs (both unchanged), with the controls hotel
 * bookings need: a hotel with several rooms, a rival traveler's hold made through the real HotelBookingsService,
 * and closing a room.
 *
 * The real compiled Nest application on a throwaway MongoDB replica set. It never reads .env, Atlas, mail or
 * Stripe: Stripe's network calls are replaced by the backend's own FakeStripe.
 *
 * Build first, from backend/: npm run build && npm run build:test
 */
const { createRequire } = require('node:module');
const { join, resolve } = require('node:path');
const { randomBytes } = require('node:crypto');
const { mailEnvironment, installMailFixture } = require('./auth-mail-fixture.cjs');

const backendDirectory = resolve(__dirname, '../../backend');
const backendRequire = createRequire(join(backendDirectory, 'package.json'));
const port = Number(process.env.PORT || 3160);
const frontendOrigin = process.env.FRONTEND_ORIGIN || 'http://localhost:3161';
const PASSWORD = 'M2SmokeOnly2026'; // Disposable local accounts only.
const DAY_MS = 86_400_000;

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
    MONGODB_URI: replicaSet.getUri('m2-hotel-bookings'),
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
  const { HotelBookingsService } = backendRequire('./dist/hotel-bookings/hotel-bookings.service.js');

  const builder = Test.createTestingModule({ imports: [AppModule] });
  installMailFixture(backendRequire, builder);
  const testing = await builder.compile();
  app = testing.createNestApplication({ rawBody: true, logger: false });
  configureApplication(app);
  const connection = testing.get(getConnectionToken());
  new FakeStripe().install(app.get(StripeService));

  const day = (offset) => new Date(Date.now() + offset * DAY_MS).toISOString().slice(0, 10);

  async function newUser({ name = 'Nour Hassan', role = 'USER', verified = 'true' }) {
    const email = `m2-${randomBytes(6).toString('hex')}@example.test`;
    const user = await connection.models.User.create({
      name, email, role, status: 'ACTIVE', mustChangePassword: false, termsAcceptedAt: new Date(),
      passwordHash: await app.get(PasswordService).hash(PASSWORD),
      ...(verified === 'true' ? { emailVerifiedAt: new Date() } : {}),
    });
    return { userId: String(user._id), email, password: PASSWORD };
  }

  const controls = {
    async user(query) {
      const { email, password } = await newUser(query);
      return { email, password };
    },
    /**
     * An active hotel with bookable rooms for the next year. `capacities` and `prices` (minor units) are
     * comma-separated, one value per room, cheapest first so the available-rooms order is predictable.
     */
    async hotel({ capacities = '2,3', prices = '12500,18000', days = '20', nights = '3' }) {
      const hotel = await connection.models.Hotel.create({
        name: `Nile View ${randomBytes(3).toString('hex')}`, city: 'Cairo', countryCode: 'EG', address: '1 Corniche', isActive: true,
        checkInTime: '15:00', checkOutTime: '11:00',
        cancellationTiers: [{ daysBeforeCheckIn: 14, refundPercentage: 100 }, { daysBeforeCheckIn: 3, refundPercentage: 50 }],
      });
      const capacityList = String(capacities).split(',').map(Number);
      const priceList = String(prices).split(',').map(Number);
      const names = ['Deluxe King', 'Family Suite', 'Garden Twin', 'Nile Studio'];
      const rooms = [];
      for (const [index, capacity] of capacityList.entries()) {
        const room = await connection.models.Room.create({
          hotelId: hotel._id, name: names[index] || `Room ${index + 1}`, type: 'DELUXE', beds: Math.max(1, Math.ceil(capacity / 2)),
          capacity, pricePerNight: priceList[index] ?? priceList[0], isActive: true,
        });
        await connection.models.RoomAvailability.create({
          roomId: room._id, hotelId: hotel._id, bookableRanges: [{ startDate: day(0), endDate: day(365) }], blockedRanges: [], bookedRanges: [],
        });
        rooms.push({ roomId: String(room._id), name: room.name, capacity, pricePerNight: room.pricePerNight });
      }
      return { hotelId: String(hotel._id), hotelName: hotel.name, rooms, checkIn: day(Number(days)), checkOut: day(Number(days) + Number(nights)) };
    },
    /** Another traveler holds one room through the real service, exactly as POST /api/hotel-bookings would. */
    async 'rival-hold'({ hotelId, roomId, checkIn, checkOut }) {
      const rival = await newUser({ name: 'Rival Traveler' });
      const booking = await app.get(HotelBookingsService).hold({ hotelId, checkIn, checkOut, rooms: [{ roomId, adults: 1, childrenAges: [] }] }, rival.userId);
      return { hotelBookingId: booking.hotelBookingId };
    },
    /** The provider closes a room (HTL-03 deactivation); it stops being bookable. */
    async 'close-room'({ roomId }) {
      await connection.models.Room.updateOne({ _id: new Types.ObjectId(roomId) }, { $set: { isActive: false } });
      return {};
    },
  };

  const server = app.getHttpAdapter().getInstance();
  server.post('/__m2-hotel-bookings-fixture/:control', async (request, response) => {
    const control = controls[request.params.control];
    if (request.socket.remoteAddress !== '127.0.0.1' || request.get('X-M2-Hotel-Bookings-Fixture') !== 'hotel-bookings' || !control) {
      response.sendStatus(404);
      return;
    }
    try { response.json(await control(request.query)); } catch (error) { response.status(500).json({ message: String(error && error.message) }); }
  });

  await app.init();
  await Promise.all(Object.values(connection.models).map((model) => model.init()));
  await app.listen(port, '127.0.0.1');
  process.stdout.write(`Disposable hotel bookings backend ready at http://localhost:${port}\n`);
}

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { void stop().then(() => process.exit(0)); });

void main().catch(async (error) => {
  process.stderr.write(`Hotel bookings fixture failed to start: ${error && error.message}\n`);
  await stop();
  process.exitCode = 1;
});
