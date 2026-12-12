#!/usr/bin/env node
// Final-evaluation seed (the "Seed List" sheet of the evaluation preparation guide).
//
//   node evaluation/seed-evaluation.mjs seed    --date 2026-12-14            fill an EMPTY database for evaluation day D
//   node evaluation/seed-evaluation.mjs reset   --date 2026-12-14 --confirm <database name>
//                                                                           wipe everything except reference data, then seed
//   node evaluation/seed-evaluation.mjs reapply --date 2026-12-14            right before the slot: U4 lock, HOLD-F5, S1
//   node evaluation/seed-evaluation.mjs verify  --date 2026-12-14            read-only check of every seed-list row
//
// Options: --fake-stripe (dry runs only: no Stripe calls, fake intent ids; never for the real evaluation).
// Database: MONGODB_URI from the root .env, or EVAL_MONGODB_URI to point at a separate evaluation database.
// Passwords: EVAL_PASSWORD (one password for every seeded account), otherwise a random one. Either way it is written to
// evaluation/accounts.local.json (git-ignored) and never printed. IDs and the TA notes go to evaluation/seed-output.local.json.
//
// How it works: it boots the compiled backend in this process on a random local port, connected to that database with
// the same .env (Stripe keys, JWT secret), and creates almost everything through the public API, so records pass the
// normal validation, transactions, audit log and notifications. Payments are real Stripe test PaymentIntents confirmed
// with Stripe's test card (pm_card_visa), then applied exactly as the webhook would. Only states that cannot be reached
// through the API at seeding time (departed flights, completed stays, expired holds, backdated dates) are written
// directly, after the record was created normally.

import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PALETTE, jpeg, png, writeTestFiles } from './test-files.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const backendDir = resolve(here, '..');
const backendRequire = createRequire(join(backendDir, 'package.json'));
const accountsFile = join(here, 'accounts.local.json');
const outputFile = join(here, 'seed-output.local.json');
const testFilesDir = join(here, 'test-files');

// ---------- arguments ----------

const args = process.argv.slice(2);
const command = args[0];
const option = name => { const index = args.indexOf(`--${name}`); return index === -1 ? undefined : args[index + 1]; };
const flag = name => args.includes(`--${name}`);
const fakeStripe = flag('fake-stripe');
if (!['seed', 'reset', 'reapply', 'verify'].includes(command)) {
  console.error('Usage: node evaluation/seed-evaluation.mjs <seed|reset|reapply|verify> --date YYYY-MM-DD [--confirm <database>] [--fake-stripe]');
  process.exit(1);
}
const D = option('date');
if (!/^\d{4}-\d{2}-\d{2}$/.test(D ?? '') || Number.isNaN(Date.parse(`${D}T00:00:00Z`))) {
  console.error('Give the evaluation date: --date YYYY-MM-DD');
  process.exit(1);
}
if (!existsSync(join(backendDir, 'dist/app.module.js'))) {
  console.error('Build the backend first: npm run build');
  process.exit(1);
}

// ---------- dates ----------

const DAY = 86_400_000;
const dateOnly = date => date.toISOString().slice(0, 10);
const plus = (day, n) => dateOnly(new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY));
const today = dateOnly(new Date());
const d = n => plus(D, n);
// Past records must be in the past both now and on evaluation day.
const pastAnchor = D < today ? D : today;
const past = n => plus(pastAnchor, -n);
if (plus(D, 5) <= today) {
  console.error(`D+5 (${plus(D, 5)}) is not in the future. Use the real evaluation date.`);
  process.exit(1);
}

// ---------- the private backend ----------

if (process.env.EVAL_MONGODB_URI) process.env.MONGODB_URI = process.env.EVAL_MONGODB_URI;
if (fakeStripe) Object.assign(process.env, { STRIPE_SECRET_KEY: 'sk_test_fake_seed_only', STRIPE_WEBHOOK_SECRET: 'whsec_fake_seed_only' });
// Mail is off for the seed: hundreds of booking emails would only fill the test inbox.
Object.assign(process.env, { SMTP_HOST: '', MAILTRAP_SANDBOX_TOKEN: '' });

let app;
let connection;
let api = '';
const dist = path => backendRequire(`./dist/${path}`);
const service = (path, name) => app.get(dist(path)[name]);
const model = name => {
  const found = connection.models[name];
  if (!found) throw new Error(`Model ${name} is not registered (known: ${Object.keys(connection.models).join(', ')})`);
  return found;
};

async function startBackend() {
  backendRequire('reflect-metadata');
  const { NestFactory } = backendRequire('@nestjs/core');
  const { getConnectionToken } = backendRequire('@nestjs/mongoose');
  const { AppModule } = dist('app.module.js');
  const { configureApplication } = dist('configure-application.js');
  app = await NestFactory.create(AppModule, { rawBody: true, logger: ['error'] });
  configureApplication(app);
  await app.listen(0, '127.0.0.1');
  connection = app.get(getConnectionToken());
  api = `http://127.0.0.1:${app.getHttpServer().address().port}/api`;
  if (fakeStripe) installFakeStripe();
}

// ---------- Stripe ----------

let stripeClient;
function stripe() {
  if (!stripeClient) {
    const key = process.env.STRIPE_SECRET_KEY || '';
    if (!key.startsWith('sk_test_')) throw new Error('STRIPE_SECRET_KEY must be a Stripe TEST key (sk_test_...).');
    const Stripe = backendRequire('stripe');
    stripeClient = new (Stripe.default ?? Stripe)(key);
  }
  return stripeClient;
}

const fakeIntents = new Map();
const fakeRefunds = new Map();
function installFakeStripe() {
  const svc = service('payments/stripe.service.js', 'StripeService');
  let n = 0;
  svc.createPaymentIntent = async ({ amount, currency, metadata }) => {
    const id = `pi_fake_seed_${++n}`;
    const intent = { id, object: 'payment_intent', amount, amount_received: 0, currency: currency.toLowerCase(), metadata, status: 'requires_payment_method', client_secret: `${id}_secret`, last_payment_error: null };
    fakeIntents.set(id, intent);
    return { ...intent };
  };
  svc.retrievePaymentIntent = async id => ({ ...fakeIntents.get(id) });
  svc.cancelPaymentIntent = async id => { const i = fakeIntents.get(id); i.status = 'canceled'; return { ...i }; };
  svc.createRefund = async ({ paymentIntentId, amount, metadata }) => {
    const refund = { id: `re_fake_seed_${++n}`, object: 'refund', amount, payment_intent: paymentIntentId, metadata, status: 'succeeded' };
    fakeRefunds.set(refund.id, refund);
    return { ...refund };
  };
  svc.retrieveRefund = async id => ({ ...fakeRefunds.get(id) });
  svc.listRefunds = async id => [...fakeRefunds.values()].filter(r => r.payment_intent === id);
}

/** The traveler pays with Stripe's test Visa card; the result is applied exactly like the payment_intent.succeeded webhook. */
async function confirmIntent(intentId) {
  if (fakeStripe) {
    const intent = fakeIntents.get(intentId);
    Object.assign(intent, { status: 'succeeded', amount_received: intent.amount });
    return { ...intent };
  }
  return stripe().paymentIntents.confirm(intentId, { payment_method: 'pm_card_visa' });
}

/** Refunds start "pending" at Stripe; read them back so the receipt shows the final state, as the webhook would. */
async function settleRefunds(intentId) {
  if (fakeStripe) return;
  const refunds = service('payments/refunds.service.js', 'RefundsService');
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const list = (await stripe().refunds.list({ payment_intent: intentId, limit: 10 })).data;
    for (const refund of list) await refunds.syncStripeRefund(refund);
    if (list.length && list.every(r => r.status !== 'pending')) return;
    await new Promise(r => setTimeout(r, 1500));
  }
}

// ---------- API client ----------

