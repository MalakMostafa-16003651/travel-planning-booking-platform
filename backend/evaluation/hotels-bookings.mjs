// Evaluation fixtures only. Every paid booking is confirmed by the real Stripe-test
// lifecycle supplied by the runner. Synthetic historical dates are moved only AFTER
// payment, with the real PaymentIntent, Payment and booking reference retained.
import { createRequire } from 'node:module';
import { assignHotelModerators } from './accounts-flights.mjs';

const require = createRequire(new URL('../package.json', import.meta.url));
const TIERS = [
  { daysBeforeCheckIn: 7, refundPercentage: 100 },
  { daysBeforeCheckIn: 3, refundPercentage: 50 },
  { daysBeforeCheckIn: 1, refundPercentage: 20 },
];
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j5mQAAAAASUVORK5CYII=', 'base64');
const id = (value, kind) => String(value?.id ?? value?._id ?? value?.[`${kind}Id`] ?? '');
const record = (value, kind) => ({ ...value, id: id(value, kind) });
const assert = (condition, message) => { if (!condition) throw new Error(`Evaluation seed: ${message}`); };
const models = (ctx) => ctx.connection.models;
const service = (ctx, file, name) => ctx.app.get(require(`./dist/${file}`)[name]);
async function account(ctx, key) {
  const value = ctx.state.accounts[key];
  assert(value, `missing account ${key}`);
  await ctx.login(value);
  return value;
}
async function remember(ctx, group, key, value) {
  ctx.state[group] ??= {};
  ctx.state[group][key] = value;
  await ctx.save();
  return value;
}

export async function seedHotels(ctx) {
  ctx.state.hotels ??= {};
  ctx.state.rooms ??= {};
  const admin = await account(ctx, 'A1');
  for (const [key, name, cityName, address, stars] of [
    ['H1', 'Nile Evaluation Hotel', 'Cairo', '101 Nile Corniche, Cairo', 4],
    ['H2', 'Cairo Evaluation Unrated Hotel', 'Cairo', '202 Garden Street, Cairo', 3],
    ['H4', 'Luxor Evaluation Hotel', 'Luxor', '404 Corniche, Luxor', 4],
  ]) {
    const city = await models(ctx).City.findOne({ name: cityName, countryCode: 'EG' }).lean();
    assert(city?.cityId, `${cityName} must exist in the official reference catalog`);
    if (!ctx.state.hotels[key]) {
      const result = await ctx.api('POST', '/hotels', {
        name, city: city.cityId, countryCode: city.countryCode, address,
        description: `Synthetic ${key} evaluation hotel with official ${city.name} reference.`,
        starClass: stars, amenities: ['Wi-Fi', 'Breakfast', 'Air conditioning'],
      }, admin.token);
      await remember(ctx, 'hotels', key, { ...record(result, 'hotel'), officialCityId: city.cityId });
    }
  }
  await assignHotelModerators(ctx);
  const m3 = await account(ctx, 'M3');
  const m4 = await account(ctx, 'M4');
  for (const [hotelKey, moderator] of [['H1', m3], ['H2', m4]]) {
    const hotelId = id(ctx.state.hotels[hotelKey], 'hotel');
    await ctx.api('PUT', `/hotels/${hotelId}/policies`, {
      checkInTime: '14:00', checkOutTime: '12:00', cancellationTiers: TIERS,
    }, moderator.token);
  }
  const prices = [1000, 1500, 1200, 1100, 1300, 2000, 2000, 900];
  for (let index = 0; index < prices.length; index++) {
    await seedRoom(ctx, `R${index + 1}`, 'H1', `10${index + 1}`, prices[index], m3, 1, 31);
  }
  for (const number of [1, 2]) {
    await seedRoom(ctx, `H2R${number}`, 'H2', `20${number}`, 800, m4, 5, 8);
    // H4 has no moderator in the official seed list. Initial inventory is a
    // bootstrap model fixture, never an extra moderator assignment to M3/M4.
    await seedRoom(ctx, `H4R${number}`, 'H4', `40${number}`, 1000, null, 7, 9);
  }
  const availability = await models(ctx).RoomAvailability.findOne({ roomId: id(ctx.state.rooms.R5, 'room') }).lean();
  if (!availability.blockedRanges.some((range) => range.startDate === ctx.date(5) && range.endDate === ctx.date(8))) {
    await ctx.api('POST', `/hotels/${id(ctx.state.hotels.H1, 'hotel')}/rooms/${id(ctx.state.rooms.R5, 'room')}/availability`, {
      startDate: ctx.date(5), endDate: ctx.date(8), reason: 'R5 evaluation blocked-date scenario',
    }, m3.token);
  }
  const hotel = await models(ctx).Hotel.findById(id(ctx.state.hotels.H1, 'hotel')).lean();
  for (let number = hotel.photos.length; number < 3; number++) {
    await ctx.upload(`/hotels/${id(ctx.state.hotels.H1, 'hotel')}/photos`, 'photo',
      ctx.hotelPhotoBytes?.[number] ?? PNG, `H1-photo-${number + 1}.png`, m3.token);
  }
  await ctx.save();
}

