#!/usr/bin/env node
// Demo data for presentations: airlines, flights, hotels, rooms, travelers and stories.
//
// Safety: this script never talks to a backend you started yourself. It starts its OWN private
// backend (the compiled app, on a random local port) connected ONLY to DEMO_MONGODB_URI, with every
// .env file ignored. It refuses to run unless that database's name contains "demo" and differs from
// the MONGODB_URI in the root .env (the team database). Records are then created through that
// backend's public API, so they pass the same validation, transactions and audit logging as the app.
//
//   cd backend && npm run build
//   DEMO_MONGODB_URI="mongodb+srv://<user>:<password>@<cluster>/travel-booking-demo" npm run seed:demo
//
// Generated passwords (including the demo administrator's) go to demo/demo-accounts.local.json,
// which is git-ignored, and are never printed. Running it again adds only what is missing.

import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const backendDir = resolve(here, '..');
const accountsFile = join(here, 'demo-accounts.local.json');

// ---------- 1. refuse anything that is not clearly a separate demo database ----------

/** "mongodb+srv://u:p@host/db?x" → { host: "host", db: "db" }, without keeping the credentials. */
function parseMongo(uri) {
  const match = /^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?([^/?]+)\/([^?]*)/.exec(uri ?? '');
  return match ? { host: match[1].toLowerCase(), db: decodeURIComponent(match[2]) } : null;
}

