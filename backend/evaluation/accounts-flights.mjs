import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';

const backendRequire = createRequire(new URL('../package.json', import.meta.url));
const ACCOUNT_ROLES = {
  A1: 'ADMIN', U1: 'USER', U2: 'USER', U3: 'USER', U4: 'USER', U5: 'USER', U6: 'USER', U7: 'USER',
  M1: 'AIRLINE_MODERATOR', M2: 'AIRLINE_MODERATOR', M3: 'HOTEL_MODERATOR', M4: 'HOTEL_MODERATOR', M5: 'AIRLINE_MODERATOR',
};
const AIRLINES = [
  ['AL1', 'Evaluation Nile Air', 'EN', 'M1'],
  ['AL2', 'Evaluation Horizon Air', 'EH', 'M2'],
  ['AL4', 'Evaluation Delta Air', 'ED', 'M5'],
];

/** These are local airport wall-clock times; the normal flight API resolves UTC. */
export function flightPlan(date) {
  return [
    { key: 'F1', airline: 'AL1', moderator: 'M1', from: 'CAI', to: 'LXR', offset: 5, departure: '09:00', arrival: '10:10' },
    { key: 'F2', airline: 'AL1', moderator: 'M1', from: 'LXR', to: 'CAI', offset: 9, departure: '18:00', arrival: '19:10' },
    { key: 'F3', airline: 'AL1', moderator: 'M1', from: 'CAI', to: 'DXB', offset: 6, departure: '10:00', arrival: '15:00', seats: 1 },
    { key: 'F4', airline: 'AL1', moderator: 'M1', from: 'CAI', to: 'DXB', offset: 5, departure: '10:00', arrival: '15:00' },
    { key: 'F5', airline: 'AL1', moderator: 'M1', from: 'CAI', to: 'CDG', offset: 5, departure: '11:00', arrival: '15:00' },
    // The booking module pays FB6 first, then moves this flight and its booking into the past.
    { key: 'F6', airline: 'AL1', moderator: 'M1', from: 'CAI', to: 'LHR', offset: 2, departure: '08:00', arrival: '11:30', backdateAfterBooking: true },
    { key: 'F7', airline: 'AL1', moderator: 'M1', from: 'JFK', to: 'LHR', offset: 6, arrivalOffset: 7, departure: '18:00', arrival: '06:00' },
    { key: 'F8', airline: 'AL2', moderator: 'M2', from: 'DXB', to: 'CAI', offset: 6, departure: '08:00', arrival: '10:00' },
    { key: 'F9', airline: 'AL4', moderator: 'M5', from: 'CAI', to: 'RUH', offset: 5, departure: '12:00', arrival: '15:30' },
    { key: 'F10', airline: 'AL2', moderator: 'M2', from: 'DXB', to: 'CAI', offset: 5, departure: '09:00', arrival: '11:00' },
    { key: 'F11', airline: 'AL2', moderator: 'M2', from: 'CAI', to: 'DXB', offset: 8, departure: '10:00', arrival: '15:00' },
    { key: 'F1ALT', airline: 'AL1', moderator: 'M1', from: 'CAI', to: 'LXR', offset: 6, departure: '12:00', arrival: '13:10', economyFare: 120000 },
  ].map(row => ({
    ...row,
    flightNumber: `EV${row.key.replace('F', '')}`,
    departureLocalDateTime: `${date(row.offset)}T${row.departure}`,
    arrivalLocalDateTime: `${date(row.arrivalOffset ?? row.offset)}T${row.arrival}`,
  }));
}

// Raw model records can carry a parent flightId/providerId; their own _id takes precedence.
export function idOf(record) { return String(record.id ?? record._id ?? record.userId ?? record.cabinId ?? record.flightId ?? record.providerId); }
async function save(ctx) { await ctx.save(); }

function reserveAccount(ctx, key, role) {
  const entry = ctx.state.accounts[key] ??= {
    email: `eval.${key.toLowerCase()}@example.com`, password: ctx.password, token: null, role,
  };
  if (entry.role !== role) throw new Error(`Evaluation account ${key} has the wrong role in its private state.`);
  return entry;
}