async function seedRoom(ctx, key, hotelKey, name, majorPrice, moderator, from, to) {
  const hotelId = id(ctx.state.hotels[hotelKey], 'hotel');
  if (!ctx.state.rooms[key]) {
    const input = { name, type: 'Twin', beds: 2, capacity: 2, pricePerNight: majorPrice * 100 };
    const result = moderator
      ? await ctx.api('POST', `/hotels/${hotelId}/rooms`, input, moderator.token)
      : (await models(ctx).Room.create({ ...input, hotelId, isActive: true })).toObject();
    await remember(ctx, 'rooms', key, record(result, 'room'));
  }
  const roomId = id(ctx.state.rooms[key], 'room');
  const ranges = [{ startDate: ctx.date(from), endDate: ctx.date(to) }];
  if (moderator) {
    await ctx.api('PUT', `/hotels/${hotelId}/rooms/${roomId}/bookable-ranges`, { ranges }, moderator.token);
  } else {
    await models(ctx).RoomAvailability.updateOne({ roomId }, {
      $setOnInsert: { roomId, hotelId, blockedRanges: [], bookedRanges: [] }, $set: { bookableRanges: ranges },
    }, { upsert: true, runValidators: true });
  }
}

async function holdHotel(ctx, key, owner, roomKey, start, end) {
  if (ctx.state.bookings[key]) return ctx.state.bookings[key];
  const user = await account(ctx, owner);
  const result = await ctx.api('POST', '/hotel-bookings', {
    hotelId: id(ctx.state.hotels.H1, 'hotel'), checkIn: ctx.date(start), checkOut: ctx.date(end),
    rooms: [{ roomId: id(ctx.state.rooms[roomKey], 'room'), adults: 1, childrenAges: [] }],
  }, user.token);
  assert(result.currency === 'EGP', `${key} hotel booking must be priced in EGP`);
  return remember(ctx, 'bookings', key, { ...record(result, 'hotelBooking'), type: 'hotel', accountKey: owner });
}

async function holdFlight(ctx, key, owner, flightKey) {
  if (ctx.state.bookings[key]) return ctx.state.bookings[key];
  const user = await account(ctx, owner);
  const flight = ctx.state.flights[flightKey];
  const cabinId = flight.economyCabinId ?? id(flight.cabins.find((cabin) => cabin.cabinClass === 'ECONOMY'), 'cabin');
  assert(cabinId, `${flightKey} needs an Economy cabin`);
  const result = await ctx.api('POST', '/flight-bookings/hold', {
    segments: [{ flightId: id(flight, 'flight'), cabinId }],
    passengers: [{ fullName: `${owner} Evaluation Traveler`, dateOfBirth: '1990-01-15',
      documentNumber: `EVAL-${key.replace(/[^A-Z0-9]/g, '').slice(0, 12)}`, type: 'ADULT', extraBags: 0 }],
  }, user.token);
  assert(result.currency === 'EGP', `${key} flight booking must be priced in EGP`);
  return remember(ctx, 'bookings', key, { ...record(result, 'flightBooking'), type: 'flight', accountKey: owner });
}