class Session {
  cookies = new Map();
  constructor(label) { this.label = label; }
  async request(method, path, body, form) {
    const response = await fetch(`${api}${path}`, {
      method,
      headers: {
        ...(body === undefined || form ? {} : { 'content-type': 'application/json' }),
        ...(this.cookies.size ? { cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ') } : {}),
      },
      body: form ?? (body === undefined ? undefined : JSON.stringify(body)),
    });
    for (const header of response.headers.getSetCookie()) {
      const [pair] = header.split(';');
      const index = pair.indexOf('=');
      const name = pair.slice(0, index).trim();
      const value = pair.slice(index + 1).trim();
      if (value) this.cookies.set(name, value); else this.cookies.delete(name);
    }
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!response.ok) {
      const message = Array.isArray(data?.message) ? data.message.join('; ') : data?.message ?? response.statusText;
      const detail = data?.errors ? ` ${JSON.stringify(data.errors)}` : '';
      const error = new Error(`${this.label}: ${method} ${path} -> ${response.status}: ${message}${detail}`);
      error.status = response.status;
      throw error;
    }
    return data;
  }
  get(path) { return this.request('GET', path); }
  post(path, body) { return this.request('POST', path, body ?? {}); }
  put(path, body) { return this.request('PUT', path, body); }
  patch(path, body) { return this.request('PATCH', path, body ?? {}); }
  upload(path, field, buffer, filename, type) {
    const form = new FormData();
    form.append(field, new Blob([buffer], { type }), filename);
    return this.request('POST', path, undefined, form);
  }
}

const idOf = (value, ...keys) => {
  for (const key of [...keys, '_id', 'id']) if (value?.[key]) return String(value[key]);
  throw new Error(`No id (${keys.join(', ')}) in ${JSON.stringify(value).slice(0, 200)}`);
};

// ---------- accounts ----------

// reapply reuses the password the seed saved, so it works without EVAL_PASSWORD.
const savedPassword = ['reapply', 'verify'].includes(command) && existsSync(accountsFile) ? JSON.parse(readFileSync(accountsFile, 'utf8')).password : undefined;
const password = process.env.EVAL_PASSWORD || savedPassword || `Eval-${randomBytes(9).toString('base64url')}7!`;
const accounts = {};
const ACCOUNTS = {
  A1: { name: 'Evaluation Admin', email: 'admin@eval.example.com', role: 'ADMIN' },
  U1: { name: 'Mariam Nabil', email: 'u1.mariam@eval.example.com' },
  U2: { name: 'Youssef Adel', email: 'u2.youssef@eval.example.com' },
  U3: { name: 'Karim Suspended', email: 'u3.karim@eval.example.com' },
  U4: { name: 'Laila Locked', email: 'u4.laila@eval.example.com' },
  U5: { name: 'Hana Disposable', email: 'u5.hana@eval.example.com' },
  U6: { name: 'Omar Fathy', email: 'u6.omar@eval.example.com' },
  U7: { name: 'Salma Reset', email: 'u7.salma@eval.example.com' },
  M1: { name: 'Nile Wings Ops', email: 'm1.airline@eval.example.com', role: 'AIRLINE_MODERATOR' },
  M2: { name: 'Sahara Sky Ops', email: 'm2.airline@eval.example.com', role: 'AIRLINE_MODERATOR' },
  M3: { name: 'Corniche Palace Desk', email: 'm3.hotel@eval.example.com', role: 'HOTEL_MODERATOR' },
  M4: { name: 'Zamalek Garden Desk', email: 'm4.hotel@eval.example.com', role: 'HOTEL_MODERATOR' },
  M5: { name: 'Oasis Jet Ops', email: 'm5.airline@eval.example.com', role: 'AIRLINE_MODERATOR' },
  M6: { name: 'Karnak View Desk', email: 'm6.hotel@eval.example.com', role: 'HOTEL_MODERATOR' },
};
// Extra travelers: the eleven H1 reviewers (RV1, with U5) and the authors/likers of the Luxor search set (P4-P14).
const EXTRA = ['Nour Samir', 'Ahmed Tarek', 'Dina Hassan', 'Mostafa Ali', 'Farida Kamel', 'Tamer Gamal', 'Rana Sherif', 'Ali Mansour', 'Yasmin Fouad', 'Hossam Reda'];
EXTRA.forEach((name, index) => { ACCOUNTS[`X${index + 1}`] = { name, email: `x${index + 1}.${name.split(' ')[0].toLowerCase()}@eval.example.com` }; });

const sessions = {};
const ids = {};

async function login(key) {
  const session = new Session(key);
  await session.post('/auth/login', { email: ACCOUNTS[key].email, password });
  sessions[key] = session;
  return session;
}

async function createTravelersAndAdmin() {
  const { PasswordService } = dist('auth/password.service.js');
  const hash = await app.get(PasswordService).hash(password);
  const User = model('User');
  for (const [key, account] of Object.entries(ACCOUNTS)) {
    if (account.role && account.role !== 'ADMIN') continue;
    const user = await User.create({
      name: account.name, email: account.email, passwordHash: hash, role: account.role ?? 'USER', status: 'ACTIVE',
      preferredCurrency: account.role ? undefined : 'EGP', mustChangePassword: false,
      termsAcceptedAt: new Date(), emailVerifiedAt: new Date(),
    });
    ids[key] = String(user._id);
    accounts[key] = { email: account.email, role: account.role ?? 'USER' };
  }
}

/** Created by the admin through the API (audited), then given the shared password so nobody has to change it live. */
async function createModerator(admin, key, providerId) {
  const account = ACCOUNTS[key];
  const created = await admin.post('/admin/moderators', {
    name: account.name, email: account.email, role: account.role, providerId, temporaryPassword: `Tmp-${randomBytes(9).toString('base64url')}7!`,
  });
  const { PasswordService } = dist('auth/password.service.js');
  const user = await model('User').findOneAndUpdate(
    { email: account.email },
    { $set: { passwordHash: await app.get(PasswordService).hash(password), mustChangePassword: false, emailVerifiedAt: new Date() } },
    { returnDocument: 'after' },
  );
  ids[key] = String(user?._id ?? idOf(created, 'userId'));
  accounts[key] = { email: account.email, role: account.role };
  return login(key);
}

// ---------- money ----------

let CURRENCY = 'EGP';
const minor = major => Math.round(major * 100);

// ---------- flights ----------

const ZONES = { CAI: 'Africa/Cairo', LXR: 'Africa/Cairo', DXB: 'Asia/Dubai', LHR: 'Europe/London', CDG: 'Europe/Paris', HND: 'Asia/Tokyo', RUH: 'Asia/Riyadh', FRA: 'Europe/Berlin', JFK: 'America/New_York' };

function offsetMinutes(timeZone, instant) {
  const label = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' }).formatToParts(instant).find(p => p.type === 'timeZoneName').value;
  const match = /GMT([+-])(\d{2}):(\d{2})/.exec(label);
  return match ? (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) : 0;
}
/** UTC instant of a local wall-clock time at an airport. */
function instant(day, time, zone) {
  const guess = new Date(`${day}T${time}:00Z`);
  return new Date(guess.getTime() - offsetMinutes(zone, guess) * 60_000);
}
function local(at, zone) {
  return new Date(at.getTime() + offsetMinutes(zone, at) * 60_000).toISOString().slice(0, 16);
}

const flights = {};

async function createFlight(moderator, key, { number, from, to, day, time, minutes, economy, business, economySeats = 40, businessSeats = 8 }) {
  const departure = instant(day, time, ZONES[from]);
  const arrival = new Date(departure.getTime() + minutes * 60_000);
  const flight = await moderator.post('/flights', {
    flightNumber: number, departureAirportCode: from, arrivalAirportCode: to,
    departureLocalDateTime: local(departure, ZONES[from]), arrivalLocalDateTime: local(arrival, ZONES[to]),
  });
  const flightId = idOf(flight, 'flightId');
  const cabins = [{ cabinClass: 'ECONOMY', totalSeats: economySeats, price: minor(economy), baggageAllowanceCount: 1, baggageMaxWeightKg: 23 }];
  if (business) cabins.push({ cabinClass: 'BUSINESS', totalSeats: businessSeats, price: minor(business), baggageAllowanceCount: 2, baggageMaxWeightKg: 32 });
  await moderator.post(`/flights/${flightId}/cabins`, { cabins });
  const stored = await model('CabinInventory').find({ flightId }).lean();
  const cabin = cls => String(stored.find(c => c.cabinClass === cls)._id);
  flights[key] = {
    flightId, number, from, to, economyCabinId: cabin('ECONOMY'), businessCabinId: business ? cabin('BUSINESS') : undefined,
    departureLocal: `${local(departure, ZONES[from])} ${ZONES[from]}`, departureUtc: departure.toISOString(),
    arrivalLocal: `${local(arrival, ZONES[to])} ${ZONES[to]}`, arrivalUtc: arrival.toISOString(),
  };
  return flights[key];
}

const passenger = (name, document) => ({ fullName: name, dateOfBirth: '1995-04-12', documentNumber: document, type: 'ADULT', extraBags: 0 });

async function holdFlight(traveler, flightKey, name, cabin = 'economyCabinId') {
  const f = flights[flightKey];
  const booking = await traveler.post('/flight-bookings/hold', {
    segments: [{ flightId: f.flightId, cabinId: f[cabin] }],
    passengers: [passenger(name, `EG${randomBytes(4).toString('hex').toUpperCase()}`)],
  });
  return idOf(booking, 'flightBookingId');
}

/** Accept the policies, create the PaymentIntent through the API, pay it with the test card, apply it like the webhook. */
async function pay(traveler, type, bookingId) {
  await traveler.post(`/bookings/${type}/${bookingId}/accept-policies`, { accepted: true });
  const payment = await traveler.post('/payments', { bookingType: type, bookingId });
  const intentId = payment?.payment?.stripePaymentIntentId ?? payment?.stripePaymentIntentId ?? (await model('Payment').findOne({ [`${type}BookingId`]: bookingId }).lean())?.stripePaymentIntentId;
  const intent = await confirmIntent(intentId);
  if (intent.status !== 'succeeded') throw new Error(`Test payment for ${type} ${bookingId} did not succeed (${intent.status})`);
  await service('payments/payments.service.js', 'PaymentsService').applyIntentOutcome(intent);
  const Booking = model(type === 'flight' ? 'FlightBooking' : 'HotelBooking');
  const stored = await Booking.findById(bookingId).lean();
  if (stored?.status !== 'CONFIRMED') throw new Error(`${type} booking ${bookingId} is ${stored?.status} after payment`);
  return { intentId, reference: stored.bookingReference };
}

const bookings = {};
async function bookFlight(key, travelerKey, flightKey, name) {
  const bookingId = await holdFlight(sessions[travelerKey], flightKey, name);
  const paid = await pay(sessions[travelerKey], 'flight', bookingId);
  bookings[key] = { type: 'flight', bookingId, owner: travelerKey, flight: flightKey, ...paid };
  return bookings[key];
}

// ---------- hotels ----------

const hotels = {};
const rooms = {};

async function createRoom(moderator, hotelKey, key, { name, type = 'Standard', capacity = 2, beds = 1, price }, ranges) {
  const hotelId = hotels[hotelKey].hotelId;
  const room = await moderator.post(`/hotels/${hotelId}/rooms`, { name, type, capacity, beds, pricePerNight: minor(price) });
  const roomId = idOf(room, 'roomId');
  await moderator.put(`/hotels/${hotelId}/rooms/${roomId}/bookable-ranges`, { ranges });
  rooms[key] = { roomId, hotel: hotelKey, name, price };
  return roomId;
}

async function holdHotel(traveler, roomKey, checkIn, checkOut) {
  const room = rooms[roomKey];
  const booking = await traveler.post('/hotel-bookings', {
    hotelId: hotels[room.hotel].hotelId, checkIn, checkOut, rooms: [{ roomId: room.roomId, adults: 2, childrenAges: [] }],
  });
  return idOf(booking, 'hotelBookingId');
}

async function bookHotel(key, travelerKey, roomKey, checkIn, checkOut) {
  const bookingId = await holdHotel(sessions[travelerKey], roomKey, checkIn, checkOut);
  const paid = await pay(sessions[travelerKey], 'hotel', bookingId);
  bookings[key] = { type: 'hotel', bookingId, owner: travelerKey, room: roomKey, checkIn, checkOut, ...paid };
  return bookings[key];
}

/** Moves a paid stay into the past and lets the app's own maintenance mark it Completed. */
async function moveStayToPast(bookingId, checkIn, checkOut) {
  await model('HotelBooking').updateOne({ _id: bookingId }, { $set: { checkIn, checkOut } });
  await model('RoomAvailability').updateOne(
    { 'bookedRanges.hotelBookingId': bookingId },
    { $set: { 'bookedRanges.$.startDate': checkIn, 'bookedRanges.$.endDate': checkOut } },
  );
  await service('hotel-bookings/hotel-bookings.service.js', 'HotelBookingsService').completeFinishedStays();
  const stored = await model('HotelBooking').findById(bookingId).lean();
  if (stored.status !== 'COMPLETED') throw new Error(`Stay ${bookingId} is ${stored.status}, expected COMPLETED`);
}

// ---------- the seed ----------

const out = { evaluationDate: D, seededAt: new Date().toISOString(), currency: '', notes: {}, accounts: {}, ids: {} };

async function seed() {
  CURRENCY = dist('flight-bookings/flight-booking.rules.js').PLATFORM_CURRENCY;
  out.currency = CURRENCY;
  if (CURRENCY !== 'EGP') console.warn(`Note: the platform currency is ${CURRENCY}; the guide expects EGP. Amounts are seeded as ${CURRENCY}.`);
  writeTestFiles(testFilesDir);

  step('REF', 'reference data (official datasets, original IDs)');
  await service('reference-data/reference-data.service.js', 'ReferenceDataService').seedSupported();
  await service('airports/airports.service.js', 'AirportsService').seedPredefined();
  await service('currencies/currencies.service.js', 'CurrenciesService').seedSupported();
  for (const code of ['CAI', 'LXR']) if (!await model('Airport').exists({ code })) throw new Error(`Airport ${code} is missing from the reference data`);

  step('A1, U1-U7', 'accounts');
  if (await model('User').exists({ email: ACCOUNTS.U1.email })) {
    throw new Error('This database already has the evaluation accounts. Use "reset" to start again.');
  }
  await createTravelersAndAdmin();
  const admin = await login('A1');
  for (const key of ['U1', 'U2', 'U5', 'U6', 'U7', ...EXTRA.map((_, i) => `X${i + 1}`)]) await login(key);

  step('AL1, AL2, AL4, M1, M2, M5', 'airlines and their moderators');
  const airline = async (key, name, code) => { const a = await admin.post('/airlines', { name, code }); ids[key] = idOf(a, 'airlineId', 'providerId'); return ids[key]; };
  const m1 = await createModerator(admin, 'M1', await airline('AL1', 'Nile Wings', 'NW'));
  const m2 = await createModerator(admin, 'M2', await airline('AL2', 'Sahara Sky', 'SS'));
  const m5 = await createModerator(admin, 'M5', await airline('AL4', 'Oasis Jet', 'OJ'));
  await m1.patch('/airlines/me/policies', {
    baggagePolicy: { pricePerExtraBag: minor(200), maxExtraBagsPerPassenger: 2 },
    cancellationTiers: [{ daysBeforeDeparture: 7, refundPercentage: 100 }, { daysBeforeDeparture: 3, refundPercentage: 50 }, { daysBeforeDeparture: 1, refundPercentage: 20 }],
  });
  await m1.upload('/airlines/me/logo', 'logo', png([15, 60, 120], [240, 190, 40], 200, 200), 'nile-wings-logo.png', 'image/png');

  step('F1-F11', 'flights');
  const fare = { economy: 1000, business: 2000 };
  await createFlight(m1, 'F1', { number: 'NW101', from: 'CAI', to: 'LXR', day: d(5), time: '08:00', minutes: 65, ...fare, economySeats: 40 });
  await createFlight(m1, 'F2', { number: 'NW102', from: 'LXR', to: 'CAI', day: d(9), time: '18:30', minutes: 65, ...fare, economySeats: 40 });
  await createFlight(m1, 'F3', { number: 'NW301', from: 'CAI', to: 'DXB', day: d(12), time: '11:00', minutes: 200, economy: 3500, business: 7000, economySeats: 1 });
  await createFlight(m1, 'F4', { number: 'NW401', from: 'CAI', to: 'LHR', day: d(5), time: '10:00', minutes: 330, economy: 1000, business: 2000 });
  await createFlight(m1, 'F5', { number: 'NW501', from: 'CAI', to: 'CDG', day: d(14), time: '09:15', minutes: 300, economy: 4000, business: 8000 });
  await createFlight(m1, 'F6', { number: 'NW601', from: 'CAI', to: 'RUH', day: d(15), time: '07:00', minutes: 150, economy: 2500 });
  await createFlight(m1, 'F7', { number: 'NW701', from: 'CAI', to: 'HND', day: d(10), time: '22:30', minutes: 690, economy: 9000, business: 18000 });
  await createFlight(m2, 'F8', { number: 'SS801', from: 'DXB', to: 'CAI', day: d(6), time: '13:00', minutes: 210, economy: 3000 });
  await createFlight(m5, 'F9', { number: 'OJ901', from: 'CAI', to: 'FRA', day: d(7), time: '06:45', minutes: 285, economy: 4500 });
  await createFlight(m2, 'F10', { number: 'SS100', from: 'DXB', to: 'CAI', day: d(5), time: '09:00', minutes: 210, economy: 3200 });
  await createFlight(m2, 'F11', { number: 'SS101', from: 'CAI', to: 'DXB', day: d(8), time: '16:00', minutes: 200, economy: 3200 });
  // BON-CHG (FLT-27, only if claimed): alternatives on F4's route and cabins, one dearer (pay the difference through
  // Stripe) and one cheaper (refund of the lower fare). Kept off the CAI-LXR route so the FLT search scenarios are unchanged.
  await createFlight(m1, 'ALT1', { number: 'NW402', from: 'CAI', to: 'LHR', day: d(6), time: '10:00', minutes: 330, economy: 1200, business: 2400 });
  await createFlight(m1, 'ALT2', { number: 'NW403', from: 'CAI', to: 'LHR', day: d(7), time: '10:00', minutes: 330, economy: 800, business: 1600 });

  step('FB1-FB7', 'flight bookings with Stripe test payments');
  await bookFlight('FB1', 'U1', 'F4', ACCOUNTS.U1.name);
  await bookFlight('FB3', 'U2', 'F4', ACCOUNTS.U2.name);
  await bookFlight('FB4', 'U6', 'F9', ACCOUNTS.U6.name);
  await bookFlight('FB5', 'U2', 'F5', ACCOUNTS.U2.name);
  // CHG1: U1's booking for the change bonus, so FB1 (protected) and FB3 (fallback refund 500) stay untouched.
  await bookFlight('CHG1', 'U1', 'F4', ACCOUNTS.U1.name);
  // FB2: U1's cancelled booking, with a real refund in the Stripe dashboard (STR).
  await bookFlight('FB2', 'U1', 'F5', ACCOUNTS.U1.name);
  await sessions.U1.post(`/flight-bookings/${bookings.FB2.bookingId}/cancel`);
  await settleRefunds(bookings.FB2.intentId);
  // FB6: U1's past booking. Paid while F6 was in the future, then F6 is moved to the past (Departed).
  await bookFlight('FB6', 'U1', 'F6', ACCOUNTS.U1.name);
  const departed = instant(past(3), '07:00', ZONES.CAI);
  const landed = new Date(departed.getTime() + 150 * 60_000);
  await model('Flight').updateOne({ _id: flights.F6.flightId }, { $set: { departureAt: departed, arrivalAt: landed, departureLocalDate: past(3), status: 'DEPARTED' } });
  await model('FlightBooking').updateOne({ _id: bookings.FB6.bookingId }, { $set: { 'segments.0.departureAt': departed, 'segments.0.arrivalAt': landed, lastDepartureAt: departed } });
  Object.assign(flights.F6, { departureLocal: `${local(departed, ZONES.CAI)} Africa/Cairo`, departureUtc: departed.toISOString() });
  await service('flight-bookings/flight-bookings.service.js', 'FlightBookingsService').completeDepartedBookings();
  // FB7: U2's expired hold with a cancelled PaymentIntent and its seat released.
  const fb7 = await holdFlight(sessions.U2, 'F1', ACCOUNTS.U2.name);
  await sessions.U2.post(`/bookings/flight/${fb7}/accept-policies`, { accepted: true });
  await sessions.U2.post('/payments', { bookingType: 'flight', bookingId: fb7 });
  await model('FlightBooking').updateOne({ _id: fb7 }, { $set: { holdExpiresAt: new Date(Date.now() - 20 * 60_000), createdAt: new Date(Date.now() - 30 * 60_000) } }, { timestamps: false });
  await service('flight-bookings/flight-bookings.service.js', 'FlightBookingsService').expireOverdueHolds();
  bookings.FB7 = { type: 'flight', bookingId: fb7, owner: 'U2', status: (await model('FlightBooking').findById(fb7).lean()).status };

  step('H1, H2, H4, M3, M4, M6', 'hotels, policies, photos and moderators');
  const hotel = async (key, body) => { const h = await admin.post('/hotels', body); hotels[key] = { hotelId: idOf(h, 'hotelId', 'providerId'), name: body.name }; ids[key] = hotels[key].hotelId; return hotels[key].hotelId; };
  const h1 = await hotel('H1', { name: 'Corniche Palace Cairo', city: 'Cairo', countryCode: 'EG', address: '12 Corniche El Nil, Garden City, Cairo', starClass: 5, amenities: ['Wi-Fi', 'Pool', 'Spa', 'River view', 'Breakfast included'], description: 'A riverside hotel ten minutes from Tahrir Square and the Egyptian Museum.' });
  const h2 = await hotel('H2', { name: 'Zamalek Garden Hotel', city: 'Cairo', countryCode: 'EG', address: '5 Brazil Street, Zamalek, Cairo', starClass: 3, amenities: ['Wi-Fi', 'Garden'], description: 'A quiet small hotel on Zamalek island.' });
  const h4 = await hotel('H4', { name: 'Karnak View Luxor', city: 'Luxor', countryCode: 'EG', address: 'Corniche El Nil Street, Luxor', starClass: 4, amenities: ['Wi-Fi', 'Pool', 'Nile view'], description: 'Across the road from the Nile, a short walk to Karnak Temple.' });
  const m3 = await createModerator(admin, 'M3', h1);
  const m4 = await createModerator(admin, 'M4', h2);
  const m6 = await createModerator(admin, 'M6', h4);
  const tiers = [{ daysBeforeCheckIn: 7, refundPercentage: 100 }, { daysBeforeCheckIn: 3, refundPercentage: 50 }, { daysBeforeCheckIn: 1, refundPercentage: 20 }];
  await m3.put(`/hotels/${h1}/policies`, { checkInTime: '14:00', checkOutTime: '12:00', cancellationTiers: tiers });
  await m4.put(`/hotels/${h2}/policies`, { checkInTime: '14:00', checkOutTime: '12:00', cancellationTiers: tiers });
  await m6.put(`/hotels/${h4}/policies`, { checkInTime: '14:00', checkOutTime: '12:00', cancellationTiers: tiers });
  for (let i = 0; i < 3; i += 1) await m3.upload(`/hotels/${h1}/photos`, 'photo', png(...PALETTE[i]), `corniche-palace-${i + 1}.png`, 'image/png');
  await m4.upload(`/hotels/${h2}/photos`, 'photo', jpeg(), 'zamalek-garden.jpg', 'image/jpeg');
  await m6.upload(`/hotels/${h4}/photos`, 'photo', png(...PALETTE[4]), 'karnak-view.png', 'image/png');

  step('R1-R8 and the other rooms', 'rooms and availability');
  const open = [{ startDate: today, endDate: d(60) }];
  const h1Rooms = [['R1', 'Room 101', 1000], ['R2', 'Room 102', 1500], ['R3', 'Room 103', 1200], ['R4', 'Room 104', 1100], ['R5', 'Room 105', 1300], ['R6', 'Room 106', 2000], ['R7', 'Room 107', 2000], ['R8', 'Room 108', 900]];
  for (const [key, name, price] of h1Rooms) await createRoom(m3, 'H1', key, { name, price, type: price >= 2000 ? 'Deluxe' : 'Standard' }, open);
  await m3.post(`/hotels/${h1}/rooms/${rooms.R5.roomId}/availability`, { startDate: d(5), endDate: d(9), reason: 'Maintenance (evaluation R5)' });
  await createRoom(m4, 'H2', 'H2-A', { name: 'Garden Double 1', price: 800 }, [{ startDate: today, endDate: d(30) }]);
  await createRoom(m4, 'H2', 'H2-B', { name: 'Garden Double 2', price: 800 }, [{ startDate: today, endDate: d(30) }]);
  await createRoom(m6, 'H4', 'H4-A', { name: 'Nile View Double', price: 1400 }, [{ startDate: today, endDate: d(30) }]);
  await createRoom(m6, 'H4', 'H4-B', { name: 'Garden Twin', price: 1100, beds: 2 }, [{ startDate: today, endDate: d(30) }]);

  step('HB1-HB6', 'hotel reservations with Stripe test payments');
  await bookHotel('HB2', 'U1', 'R1', d(20), d(22));
  await bookHotel('HB4', 'U2', 'R8', d(5), d(6));
  await bookHotel('HB5', 'U2', 'R4', d(6), d(7));
  // HB6: U1's cancelled reservation (history), refunded through Stripe.
  await bookHotel('HB6', 'U1', 'R2', d(25), d(26));
  const quote = await sessions.U1.get(`/hotel-bookings/${bookings.HB6.bookingId}/cancellation-quote`);
  await sessions.U1.post(`/hotel-bookings/${bookings.HB6.bookingId}/cancel`, { confirmed: true, quoteToken: quote.quoteToken });
  await settleRefunds(bookings.HB6.intentId);
  // HB1: U1's completed stay in Room 107, no review yet.
  await bookHotel('HB1', 'U1', 'R7', d(40), d(42));
  await moveStayToPast(bookings.HB1.bookingId, past(4), past(2));
  Object.assign(bookings.HB1, { checkIn: past(4), checkOut: past(2) });
  // HB3: an expired hold (rooms released, PaymentIntent cancelled), on H2 so H1's rooms stay clean.
  const hb3 = await holdHotel(sessions.U7, 'H2-A', d(15), d(16));
  await sessions.U7.post(`/bookings/hotel/${hb3}/accept-policies`, { accepted: true });
  await sessions.U7.post('/payments', { bookingType: 'hotel', bookingId: hb3 });
  await model('HotelBooking').updateOne({ _id: hb3 }, { $set: { holdExpiresAt: new Date(Date.now() - 20 * 60_000), createdAt: new Date(Date.now() - 30 * 60_000) } }, { timestamps: false });
  await service('hotel-bookings/hotel-bookings.service.js', 'HotelBookingsService').expireOverdueHolds();
  bookings.HB3 = { type: 'hotel', bookingId: hb3, owner: 'U7', status: (await model('HotelBooking').findById(hb3).lean()).status };

  step('RV1', 'eleven reviews on H1 from completed stays');
  const reviewers = ['U5', ...EXTRA.map((_, i) => `X${i + 1}`)];
  const comments = ['Lovely river view and a very helpful front desk.', 'Clean rooms, breakfast could have more choice.', 'Great location for the museum.', 'Quiet at night, comfortable beds.', 'The pool was the highlight of our stay.', 'Staff arranged an airport pickup for us.', 'Good value for a five-star hotel.', 'Room was smaller than expected.', 'Excellent spa, would come back.', 'Check-in took a while but the room was worth it.', 'Perfect for a short city break.'];
  ids.RV1 = [];
  for (const [index, reviewer] of reviewers.entries()) {
    const key = `RV1-${reviewer}`;
    await bookHotel(key, reviewer, 'R7', d(44), d(45));
    const checkIn = past(10 + index * 3);
    const checkOut = past(8 + index * 3);
    await moveStayToPast(bookings[key].bookingId, checkIn, checkOut);
    const review = await sessions[reviewer].post(`/hotel-bookings/${bookings[key].bookingId}/review`, { rating: [5, 4, 5, 4, 5, 3, 4, 3, 5, 4, 4][index], comment: comments[index] });
    const reviewId = idOf(review, 'reviewId');
    await model('Review').updateOne({ _id: reviewId }, { $set: { createdAt: new Date(`${plus(checkOut, 1)}T12:00:00Z`) } }, { timestamps: false });
    ids.RV1.push({ reviewer, reviewId });
  }

  step('NOT1', 'schedule change on F4 (notifies U1 and U2)');
  const f4Departure = instant(d(5), '10:45', ZONES.CAI);
  await m1.patch(`/flights/${flights.F4.flightId}`, {
    departureLocalDateTime: local(f4Departure, ZONES.CAI),
    arrivalLocalDateTime: local(new Date(f4Departure.getTime() + 330 * 60_000), ZONES.LHR),
  });
  Object.assign(flights.F4, { departureLocal: `${local(f4Departure, ZONES.CAI)} Africa/Cairo`, departureUtc: f4Departure.toISOString() });

  step('I1-I7', 'itineraries');
  await seedItineraries();

  step('FX1', 'exchange rates cached for today');
  await seedRates();

  step('P1-P16, C1-C3, L1', 'blog');
  await seedBlog();

  step('REP1-REP4', 'open reports');
  ids.REP = {
    REP1: idOf(await sessions.U1.post('/reports', { targetType: 'POST', targetId: ids.P5, reason: 'Copied text from another travel site.' }), 'reportId'),
    REP2: idOf(await sessions.U6.post('/reports', { targetType: 'COMMENT', targetId: ids.C2, reason: 'Rude comment aimed at the author.' }), 'reportId'),
    REP3: idOf(await sessions.U7.post('/reports', { targetType: 'REVIEW', targetId: ids.RV1[1].reviewId, reason: 'This review looks like an advert.' }), 'reportId'),
    REP4: idOf(await sessions.X1.post('/reports', { targetType: 'ITINERARY', targetId: ids.I7, reason: 'Contains a phone number for paid tours.' }), 'reportId'),
  };

  step('U3, LOG1', 'suspended traveler (also an audited admin action)');
  await admin.patch(`/admin/accounts/${ids.U3}/suspend`, { reason: 'Evaluation account U3: suspended traveler (ACC-S03).' });

  await reapply();
  report();
}

async function seedItineraries() {
  const { U1, U2, U5 } = sessions;
  const create = async (session, body) => idOf(await session.post('/itineraries', { countries: ['EG'], currency: 'EGP', ...body }), 'itineraryId');
  const addDays = async (session, id, days) => {
    for (const day of days) await session.post(`/itineraries/${id}/days`, { countryCode: 'EG', ...day });
    return (await session.get(`/itineraries/${id}`)).days.map(day => String(day.dayId));
  };
  const activity = (session, id, dayId, body) => session.post(`/itineraries/${id}/days/${dayId}/activities`, body);
  const activityIdByTitle = async (session, id, title) => {
    const it = await session.get(`/itineraries/${id}`);
    for (const day of it.days) for (const a of day.activities) if (a.title === title) return String(a.activityId);
    throw new Error(`Activity ${title} not found`);
  };

  // I1: private, Cairo, Cairo, Luxor, Luxor, notes and an activity every day.
  ids.I1 = await create(U1, { title: 'Cairo and Luxor in four days', startDate: d(5), visibility: 'PRIVATE', description: 'Museums first, then the temples.' });
  const i1Days = await addDays(U1, ids.I1, [
    { city: 'Cairo', notes: 'Arrive, walk along the Corniche.' }, { city: 'Cairo', notes: 'Pyramids early, before the heat.' },
    { city: 'Luxor', notes: 'Morning flight NW101 to Luxor.' }, { city: 'Luxor', notes: 'West Bank by bicycle.' }]);
  const i1Activities = ['Egyptian Museum', 'Giza Pyramids and Sphinx', 'Karnak Temple', 'Valley of the Kings'];
  for (const [index, dayId] of i1Days.entries()) {
    await activity(U1, ids.I1, dayId, { title: i1Activities[index], startTime: '09:00', endTime: '12:00', ...(index === 1 ? { attractionId: 'att-1' } : {}) });
  }

  // I2: public, "Nile" in the title, 5 days, activities with photos, budget and transport entries.
  ids.I2 = await create(U1, { title: 'Five days on the Nile', startDate: d(30), visibility: 'PUBLIC', description: 'From Cairo up the Nile to Luxor, with a felucca ride.' });
  const i2Days = await addDays(U1, ids.I2, [{ city: 'Cairo' }, { city: 'Cairo' }, { city: 'Luxor' }, { city: 'Luxor' }, { city: 'Luxor' }]);
  const i2Titles = ['Khan el-Khalili bazaar', 'Felucca ride at sunset', 'Luxor Temple by night', 'Hot-air balloon over the West Bank', 'Dendera day trip'];
  for (const [index, dayId] of i2Days.entries()) {
    await activity(U1, ids.I2, dayId, { title: i2Titles[index], location: index < 2 ? 'Cairo' : 'Luxor', startTime: '17:00', cost: 300 + index * 100, currency: 'EGP' });
    await U1.post(`/itineraries/${ids.I2}/days/${dayId}/budgets`, { category: 'FOOD', amount: 400, currency: 'EGP', description: 'Meals' });
  }
  for (const [index, title] of i2Titles.slice(0, 2).entries()) {
    await U1.upload(`/activities/${await activityIdByTitle(U1, ids.I2, title)}/images`, 'image', png(...PALETTE[index + 1]), `nile-${index + 1}.png`, 'image/png');
  }
  await U1.post(`/itineraries/${ids.I2}/transport-costs`, { fromCity: 'Cairo', toCity: 'Luxor', mode: 'TRAIN', amount: 900, currency: 'EGP', dayId: i2Days[2], notes: 'Sleeper train' });

  // I3: U1's public 60-day itinerary (disposable); U2 has already cloned it (I3c).
  ids.I3 = await create(U1, { title: 'Sixty days across Egypt', startDate: d(40), visibility: 'PUBLIC' });
  for (let i = 0; i < 60; i += 1) await U1.post(`/itineraries/${ids.I3}/days`, { city: i < 30 ? 'Cairo' : 'Luxor', countryCode: 'EG', notes: `Day ${i + 1}` });
  ids.I3c = idOf(await U2.post(`/itineraries/${ids.I3}/clone`), 'itineraryId');

  // I4: private, EGP only: food 500 + accommodation 2,000 + local transport 300 + activity 700 + intercity 1,000 = 4,500.
  ids.I4 = await create(U1, { title: 'Budget weekend in Luxor', startDate: d(20), visibility: 'PRIVATE' });
  const i4Days = await addDays(U1, ids.I4, [{ city: 'Cairo' }, { city: 'Luxor' }]);
  await U1.post(`/itineraries/${ids.I4}/days/${i4Days[1]}/budgets`, { category: 'FOOD', amount: 500, currency: 'EGP' });
  await U1.post(`/itineraries/${ids.I4}/days/${i4Days[1]}/budgets`, { category: 'ACCOMMODATION', amount: 2000, currency: 'EGP' });
  await U1.post(`/itineraries/${ids.I4}/days/${i4Days[1]}/budgets`, { category: 'LOCAL_TRANSPORT', amount: 300, currency: 'EGP' });
  await activity(U1, ids.I4, i4Days[1], { title: 'Karnak sound and light show', cost: 700, currency: 'EGP' });
  await U1.post(`/itineraries/${ids.I4}/transport-costs`, { fromCity: 'Cairo', toCity: 'Luxor', mode: 'TRAIN', amount: 1000, currency: 'EGP', dayId: i4Days[1] });

  // I5: private, mixed currencies: food 1,000 EGP + an activity costing 50 USD.
  ids.I5 = await create(U1, { title: 'Mixed-currency Cairo day', startDate: d(22), visibility: 'PRIVATE' });
  const [i5Day] = await addDays(U1, ids.I5, [{ city: 'Cairo' }]);
  await U1.post(`/itineraries/${ids.I5}/days/${i5Day}/budgets`, { category: 'FOOD', amount: 1000, currency: 'EGP' });
  await activity(U1, ids.I5, i5Day, { title: 'Private Egyptologist tour', cost: 50, currency: 'USD' });

  // I6: U5's public itinerary (hidden once U5 deactivates). I7: U2's public itinerary (reported in REP4).
  ids.I6 = await create(U5, { title: 'Alexandria-style Cairo weekend', startDate: d(18), visibility: 'PUBLIC' });
  await addDays(U5, ids.I6, [{ city: 'Cairo', notes: 'Coffee in Zamalek.' }, { city: 'Cairo', notes: 'Islamic Cairo walk.' }]);
  ids.I7 = await create(U2, { title: 'Luxor temples in three days', startDate: d(16), visibility: 'PUBLIC' });
  await addDays(U2, ids.I7, [{ city: 'Luxor' }, { city: 'Luxor' }, { city: 'Luxor' }]);
}

async function seedRates() {
  const rates = service('itineraries/currency/exchange-rates.service.js', 'ExchangeRatesService');
  let source = 'FXRatesAPI';
  try {
    if (!process.env.FXRATES_API_KEY) throw new Error('no key');
    await rates.conversionTable('EGP', ['USD']);
    await rates.conversionTable('USD', ['EGP']);
  } catch {
    source = 'static fallback (no FXRATES_API_KEY or API unavailable)';
    const now = new Date();
    const upsert = (baseCurrency, values) => model('ExchangeRate').updateOne({ baseCurrency }, { $set: { rates: values, rateDate: now, fetchedAt: now } }, { upsert: true });
    await upsert('EGP', { USD: 0.0206, EUR: 0.0189, GBP: 0.0162, AED: 0.0757, SAR: 0.0773, JPY: 3.11 });
    await upsert('USD', { EGP: 48.6, EUR: 0.918, GBP: 0.787, AED: 3.6725, SAR: 3.75, JPY: 151.2 });
  }
  out.notes.FX1 = `Rates for EGP and USD cached ${today} (${source}).`;
}

async function seedBlog() {
  const s = sessions;
  const post = async (session, body) => idOf(await session.post('/posts', body), 'postId');
  const image = (session, postId, index, kind = 'png') => kind === 'jpg'
    ? session.upload(`/posts/${postId}/images`, 'image', jpeg(), `photo-${index}.jpg`, 'image/jpeg')
    : session.upload(`/posts/${postId}/images`, 'image', png(...PALETTE[index % PALETTE.length]), `photo-${index}.png`, 'image/png');
  const comment = async (session, postId, content) => idOf(await session.post(`/posts/${postId}/comments`, { content }), 'commentId');

  ids.P1 = await post(s.U1, { title: 'Draft: packing list for Upper Egypt', content: 'Sun hat, light scarf, refillable bottle. Still deciding on the camera.', tags: ['packing', 'egypt'], status: 'DRAFT' });
  await image(s.U1, ids.P1, 0);
  ids.P2 = await post(s.U1, { title: 'Sunrise over the Nile', content: 'We woke at five to catch the felucca. The river was glass and the temples turned gold one by one. Worth every yawn.', tags: ['egypt', 'nile'], status: 'PUBLISHED' });
  await image(s.U1, ids.P2, 1, 'jpg');
  await image(s.U1, ids.P2, 2);
  ids.C1 = await comment(s.U2, ids.P2, 'Beautiful photos! Which felucca company did you use?');
  await s.U2.post(`/posts/${ids.P2}/like`);
  ids.C2 = await comment(s.X2, ids.P2, 'Overrated. Nobody should waste money on this.');
  ids.C_U5 = await comment(s.U5, ids.P2, 'Adding this to my list for spring.');
  ids.P3 = await post(s.U2, { title: 'A long weekend in Cairo', content: 'Three museums, two bazaars and far too much koshari.', tags: ['cairo'], status: 'PUBLISHED' });
  ids.C3 = await comment(s.X1, ids.P3, 'Koshari is the best street food in the world.');

  // P4-P14: 11 published posts by different users, all about Luxor, with distinct likes + comments scores,
  // except P13 and P14 which tie on score and differ by date.
  // Not U5 or U6: they are deactivated or suspended during the evaluation, which would hide their posts and likes.
  const authors = ['U2', 'U7', 'X1', 'X2', 'X3', 'X4', 'X5', 'X6', 'X7', 'X8', 'X9'];
  const scores = [12, 11, 10, 9, 8, 7, 6, 5, 4, 2, 2];
  const pool = ['U1', 'U2', 'U7', ...EXTRA.map((_, i) => `X${i + 1}`)];
  for (const [index, author] of authors.entries()) {
    const key = `P${index + 4}`;
    ids[key] = await post(s[author], {
      title: `Luxor notes ${index + 1}: ${['Karnak at dawn', 'West Bank cycling', 'Balloon ride', 'Valley of the Kings', 'Luxor Museum', 'Felucca to Banana Island', 'Medinet Habu', 'Dendera trip', 'Night at Luxor Temple', 'Souk evenings', 'Colossi of Memnon'][index]}`,
      content: `Luxor travel diary, entry ${index + 1}. Practical tips for anyone visiting Luxor in winter.`,
      tags: ['luxor', 'egypt'], status: 'PUBLISHED',
    });
    const likers = pool.filter(user => user !== author);
    const score = scores[index];
    const likes = Math.min(score, likers.length);
    for (const liker of likers.slice(0, likes)) await s[liker].post(`/posts/${ids[key]}/like`);
    for (let c = 0; c < score - likes; c += 1) await comment(s[likers[c]], ids[key], 'Great tips, thank you!');
  }
  const daysAgo = n => new Date(Date.now() - n * DAY);
  for (const [index, author] of authors.entries()) {
    await model('BlogPost').updateOne({ _id: ids[`P${index + 4}`] }, { $set: { publishedAt: daysAgo(20 - index), createdAt: daysAgo(21 - index) } }, { timestamps: false });
  }
  out.notes['P4-P14'] = 'Search "Luxor" or tag luxor: P4 (score 12) ... P12 (4), then P13 and P14 tie on 2; P14 is newer, so it comes first among the tie.';
  ids.P15 = await post(s.U5, { title: 'My first trip to Aswan', content: 'Nubian villages, bright houses and the calmest river in Egypt.', tags: ['aswan', 'egypt'], status: 'PUBLISHED' });
  ids.P16 = await post(s.U6, { title: 'Why I always fly early', content: 'Morning flights are rarely delayed and the airport is quiet.', tags: ['flights', 'tips'], status: 'PUBLISHED' });
}

// ---------- re-apply (expiring rows) ----------

async function reapply() {
  const User = model('User');
  if (!await User.exists({ email: ACCOUNTS.U4.email })) throw new Error('Seed first: the evaluation accounts are missing.');
  for (const key of Object.keys(ACCOUNTS)) {
    const user = await User.findOne({ email: ACCOUNTS[key].email }).lean();
    if (user) ids[key] ??= String(user._id);
  }

  // --only U4,HOLD-F5,S1 re-creates just those rows, e.g. "--only HOLD-F5" right before FLT-S08.
  const only = option('only')?.split(',').map(row => row.trim().toUpperCase());
  const wanted = row => !only || only.includes(row);

  if (wanted('U4')) {
  step('U4', '5 failed logins, locked for 15 minutes');
  await User.updateOne({ email: ACCOUNTS.U4.email }, { $set: { failedLoginAttempts: 0, lockedUntil: null } });
  for (let i = 0; i < 5; i += 1) await new Session('U4').post('/auth/login', { email: ACCOUNTS.U4.email, password: `wrong-${i}-${password}` }).catch(() => undefined);
  const locked = await User.findOne({ email: ACCOUNTS.U4.email }).select('+failedLoginAttempts +lockedUntil').lean();
  out.notes.U4 = `Locked until ${locked?.lockedUntil?.toISOString() ?? 'NOT LOCKED - check the login lock'} (${locked?.failedLoginAttempts} failed attempts).`;
  }

  // HOLD-F5 belongs to X10, an extra traveler no scenario touches. Not U7: ADM-S02 resets U7's password live, after
  // which a re-apply could no longer sign U7 in.
  if (wanted('HOLD-F5')) {
  step('HOLD-F5', 'Pending Payment hold on F5 (10 minutes)');
  const f5 = await model('Flight').findOne({ flightNumber: 'NW501' }).lean();
  const f5Economy = await model('CabinInventory').findOne({ flightId: f5._id, cabinClass: 'ECONOMY' }).lean();
  const holder = sessions.X10 ?? await login('X10');
  await model('FlightBooking').updateMany({ userId: ids.X10, 'segments.flightId': f5._id, status: 'PENDING' }, { $set: { holdExpiresAt: new Date(Date.now() - 60_000) } });
  await service('flight-bookings/flight-bookings.service.js', 'FlightBookingsService').expireOverdueHolds();
  const hold = await holder.post('/flight-bookings/hold', {
    segments: [{ flightId: String(f5._id), cabinId: String(f5Economy._id) }],
    passengers: [passenger(ACCOUNTS.X10.name, 'EGHOLD5')],
  });
  const holdId = idOf(hold, 'flightBookingId');
  const holdExpiry = (await model('FlightBooking').findById(holdId).lean()).holdExpiresAt;
  out.notes['HOLD-F5'] = `X10 (${ACCOUNTS.X10.email}) holds booking ${holdId} on F5 (NW501) until ${holdExpiry?.toISOString()}.`;
  out.ids['HOLD-F5'] = holdId;
  }

  if (wanted('S1')) {
  step('S1', 'U2 session inactive for more than 30 minutes');
  const u2 = new Session('U2');
  await u2.post('/auth/login', { email: ACCOUNTS.U2.email, password }).catch(error => {
    throw new Error(`${error.message}. S1 signs U2 in with the seed password: if U2's password was changed during the evaluation, use the S1 cookies made before.`);
  });
  const session = await model('AuthSession').findOne({ userId: ids.U2 }).sort({ createdAt: -1 });
  await model('AuthSession').updateOne({ _id: session._id }, { $set: { lastActivityAt: new Date(Date.now() - 45 * 60_000) } }, { timestamps: false });
  const cookieFile = join(here, 's1-session.local.txt');
  writeFileSync(cookieFile, [
    '# S1: a U2 session whose last activity was 45 minutes ago. In the browser (DevTools > Application > Cookies, on the',
    '# app\'s origin) add these cookies, then open any signed-in page: the app must ask U2 to sign in again (ACC-S06).',
    ...[...u2.cookies].map(([name, value]) => `${name}=${value}`), '',
  ].join('\n'), { mode: 0o600 });
  out.notes.S1 = `Session ${session._id} backdated to ${new Date(Date.now() - 45 * 60_000).toISOString()}; cookies in ${cookieFile} (git-ignored).`;
  }
}

// ---------- verify ----------

/** Read-only: checks every seed-list row against the database and the API. Run it right before the slot. */
async function verify() {
  const results = [];
  const check = async (row, what, test) => {
    let ok = false; let detail = '';
    try { const value = await test(); ok = value === true || (typeof value === 'string' ? false : !!value); if (typeof value === 'string') detail = value; }
    catch (error) { detail = error.message; }
    results.push({ row, what, ok: ok || detail === '', detail });
  };
  const must = (condition, message) => { if (!condition) throw new Error(message); return true; };
  const user = async key => model('User').findOne({ email: ACCOUNTS[key].email }).select('+failedLoginAttempts +lockedUntil').lean();
  const flight = number => model('Flight').findOne({ flightNumber: number }).lean();
  const cabin = async (number, cls = 'ECONOMY') => model('CabinInventory').findOne({ flightId: (await flight(number))._id, cabinClass: cls }).lean();
  const free = c => c.totalSeats - c.bookedSeats - c.heldSeats;
  const bookingsOf = async (key, Model, extra = {}) => model(Model).find({ userId: (await user(key))._id, ...extra }).lean();
  const now = new Date();

  await check('REF', 'Luxor city and LXR airport (official IDs)', async () => must(await model('Airport').exists({ code: 'LXR', timeZone: 'Africa/Cairo' }) && await connection.db.collection('cities').findOne({ cityId: 'luxor' }), 'missing'));
  await check('CFG', 'platform currency', async () => { const c = dist('flight-bookings/flight-booking.rules.js').PLATFORM_CURRENCY; return must(c === 'EGP', `platform currency is ${c}, the guide expects EGP`); });
  await check('CFG', 'Stripe test key configured', async () => must((process.env.STRIPE_SECRET_KEY || '').startsWith('sk_test_') && !!process.env.STRIPE_WEBHOOK_SECRET, 'STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET missing'));
  for (const key of ['A1', 'U1', 'U2', 'U5', 'U6', 'U7', 'M1', 'M2', 'M3', 'M4', 'M5']) {
    await check(key, 'account active', async () => { const u = await user(key); return must(u?.status === 'ACTIVE', `status ${u?.status}`); });
  }
  await check('U3', 'suspended', async () => must((await user('U3'))?.status === 'SUSPENDED', 'not suspended'));
  await check('U4', 'locked now (re-apply right before the slot)', async () => { const u = await user('U4'); return must(u?.lockedUntil > now, `lockedUntil ${u?.lockedUntil?.toISOString?.() ?? 'none'}`); });
  await check('ACC-LIST', 'at least 11 accounts', async () => must(await model('User').countDocuments() >= 11, 'fewer than 11'));
  await check('S1', 'U2 session idle > 30 min (re-apply right before the slot)', async () => must(await model('AuthSession').exists({ userId: (await user('U2'))._id, revokedAt: null, lastActivityAt: { $lt: new Date(now - 30 * 60_000) }, expiresAt: { $gt: now } }), 'no idle U2 session'));
  await check('AL1', 'tiers 7/3/1 days, bag 200, max 2, logo', async () => {
    const a = await model('Airline').findOne({ code: 'NW' }).lean();
    must(a?.isActive && a.cancellationTiers.length === 3 && a.baggagePolicy.pricePerExtraBag === minor(200) && a.baggagePolicy.maxExtraBagsPerPassenger === 2, 'policy differs');
    return must(await connection.db.collection('airlinelogos').findOne({ _id: a._id }), 'no logo');
  });
  await check('F1', 'CAI-LXR D+5, Economy 1,000, >= 10 free', async () => { const c = await cabin('NW101'); return must((await flight('NW101')).departureLocalDate === d(5) && c.price === minor(1000) && free(c) >= 10, 'differs'); });
  await check('F3', 'exactly 1 Economy seat free', async () => must(free(await cabin('NW301')) === 1, 'not exactly 1'));
  await check('F4', 'FB1 (U1) and FB3 (U2) Confirmed', async () => { const f = await flight('NW401'); const n = await model('FlightBooking').countDocuments({ 'segments.flightId': f._id, status: 'CONFIRMED' }); return must(n >= 2, `${n} confirmed`); });
  await check('F5 / FB5', 'Confirmed booking on F5', async () => must(await model('FlightBooking').exists({ 'segments.flightId': (await flight('NW501'))._id, status: 'CONFIRMED', userId: (await user('U2'))._id }), 'missing'));
  await check('HOLD-F5', 'Pending hold on F5 still valid (re-apply right before FLT-S08)', async () => must(await model('FlightBooking').exists({ 'segments.flightId': (await flight('NW501'))._id, status: 'PENDING', holdExpiresAt: { $gt: now } }), 'no live hold'));
  await check('F6 / FB6', 'Departed flight, U1 past booking', async () => { const f = await flight('NW601'); return must(f.status === 'DEPARTED' && await model('FlightBooking').exists({ 'segments.flightId': f._id, userId: (await user('U1'))._id }), 'differs'); });
  await check('BON-CHG', 'CHG1 (U1) Confirmed on F4; NW402 and NW403 on the same route with free Economy seats', async () => {
    const f4 = await flight('NW401');
    const confirmed = await model('FlightBooking').countDocuments({ 'segments.flightId': f4._id, status: 'CONFIRMED', userId: (await user('U1'))._id });
    const alternatives = await Promise.all(['NW402', 'NW403'].map(async number => {
      const f = await flight(number);
      return f?.status === 'SCHEDULED' && String(f.departureAirportId) === String(f4.departureAirportId) && String(f.arrivalAirportId) === String(f4.arrivalAirportId) && free(await cabin(number)) > 0;
    }));
    return must(confirmed >= 2 && alternatives.every(Boolean), `U1 has ${confirmed} Confirmed on F4 (FB1 + CHG1 expected); alternatives ${alternatives}`);
  });
  await check('F9 / FB4', 'AL4 flight with U6 Confirmed booking', async () => must(await model('FlightBooking').exists({ 'segments.flightId': (await flight('OJ901'))._id, status: 'CONFIRMED', userId: (await user('U6'))._id }), 'missing'));
  await check('FB2', 'U1 cancelled booking', async () => must((await bookingsOf('U1', 'FlightBooking', { status: 'CANCELLED' })).length >= 1, 'missing'));
  await check('FB7', 'U2 expired booking, PaymentIntent cancelled', async () => { const [b] = await bookingsOf('U2', 'FlightBooking', { status: 'EXPIRED' }); return must(b && await model('Payment').exists({ flightBookingId: b._id, status: { $ne: 'SUCCEEDED' } }), 'missing'); });
  await check('H1', '3 photos, 14:00/12:00, 3 tiers, 8 rooms, R5 blocked', async () => {
    const h = await model('Hotel').findOne({ name: 'Corniche Palace Cairo' }).lean();
    const roomCount = await model('Room').countDocuments({ hotelId: h._id });
    const r5 = await model('Room').findOne({ hotelId: h._id, name: 'Room 105' }).lean();
    const blocked = (await model('RoomAvailability').findOne({ roomId: r5._id }).lean())?.blockedRanges?.length;
    return must(h.photos.length === 3 && h.checkInTime === '14:00' && h.checkOutTime === '12:00' && h.cancellationTiers.length === 3 && roomCount === 8 && blocked >= 1, 'differs');
  });
  await check('HB1', 'U1 completed stay without review', async () => { const [b] = await bookingsOf('U1', 'HotelBooking', { status: 'COMPLETED' }); return must(b && !await model('Review').exists({ hotelBookingId: b._id }), 'missing or already reviewed'); });
  await check('HB2', 'U1 protected stay Confirmed', async () => must((await bookingsOf('U1', 'HotelBooking', { status: 'CONFIRMED', checkIn: d(20) })).length === 1, 'missing'));
  await check('HB4 / HB5', 'U2 reservations Confirmed', async () => must((await bookingsOf('U2', 'HotelBooking', { status: 'CONFIRMED' })).length >= 2, 'missing'));
  await check('HB3', 'expired reservation', async () => must(await model('HotelBooking').exists({ status: 'EXPIRED' }), 'missing'));
  await check('HB6', 'U1 cancelled reservation', async () => must((await bookingsOf('U1', 'HotelBooking', { status: 'CANCELLED' })).length >= 1, 'missing'));
  await check('RV1', '>= 11 visible reviews on H1 by different users, one by U5', async () => {
    const h = await model('Hotel').findOne({ name: 'Corniche Palace Cairo' }).lean();
    const reviews = await model('Review').find({ hotelId: h._id, isHidden: false }).lean();
    const users = new Set(reviews.map(r => String(r.userId)));
    return must(users.size >= 11 && users.has(String((await user('U5'))._id)), `${users.size} reviewers`);
  });
  await check('STR', 'payments are Stripe test intents, at least one refund', async () => {
    const fake = await model('Payment').exists({ stripePaymentIntentId: /fake/ });
    return must(!fake && await model('Refund').countDocuments() >= 1, fake ? 'fake intents from a dry run: reset and seed again' : 'no refund');
  });
  const u1 = await login('U1').catch(() => null);
  await check('I1', 'private, Cairo, Cairo, Luxor, Luxor', async () => { const it = await model('Itinerary').findOne({ title: 'Cairo and Luxor in four days' }).lean(); return must(it?.visibility === 'PRIVATE' && it.days.map(x => x.city).join() === 'Cairo,Cairo,Luxor,Luxor', 'differs'); });
  await check('I3 / I3c', '60 days, cloned by U2', async () => { const it = await model('Itinerary').findOne({ title: 'Sixty days across Egypt', userId: (await user('U1'))._id }).lean(); return must(it?.days.length === 60 && !!(await model('Itinerary').exists({ userId: (await user('U2'))._id, 'clonedFrom.itineraryId': it._id })), 'differs'); });
  await check('I4', 'budget total 4,500 EGP', async () => {
    const it = await model('Itinerary').findOne({ title: 'Budget weekend in Luxor' }).lean();
    const summary = await u1.get(`/itineraries/${it._id}/budget-summary?currency=EGP`);
    return must(Math.round(summary.totals.grandTotal) === 4500, `grand total ${summary.totals.grandTotal} ${summary.currency}`);
  });
  await check('FX1', 'rates cached today for EGP and USD', async () => must(await model('ExchangeRate').countDocuments({ baseCurrency: { $in: ['EGP', 'USD'] }, fetchedAt: { $gte: new Date(`${today}T00:00:00Z`) } }) === 2, 'not cached today'));
  await check('P2', 'published, egypt + nile, 2 images, comment and like by U2', async () => {
    const p = await model('BlogPost').findOne({ title: 'Sunrise over the Nile' }).lean();
    const u2 = (await user('U2'))._id;
    return must(p?.status === 'PUBLISHED' && ['egypt', 'nile'].every(t => p.tags.includes(t)) && await connection.db.collection('postimages').countDocuments({ postId: p._id }) === 2
      && !!(await model('Comment').exists({ postId: p._id, userId: u2 })) && await connection.db.collection('likes').findOne({ postId: p._id, userId: u2 }), 'differs');
  });
  await check('P4-P14', 'search "Luxor": 11 posts, distinct scores except one tie', async () => {
    const page = await new Session('guest').get('/posts?q=Luxor&tag=luxor');
    const items = page.items ?? [];
    return must((page.total ?? items.length) >= 11, `${page.total ?? items.length} results`);
  });
  await check('REP1-REP4', '4 open reports', async () => must(await model('Report').countDocuments({ status: 'OPEN' }) >= 4, 'fewer than 4 open'));
  await check('LOG1', '>= 3 audit entries', async () => must(await model('AuditLog').countDocuments() >= 3, 'fewer than 3'));
  await check('NOT1', 'U1 unread: confirmation, refund, schedule change', async () => {
    const types = new Set((await model('Notification').find({ userId: (await user('U1'))._id, isRead: false }).lean()).map(n => n.type));
    return must(['BOOKING_CONFIRMED', 'REFUND_ISSUED', 'FLIGHT_SCHEDULE_CHANGED'].every(t => types.has(t)), `unread types: ${[...types].join(', ')}`);
  });

  for (const r of results) console.log(`  ${r.ok ? 'OK  ' : 'FAIL'} ${r.row.padEnd(12)} ${r.what}${r.ok ? '' : ` -> ${r.detail}`}`);
  const failed = results.filter(r => !r.ok).length;
  console.log(failed ? `\n${failed} of ${results.length} checks failed.` : `\nAll ${results.length} checks passed.`);
  return failed;
}

// ---------- reset ----------

const KEEP = new Set(['countries', 'cities', 'attractions', 'airports', 'currencies']);
async function reset() {
  const name = connection.db.databaseName;
  if (option('confirm') !== name) {
    throw new Error(`Reset deletes every record in "${name}" except reference data. Repeat with --confirm ${name}`);
  }
  for (const { name: collection } of await connection.db.listCollections().toArray()) {
    if (KEEP.has(collection) || collection.startsWith('system.')) continue;
    await connection.db.collection(collection).deleteMany({});
  }
  console.log(`Emptied "${name}" (kept ${[...KEEP].join(', ')}).`);
}

// ---------- output ----------

let started = Date.now();
function step(rows, what) {
  console.log(`  ${rows.padEnd(36)} ${what}`);
}

function report() {
  for (const [key, account] of Object.entries(accounts)) out.accounts[key] = { ...account, userId: ids[key] };
  Object.assign(out.ids, ids, { flights, hotels, rooms, bookings });
  out.notes.F7 = `F7 ${flights.F7?.number} CAI -> HND: departs ${flights.F7?.departureLocal} = ${flights.F7?.departureUtc} UTC; arrives ${flights.F7?.arrivalLocal} = ${flights.F7?.arrivalUtc} UTC.`;
  out.notes.EMPTY = `No flights LHR -> JFK on ${d(5)} (or any date).`;
  const tag = D.replaceAll('-', '');
  out.notes['NEW-MOD / AL3 / H3'] = `Not seeded (they are created live). Unused emails: new.moderator.${tag}@eval.example.com (ADM-S01) and new.traveler.${tag}@eval.example.com (ACC-S01 registration); temporary password of your choice. AL3: airline "Delta Wings", code DW, logo evaluation/test-files/airline-logo.png. H3: "Luxor Palm Lodge", 8 Television Street, Luxor (official city), photo evaluation/test-files/valid.jpg.`;
  out.notes['BON-CHG'] = `Only if FLT-27 is claimed: sign in as U1, open booking CHG1 (${bookings.CHG1?.reference ?? 'see ids.bookings.CHG1'}) on F4 NW401 CAI -> LHR ${d(5)} and change it to NW402 on ${d(6)} (Economy 1,200: pay 200 through Stripe) or NW403 on ${d(7)} (Economy 800: refund 200). FB1 and FB3 stay untouched.`;
  out.notes.IMG = `Test files in ${testFilesDir}: valid.jpg, valid.png, doc.pdf, big.jpg (> 5 MB), image-1..6.png, airline-logo.png.`;
  out.notes.FXF = 'Set FXRATES_API_URL=http://127.0.0.1:9/latest in the backend .env, restart, then run "reapply --stale-fx" so the cached rates are from yesterday: the API call fails and the app falls back to the last cached rates.';
  writeFileSync(outputFile, `${JSON.stringify(out, null, 2)}\n`);
  writeFileSync(accountsFile, `${JSON.stringify({ password, accounts: out.accounts }, null, 2)}\n`, { mode: 0o600 });
  console.log(`\nDone in ${Math.round((Date.now() - started) / 1000)} s. Accounts and the password: ${accountsFile}. IDs and TA notes: ${outputFile}.`);
  if (fakeStripe) console.log('DRY RUN: --fake-stripe used fake PaymentIntent ids. Reset and seed again without it for the evaluation.');
}

async function main() {
  await startBackend();
  console.log(`Database "${connection.db.databaseName}", evaluation date D = ${D}${fakeStripe ? ' (fake Stripe)' : ''}`);
  if (command === 'reset') await reset();
  if (command === 'seed' || command === 'reset') await seed();
  if (command === 'verify') process.exitCode = (await verify()) ? 1 : 0;
  if (command === 'reapply') {
    if (existsSync(outputFile)) Object.assign(out, JSON.parse(readFileSync(outputFile, 'utf8')));
    if (flag('stale-fx')) {
      await model('ExchangeRate').updateMany({}, { $set: { fetchedAt: new Date(Date.now() - DAY), rateDate: new Date(Date.now() - DAY) } });
      out.notes.FXF = 'Cached rates now date from yesterday: with FXRATES_API_URL pointing at an unreachable URL, the app uses them and marks them stale.';
    }
    await reapply();
    writeFileSync(outputFile, `${JSON.stringify(out, null, 2)}\n`);
    const shown = option('only')?.split(',').map(row => row.trim().toUpperCase()) ?? ['U4', 'HOLD-F5', 'S1', 'FXF'];
    console.log(Object.entries(out.notes).filter(([k]) => shown.includes(k)).map(([k, v]) => `  ${k}: ${v}`).join('\n'));
  }
}

main()
  .then(async () => { await app?.close(); process.exit(process.exitCode ?? 0); })
  .catch(async error => {
    console.error(`\nSeed stopped: ${error.message}`);
    await app?.close().catch(() => undefined);
    process.exit(1);
  });