async function findAccount(ctx, entry) {
  const user = await ctx.connection.models.User.findOne({ email: entry.email }).select('+mustChangePassword +credentialVersion').exec();
  if (user && entry.id && user._id.toString() !== entry.id) throw new Error('Evaluation account state does not match this database.');
  if (user && !entry.id) throw new Error('An evaluation account exists without its private state; restore that state or reset the evaluation database.');
  return user;
}

async function seedAdministrator(ctx) {
  const entry = reserveAccount(ctx, 'A1', 'ADMIN');
  await save(ctx);
  let user = await findAccount(ctx, entry);
  if (!user) {
    const { PasswordService } = backendRequire('./dist/auth/password.service.js');
    user = await ctx.connection.models.User.create({
      name: 'Evaluation Administrator A1', email: entry.email,
      passwordHash: await ctx.app.get(PasswordService).hash(entry.password),
      role: 'ADMIN', status: 'ACTIVE', mustChangePassword: false,
      termsAcceptedAt: new Date(), emailVerifiedAt: new Date(), preferredCurrency: 'EGP',
    });
    entry.id = entry.userId = user._id.toString();
    await save(ctx);
  }
  await ctx.login(entry);
  await save(ctx);
}

async function seedTraveler(ctx, key) {
  const entry = reserveAccount(ctx, key, 'USER');
  await save(ctx);
  let user = await findAccount(ctx, entry);
  if (!user) {
    const result = await ctx.api('POST', '/auth/register', {
      name: `Evaluation Traveler ${key}`, email: entry.email, password: entry.password, termsAccepted: true,
    });
    entry.id = entry.userId = idOf(result);
    await save(ctx);
    user = await ctx.connection.models.User.findById(entry.id).exec();
  }
  // Seed-only account states are explicit; these accounts belong only to the separate evaluation DB.
  await ctx.connection.models.User.updateOne({ _id: entry.id }, { $set: {
    emailVerifiedAt: new Date(), preferredCurrency: 'EGP', status: 'ACTIVE', failedLoginAttempts: 0, lockedUntil: null,
  } }).exec();
  await ctx.login(entry);
  entry.status = key === 'U3' ? 'SUSPENDED' : 'ACTIVE';
  if (key === 'U3') {
    await ctx.connection.models.User.updateOne({ _id: entry.id }, { $set: { status: 'SUSPENDED' } }).exec();
    entry.token = null;
  }
  await save(ctx);
}

async function seedModerator(ctx, key, providerId) {
  const entry = reserveAccount(ctx, key, ACCOUNT_ROLES[key]);
  await save(ctx);
  let user = await findAccount(ctx, entry);
  if (!user) {
    // Persist the temporary credential before creation, so an interrupted run can finish first-login change.
    entry.temporaryPassword ??= `EvalTemp-${randomBytes(12).toString('base64url')}7!`;
    await save(ctx);
    const result = await ctx.api('POST', '/admin/moderators', {
      name: `Evaluation Moderator ${key}`, email: entry.email, role: entry.role, providerId,
      temporaryPassword: entry.temporaryPassword,
    }, ctx.state.accounts.A1.token);
    entry.id = entry.userId = idOf(result);
    await save(ctx);
    user = await ctx.connection.models.User.findById(entry.id).select('+mustChangePassword').exec();
  }
  if (user.mustChangePassword) {
    if (!entry.temporaryPassword) throw new Error(`Temporary credential for ${key} is absent from private state.`);
    const firstLogin = { ...entry, password: entry.temporaryPassword };
    await ctx.login(firstLogin);
    await ctx.api('PATCH', '/auth/change-password', {
      currentPassword: entry.temporaryPassword, newPassword: entry.password,
    }, firstLogin.token);
    delete entry.temporaryPassword;
    await save(ctx);
  }
  await ctx.connection.models.User.updateOne({ _id: entry.id }, { $set: { emailVerifiedAt: new Date(), preferredCurrency: 'EGP' } }).exec();
  await ctx.login(entry);
  entry.providerId = providerId;
  await save(ctx);
  return entry;
}