async function pay(ctx, key) {
  const entry = ctx.state.bookings[key];
  const user = await account(ctx, entry.accountKey);
  const path = `/${entry.type === 'flight' ? 'flight' : 'hotel'}-bookings/${entry.id}`;
  let booking = await ctx.api('GET', path, undefined, user.token);
  if (booking.status === 'PENDING') {
    const outcome = await ctx.payBooking(entry.type, entry.id, user);
    assert(outcome.stripePaymentIntentId?.startsWith('pi_'), `${key} needs a genuine Stripe PaymentIntent`);
    entry.stripePaymentIntentId = outcome.stripePaymentIntentId;
    entry.paymentEvidence = { paymentId: id(outcome.payment, 'payment'), stripePaymentIntentId: outcome.stripePaymentIntentId };
    booking = outcome.booking;
  }
  assert(['CONFIRMED', 'COMPLETED', 'CANCELLED'].includes(booking.status), `${key} payment is not confirmed; reset expired fixtures and seed again`);
  const stored = await models(ctx).Payment.findById(booking.paymentId).lean();
  assert(stored?.stripePaymentIntentId?.startsWith('pi_') && stored.currency === 'EGP', `${key} must retain a real EGP Payment record`);
  entry.stripePaymentIntentId = stored.stripePaymentIntentId;
  Object.assign(entry, booking);
  await ctx.save();
  return booking;
}

async function historicalStay(ctx, key, owner, beforeDays) {
  await holdHotel(ctx, key, owner, 'R7', 25, 26);
  await pay(ctx, key);
  const booking = ctx.state.bookings[key];
  const startDate = ctx.date(-beforeDays), endDate = ctx.date(-beforeDays + 1);
  const bookingDoc = await models(ctx).HotelBooking.findById(booking.id).lean();
  if (bookingDoc.status !== 'COMPLETED') {
    // The isolated evaluation database records synthetic history. The charge was
    // genuinely made now; dates and inventory move together without inventing a
    // payment, bypassing the payment state machine, or modifying Stripe history.
    await ctx.connection.transaction(async (session) => {
      await models(ctx).HotelBooking.updateOne({ _id: booking.id, status: 'CONFIRMED' }, {
        $set: { checkIn: startDate, checkOut: endDate },
      }, { session, runValidators: true });
      const inventory = await models(ctx).RoomAvailability.updateOne({ roomId: bookingDoc.rooms[0].roomId, 'bookedRanges.hotelBookingId': bookingDoc._id }, {
        $set: { 'bookedRanges.$[booking].startDate': startDate, 'bookedRanges.$[booking].endDate': endDate },
      }, { session, arrayFilters: [{ 'booking.hotelBookingId': bookingDoc._id }] });
      assert(inventory.matchedCount === 1, `${key} historical inventory must exist`);
    });
    await service(ctx, 'hotel-bookings/hotel-bookings.service.js', 'HotelBookingsService').completeFinishedStays();
  }
  const refreshed = await models(ctx).HotelBooking.findById(booking.id).lean();
  assert(refreshed.status === 'COMPLETED', `${key} historic checkout must be before the real current day`);
  Object.assign(booking, { status: 'COMPLETED', checkIn: startDate, checkOut: endDate,
    historicalBootstrap: 'Paid through real Stripe test mode, then backdated synthetic booking and room range; normal maintenance completed the stay.' });
  await ctx.save();
}

async function cancel(ctx, key) {
  const entry = ctx.state.bookings[key];
  const user = await account(ctx, entry.accountKey);
  const path = `/${entry.type}-bookings/${entry.id}`;
  let booking = await ctx.api('GET', path, undefined, user.token);
  if (booking.status === 'CONFIRMED') {
    let body;
    if (entry.type === 'hotel') {
      const quote = await ctx.api('GET', `${path}/cancellation-quote`, undefined, user.token);
      body = { confirmed: true, quoteToken: quote.quoteToken };
    }
    booking = await ctx.api('POST', `${path}/cancel`, body, user.token);
  }
  assert(booking.status === 'CANCELLED', `${key} must be cancelled through the application`);
  await ctx.settleRefunds();
  Object.assign(entry, await ctx.api('GET', path, undefined, user.token));
  await ctx.save();
}

