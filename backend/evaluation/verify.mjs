// Independent, read-only evaluation readiness inspection. No seed function is
// imported, no lifecycle is advanced, and no expired fixture is repaired here.
import { readFile, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../package.json', import.meta.url));
class Pending extends Error {}
const check = (condition, message) => { if (!condition) throw new Error(message); };
const pending = (message) => { throw new Pending(message); };
const keyOf = (entry) => String(entry?.id ?? entry?._id ?? entry?.commentId ?? entry?.reviewId ?? entry?.reportId
  ?? entry?.flightBookingId ?? entry?.hotelBookingId ?? entry?.roomId ?? entry?.postId ?? entry?.flightId
  ?? entry?.hotelId ?? entry?.itineraryId ?? entry?.userId ?? '');
const same = (a, b) => String(a ?? '') === String(b ?? '');
const dateOnly = (value) => value ? new Date(value).toISOString().slice(0, 10) : '';
const activeSeatCount = (cabin) => cabin.totalSeats - cabin.bookedSeats - cabin.heldSeats;
const exists = async (path) => { try { return (await stat(path)).isFile(); } catch { return false; } };

/** Workbook-derived rows only; do not infer IDs from requirement prose. */
export function sourceRows(requirements) {
  const rows = requirements['Seed List'] ?? requirements.seedList ?? requirements.rows ?? requirements;
  check(Array.isArray(rows), 'The committed evaluation requirements must contain Seed List rows');
  const normalized = rows.filter(row => row.seedId || (row.row >= 5 && row.cells?.A)).map(row => ({
    seedId: row.seedId ?? row.cells.A, row: row.row,
    requiredData: row.requiredData ?? row.cells?.D ?? '',
  }));
  check(normalized.length === 81 && new Set(normalized.map(row => row.seedId)).size === 81,
    'The official evaluation Seed List must have exactly 81 distinct rows');
  return normalized;
}

const stripeId = value => typeof value === 'string' ? value : value?.id;
const minorAmount = value => Math.round(value * 100);

/** Provider truth includes the latest Charge: a succeeded PaymentIntent stays succeeded after a refund. */
export function assertPaymentEvidence(booking, payment, intent, type, charge, refundEvidence = []) {
  const minor = type === 'flight' ? booking.totalAmount : booking.totalPrice;
  check(payment && same(payment._id, booking.paymentId), 'Booking has no matching Payment record');
  check(same(payment.userId, booking.userId), 'Payment owner differs from booking owner');
  check(payment.bookingType === type && same(payment[`${type}BookingId`], booking._id), 'Payment points at another booking');
  check(payment.currency === 'EGP' && booking.currency === 'EGP' && typeof payment.amount === 'number'
    && Number.isSafeInteger(minor) && minor > 0 && Math.abs(payment.amount * 100 - minor) < 0.000001,
    'Booking and Payment EGP amounts differ');
  check(['SUCCEEDED', 'REFUNDED'].includes(payment.status), 'Paid booking lacks a succeeded/refunded Payment record');
  check(/^pi_[A-Za-z0-9]+$/.test(payment.stripePaymentIntentId), 'PaymentIntent identifier has an invalid format');
  check(intent && intent.id === payment.stripePaymentIntentId && intent.livemode === false,
    'PaymentIntent was not retrieved from genuine Stripe test mode');
  check(intent.status === 'succeeded' && intent.currency === 'egp' && intent.amount === minor
    && intent.amount_received === minor, 'Stripe status, currency or received amount differs from booking');
  check(charge && /^ch_[A-Za-z0-9]+$/.test(charge.id) && stripeId(intent.latest_charge) === charge.id,
    'Latest genuine Stripe Charge was not retrieved for this PaymentIntent');
  check(charge.livemode === false && stripeId(charge.payment_intent) === intent.id,
    'Stripe Charge is live mode or belongs to another PaymentIntent');
  check(charge.status === 'succeeded' && charge.paid === true && charge.captured === true
    && charge.currency === 'egp' && charge.amount === minor && charge.amount_captured === minor,
    'Stripe Charge is not fully captured for the booking amount');
  check(Number.isSafeInteger(charge.amount_refunded) && charge.amount_refunded >= 0 && charge.amount_refunded <= minor
    && charge.refunded === (charge.amount_refunded === minor), 'Stripe Charge refunded amount/flag is inconsistent');
  check(['CONFIRMED', 'COMPLETED', 'CANCELLED'].includes(booking.status), 'Payment evidence needs a paid seed booking status');
  if (booking.status !== 'CANCELLED') {
    check(payment.status === 'SUCCEEDED' && charge.amount_refunded === 0 && refundEvidence.length === 0
      && !booking.refundId && !(booking.refundAmount ?? 0) && !booking.refundDue,
      'Confirmed/Completed seed booking has refunded money or inconsistent refund/payment state');
    return;
  }

  const expected = booking.refundAmount ?? 0;
  check(Number.isSafeInteger(expected) && expected >= 0 && expected <= minor, 'Cancelled booking refund amount is invalid');
  check(!booking.refundDue, 'Cancelled booking still has an unsettled refund');
  let refunded = 0;
  const seen = new Set();
  for (const { stored, actual } of refundEvidence) {
    check(stored && actual && !seen.has(actual.id), 'Refund evidence is missing or duplicated');
    seen.add(actual.id);
    check(same(stored.paymentId, payment._id) && same(stored.userId, booking.userId)
      && stored.bookingType === type && same(stored[`${type}BookingId`], booking._id), 'Stored refund owner/payment/booking links differ');
    check(stored.status === 'REFUNDED' && stored.currency === 'EGP' && stored.stripePaymentIntentId === intent.id
      && /^re_[A-Za-z0-9]+$/.test(stored.stripeRefundId) && actual.id === stored.stripeRefundId,
    'Stored refund status/currency/provider identifiers differ');
    const amount = minorAmount(stored.amount);
    check(typeof stored.amount === 'number' && Math.abs(stored.amount * 100 - amount) < 0.000001
      && Number.isSafeInteger(amount) && amount > 0 && actual.status === 'succeeded' && actual.currency === 'egp'
      && actual.amount === amount && stripeId(actual.payment_intent) === intent.id && stripeId(actual.charge) === charge.id,
    'Actual Stripe Refund amount/status/currency/Charge differs from its stored record');
    refunded += amount;
  }
  check(refunded === expected && charge.amount_refunded === expected,
    'Actual Stripe Charge refunds differ from the cancelled booking and recorded successful Refunds');
  check(expected === 0 ? !booking.refundId && refundEvidence.length === 0
    : refundEvidence.some(({ stored }) => same(stored._id, booking.refundId)),
    'Cancelled booking refundId does not identify a verified Refund record');
  check(payment.status === (expected === minor ? 'REFUNDED' : 'SUCCEEDED'),
    'Payment status differs from the actual full/partial cancellation refund');
}

/** Read-only SDK calls only. Expansion is preferred; older SDK responses can retrieve the Charge separately. */
export async function retrievePaymentEvidence(stripe, booking, payment, type, storedRefunds = []) {
  if (!stripe?.paymentIntents?.retrieve) pending('Genuine Stripe test client unavailable');
  let intent;
  try { intent = await stripe.paymentIntents.retrieve(payment.stripePaymentIntentId, { expand: ['latest_charge'] }); }
  catch { pending('Stripe could not retrieve a recorded PaymentIntent; retry the read-only verification'); }
  const chargeId = stripeId(intent.latest_charge);
  check(chargeId, 'Succeeded PaymentIntent has no latest Stripe Charge');
  let charge = typeof intent.latest_charge === 'object' ? intent.latest_charge : null;
  if (!charge || typeof charge.amount_refunded !== 'number') {
    if (!stripe.charges?.retrieve) pending('Genuine Stripe Charge retrieval unavailable');
    try { charge = await stripe.charges.retrieve(chargeId); }
    catch { pending('Stripe could not retrieve the latest Charge; retry the read-only verification'); }
  }
  const related = storedRefunds.filter(refund => same(refund.paymentId, payment._id)
    || refund.stripePaymentIntentId === intent.id
    || (refund.bookingType === type && same(refund[`${type}BookingId`], booking._id)));
  const refunds = [];
  for (const stored of related) {
    if (!stripe.refunds?.retrieve) pending('Genuine Stripe Refund retrieval unavailable');
    let actual;
    try { actual = await stripe.refunds.retrieve(stored.stripeRefundId); }
    catch { pending('Stripe could not retrieve a recorded Refund; retry the read-only verification'); }
    refunds.push({ stored, actual });
  }
  assertPaymentEvidence(booking, payment, intent, type, charge, refunds);
  return { intent, charge, refunds };
}

/** Time-sensitive rows expire naturally and must become pending again. */
export function timedFixtureStatus(kind, fixture, now = new Date()) {
  if (kind === 'lock') return fixture?.failedLoginAttempts === 5 && new Date(fixture.lockedUntil) > now;
  if (kind === 'hold') return fixture?.status === 'PENDING' && new Date(fixture.holdExpiresAt) > now;
  if (kind === 'session') return Boolean(fixture && !fixture.revokedAt && new Date(fixture.expiresAt) > now
    && new Date(fixture.lastActivityAt).getTime() < now.getTime() - 30 * 60_000);
  return false;
}

export async function verifyEvaluation(ctx) {
  const requirements = ctx.requirements ?? JSON.parse(await readFile(new URL('./requirements.json', import.meta.url), 'utf8'));
  const originalRows = sourceRows(requirements);
  const M = ctx.connection.models, state = ctx.state, now = new Date();
  const all = {};
  for (const name of ['User', 'ModeratorAssignment', 'Airline', 'Flight', 'CabinInventory', 'Airport', 'Hotel', 'Room',
    'RoomAvailability', 'FlightBooking', 'HotelBooking', 'Payment', 'Refund', 'Review', 'Itinerary', 'BlogPost',
    'Comment', 'Like', 'Report', 'AuditLog', 'Notification', 'AuthSession', 'ExchangeRate']) {
    check(M[name], `Missing application model ${name}`);
    const query = M[name].find({});
    if (name === 'User') query.select('+failedLoginAttempts +lockedUntil');
    all[name] = await query.lean().exec();
  }
  const get = (name, group, key) => {
    const stored = state[group]?.[key];
    check(stored, `Private state is missing ${key}`);
    const found = all[name].find(row => same(row._id, keyOf(stored)));
    check(found, `${key} is missing from the evaluation database`);
    return found;
  };
  const user = key => get('User', 'accounts', key);
  const hotel = key => get('Hotel', 'hotels', key);
  const room = key => get('Room', 'rooms', key);
  const flight = key => get('Flight', 'flights', key);
  const itinerary = key => get('Itinerary', 'itineraries', key);
  const post = key => get('BlogPost', 'posts', key);
  const booking = key => get(key.startsWith('FB') || key === 'HOLD-F5' ? 'FlightBooking' : 'HotelBooking', 'bookings', key);
  const cabin = (flightKey) => {
    const found = all.CabinInventory.find(row => same(row.flightId, flight(flightKey)._id) && row.cabinClass === 'ECONOMY');
    check(found, `${flightKey} has no Economy cabin`);
    return found;
  };
  const own = (entry, owner, label) => check(same(entry.userId, user(owner)._id), `${label} has the wrong immutable owner`);
  const assignment = (moderator, providerType, provider) => {
    const rows = all.ModeratorAssignment.filter(row => same(row.moderatorId, user(moderator)._id));
    check(rows.length === 1 && same(rows[0][`${providerType}Id`], provider._id)
      && !rows[0][`${providerType === 'airline' ? 'hotel' : 'airline'}Id`], `${moderator} is not assigned to exactly the required provider`);
  };
  const availability = (key) => {
    const value = all.RoomAvailability.find(row => same(row.roomId, room(key)._id));
    check(value, `${key} lacks availability`);
    return value;
  };
  const roomsFree = (key, start, end) => {
    const value = availability(key), startDate = ctx.date(start), endDate = ctx.date(end);
    check(room(key).isActive && value.bookableRanges.some(range => range.startDate <= startDate && range.endDate >= endDate), `${key} is not open for the full stay`);
    check(!value.blockedRanges.some(range => range.startDate < endDate && range.endDate > startDate), `${key} overlaps blocked dates`);
    check(!value.bookedRanges.some(range => range.startDate < endDate && range.endDate > startDate
      && (range.status === 'BOOKED' || (range.status === 'HELD' && new Date(range.holdExpiresAt) > now))), `${key} overlaps an active reservation`);
  };
  const verifyBooking = (key, owner, status, providerKey) => {
    const value = booking(key); own(value, owner, key);
    check(value.status === status && value.currency === 'EGP', `${key} status/currency differs from seed list`);
    if (providerKey?.startsWith('F')) check(value.segments.length === 1 && same(value.segments[0].flightId, flight(providerKey)._id), `${key} references another flight`);
    if (providerKey?.startsWith('H')) check(same(value.hotelId, hotel(providerKey)._id), `${key} references another hotel`);
    return value;
  };

  // Independently verify EVERY persisted paid/history booking, including review
  // stays rather than just the fourteen named booking rows.
  const payments = new Map(all.Payment.map(value => [value._id.toString(), value]));
  const stripeResults = new Map();
  const paidBookings = ['FlightBooking', 'HotelBooking'].flatMap(name => all[name]
    .filter(row => ['CONFIRMED', 'COMPLETED', 'CANCELLED'].includes(row.status))
    .map(value => ({ type: name === 'FlightBooking' ? 'flight' : 'hotel', value })));
  for (let start = 0; start < paidBookings.length; start += 4) {
    await Promise.all(paidBookings.slice(start, start + 4).map(async ({ type, value }) => {
      try {
        const payment = payments.get(String(value.paymentId));
        check(payment?.stripePaymentIntentId, 'Paid booking has no PaymentIntent record');
        await retrievePaymentEvidence(ctx.stripe, value, payment, type, all.Refund);
        stripeResults.set(value._id.toString(), { status: 'ready', detail: 'Genuine Stripe latest Charge, unrefunded balance and recorded cancellation Refunds match' });
      } catch (error) {
        stripeResults.set(value._id.toString(), { status: error instanceof Pending ? 'pending' : 'failed', detail: error.message });
      }
    }));
  }
  const requirePaid = value => {
    const result = stripeResults.get(value._id.toString());
    check(result, 'Booking has not been independently checked against Stripe');
    if (result.status === 'pending') pending(result.detail);
    check(result.status === 'ready', result.detail);
  };
  const handlers = {};
  handlers.REF = async () => {
    const categories = [['Country', 'countries', 'code'], ['City', 'cities', 'cityId'], ['Airport', 'airports', 'code'],
      ['Attraction', 'attractions', 'attractionId'], ['Currency', 'currencies', 'code']];
    for (const [name, group, key] of categories) {
      const supplied = ctx.refs?.[group];
      if (!Array.isArray(supplied) || !supplied.length) pending(`Official ${group} source records are needed to compare original IDs`);
      const persisted = await M[name].find({}).lean().exec();
      for (const ref of supplied) {
        const found = persisted.find(row => same(row[key], ref[key]));
        check(found, `Official ${group} record is absent`);
        for (const field of Object.keys(ref).filter(field => !['_id', 'id', 'createdAt', 'updatedAt', '__v'].includes(field))) {
          if (ref[field] !== undefined && typeof ref[field] !== 'object') check(same(found[field], ref[field]), `Official ${group} identity fields differ`);
        }
      }
    }
    for (const code of ['CAI', 'LXR']) {
      const airport = all.Airport.find(row => row.code === code);
      check(airport?.timeZone, `${code} needs its official IANA zone`);
      new Intl.DateTimeFormat('en', { timeZone: airport.timeZone }).format(now);
    }
    return 'Official reference IDs and source fields match the supplied catalogs';
  };
  handlers.CFG = async () => {
    const currency = require('./dist/flight-bookings/flight-booking.rules.js').PLATFORM_CURRENCY;
    check(currency === 'EGP', 'Compiled application platform currency is not EGP');
    const evidence = ctx.evidence?.configuration;
    if (!evidence?.stripeTest || !evidence?.fxConfigured || !evidence?.backendSecretsOnly || !ctx.evidence?.webhookForwarding?.active)
      pending('EGP compiled; still record backend-only service configuration and an active Stripe CLI forwarding check');
    return 'EGP, test Stripe/FX configuration and active webhook forwarding explicitly checked';
  };
  const roles = { A1: 'ADMIN', U1: 'USER', U2: 'USER', U3: 'USER', U4: 'USER', U5: 'USER', U6: 'USER', U7: 'USER',
    M1: 'AIRLINE_MODERATOR', M2: 'AIRLINE_MODERATOR', M3: 'HOTEL_MODERATOR', M4: 'HOTEL_MODERATOR', M5: 'AIRLINE_MODERATOR' };
  for (const [key, role] of Object.entries(roles)) handlers[key] = async () => {
    const value = user(key);
    check(value.role === role && value.status === (key === 'U3' ? 'SUSPENDED' : 'ACTIVE'), `${key} role/status differs from seed list`);
    if (key === 'U4') {
      if (!timedFixtureStatus('lock', value, now)) pending('Re-apply the five-failure, fifteen-minute U4 lock immediately before the slot');
      return `Locked now; expires ${new Date(value.lockedUntil).toISOString()}`;
    }
    if (key === 'U1') {
      check(value.preferredCurrency === 'EGP', 'U1 preferred currency must be EGP');
      requirePaid(verifyBooking('FB1', 'U1', 'CONFIRMED', 'F4'));
      requirePaid(verifyBooking('HB2', 'U1', 'CONFIRMED', 'H1'));
      for (const item of ['I1', 'I2', 'I3', 'I4', 'I5']) own(itinerary(item), key, item);
      for (const item of ['P1', 'P2']) own(post(item), key, item);
    }
    if (key === 'U2') {
      for (const item of ['I3c', 'I7']) own(itinerary(item), key, item);
      own(post('P3'), key, 'P3');
      for (const item of ['FB3', 'FB5', 'FB7', 'HB4', 'HB5']) own(booking(item), key, item);
      for (const other of [...all.Itinerary, ...all.BlogPost, ...all.FlightBooking, ...all.HotelBooking]
        .filter(entry => same(entry.userId, user('U1')._id))) check(!same(other.userId, value._id), 'U2 owns a U1 resource');
    }
    if (key === 'U5') {
      check(!all.FlightBooking.some(row => same(row.userId, value._id) && row.status === 'CONFIRMED' && new Date(row.lastDepartureAt) > now), 'U5 has an upcoming confirmed flight');
      check(!all.HotelBooking.some(row => same(row.userId, value._id) && row.status === 'CONFIRMED' && row.checkOut > dateOnly(now)), 'U5 has an upcoming confirmed stay');
      own(post('P15'), key, 'P15'); own(itinerary('I6'), key, 'I6');
      check(post('P15').status === 'PUBLISHED' && itinerary('I6').visibility === 'PUBLIC', 'U5 content must start public');
      check(all.Review.some(row => same(row.userId, value._id) && same(row.hotelId, hotel('H1')._id)), 'U5 needs an RV1 review');
      check(all.Comment.some(row => same(row.userId, value._id) && same(row.postId, post('P2')._id)), 'U5 needs a comment on P2');
    }
    if (key === 'U6') { requirePaid(verifyBooking('FB4', key, 'CONFIRMED', 'F9')); check(all.BlogPost.some(row => same(row.userId, value._id) && row.status === 'PUBLISHED'), 'U6 needs a published post'); }
    if (key === 'U7' && !state.accounts.U7.password) pending('Keep U7 current password in the private credential sheet');
    const provider = { M1: ['airline', 'AL1'], M2: ['airline', 'AL2'], M3: ['hotel', 'H1'], M4: ['hotel', 'H2'], M5: ['airline', 'AL4'] }[key];
    if (provider) assignment(key, provider[0], provider[0] === 'hotel' ? hotel(provider[1]) : get('Airline', 'airlines', provider[1]));
    return `${key} persisted role, status and required ownership match`;
  };
  handlers['NEW-MOD'] = async () => {
    const prepared = state.livePreparation ?? ctx.evidence?.livePreparation;
    if (!prepared?.registrationEmail || !prepared?.moderatorEmail || !prepared?.temporaryPassword) pending('Prepare private unused registration/moderator emails and temporary password');
    check(!all.User.some(row => [prepared.registrationEmail, prepared.moderatorEmail].includes(row.email)), 'A live-created account email is already used');
    return 'Unused live registration/moderator addresses and temporary password prepared privately';
  };
  handlers['ACC-LIST'] = async () => { check(all.User.length >= 11 && new Set(all.User.map(row => row.role)).size === 4, 'Need at least eleven accounts across all four roles'); return 'Account pagination volume and four roles present'; };
  handlers.S1 = async () => {
    const prepared = state.sessions?.S1;
    const value = all.AuthSession.find(row => same(row._id, prepared?.sessionId) && same(row.userId, user('U2')._id));
    if (!prepared?.token || !timedFixtureStatus('session', value, now)) pending('Re-create the private U2 inactive-session cookie with activity older than thirty minutes');
    return 'Private U2 cookie prepared and DB last activity is older than thirty minutes; no request sent with it';
  };
  for (const [key, moderator] of [['AL1', 'M1'], ['AL2', 'M2'], ['AL4', 'M5']]) handlers[key] = async () => {
    const value = get('Airline', 'airlines', key); check(value.isActive, `${key} is inactive`); assignment(moderator, 'airline', value);
    if (key === 'AL1') {
      check(value.logo, 'AL1 needs one logo');
      check(value.baggagePolicy.pricePerExtraBag === 20000 && value.baggagePolicy.maxExtraBagsPerPassenger === 2, 'AL1 extra bag policy differs from EGP 200/max two');
      check([7, 3, 1].every((days, index) => value.cancellationTiers.some(tier => tier.daysBeforeDeparture === days && tier.refundPercentage === [100, 50, 20][index])), 'AL1 cancellation tiers differ');
    }
    return `${key} active and exclusively assigned to ${moderator}`;
  };
  handlers['AL3 / H3'] = async () => {
    check(!state.airlines?.AL3 && !state.hotels?.H3, 'Providers intended for live creation were seeded');
    if (!ctx.evidence?.liveProviderInputs?.prepared) pending('Prepare private unused airline code/name, hotel address and image for live provider creation');
    return 'Live provider creation inputs prepared; AL3/H3 remain unseeded';
  };
  const flightSpec = { F1: ['AL1', 'CAI', 'LXR', 5], F2: ['AL1', 'LXR', 'CAI', 9], F3: ['AL1', null, null, null],
    F4: ['AL1', null, null, 5], F5: ['AL1', null, null, null], F6: ['AL1', null, null, null],
    F7: ['AL1', null, null, null], F8: ['AL2', null, null, null], F9: ['AL4', null, null, null] };
  for (const [key, [airlineKey, from, to, offset]] of Object.entries(flightSpec)) handlers[key] = async () => {
    const value = flight(key); check(same(value.airlineId, get('Airline', 'airlines', airlineKey)._id), `${key} airline differs`);
    const departure = all.Airport.find(row => same(row._id, value.departureAirportId));
    const arrival = all.Airport.find(row => same(row._id, value.arrivalAirportId));
    check(departure && arrival, `${key} airport reference is missing`);
    if (from) check(departure.code === from && arrival.code === to, `${key} route differs`);
    if (offset !== null) check(value.departureLocalDate === ctx.date(offset), `${key} evaluation-date offset differs`);
    if (key === 'F6') { check(value.status === 'DEPARTED' && new Date(value.departureAt) < now, 'F6 must be past Departed'); requirePaid(verifyBooking('FB6', 'U1', 'COMPLETED', key)); }
    else check(value.status === 'SCHEDULED' && new Date(value.departureAt) > now, `${key} must remain future Scheduled`);
    if (['F3', 'F4', 'F5'].includes(key)) check(!(departure.code === 'CAI' && arrival.code === 'LXR'), `${key} must not be on the primary CAI–LXR route`);
    if (['F1', 'F2'].includes(key)) {
      const economy = cabin(key), business = all.CabinInventory.find(row => same(row.flightId, value._id) && row.cabinClass === 'BUSINESS');
      check(economy.price === 100000 && economy.baggageAllowanceCount === 1 && economy.baggageMaxWeightKg === 23 && activeSeatCount(economy) >= 10, `${key} Economy fare, baggage or availability differs`);
      check(business?.price === 200000, `${key} Business must cost EGP 2000`);
    }
    if (key === 'F3') check(activeSeatCount(cabin(key)) === 1, 'F3 must have exactly one Economy seat available');
    if (key === 'F7') check(departure.timeZone !== arrival.timeZone && state.timeZoneEvidence, 'F7 needs distinct zones and saved UTC/local evidence');
    if (key === 'F4') { requirePaid(verifyBooking('FB1', 'U1', 'CONFIRMED', key)); requirePaid(verifyBooking('FB3', 'U2', 'CONFIRMED', key)); }
    if (key === 'F5') requirePaid(verifyBooking('FB5', 'U2', 'CONFIRMED', key));
    if (key === 'F9') requirePaid(verifyBooking('FB4', 'U6', 'CONFIRMED', key));
    return `${key} route, provider, dates and inventory match`;
  };
  handlers['F10 / F11'] = async () => {
    const outbound = flight('F10'), inbound = flight('F11');
    check(same(outbound.airlineId, get('Airline', 'airlines', 'AL2')._id) && same(inbound.airlineId, outbound.airlineId), 'F10/F11 airline differs');
    const cai = all.Airport.find(row => row.code === 'CAI');
    check(same(outbound.arrivalAirportId, cai?._id) && same(inbound.departureAirportId, cai?._id)
      && same(outbound.departureAirportId, inbound.arrivalAirportId) && !same(outbound.departureAirportId, cai?._id), 'F10/F11 must be reciprocal flights into Cairo');
    check(outbound.departureLocalDate === ctx.date(5) && inbound.departureLocalDate === ctx.date(8), 'F10/F11 D offsets differ');
    return 'AL2 inbound Cairo D+5 and reciprocal return D+8 present';
  };
  handlers['HOLD-F5'] = async () => {
    const value = booking('HOLD-F5');
    check(same(value.segments[0].flightId, flight('F5')._id), 'Hold refers to another flight');
    if (!timedFixtureStatus('hold', value, now)) pending('Re-create HOLD-F5 through the seed refresh command immediately before FLT-S08');
    return `Pending F5 hold active now; expires ${new Date(value.holdExpiresAt).toISOString()}`;
  };
  for (const [key, owner, status, provider] of [
    ['FB1', 'U1', 'CONFIRMED', 'F4'], ['FB2', 'U1', 'CANCELLED'], ['FB3', 'U2', 'CONFIRMED', 'F4'],
    ['FB4', 'U6', 'CONFIRMED', 'F9'], ['FB5', 'U2', 'CONFIRMED', 'F5'], ['FB6', 'U1', 'COMPLETED', 'F6'], ['FB7', 'U2', 'EXPIRED'],
    ['HB1', 'U1', 'COMPLETED', 'H1'], ['HB2', 'U1', 'CONFIRMED', 'H1'], ['HB3', 'U2', 'EXPIRED'],
    ['HB4', 'U2', 'CONFIRMED', 'H1'], ['HB5', 'U2', 'CONFIRMED', 'H1'], ['HB6', 'U1', 'CANCELLED'],
  ]) handlers[key] = async () => {
    const value = verifyBooking(key, owner, status, provider);
    if (status !== 'EXPIRED') requirePaid(value);
    if (key === 'FB3') check(value.totalAmount === 100000 && value.passengers.length === 1 && value.passengers[0].type === 'ADULT' && value.segments[0].cabinClass === 'ECONOMY', 'FB3 must be one adult Economy EGP 1000');
    if (key === 'HB1') check(value.checkOut < ctx.evaluationDate && same(value.rooms[0].roomId, room('R7')._id)
      && !all.Review.some(row => same(row.hotelBookingId, value._id)), 'HB1 must be a completed R7 stay without a review');
    const stays = { HB2: ['R1', 20, 22], HB4: ['R8', 5, 6], HB5: ['R4', 6, 7] };
    if (stays[key]) { const [roomKey, start, end] = stays[key]; check(value.rooms.length === 1 && same(value.rooms[0].roomId, room(roomKey)._id)
      && value.checkIn === ctx.date(start) && value.checkOut === ctx.date(end), `${key} room/date offsets differ`); }
    if (key === 'HB4') check(value.totalPrice === 90000, 'HB4 must total EGP 900');
    if (['FB3', 'HB4'].includes(key)) {
      const type = key === 'FB3' ? 'flight' : 'hotel';
      let quote;
      try { quote = await ctx.api('GET', `/${type}-bookings/${value._id}/cancellation-quote`, undefined, state.accounts.U2.token); }
      catch { pending('Refresh the ordinary U2 session to read the current fallback cancellation quote; inactive S1 cookie was not used'); }
      check(quote.refundAmount === (key === 'FB3' ? 50000 : 45000) && quote.currency === 'EGP', `${key} actual cancellation quote differs from required refund`);
    }
    if (status === 'EXPIRED') {
      const type = key.startsWith('FB') ? 'flight' : 'hotel';
      check(new Date(value.createdAt).getTime() <= now.getTime() - 10 * 60_000, `${key} historical hold must be older than ten minutes`);
      const payment = all.Payment.find(row => same(row[`${type}BookingId`], value._id));
      check(payment?.stripePaymentIntentId && payment.status === 'FAILED', `${key} needs a cancelled pending payment`);
      if (!ctx.stripe) pending('Stripe read-only client is needed to inspect expired PaymentIntent');
      let intent; try { intent = await ctx.stripe.paymentIntents.retrieve(payment.stripePaymentIntentId); } catch { pending('Could not retrieve expired PaymentIntent from Stripe'); }
      check(intent.livemode === false && intent.status === 'canceled', `${key} Stripe PaymentIntent was not actually cancelled`);
      if (type === 'hotel') check(!all.RoomAvailability.some(row => row.bookedRanges.some(range => same(range.hotelBookingId, value._id))), 'Expired hotel rooms were not released');
      if (type === 'flight') for (const segment of value.segments) {
        const inventory = all.CabinInventory.find(row => same(row._id, segment.cabinId));
        const expectedHolds = all.FlightBooking.filter(row => row.status === 'PENDING' && row.segments.some(item => same(item.cabinId, segment.cabinId)))
          .reduce((total, row) => total + row.seatCount, 0);
        check(inventory?.heldSeats === expectedHolds, 'Expired flight seats remain held in inventory');
      }
    }
    return `${key} owner, status and genuine payment/expiry evidence match`;
  };
  handlers.EMPTY = async () => {
    const prepared = state.emptySearch;
    check(prepared, 'An empty search route/date must be recorded');
    const from = all.Airport.find(row => row.code === prepared.departureAirportCode), to = all.Airport.find(row => row.code === prepared.arrivalAirportCode);
    check(from && to && !all.Flight.some(row => same(row.departureAirportId, from._id) && same(row.arrivalAirportId, to._id)
      && row.departureLocalDate === prepared.departureDate && row.status === 'SCHEDULED'), 'Recorded empty route/date contains a flight');
    return 'Recorded official route/date has no scheduled matching flights';
  };
  for (const key of ['H1', 'H2', 'H4']) handlers[key] = async () => {
    const value = hotel(key), cityName = key === 'H4' ? 'Luxor' : 'Cairo';
    check(value.city === cityName && value.countryCode === 'EG' && value.isActive, `${key} official city/status differs`);
    if (key === 'H1') {
      assignment('M3', 'hotel', value); check(value.photos.length === 3 && value.amenities.length && value.starClass,
        'H1 needs three photos, amenities and star class');
      check(value.checkInTime === '14:00' && value.checkOutTime === '12:00', 'H1 check-in/out times differ');
      check([7, 3, 1].every((days, index) => value.cancellationTiers.some(tier => tier.daysBeforeCheckIn === days && tier.refundPercentage === [100, 50, 20][index])), 'H1 cancellation tiers differ');
      for (let number = 1; number <= 8; number++) check(availability(`R${number}`).bookableRanges.some(range => range.startDate <= ctx.date(1) && range.endDate >= ctx.date(30)), `R${number} date coverage differs`);
    }
    if (key === 'H2') { assignment('M4', 'hotel', value); check(!all.Review.some(row => same(row.hotelId, value._id)), 'H2 must have no reviews');
      for (const roomKey of ['H2R1', 'H2R2']) { check(room(roomKey).capacity === 2 && room(roomKey).pricePerNight === 80000, 'H2 room price/occupancy differs'); roomsFree(roomKey, 5, 8); } }
    if (key === 'H4') for (const roomKey of ['H4R1', 'H4R2']) roomsFree(roomKey, 7, 9);
    return `${key} official location and required inventory/policies match`;
  };
  for (let number = 1; number <= 8; number++) handlers[`R${number}`] = async () => {
    const key = `R${number}`, value = room(key); check(same(value.hotelId, hotel('H1')._id) && value.name === `10${number}`, `${key} hotel/name differs`);
    if (number !== 5) check(value.capacity === 2, `${key} occupancy differs`);
    const price = { 1: 1000, 2: 1500, 3: 1200, 6: 2000, 7: 2000, 8: 900 }[number];
    if (price) check(value.pricePerNight === price * 100, `${key} EGP price differs`);
    if ([1, 2, 3].includes(number)) roomsFree(key, 5, 8);
    if (number === 4) check(booking('HB5').status === 'CONFIRMED' && same(booking('HB5').rooms[0].roomId, value._id), 'R4 conflict booking missing');
    if (number === 5) check(availability(key).blockedRanges.some(range => range.startDate <= ctx.date(5) && range.endDate >= ctx.date(8)), 'R5 blocked interval missing');
    if (number === 6) check(!all.HotelBooking.some(row => row.rooms.some(item => same(item.roomId, value._id))), 'R6 has reservation history and would not be deletable');
    if (number === 7) check(same(booking('HB1').rooms[0].roomId, value._id) && booking('HB1').status === 'COMPLETED', 'R7 completed history missing');
    if (number === 8) check(same(booking('HB4').rooms[0].roomId, value._id) && booking('HB4').status === 'CONFIRMED', 'R8 fallback reservation missing');
    return `${key} room data and scenario-specific availability/history match`;
  };
  handlers.RV1 = async () => {
    const rows = all.Review.filter(row => same(row.hotelId, hotel('H1')._id));
    check(rows.length >= 11 && new Set(rows.map(row => row.userId.toString())).size >= 11, 'Need eleven reviews from distinct users');
    check(rows.some(row => same(row.userId, user('U5')._id)), 'U5 review missing');
    const dates = new Set();
    for (const value of rows) {
      const stay = all.HotelBooking.find(row => same(row._id, value.hotelBookingId));
      check(stay?.status === 'COMPLETED' && stay.checkOut < ctx.evaluationDate && same(stay.userId, value.userId) && same(stay.hotelId, value.hotelId), 'Review lacks its author-owned completed historical stay');
      dates.add(stay.checkIn); requirePaid(stay);
    }
    check(dates.size >= 11, 'Review stays need distinct historical dates');
    return 'Eleven different authors and completed dates, each independently backed by a real Stripe test payment';
  };
  handlers.STR = async () => {
    check(paidBookings.length > 0, 'No paid bookings exist');
    for (const { value } of paidBookings) requirePaid(value);
    let verifiedRefund = false;
    for (const refund of all.Refund.filter(row => row.status === 'REFUNDED')) {
      if (!ctx.stripe?.refunds?.retrieve) pending('Genuine Stripe client needed to inspect refund evidence');
      let actual; try { actual = await ctx.stripe.refunds.retrieve(refund.stripeRefundId); } catch { pending('Could not retrieve a recorded refund from Stripe'); }
      check(actual.id === refund.stripeRefundId && actual.status === 'succeeded' && actual.currency === 'egp'
        && actual.amount === Math.round(refund.amount * 100)
        && stripeId(actual.payment_intent) === refund.stripePaymentIntentId, 'Stripe refund differs from the recorded refund');
      verifiedRefund = true;
    }
    check(verifiedRefund, 'At least one earlier genuine successful test refund is required');
    if (!ctx.evidence?.stripeDashboard?.ready) pending('Stripe payments/refunds verified; open the Stripe test dashboard for the evaluation');
    return `${paidBookings.length} genuine test PaymentIntents and earlier refunds verified; dashboard ready`;
  };
  const basicItinerary = (key, owner, visibility) => {
    const value = itinerary(key); own(value, owner, key); check(value.visibility === visibility && value.countries.includes('EG'), `${key} visibility/country differs`);
    check(value.startDate && dateOnly(value.startDate) === ctx.date(5), `${key} D+5 start date differs`);
    return value;
  };
  handlers.I1 = async () => { const value = basicItinerary('I1', 'U1', 'PRIVATE');
    check(value.days.length === 4 && value.days.map(day => day.city).join('|') === 'Cairo|Cairo|Luxor|Luxor'
      && value.days.every(day => day.notes && day.activities.length), 'I1 needs four specified city-days, notes and activities'); return 'I1 dates, ownership, city groups and four activities match'; };
  handlers.I2 = async () => { const value = basicItinerary('I2', 'U1', 'PUBLIC');
    check(/nile/i.test(value.title) && value.days.length === 5 && value.transportCosts.length && value.days.some(day => day.budgets.length)
      && value.days.some(day => day.activities.some(item => item.images.length)), 'I2 needs Nile title, five days, images and costs'); return 'I2 public Nile itinerary with image, budget and transport fixtures present'; };
  handlers['I3 / I3c'] = async () => { const original = basicItinerary('I3', 'U1', 'PUBLIC'), clone = basicItinerary('I3c', 'U2', 'PRIVATE');
    check(original.days.length === 60 && clone.days.length === 60 && same(clone.clonedFrom?.itineraryId, original._id), 'I3/I3c need sixty days and clone attribution');
    const originalIds = new Set(original.days.map(day => day._id.toString())); check(clone.days.every(day => !originalIds.has(day._id.toString())), 'Clone reuses original day identities');
    return 'Public sixty-day I3 and independent private U2 clone with attribution verified'; };
  handlers.I4 = async () => { const value = basicItinerary('I4', 'U1', 'PRIVATE');
    const budgets = value.days.flatMap(day => day.budgets), activities = value.days.flatMap(day => day.activities).filter(item => item.cost !== undefined);
    check(budgets.length === 3 && activities.length === 1 && value.transportCosts.length === 1 && !value.linkedBookings.length, 'I4 must contain only the five specified costs');
    check(budgets.some(row => row.category === 'FOOD' && row.amount === 500) && budgets.some(row => row.category === 'ACCOMMODATION' && row.amount === 2000)
      && budgets.some(row => row.category === 'LOCAL_TRANSPORT' && row.amount === 300) && activities[0].cost === 700 && value.transportCosts[0].amount === 1000, 'I4 exact cost breakdown differs');
    check([...budgets, ...activities, ...value.transportCosts].every(row => row.currency === 'EGP'), 'I4 includes another currency');
    check(budgets.reduce((sum, row) => sum + row.amount, 0) + activities[0].cost + value.transportCosts[0].amount === 4500, 'I4 total differs from EGP 4500');
    return 'Independent persisted-cost calculation is exactly EGP 4500; no extra costs'; };
  handlers.I5 = async () => { const value = basicItinerary('I5', 'U1', 'PRIVATE');
    const budgets = value.days.flatMap(day => day.budgets), activities = value.days.flatMap(day => day.activities).filter(row => row.cost !== undefined);
    check(budgets.length === 1 && budgets[0].category === 'FOOD' && budgets[0].amount === 1000 && budgets[0].currency === 'EGP'
      && activities.length === 1 && activities[0].cost === 50 && activities[0].currency === 'USD' && !value.transportCosts.length && !value.linkedBookings.length, 'I5 exact mixed-currency inputs differ');
    return 'I5 has only EGP 1000 food and USD 50 activity'; };
  handlers['I6 / I7'] = async () => { basicItinerary('I6', 'U5', 'PUBLIC'); basicItinerary('I7', 'U2', 'PUBLIC'); return 'Public U5 I6 and U2 I7 owned correctly'; };
  handlers.FX1 = async () => { check(all.ExchangeRate.some(value => {
    const rates = value.rates instanceof Map ? Object.fromEntries(value.rates) : value.rates;
    return dateOnly(value.fetchedAt) === dateOnly(now) && value.rateDate && (value.baseCurrency === 'EGP' || rates?.EGP > 0) && (value.baseCurrency === 'USD' || rates?.USD > 0);
  }), 'Need provider-dated FX rates fetched today containing EGP and USD'); return 'Today’s provider-dated cached EGP/USD rates exist'; };
  handlers.FXF = async () => { const evidence = ctx.evidence?.fxFailureTest;
    if (!evidence?.prepared || !evidence.path || !await exists(evidence.path)) pending('Prepare a documented reversible FX failure procedure without exposing the API key');
    return 'FX failure procedure artifact exists; execution remains a live evaluation step'; };
  handlers.P1 = async () => { const value = post('P1'); own(value, 'U1', 'P1'); check(value.status === 'DRAFT' && value.tags.length === 2 && value.images.length === 1, 'P1 draft/tags/image differ'); return 'U1 draft, two tags and one image verified'; };
  handlers.P2 = async () => { const value = post('P2'); own(value, 'U1', 'P2'); check(value.status === 'PUBLISHED' && ['egypt', 'nile'].every(tag => value.tags.includes(tag)) && value.images.length === 2, 'P2 published state/tags/images differ');
    check(all.Comment.some(row => same(row.postId, value._id) && same(row.userId, user('U2')._id)) && all.Like.some(row => same(row.postId, value._id) && same(row.userId, user('U2')._id)), 'P2 needs U2 comment and like'); return 'Published U1 P2 with two images and U2 interactions verified'; };
  handlers.P3 = async () => { const value = post('P3'); own(value, 'U2', 'P3'); check(value.status === 'PUBLISHED', 'P3 must be published'); return 'U2 published post verified'; };
  handlers['P4-P14'] = async () => {
    const entries = Array.from({ length: 11 }, (_, index) => post(`P${index + 4}`));
    check(entries.every(value => value.status === 'PUBLISHED' && /luxor/i.test(value.title + value.content) && value.tags.includes('luxor')), 'All eleven search posts need Luxor text/tag and published state');
    check(new Set(entries.map(value => value.userId.toString())).size === 11, 'Luxor posts need eleven distinct authors');
    const scores = entries.map(value => ({ value, score: all.Like.filter(row => same(row.postId, value._id)).length
      + all.Comment.filter(row => same(row.postId, value._id) && !row.isHidden).length }));
    for (const { value, score } of scores) check(value.likesCount + value.commentsCount === score, 'Stored post counters differ from actual interactions');
    const sorted = [...scores].sort((a, b) => b.score - a.score || new Date(b.value.publishedAt) - new Date(a.value.publishedAt));
    check(new Set(scores.slice(0, 9).map(row => row.score)).size === 9 && scores[9].score === scores[10].score
      && new Date(post('P14').publishedAt) > new Date(post('P13').publishedAt), 'Distinct scores and P13/P14 date tie-break differ');
    const first = await ctx.api('GET', '/posts?q=Luxor&tag=luxor&page=1');
    const second = await ctx.api('GET', '/posts?q=Luxor&tag=luxor&page=2');
    check(first.total === 11 && first.items.length === 10 && second.items.length === 1, 'Public Luxor search does not paginate eleven items');
    check([...first.items, ...second.items].every((value, index) => same(keyOf(value), sorted[index].value._id)), 'Public search order differs from independent interaction/date ranking');
    return 'Eleven distinct authors, exact interaction counters, ranking, pagination and newer-first tied posts verified';
  };
  handlers['C1 / L1'] = async () => {
    const comment = get('Comment', 'comments', 'C1'); own(comment, 'U2', 'C1'); check(same(comment.postId, post('P2')._id), 'C1 must be on P2');
    check(all.Like.some(value => same(value.postId, post('P2')._id) && same(value.userId, user('U2')._id)), 'U2 like L1 missing'); return 'U2 comment and like on P2 verified';
  };
  handlers.IMG = async () => {
    const manifest = ctx.mediaManifest ?? ctx.assets?.manifest ?? state.mediaManifest ?? state.media?.manifest;
    if (!Array.isArray(manifest)) pending('Materialize private IMG files and supply their manifest paths');
    const names = ['valid.jpg', 'valid.png', 'doc.pdf', 'big.jpg', 'airline-logo.png', ...Array.from({ length: 6 }, (_, index) => `image-${index + 1}.png`)];
    for (const filename of names) {
      const item = manifest.find(row => row.filename === filename); check(item?.path && await exists(item.path), `IMG ${filename} is missing`);
      const bytes = await readFile(item.path);
      if (filename.endsWith('.png')) check(bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), `IMG ${filename} PNG signature differs`);
      if (filename.endsWith('.jpg')) check(bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255, `IMG ${filename} JPEG signature differs`);
      if (filename === 'big.jpg') check(bytes.length > 5 * 1024 * 1024, 'IMG big.jpg must exceed 5 MiB');
      if (filename === 'doc.pdf') check(bytes.subarray(0, 5).toString() === '%PDF-', 'IMG doc.pdf must be a non-image PDF');
    }
    return 'All eleven IMG fixture files exist with required signatures and oversize boundary';
  };
  handlers['REP1-REP4'] = async () => {
    const review = state.reviews?.RV1?.find(row => row.accountKey === 'U5') ?? state.reviews?.RV1?.[0];
    const targets = [['REP1', 'POST', post('P5')._id], ['REP2', 'COMMENT', get('Comment', 'comments', 'C2')._id],
      ['REP3', 'REVIEW', keyOf(review)], ['REP4', 'ITINERARY', itinerary('I7')._id]];
    const reporters = new Set();
    for (const [key, targetType, targetId] of targets) { const value = get('Report', 'reports', key); check(value.status === 'OPEN' && value.targetType === targetType && same(value.targetId, targetId), `${key} report target/status differs`); reporters.add(value.userId.toString()); }
    check(reporters.size === 4, 'The four reports need distinct reporters'); return 'Four open reports cover the exact post, comment, review and itinerary targets';
  };
  handlers.MOD1 = async () => { const p6 = post('P6'), c3 = get('Comment', 'comments', 'C3');
    check(!all.Report.some(value => same(value.targetId, p6._id) || same(value.targetId, c3._id)), 'Direct moderation targets must not already have reports');
    check(!p6.isHidden && !c3.isHidden, 'Direct moderation targets must start visible'); return 'Unreported visible P6 and C3 remain available for direct moderation'; };
  handlers.LOG1 = async () => { check(all.AuditLog.filter(value => same(value.adminId, user('A1')._id) && new Date(value.createdAt) < now).length >= 3, 'Need at least three earlier actual admin audit records'); return 'Three or more earlier admin actions are persisted'; };
  handlers.NOT1 = async () => { const unread = all.Notification.filter(value => same(value.userId, user('U1')._id) && !value.isRead);
    for (const type of ['BOOKING_CONFIRMED', 'BOOKING_CANCELLED', 'REFUND_ISSUED', 'FLIGHT_SCHEDULE_CHANGED']) check(unread.some(value => value.type === type), `U1 unread ${type} notification missing`);
    return 'U1 unread confirmation, cancellation, refund and schedule-change inbox fixtures present'; };
  handlers['REN1-REN3'] = async () => {
    const evidence = ctx.evidence?.rendering;
    if (!evidence?.sourceChecked || !evidence?.browserChecked || !evidence?.path || !await exists(evidence.path))
      pending('Record source, browser and build proof of public static/ISR pages, dynamic private/search pages and client editors');
    check(evidence.publicISR && evidence.privateDynamic && evidence.clientEditors, 'Rendering choices do not meet all three evaluation categories');
    return 'Version-specific rendering and browser evidence supplied';
  };
  handlers.BUILD = async () => {
    const evidence = ctx.evidence?.build;
    if (!evidence?.success || !evidence.path || !evidence.commit || evidence.commit !== ctx.revision || !await exists(evidence.path))
      pending('Save successful next build output bound to the exact evaluated commit');
    const content = await readFile(evidence.path, 'utf8');
    check(/Route \(app\)/.test(content) && /Compiled successfully|Generating static pages/.test(content), 'Build artifact lacks successful Next route output');
    return 'Successful Next build route output retained for the evaluated commit';
  };
  handlers['BON-*'] = async () => {
    const bonus = ctx.evidence?.bonuses;
    if (!bonus?.declared) pending('Declare claimed bonuses and prepare their explicit evidence before the evaluation');
    if (bonus.mail && !bonus.inboxReady) pending('Claimed email bonus needs an open working test inbox');
    if (bonus.flightChange) { const alternate = flight('F1ALT'), original = flight('F1');
      check(same(alternate.departureAirportId, original.departureAirportId) && same(alternate.arrivalAirportId, original.arrivalAirportId)
        && activeSeatCount(cabin('F1ALT')) > 0, 'Claimed flight-change bonus lacks same-route/cabin availability'); }
    if (bonus.analytics && !bonus.analyticsPeriod) pending('Record the provider and period with genuine paid/refund analytics data');
    return 'Declared bonus preparation checks passed; live feature demonstrations remain separate';
  };

  const rows = [];
  for (const source of originalRows) {
    const handler = handlers[source.seedId];
    if (!handler) { rows.push({ seedId: source.seedId, row: source.row, status: 'pending', detail: 'No verified evidence handler for this official row' }); continue; }
    try { rows.push({ seedId: source.seedId, row: source.row, status: 'ready', detail: await handler() }); }
    catch (error) { rows.push({ seedId: source.seedId, row: source.row, status: error instanceof Pending ? 'pending' : 'failed', detail: error.message }); }
  }
  const counts = { total: rows.length, ready: rows.filter(row => row.status === 'ready').length,
    pending: rows.filter(row => row.status === 'pending').length, failed: rows.filter(row => row.status === 'failed').length,
    realStripePaymentsChecked: stripeResults.size,
    realStripePaymentsReady: [...stripeResults.values()].filter(value => value.status === 'ready').length };
  return { rows, counts };
}