/** Called by the hotels module once H1 and H2 exist, before its moderator API writes. */
export async function assignHotelModerators(ctx) {
  for (const [key, hotel] of [['M3', 'H1'], ['M4', 'H2']]) {
    const providerId = ctx.state.hotels[hotel]?.id;
    if (!providerId) throw new Error(`Create ${hotel} before assigning ${key}.`);
    await seedModerator(ctx, key, providerId);
  }
}

/** Validate official airport availability before creating a single evaluation account/provider. */
export async function validateFlightReferences(ctx) {
  const codes = [...new Set(flightPlan(ctx.date).flatMap(row => [row.from, row.to]).concat(['HND', 'FRA']))];
  const airports = await ctx.connection.models.Airport.find({ code: { $in: codes } }).lean().exec();
  const byCode = new Map(airports.map(airport => [airport.code, airport]));
  const missing = codes.filter(code => !byCode.get(code)?.timeZone);
  if (missing.length) throw new Error(`Official reference dataset is missing airport/time-zone records: ${missing.join(', ')}. Import the supplied original records; do not invent IDs.`);
  return byCode;
}

export async function seedAccountsAndFlights(ctx) {
  const airports = await validateFlightReferences(ctx);
  await seedAdministrator(ctx);
  for (const key of ['U1', 'U2', 'U3', 'U4', 'U5', 'U6', 'U7', ...Array.from({ length: 10 }, (_, i) => `RV${String(i + 1).padStart(2, '0')}`)]) {
    await seedTraveler(ctx, key);
  }
  reserveAccount(ctx, 'M3', 'HOTEL_MODERATOR');
  reserveAccount(ctx, 'M4', 'HOTEL_MODERATOR');
  ctx.state.liveInputs = {
    ...ctx.state.liveInputs,
    registrationEmail: 'eval.registration.live@example.com', moderatorEmail: 'eval.moderator.live@example.com',
    moderatorTemporaryPassword: `EvalLive-${randomBytes(12).toString('base64url')}7!`,
    airline: { name: 'Evaluation Live Airline AL3', code: 'EL' },
  };
  await save(ctx);

  for (const [key, name, code, moderator] of AIRLINES) {
    if (!ctx.state.airlines[key]?.id) {
      const created = await ctx.api('POST', '/airlines', { name, code }, ctx.state.accounts.A1.token);
      ctx.state.airlines[key] = { ...created, id: idOf(created) };
      await save(ctx);
    }
    const account = await seedModerator(ctx, moderator, ctx.state.airlines[key].id);
    const updated = await ctx.api('PATCH', '/airlines/me/policies', {
      cancellationTiers: [
        { daysBeforeDeparture: 7, refundPercentage: 100 },
        { daysBeforeDeparture: 3, refundPercentage: 50 },
        { daysBeforeDeparture: 1, refundPercentage: 20 },
      ],
      baggagePolicy: { pricePerExtraBag: 20000, maxExtraBagsPerPassenger: 2 },
    }, account.token);
    ctx.state.airlines[key] = { ...updated, id: ctx.state.airlines[key].id };
    if (key === 'AL1') {
      if (!ctx.assets?.logo) throw new Error('Provide ctx.assets.logo PNG/JPG bytes before seeding the evaluation airline logo.');
      await ctx.upload('/airlines/me/logo', 'logo', ctx.assets.logo, 'evaluation-airline.png', account.token);
    }
    await save(ctx);
  }

  for (const plan of flightPlan(ctx.date)) {
    const account = ctx.state.accounts[plan.moderator];
    let flight = ctx.state.flights[plan.key];
    if (!flight?.id) {
      const created = await ctx.api('POST', '/flights', {
        flightNumber: plan.flightNumber, departureAirportCode: plan.from, arrivalAirportCode: plan.to,
        departureLocalDateTime: plan.departureLocalDateTime, arrivalLocalDateTime: plan.arrivalLocalDateTime,
      }, account.token);
      flight = ctx.state.flights[plan.key] = { ...created, id: idOf(created), flightId: idOf(created) };
      await save(ctx);
    }
    let cabins = await ctx.connection.models.CabinInventory.find({ flightId: flight.id }).lean().exec();
    const definitions = [
      { cabinClass: 'ECONOMY', totalSeats: plan.seats ?? 40, price: plan.economyFare ?? 100000, baggageAllowanceCount: 1, baggageMaxWeightKg: 23 },
      { cabinClass: 'BUSINESS', totalSeats: 12, price: 200000, baggageAllowanceCount: 2, baggageMaxWeightKg: 32 },
    ];
    const missingCabins = definitions.filter(item => !cabins.some(cabin => cabin.cabinClass === item.cabinClass));
    if (missingCabins.length) {
      await ctx.api('POST', `/flights/${flight.id}/cabins`, { cabins: missingCabins }, account.token);
      cabins = await ctx.connection.models.CabinInventory.find({ flightId: flight.id }).lean().exec();
    }
    flight.cabins = cabins.map(cabin => ({ ...cabin, id: idOf(cabin), cabinId: idOf(cabin) }));
    flight.economyCabinId = flight.cabins.find(cabin => cabin.cabinClass === 'ECONOMY').id;
    flight.businessCabinId = flight.cabins.find(cabin => cabin.cabinClass === 'BUSINESS').id;
    flight.seedPlan = plan;
    flight.departureTimeZone = airports.get(plan.from).timeZone;
    flight.arrivalTimeZone = airports.get(plan.to).timeZone;
    await save(ctx);
  }
  ctx.state.emptySearch = { departureAirportCode: 'HND', arrivalAirportCode: 'FRA', departureDate: ctx.date(25), expected: 0 };
  // Record both time bases for the evaluator without recalculating them independently of the API.
  ctx.state.timeZoneEvidence = { seedId: 'F7', ...ctx.state.flights.F7 };
  await save(ctx);
}