async function expire(ctx, key) {
  const entry = ctx.state.bookings[key];
  const user = await account(ctx, entry.accountKey);
  const Model = entry.type === 'flight' ? models(ctx).FlightBooking : models(ctx).HotelBooking;
  const booking = await Model.findById(entry.id).lean();
  if (booking.status === 'PENDING') {
    const { payment } = await ctx.createPendingPayment(entry.type, entry.id, user);
    entry.paymentId = id(payment, 'payment');
    const expiredAt = new Date(Date.now() - 60_000);
    await Model.collection.updateOne({ _id: booking._id }, {
      $set: { createdAt: new Date(Date.now() - 11 * 60_000), holdExpiresAt: expiredAt },
    });
    const file = entry.type === 'flight' ? 'flight-bookings/flight-bookings.service.js' : 'hotel-bookings/hotel-bookings.service.js';
    const name = entry.type === 'flight' ? 'FlightBookingsService' : 'HotelBookingsService';
    await service(ctx, file, name).expireOverdueHolds();
  }
  const refreshed = await Model.findById(entry.id).lean();
  assert(refreshed.status === 'EXPIRED', `${key} expiry must release inventory through maintenance`);
  const payment = await models(ctx).Payment.findOne({ [entry.type === 'flight' ? 'flightBookingId' : 'hotelBookingId']: refreshed._id }).lean();
  assert(payment?.stripePaymentIntentId?.startsWith('pi_') && payment.status === 'FAILED', `${key} real pending Stripe intent must be cancelled on expiry`);
  Object.assign(entry, { status: 'EXPIRED', stripePaymentIntentId: payment.stripePaymentIntentId, paymentId: payment._id.toString() });
  await ctx.save();
}

