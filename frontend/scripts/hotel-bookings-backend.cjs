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
  const stripe = new FakeStripe();
  stripe.install(app.get(StripeService));

  /** Stripe's signed webhook, verified by the backend exactly as in production. */
  async function webhook(type, object) {
    const { payload, signature } = FakeStripe.signedEvent(type, object);
    const response = await fetch(`http://127.0.0.1:${port}/api/payments/webhook`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': signature }, body: payload,
    });
    return { status: response.status };
  }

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
    async 'hotel-moderator'({ hotelId }) {
      const { userId, email, password } = await newUser({ name: 'Hotel Moderator', role: 'HOTEL_MODERATOR' });
      const now = new Date();
      await connection.collection('moderatorassignments').insertOne({
        moderatorId: new Types.ObjectId(userId), hotelId: new Types.ObjectId(hotelId), createdAt: now, updatedAt: now,
      });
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
    /** Stripe reports success for a PaymentIntent the real POST /api/payments created (HTL-17 via the webhook). */
    async paid({ intent }) {
      return webhook('payment_intent.succeeded', stripe.succeed(intent));
    },
    /** The hold's ten minutes are over (the expiry sweep may not have run yet). */
    async 'hold-ends'({ booking }) {
      await connection.collection('hotelbookings').updateOne({ _id: new Types.ObjectId(booking) }, { $set: { holdExpiresAt: new Date(Date.now() - 1000) } });
      return {};
    },
    /** A confirmed stay that has ended, as the completion sweep leaves it (GEN-11). */
    async complete({ booking }) {
      await connection.collection('hotelbookings').updateOne({ _id: new Types.ObjectId(booking) }, {
        $set: { status: 'COMPLETED', completedAt: new Date(), checkIn: day(-5), checkOut: day(-2) },
      });
      return {};
    },
    /** `count` holds for one traveler, through the real service, on consecutive stays of one room (for paging). */
    async 'many-holds'({ email, count = '11' }) {
      const user = await connection.models.User.findOne({ email }).exec();
      const hotel = await controls.hotel({ capacities: '2', prices: '10000' });
      const service = app.get(HotelBookingsService);
      for (let index = 0; index < Number(count); index += 1) {
        await service.hold({ hotelId: hotel.hotelId, checkIn: day(30 + index * 2), checkOut: day(31 + index * 2), rooms: [{ roomId: hotel.rooms[0].roomId, adults: 1, childrenAges: [] }] }, String(user._id));
      }
      return { hotelName: hotel.hotelName };
    },
    /** `count` visible reviews of a hotel by other travelers, oldest first, one day apart (for review paging). */
    async 'seed-reviews'({ hotelId, count = '11' }) {
      const author = await newUser({ name: 'Past Guest' });
      const docs = Array.from({ length: Number(count) }, (_, index) => {
        const at = new Date(Date.now() - (Number(count) - index) * DAY_MS);
        return {
          userId: new Types.ObjectId(author.userId), hotelId: new Types.ObjectId(hotelId), hotelBookingId: new Types.ObjectId(),
          rating: 3, comment: `Seeded review ${index + 1}`, isHidden: false, reply: null, createdAt: at, updatedAt: at,
        };
      });
      await connection.collection('reviews').insertMany(docs);
      return {};
    },
    /** GEN-10: a moderator hides a review (only its author and admins still see it). */
    async 'hide-review'({ review }) {
      await connection.collection('reviews').updateOne({ _id: new Types.ObjectId(review) }, { $set: { isHidden: true } });
      return {};
    },
    /** HTL-26: the hotel's reply as the reply endpoint stores it (moderator id is never sent to clients). */
    async 'reply-review'({ review, text = 'Thank you for staying with us.' }) {
      await connection.collection('reviews').updateOne({ _id: new Types.ObjectId(review) }, {
        $set: { reply: { text, moderatorId: new Types.ObjectId(), repliedAt: new Date() } },
      });
      return {};
    },
    /** ACC-12: the account is deactivated; its reviews then show "Deleted user". */
    async deactivate({ email }) {
      await connection.models.User.updateOne({ email }, { $set: { status: 'DEACTIVATED' } });
      return {};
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