/** Re-apply only short-lived account fixtures; booking holds are owned by the booking module. */
export async function refreshTimes(ctx) {
  const now = Date.now();
  const locked = ctx.state.accounts.U4;
  if (!locked?.id) throw new Error('Seed evaluation accounts before refreshing the login lock.');
  const lockedUntil = new Date(now + 15 * 60_000);
  await ctx.connection.models.User.updateOne({ _id: locked.id }, { $set: { failedLoginAttempts: 5, lockedUntil } }).exec();
  locked.lockedUntil = lockedUntil.toISOString();
  locked.token = null;

  const inactive = { ...ctx.state.accounts.U2 };
  await ctx.login(inactive);
  const accessCookie = /(?:^|;\s*)__Host-accessToken=([^;]+)/.exec(inactive.token)?.[1];
  if (!accessCookie) throw new Error('Cannot prepare S1: login did not return an access cookie.');
  const claims = JSON.parse(Buffer.from(accessCookie.split('.')[1], 'base64url').toString('utf8'));
  if (!/^[0-9a-f]{24}$/i.test(claims.sid ?? '')) throw new Error('Cannot prepare S1: session claim is invalid.');
  const lastActivityAt = new Date(now - 31 * 60_000);
  const result = await ctx.connection.models.AuthSession.updateOne({ _id: claims.sid, userId: inactive.id }, { $set: { lastActivityAt } }).exec();
  if (result.matchedCount !== 1) throw new Error('Cannot prepare S1: newly created session was not found.');
  ctx.state.sessions ??= {};
  ctx.state.sessions.S1 = { userId: inactive.id, sessionId: claims.sid, token: inactive.token, lastActivityAt: lastActivityAt.toISOString() };
  ctx.state.accounts.U2.inactiveToken = inactive.token;
  await save(ctx);
}