export async function seedBookingsAndReviews(ctx) {
  ctx.state.bookings ??= {};
  ctx.state.reviews ??= {};
  for (const [key, owner, flight] of [
    ['FB1', 'U1', 'F4'], ['FB3', 'U2', 'F4'], ['FB4', 'U6', 'F9'],
    ['FB5', 'U2', 'F5'], ['FB2', 'U1', 'F4'], ['FB6', 'U1', 'F6'],
  ]) {
    await holdFlight(ctx, key, owner, flight);
    await pay(ctx, key);
  }
  assert(ctx.state.bookings.FB3.totalAmount === 100000, 'FB3 must total exactly EGP 1000');
  await cancel(ctx, 'FB2');
  const pastFlight = await models(ctx).Flight.findById(id(ctx.state.flights.F6, 'flight')).lean();
  if (pastFlight.status !== 'DEPARTED') {
    const departureAt = new Date(`${ctx.date(-3)}T10:00:00.000Z`), arrivalAt = new Date(`${ctx.date(-3)}T15:00:00.000Z`);
    await ctx.connection.transaction(async (session) => {
      await models(ctx).Flight.updateOne({ _id: pastFlight._id }, {
        $set: { departureAt, arrivalAt, departureLocalDate: ctx.date(-3), status: 'DEPARTED' },
      }, { session, runValidators: true });
      await models(ctx).FlightBooking.updateOne({ _id: ctx.state.bookings.FB6.id }, {
        $set: { 'segments.0.departureAt': departureAt, 'segments.0.arrivalAt': arrivalAt, lastDepartureAt: departureAt },
      }, { session, runValidators: true });
    });
    Object.assign(ctx.state.flights.F6, { status: 'DEPARTED', departureAt: departureAt.toISOString(), arrivalAt: arrivalAt.toISOString() });
  }
  await service(ctx, 'flight-bookings/flight-bookings.service.js', 'FlightBookingsService').completeDepartedBookings();
  const completedFlightBooking = await models(ctx).FlightBooking.findById(ctx.state.bookings.FB6.id).lean();
  assert(completedFlightBooking.status === 'COMPLETED', 'FB6 must complete in the database after F6 is backdated');
  Object.assign(ctx.state.bookings.FB6, { status: completedFlightBooking.status,
    segments: completedFlightBooking.segments, lastDepartureAt: completedFlightBooking.lastDepartureAt });
  ctx.state.bookings.FB6.historicalBootstrap = 'Real Stripe test payment, then synthetic historical flight/segment dates and ordinary completion maintenance.';
  await ctx.save();
  await holdFlight(ctx, 'FB7', 'U2', 'F4');
  await expire(ctx, 'FB7');
  await historicalStay(ctx, 'HB1', 'U1', 3);
  for (const [key, owner, room, from, to] of [
    ['HB2', 'U1', 'R1', 20, 22], ['HB4', 'U2', 'R8', 5, 6],
    ['HB5', 'U2', 'R4', 6, 7], ['HB6', 'U1', 'R2', 25, 26],
  ]) {
    await holdHotel(ctx, key, owner, room, from, to);
    await pay(ctx, key);
  }
  assert(ctx.state.bookings.HB4.totalPrice === 90000, 'HB4 must total exactly EGP 900');
  await cancel(ctx, 'HB6');
  await holdHotel(ctx, 'HB3', 'U2', 'R3', 24, 25);
  await expire(ctx, 'HB3');
  ctx.state.reviews.RV1 ??= [];
  for (let index = 0; index < 11; index++) {
    const owner = index === 0 ? 'U5' : `RV${String(index).padStart(2, '0')}`;
    const key = `RV-STAY-${String(index + 1).padStart(2, '0')}`;
    await historicalStay(ctx, key, owner, 50 + index * 2);
    if (!ctx.state.reviews.RV1.some((review) => review.accountKey === owner)) {
      const user = await account(ctx, owner);
      const review = await ctx.api('POST', `/hotel-bookings/${ctx.state.bookings[key].id}/review`, {
        rating: index % 3 === 0 ? 5 : 4,
        comment: `Synthetic evaluation stay ${index + 1}: clean room and helpful staff.`,
      }, user.token);
      const entry = { ...record(review, 'review'), userId: user.id, accountKey: owner,
        hotelBookingId: ctx.state.bookings[key].id };
      const createdAt = new Date(`${ctx.date(-49 - index * 2)}T14:00:00.000Z`);
      const document = await models(ctx).Review.findById(entry.id).lean();
      await models(ctx).Review.collection.updateOne({ _id: document._id }, { $set: { createdAt, updatedAt: createdAt } });
      entry.createdAt = createdAt.toISOString();
      ctx.state.reviews.RV1.push(entry);
      await ctx.save();
    }
  }
  const hb4User = await account(ctx, 'U2');
  const hb4Quote = await ctx.api('GET', `/hotel-bookings/${ctx.state.bookings.HB4.id}/cancellation-quote`, undefined, hb4User.token);
  const fb3Quote = await ctx.api('GET', `/flight-bookings/${ctx.state.bookings.FB3.id}/cancellation-quote`, undefined, hb4User.token);
  assert(fb3Quote.refundAmount === 50000, 'FB3 cancellation preview must refund exactly EGP 500');
  assert(hb4Quote.refundAmount === 45000, 'HB4 cancellation preview must refund exactly EGP 450');
  // Evaluation D is normally tomorrow during preparation. The exact monetary
  // fallback is validated again by the runner against D before the slot.
  ctx.state.fallbackQuotes = { FB3: fb3Quote, HB4: hb4Quote,
    evaluationExpected: { FB3Minor: 50000, HB4Minor: 45000 } };
  await refreshHolds(ctx);
  await ctx.save();
}

