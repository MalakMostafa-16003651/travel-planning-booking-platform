/**
 * Final evaluation Seed List, payment rows (Person 8, Hicham): STR and the Stripe side of every
 * Confirmed booking (FB1, FB3, FB4, FB5, HB2, HB4, HB5), plus refunds for the cancelled history
 * bookings (FB2, HB6) so earlier refunds are visible in the Stripe dashboard.
 *
 * The flight and hotel seeds create the bookings as holds (Pending Payment). This file then pays
 * each hold the way a traveler does, with real Stripe test transactions:
 *   1. the owner accepts the booking policies         POST /bookings/:type/:id/accept-policies
 *   2. the owner starts the payment                    POST /payments  -> Stripe PaymentIntent
 *   3. the PaymentIntent is confirmed with Stripe's test card (pm_card_visa) using the Stripe
 *      test secret key, exactly like the card form would
 *   4. Stripe sends payment_intent.succeeded to the backend's webhook (the hosted webhook, or
 *      `stripe listen` when the backend runs locally); the backend confirms the booking.
 * This script waits until the booking's payment is SUCCEEDED, so it fails loudly if webhooks are
 * not arriving. No booking is ever confirmed by writing to the database.
 *
 * The secret key is read from STRIPE_SECRET_KEY in the environment (the root .env), never printed,
 * and only sk_test_ / rk_test_ keys are accepted.
 *
 * Inputs the combined seed passes in:
 *   sessionFor   (key) => Session for the owner ('U1', 'U2', 'U6', ...)
 *   bookings     { FB1: { owner: 'U1', type: 'flight', id }, HB2: { owner: 'U1', type: 'hotel', id }, ... }
 *                every Confirmed row of the Seed List, created as a hold by the flight / hotel seeds
 *   history      { FB2: { owner: 'U1', type: 'flight', id }, HB6: { owner: 'U1', type: 'hotel', id } }
 *                holds that are paid and then cancelled, so they end Cancelled with a refund (STR)
 *   confirmCard  optional (paymentIntentId) => Promise; defaults to Stripe's test card. Tests pass a fake.
 *
 * Running it again skips bookings that are already paid.
 */

export function stripeTestCard(secretKey = process.env.STRIPE_SECRET_KEY) {
  if (!/^(sk|rk)_test_/.test(secretKey ?? '')) {
    throw new Error('STRIPE_SECRET_KEY must be a Stripe TEST key (sk_test_...). Live keys are refused.');
  }
  return async (paymentIntentId) => {
    const response = await fetch(`https://api.stripe.com/v1/payment_intents/${paymentIntentId}/confirm`, {
      method: 'POST',
      headers: { authorization: `Bearer ${secretKey}`, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ payment_method: 'pm_card_visa' }),
    });
    const intent = await response.json();
    if (!response.ok) throw new Error(`Stripe refused the test payment ${paymentIntentId}: ${intent.error?.message ?? response.status}`);
    if (intent.status !== 'succeeded') throw new Error(`Stripe test payment ${paymentIntentId} ended ${intent.status}`);
  };
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

/** Waits until the backend has received Stripe's webhook for this payment. */
async function waitForSucceeded(session, paymentId, timeoutMs) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const payment = await session.get(`/payments/${paymentId}`);
    if (payment.status === 'SUCCEEDED') return payment;
    if (payment.status === 'FAILED') throw new Error(`Payment ${paymentId} FAILED: ${payment.failureReason ?? 'no reason'}`);
    if (Date.now() > until) {
      throw new Error(`Payment ${paymentId} is still ${payment.status} after ${timeoutMs / 1000} s. Is the Stripe webhook reaching the backend (stripe listen running)?`);
    }
    await sleep(1000);
  }
}

const bookingPath = (type, id) => `/${type === 'hotel' ? 'hotel-bookings' : 'flight-bookings'}/${id}`;

/** Pays one hold with a real Stripe test payment. Returns the SUCCEEDED payment. */
export async function payBooking({ session, type, id, confirmCard, timeoutMs = 60_000 }) {
  const booking = await session.get(bookingPath(type, id));
  if (booking.status === 'CONFIRMED') return { skipped: true, booking };
  await session.post(`/bookings/${type}/${id}/accept-policies`, { accepted: true });
  const { payment } = await session.post('/payments', { bookingType: type, bookingId: id });
  if (payment.status !== 'SUCCEEDED') await confirmCard(payment.stripePaymentIntentId);
  return waitForSucceeded(session, payment._id, timeoutMs);
}

/** Cancels a Confirmed booking through the owner's normal cancel flow, which requests the refund. */
export async function cancelBooking({ session, type, id }) {
  if (type === 'hotel') {
    const quote = await session.get(`/hotel-bookings/${id}/cancellation-quote`);
    return session.post(`/hotel-bookings/${id}/cancel`, { confirmed: true, quoteToken: quote.quoteToken });
  }
  return session.post(`/flight-bookings/${id}/cancel`);
}

export async function seedPaymentRows({ sessionFor, bookings = {}, history = {}, confirmCard = stripeTestCard(), log = console.log }) {
  const result = {};
  for (const [row, { owner, type, id }] of Object.entries(bookings)) {
    const outcome = await payBooking({ session: await sessionFor(owner), type, id, confirmCard });
    result[row] = outcome.skipped ? 'already Confirmed' : `paid (${outcome.amount} ${outcome.currency}, ${outcome.stripePaymentIntentId})`;
    log(`  ${row}: ${result[row]}`);
  }
  for (const [row, { owner, type, id }] of Object.entries(history)) {
    const session = await sessionFor(owner);
    const booking = await session.get(bookingPath(type, id));
    if (booking.status === 'CANCELLED') {
      result[row] = 'already Cancelled';
    } else {
      await payBooking({ session, type, id, confirmCard });
      await cancelBooking({ session, type, id });
      result[row] = 'paid, then cancelled with a refund';
    }
    log(`  ${row}: ${result[row]}`);
  }
  return result;
}