function teamDatabase() {
  const envFile = resolve(backendDir, '../.env');
  if (!existsSync(envFile)) return null;
  const line = readFileSync(envFile, 'utf8').split(/\r?\n/).find(text => text.startsWith('MONGODB_URI='));
  return line ? parseMongo(line.slice('MONGODB_URI='.length).trim().replace(/^["']|["']$/g, '')) : null;
}

const demoUri = process.env.DEMO_MONGODB_URI?.trim();
const demo = parseMongo(demoUri);
if (!demo || !demo.db) {
  console.error('Set DEMO_MONGODB_URI to a MongoDB connection string that ends with a database name, for example /travel-booking-demo.');
  process.exit(1);
}
if (!/demo/i.test(demo.db)) {
  console.error(`Refusing: the database name "${demo.db}" does not contain "demo". Use a separate database such as travel-booking-demo.`);
  process.exit(1);
}
const team = teamDatabase();
if (team && team.db === demo.db && team.host === demo.host) {
  console.error('Refusing: DEMO_MONGODB_URI points at the same database as MONGODB_URI in the root .env (the team database).');
  process.exit(1);
}
if (!existsSync(join(backendDir, 'dist/app.module.js'))) {
  console.error('Build the backend first: npm run build');
  process.exit(1);
}

// ---------- 2. a private backend on the demo database only ----------

const backendRequire = createRequire(join(backendDir, 'package.json'));

async function startDemoBackend() {
  backendRequire('reflect-metadata');
  Object.assign(process.env, {
    MONGODB_URI: demoUri,
    JWT_SECRET: randomBytes(48).toString('hex'),
    // No payments, exchange rates or mail from the demo seeder.
    STRIPE_SECRET_KEY: '', STRIPE_WEBHOOK_SECRET: '', FXRATES_API_KEY: '',
    SMTP_HOST: '', EMAIL_VERIFICATION_REQUIRED: 'false',
  });
  // Ignore every .env file, so nothing but DEMO_MONGODB_URI can choose the database.
  const { ConfigModule } = backendRequire('@nestjs/config');
  const forRoot = ConfigModule.forRoot;
  ConfigModule.forRoot = function (options) { return forRoot.call(this, { ...options, ignoreEnvFile: true }); };
  let AppModule;
  try { ({ AppModule } = backendRequire('./dist/app.module.js')); } finally { ConfigModule.forRoot = forRoot; }
  const { NestFactory } = backendRequire('@nestjs/core');
  const { getConnectionToken } = backendRequire('@nestjs/mongoose');
  const { configureApplication } = backendRequire('./dist/configure-application.js');
  const app = await NestFactory.create(AppModule, { rawBody: true, logger: ['error'] });
  configureApplication(app);
  await app.listen(0, '127.0.0.1');
  const connection = app.get(getConnectionToken());
  if (connection.db.databaseName !== demo.db) {
    await app.close();
    throw new Error('The private backend did not open the demo database.');
  }
  return { app, connection, api: `http://127.0.0.1:${app.getHttpServer().address().port}/api` };
}

/** Reference data and one administrator, the same way seed:references, seed:airports, seed:currencies and seed:admin do. */
async function prepareDemoDatabase(app, connection) {
  await app.get(backendRequire('./dist/reference-data/reference-data.service.js').ReferenceDataService).seedSupported();
  await app.get(backendRequire('./dist/airports/airports.service.js').AirportsService).seedPredefined();
  await app.get(backendRequire('./dist/currencies/currencies.service.js').CurrenciesService).seedSupported();
  const email = 'admin.demo@example.com';
  if (!accounts[email]) {
    if (await connection.models.User.exists({ email })) throw new Error(`${email} exists but is not in ${accountsFile}; use a fresh demo database.`);
    const password = newPassword();
    const { PasswordService } = backendRequire('./dist/auth/password.service.js');
    await connection.models.User.create({
      name: 'Demo Administrator', email, passwordHash: await app.get(PasswordService).hash(password),
      role: 'ADMIN', status: 'ACTIVE', mustChangePassword: false, termsAcceptedAt: new Date(), emailVerifiedAt: new Date(),
    });
    accounts[email] = { role: 'ADMIN', password };
    saveAccounts();
  }
  return { email, password: accounts[email].password };
}

// ---------- tiny API client with its own cookie jar ----------

let api = '';

class Session {
  cookies = new Map();
  async request(method, path, body) {
    const response = await fetch(`${api}${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(this.cookies.size ? { cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ') } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const header of response.headers.getSetCookie()) {
      const [pair] = header.split(';');
      const index = pair.indexOf('=');
      const name = pair.slice(0, index).trim();
      const value = pair.slice(index + 1).trim();
      if (value) this.cookies.set(name, value); else this.cookies.delete(name);
    }
    const text = await response.text();
    const data = text ? JSON.parse(text) : null;
    if (!response.ok) {
      const message = Array.isArray(data?.message) ? data.message.join('; ') : data?.message ?? response.statusText;
      const error = new Error(`${method} ${path} → ${response.status}: ${message}`);
      error.status = response.status;
      throw error;
    }
    return data;
  }
  get(path) { return this.request('GET', path); }
  post(path, body) { return this.request('POST', path, body ?? {}); }
  put(path, body) { return this.request('PUT', path, body); }
  patch(path, body) { return this.request('PATCH', path, body); }
}

/** Every item of a paged list ({ items, totalPages }), or a plain array as is. */
async function listAll(session, path) {
  const first = await session.get(path);
  if (Array.isArray(first)) return first;
  const items = [...(first.items ?? [])];
  for (let page = 2; page <= (first.totalPages ?? 1); page += 1) {
    items.push(...((await session.get(`${path}${path.includes('?') ? '&' : '?'}page=${page}`)).items ?? []));
  }
  return items;
}

const newPassword = () => `Demo-${randomBytes(9).toString('base64url')}a7!`;
const accounts = existsSync(accountsFile) ? JSON.parse(readFileSync(accountsFile, 'utf8')) : {};
const saveAccounts = () => writeFileSync(accountsFile, `${JSON.stringify(accounts, null, 2)}\n`);

async function login(email, secret) {
  const session = new Session();
  await session.post('/auth/login', { email, password: secret });
  return session;
}

/** A moderator created by the admin must replace the temporary password before anything else. */
async function moderatorSession(admin, { name, email, role, providerId }) {
  if (accounts[email]) return login(email, accounts[email].password);
  const temporary = newPassword();
  try {
    await admin.post('/admin/moderators', { name, email, role, providerId, temporaryPassword: temporary });
  } catch (error) {
    if (error.status === 409) throw new Error(`${email} exists but is not in ${accountsFile}; use a fresh demo database.`);
    throw error;
  }
  const session = await login(email, temporary);
  const final = newPassword();
  await session.patch('/auth/change-password', { currentPassword: temporary, newPassword: final });
  accounts[email] = { role, password: final };
  saveAccounts();
  return login(email, final);
}

async function traveler({ name, email }) {
  if (!accounts[email]) {
    const secret = newPassword();
    await new Session().post('/auth/register', { name, email, password: secret, termsAccepted: true });
    accounts[email] = { role: 'USER', password: secret };
    saveAccounts();
  }
  return login(email, accounts[email].password);
}

// ---------- time zones: local wall-clock times the flight API expects ----------

const airportZones = {
  CAI: 'Africa/Cairo', DXB: 'Asia/Dubai', LHR: 'Europe/London', JFK: 'America/New_York',
  CDG: 'Europe/Paris', HND: 'Asia/Tokyo', RUH: 'Asia/Riyadh', FRA: 'Europe/Berlin',
};

function offsetMinutes(timeZone, instant) {
  const label = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
    .formatToParts(instant).find(part => part.type === 'timeZoneName').value; // "GMT+02:00"
  const match = /GMT([+-])(\d{2}):(\d{2})/.exec(label);
  return match ? (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) : 0;
}

function localString(instant, timeZone) {
  const shifted = new Date(instant.getTime() + offsetMinutes(timeZone, instant) * 60_000);
  return shifted.toISOString().slice(0, 16);
}

/** UTC instant for a local wall-clock time at an airport. */
function instantAt(day, hour, minute, timeZone) {
  const guess = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hour, minute));
  return new Date(guess.getTime() - offsetMinutes(timeZone, guess) * 60_000);
}

// ---------- the demo catalogue ----------

const airlines = [
  { name: 'Nile Air', code: 'NA', tiers: [{ daysBeforeDeparture: 30, refundPercentage: 100 }, { daysBeforeDeparture: 7, refundPercentage: 50 }, { daysBeforeDeparture: 0, refundPercentage: 0 }] },
  { name: 'Sahara Wings', code: 'SW', tiers: [{ daysBeforeDeparture: 14, refundPercentage: 80 }, { daysBeforeDeparture: 0, refundPercentage: 0 }] },
  { name: 'Gulf Horizon', code: 'GH', tiers: [{ daysBeforeDeparture: 21, refundPercentage: 100 }, { daysBeforeDeparture: 3, refundPercentage: 25 }] },
  { name: 'Atlas Atlantic', code: 'AA', tiers: [{ daysBeforeDeparture: 30, refundPercentage: 90 }, { daysBeforeDeparture: 7, refundPercentage: 40 }] },
];

// [airline, flight number, from, to, local departure "HH:MM", minutes in the air, economy fare in cents]
const routes = [
  ['NA', 'NA204', 'CAI', 'DXB', '08:40', 220, 21900], ['NA', 'NA205', 'DXB', 'CAI', '15:10', 230, 22900],
  ['NA', 'NA310', 'CAI', 'LHR', '10:15', 330, 38900], ['NA', 'NA311', 'LHR', 'CAI', '18:30', 300, 37900],
  ['NA', 'NA420', 'CAI', 'CDG', '07:50', 290, 33900], ['NA', 'NA421', 'CDG', 'CAI', '14:20', 270, 32900],
  ['SW', 'SW88', 'CAI', 'RUH', '19:05', 150, 15900], ['SW', 'SW89', 'RUH', 'CAI', '22:40', 165, 15400],
  ['SW', 'SW120', 'CAI', 'FRA', '06:30', 255, 29900], ['SW', 'SW121', 'FRA', 'CAI', '13:15', 240, 28900],
  ['GH', 'GH501', 'DXB', 'HND', '02:45', 570, 74900], ['GH', 'GH502', 'HND', 'DXB', '22:10', 660, 76900],
  ['GH', 'GH610', 'DXB', 'LHR', '09:00', 460, 51900], ['GH', 'GH611', 'LHR', 'DXB', '20:45', 410, 52900],
  ['AA', 'AA100', 'LHR', 'JFK', '11:00', 470, 48900], ['AA', 'AA101', 'JFK', 'LHR', '19:30', 415, 47900],
  ['AA', 'AA220', 'CDG', 'JFK', '13:25', 500, 50900], ['AA', 'AA221', 'JFK', 'CDG', '17:55', 440, 49900],
];

const hotels = [
  { name: 'Nile Corniche Grand', city: 'Cairo', address: '1113 Corniche El Nil, Garden City', starClass: 5, amenities: ['Wi-Fi', 'Pool', 'Spa', 'River view', 'Airport shuttle'], description: 'Rooms over the Nile, ten minutes from Tahrir and the Egyptian Museum.' },
  { name: 'Pyramids View Lodge', city: 'Cairo', address: '8 Al Ahram Street, Giza', starClass: 4, amenities: ['Wi-Fi', 'Rooftop terrace', 'Breakfast included'], description: 'A rooftop breakfast with the pyramids in view.' },
  { name: 'Marina Pearl Hotel', city: 'Dubai', address: 'Al Marsa Street, Dubai Marina', starClass: 5, amenities: ['Wi-Fi', 'Pool', 'Gym', 'Beach access'], description: 'Marina towers, a private beach and the tram at the door.' },
  { name: 'Covent Garden House', city: 'London', address: '24 Long Acre, Covent Garden', starClass: 4, amenities: ['Wi-Fi', 'Bar', 'Gym'], description: 'Theatreland on the doorstep, quiet rooms upstairs.' },
  { name: 'Hôtel Rive Gauche', city: 'Paris', address: '17 Rue Jacob, 6th arrondissement', starClass: 4, amenities: ['Wi-Fi', 'Breakfast included', 'Courtyard'], description: 'A small hotel in Saint-Germain, walking distance to the Louvre.' },
  { name: 'Shinjuku Sky Tower', city: 'Tokyo', address: '2-7-2 Nishi-Shinjuku', starClass: 5, amenities: ['Wi-Fi', 'Spa', 'City view', 'Restaurant'], description: 'High floors over Shinjuku with Mount Fuji on clear mornings.' },
];

const rooms = [
  { name: 'Classic Double', type: 'Standard', capacity: 2, beds: 1, factor: 1 },
  { name: 'Deluxe Twin', type: 'Deluxe', capacity: 3, beds: 2, factor: 1.4 },
  { name: 'Family Suite', type: 'Suite', capacity: 4, beds: 3, factor: 2.2 },
];

const travelers = [
  { name: 'Mariam Hassan', email: 'mariam.demo@example.com' },
  { name: 'Youssef Adel', email: 'youssef.demo@example.com' },
  { name: 'Sara Kamal', email: 'sara.demo@example.com' },
];

const stories = [
  { title: 'A slow week between Luxor and Aswan', tags: ['egypt', 'nile'], content: 'We skipped the cruise and took the train instead. Karnak at opening time is almost empty, and the felucca back across the river at sunset was the best ten pounds we spent all week. In Aswan, stay on Elephantine Island if you can: the Nubian guesthouses are quiet and the breakfast is enormous.' },
  { title: 'Paris on a student budget', tags: ['paris', 'budget'], content: 'Most museums are free for EU residents under 26, but even without that the first-Sunday rule helps. We walked everywhere, ate lunch at the university restaurants and saved the evenings for the river. Buy a carnet of metro tickets on the first day and you will not think about transport again.' },
  { title: 'Dubai with kids, without the theme parks', tags: ['dubai', 'family'], content: 'The kids loved the abra across the creek more than anything we paid for. Go to the souks in the morning, the beach after lunch and the fountain show after dinner. The metro is spotless and air-conditioned, so a car is not really needed.' },
];

// ---------- 3. seed through the private backend's API ----------

async function seed(adminAccount) {
  const admin = await login(adminAccount.email, adminAccount.password);

  const existing = new Map((await listAll(admin, '/admin/providers?type=airline')).map(item => [item.code, item]));
  for (const airline of airlines) {
    let record = existing.get(airline.code);
    if (!record) record = await admin.post('/airlines', { name: airline.name, code: airline.code });
    const id = record.providerId ?? record._id ?? record.id;
    const moderator = await moderatorSession(admin, {
      name: `${airline.name} Operations`, email: `ops.${airline.code.toLowerCase()}.demo@example.com`, role: 'AIRLINE_MODERATOR', providerId: id,
    });
    await moderator.patch('/airlines/me/policies', { cancellationTiers: airline.tiers });
    const known = new Set((await listAll(moderator, '/flights/mine')).map(f => `${f.flightNumber}:${String(f.departureAt ?? f.departureAtUtc).slice(0, 10)}`));
    let created = 0;
    for (const [, number, from, to, time, minutes, fare] of routes.filter(route => route[0] === airline.code)) {
      const [hour, minute] = time.split(':').map(Number);
      for (let offset = 2; offset <= 30; offset += 2) {
        const day = new Date(Date.now() + offset * 86_400_000);
        const departure = instantAt(day, hour, minute, airportZones[from]);
        if (known.has(`${number}:${departure.toISOString().slice(0, 10)}`)) continue;
        const arrival = new Date(departure.getTime() + minutes * 60_000);
        try {
          const flight = await moderator.post('/flights', {
            flightNumber: number, departureAirportCode: from, arrivalAirportCode: to,
            departureLocalDateTime: localString(departure, airportZones[from]),
            arrivalLocalDateTime: localString(arrival, airportZones[to]),
          });
          await moderator.post(`/flights/${flight._id ?? flight.id ?? flight.flightId}/cabins`, { cabins: [
            { cabinClass: 'ECONOMY', totalSeats: 150, price: fare, baggageAllowanceCount: 1, baggageMaxWeightKg: 23 },
            { cabinClass: 'BUSINESS', totalSeats: 24, price: Math.round(fare * 3.2 / 100) * 100, baggageAllowanceCount: 2, baggageMaxWeightKg: 32 },
          ] });
          created += 1;
        } catch (error) {
          if (error.status !== 409) throw error; // already there
        }
      }
    }
    console.log(`  ${airline.name}: ${created} new flights`);
  }

  const today = new Date().toISOString().slice(0, 10);
  const until = new Date(Date.now() + 120 * 86_400_000).toISOString().slice(0, 10);
  const knownHotels = new Map((await listAll(admin, '/admin/providers?type=hotel')).map(item => [item.name, item]));
  for (const [index, hotel] of hotels.entries()) {
    let record = knownHotels.get(hotel.name);
    if (!record) record = await admin.post('/hotels', hotel);
    const id = record.providerId ?? record._id ?? record.id;
    const moderator = await moderatorSession(admin, {
      name: `${hotel.name} Front Desk`, email: `desk.hotel${index + 1}.demo@example.com`, role: 'HOTEL_MODERATOR', providerId: id,
    });
    await moderator.put(`/hotels/${id}/policies`, {
      checkInTime: '15:00', checkOutTime: '11:00',
      cancellationTiers: [{ daysBeforeCheckIn: 7, refundPercentage: 100 }, { daysBeforeCheckIn: 2, refundPercentage: 50 }],
    });
    const roomNames = new Set((await listAll(moderator, `/hotels/${id}/rooms`)).map(room => room.name));
    const base = 9000 + hotel.starClass * 2500;
    for (const room of rooms.filter(room => !roomNames.has(room.name))) {
      const created = await moderator.post(`/hotels/${id}/rooms`, {
        name: room.name, type: room.type, capacity: room.capacity, beds: room.beds,
        pricePerNight: Math.round(base * room.factor / 100) * 100,
      });
      await moderator.put(`/hotels/${id}/rooms/${created._id ?? created.id ?? created.roomId}/bookable-ranges`, { ranges: [{ startDate: today, endDate: until }] });
    }
    console.log(`  ${hotel.name}: ready`);
  }

  for (const [index, person] of travelers.entries()) {
    const session = await traveler(person);
    const story = stories[index];
    const titles = new Set((await listAll(session, '/posts/mine')).map(post => post.title));
    if (story && !titles.has(story.title)) await session.post('/posts', { ...story, status: 'PUBLISHED' });
  }
  console.log(`  ${travelers.length} travelers with published stories`);
}

async function main() {
  console.log(`Seeding demo data into the "${demo.db}" database through a private backend (all .env files ignored).`);
  const backend = await startDemoBackend();
  try {
    api = backend.api;
    const adminAccount = await prepareDemoDatabase(backend.app, backend.connection);
    await seed(adminAccount);
    console.log(`Done. Demo account passwords are in ${accountsFile} (git-ignored).`);
  } finally {
    await backend.app.close();
  }
}

main().then(() => process.exit(0)).catch(error => {
  console.error(`Demo seed stopped: ${error.message}`);
  process.exit(1);
});