/** Read-only assertions suitable for the seed runner's final readiness report. */
export async function verifyHotelsAndBookings(ctx) {
  const check = [];
  const Hotel = models(ctx).Hotel, Room = models(ctx).Room, HotelBooking = models(ctx).HotelBooking;
  const hotel = await Hotel.findById(ctx.state.hotels.H1.id).lean();
  assert(hotel.photos.length === 3 && hotel.checkInTime === '14:00' && hotel.checkOutTime === '12:00', 'H1 photos and check-in/out policies');
  check.push('H1 has three photos, official Cairo reference and 14:00/12:00 policies');
  assert(await Room.countDocuments({ hotelId: hotel._id }) === 8, 'H1 must have exactly eight evaluation rooms');
  const r6 = await Room.findById(ctx.state.rooms.R6.id).lean();
  assert(!await HotelBooking.exists({ 'rooms.roomId': r6._id }), 'R6 must never have been reserved');
  const hb1 = await HotelBooking.findById(ctx.state.bookings.HB1.id).lean();
  assert(hb1.status === 'COMPLETED' && hb1.checkOut < ctx.evaluationDate, 'HB1 completed history');
  assert(!await models(ctx).Review.exists({ hotelBookingId: hb1._id }), 'HB1 must have no review');
  check.push('R6 remains deletable; R7 has real paid history; HB1 is completed and unreviewed');
  const reviews = await models(ctx).Review.find({ hotelId: hotel._id }).lean();
  assert(reviews.length >= 11 && new Set(reviews.map(review => review.userId.toString())).size >= 11, 'RV1 needs eleven different authors');
  assert(reviews.some(review => review.userId.toString() === ctx.state.accounts.U5.id), 'RV1 must contain U5');
  assert(!await models(ctx).Review.exists({ hotelId: ctx.state.hotels.H2.id }), 'H2 must remain unrated');
  check.push('RV1 has eleven distinct users including U5; H2 remains unrated');
  for (const [key, expected] of Object.entries({ FB1: 'CONFIRMED', FB2: 'CANCELLED', FB3: 'CONFIRMED', FB4: 'CONFIRMED',
    FB5: 'CONFIRMED', FB6: 'COMPLETED', FB7: 'EXPIRED', HB1: 'COMPLETED', HB2: 'CONFIRMED', HB3: 'EXPIRED',
    HB4: 'CONFIRMED', HB5: 'CONFIRMED', HB6: 'CANCELLED' })) {
    const entry = ctx.state.bookings[key];
    const Model = key.startsWith('FB') ? models(ctx).FlightBooking : HotelBooking;
    const booking = await Model.findById(entry.id).lean();
    assert(booking?.status === expected && booking.currency === 'EGP', `${key} status/currency`);
    if (!['EXPIRED', 'PENDING'].includes(expected)) {
      const payment = await models(ctx).Payment.findById(booking.paymentId).lean();
      assert(payment?.stripePaymentIntentId?.startsWith('pi_') && ['SUCCEEDED', 'REFUNDED'].includes(payment.status), `${key} real succeeded Stripe payment`);
    }
  }
  for (const review of reviews) {
    const booking = await HotelBooking.findById(review.hotelBookingId).lean();
    const payment = booking && await models(ctx).Payment.findById(booking.paymentId).lean();
    assert(booking?.status === 'COMPLETED' && payment?.stripePaymentIntentId?.startsWith('pi_') && payment.status === 'SUCCEEDED', 'Every RV1 review needs a genuinely paid completed stay');
  }
  check.push('FB1–FB7 and HB1–HB6 match the seed list; all paid history retains real Stripe test records');
  const f3 = ctx.state.flights.F3;
  const cabin = await models(ctx).CabinInventory.findById(f3.economyCabinId).lean();
  assert(cabin.totalSeats - cabin.bookedSeats - cabin.heldSeats === 1, 'F3 must retain exactly one available seat');
  const u5Id = ctx.state.accounts.U5.id;
  assert(!await models(ctx).FlightBooking.exists({ userId: u5Id, status: 'CONFIRMED', lastDepartureAt: { $gt: new Date() } }), 'U5 cannot have upcoming confirmed flights');
  assert(!await HotelBooking.exists({ userId: u5Id, status: 'CONFIRMED', checkOut: { $gt: ctx.date(0) } }), 'U5 cannot have upcoming confirmed hotel stays');
  check.push('F3 has its last seat; disposable U5 has no upcoming confirmed booking');
  return check;
}

export async function refreshHolds(ctx) {
  ctx.state.bookings ??= {};
  const existing = ctx.state.bookings['HOLD-F5'];
  if (existing) {
    const booking = await models(ctx).FlightBooking.findById(existing.id).lean();
    if (booking?.status === 'PENDING') {
      await models(ctx).FlightBooking.updateOne({ _id: booking._id }, { $set: { holdExpiresAt: new Date(Date.now() - 1000) } });
      await service(ctx, 'flight-bookings/flight-bookings.service.js', 'FlightBookingsService').expireOverdueHolds();
    }
    assert(!booking || ['PENDING', 'EXPIRED'].includes(booking.status), 'HOLD-F5 was used; reset the evaluation database before reseeding');
    delete ctx.state.bookings['HOLD-F5'];
  }
  const hold = await holdFlight(ctx, 'HOLD-F5', 'U2', 'F5');
  assert(hold.status === 'PENDING' && new Date(hold.holdExpiresAt) > new Date(), 'HOLD-F5 must have a fresh ten-minute hold');
  ctx.state.holdsRefreshedAt = new Date().toISOString();
  await ctx.save();
}
