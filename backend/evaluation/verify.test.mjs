import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { assertPaymentEvidence, retrievePaymentEvidence, sourceRows, timedFixtureStatus } from './verify.mjs';

test('verification covers the exact original 81 seed rows without inventing readiness rows', async () => {
  const source = JSON.parse(await readFile(new URL('./requirements.json', import.meta.url), 'utf8'));
  const rows = sourceRows(source);
  assert.equal(rows.length, 81);
  assert.equal(rows[0].seedId, 'REF');
  assert.equal(rows[0].row, 5);
  assert.equal(rows.at(-1).seedId, 'BON-*');
  assert.equal(rows.at(-1).row, 85);
  assert.throws(() => sourceRows(source.slice(1)), /81 distinct/);
});

test('expired locks, holds and missing inactive-session cookies cannot remain ready', () => {
  const now = new Date('2026-12-13T07:00:00Z');
  assert.equal(timedFixtureStatus('lock', { failedLoginAttempts: 5, lockedUntil: '2026-12-13T07:15:00Z' }, now), true);
  assert.equal(timedFixtureStatus('lock', { failedLoginAttempts: 5, lockedUntil: now }, now), false);
  assert.equal(timedFixtureStatus('hold', { status: 'PENDING', holdExpiresAt: '2026-12-13T07:10:00Z' }, now), true);
  assert.equal(timedFixtureStatus('hold', { status: 'CONFIRMED', holdExpiresAt: '2026-12-13T07:10:00Z' }, now), false);
  assert.equal(timedFixtureStatus('hold', { status: 'PENDING', holdExpiresAt: now }, now), false);
  assert.equal(timedFixtureStatus('session', undefined, now), false);
  const inactive = { expiresAt: '2026-12-14T07:00:00Z', lastActivityAt: '2026-12-13T06:29:00Z', revokedAt: null };
  assert.equal(timedFixtureStatus('session', inactive, now), true);
  assert.equal(timedFixtureStatus('session', { ...inactive, revokedAt: now }, now), false);
  assert.equal(timedFixtureStatus('session', { ...inactive, lastActivityAt: '2026-12-13T06:31:00Z' }, now), false);
});

test('independent payment validator rejects wrong owner, wrong booking, live mode, fake outcome and mismatched money', () => {
  // These are validator inputs only: no application booking, Stripe adapter,
  // database or network mutation is created by this unit test.
  const booking = { _id: 'booking', userId: 'owner', paymentId: 'payment', status: 'CONFIRMED', currency: 'EGP', totalAmount: 100000 };
  const payment = { _id: 'payment', userId: 'owner', bookingType: 'flight', flightBookingId: 'booking', amount: 1000,
    currency: 'EGP', status: 'SUCCEEDED', stripePaymentIntentId: 'pi_providerObject' };
  const intent = { id: 'pi_providerObject', livemode: false, status: 'succeeded', currency: 'egp', amount: 100000, amount_received: 100000, latest_charge: 'ch_actual' };
  const charge = { id: 'ch_actual', livemode: false, payment_intent: intent.id, status: 'succeeded', paid: true, captured: true,
    currency: 'egp', amount: 100000, amount_captured: 100000, amount_refunded: 0, refunded: false };
  assert.doesNotThrow(() => assertPaymentEvidence(booking, payment, intent, 'flight', charge));
  for (const changed of [{ userId: 'other' }, { flightBookingId: 'other' }, { currency: 'USD' }, { amount: 999 }, { status: 'PENDING' }]) {
    assert.throws(() => assertPaymentEvidence(booking, { ...payment, ...changed }, intent, 'flight', charge));
  }
  for (const changed of [{ livemode: true }, { status: 'requires_payment_method' }, { currency: 'usd' }, { amount_received: 99999 }, { amount: 100001 }]) {
    assert.throws(() => assertPaymentEvidence(booking, payment, { ...intent, ...changed }, 'flight', charge));
  }
  assert.throws(() => assertPaymentEvidence(booking, payment, undefined, 'flight', charge));
  assert.throws(() => assertPaymentEvidence(booking, payment, intent, 'flight'), /Charge/);
  for (const changed of [{ payment_intent: 'pi_other' }, { livemode: true }, { captured: false }, { paid: false },
    { amount_captured: 99999 }, { currency: 'usd' }, { refunded: true }, { status: 'failed' }]) {
    assert.throws(() => assertPaymentEvidence(booking, payment, intent, 'flight', { ...charge, ...changed }));
  }
});

function paidFixture() {
  const booking = { _id: 'booking', userId: 'owner', paymentId: 'payment', status: 'CONFIRMED', currency: 'EGP', totalAmount: 100000 };
  const payment = { _id: 'payment', userId: 'owner', bookingType: 'flight', flightBookingId: 'booking', amount: 1000,
    currency: 'EGP', status: 'SUCCEEDED', stripePaymentIntentId: 'pi_actual' };
  const intent = { id: 'pi_actual', livemode: false, status: 'succeeded', currency: 'egp', amount: 100000, amount_received: 100000, latest_charge: 'ch_actual' };
  const charge = { id: 'ch_actual', livemode: false, payment_intent: intent.id, status: 'succeeded', paid: true, captured: true,
    currency: 'egp', amount: 100000, amount_captured: 100000, amount_refunded: 0, refunded: false };
  return { booking, payment, intent, charge };
}

test('out-of-band reset refunds cannot leave Confirmed or Completed seed bookings ready', () => {
  const { booking, payment, intent, charge } = paidFixture();
  for (const status of ['CONFIRMED', 'COMPLETED']) for (const amount_refunded of [50000, 100000]) {
    // Stripe intentionally retains PI.status=succeeded and amount_received after a refund.
    assert.throws(() => assertPaymentEvidence({ ...booking, status }, payment, intent, 'flight', {
      ...charge, amount_refunded, refunded: amount_refunded === charge.amount,
    }), /Confirmed\/Completed.*refunded/);
  }
  assert.throws(() => assertPaymentEvidence(booking, { ...payment, status: 'REFUNDED' }, intent, 'flight', charge), /Confirmed\/Completed/);
  assert.throws(() => assertPaymentEvidence({ ...booking, refundAmount: 50000 }, payment, intent, 'flight', charge), /Confirmed\/Completed/);
  assert.throws(() => assertPaymentEvidence(booking, { ...payment, amount: 1000.001 }, intent, 'flight', charge), /amounts differ/);
});

test('cancelled seed bookings reconcile actual partial/full Charge refunds with stored and genuine Refund objects', () => {
  const { booking, payment, intent, charge } = paidFixture();
  for (const expected of [50000, 100000]) {
    const cancelled = { ...booking, status: 'CANCELLED', refundAmount: expected, refundId: 'refund' };
    const settledPayment = { ...payment, status: expected === 100000 ? 'REFUNDED' : 'SUCCEEDED' };
    const settledCharge = { ...charge, amount_refunded: expected, refunded: expected === 100000 };
    const stored = { _id: 'refund', paymentId: 'payment', userId: 'owner', bookingType: 'flight', flightBookingId: 'booking',
      status: 'REFUNDED', currency: 'EGP', amount: expected / 100, stripeRefundId: 're_actual', stripePaymentIntentId: intent.id };
    const actual = { id: 're_actual', status: 'succeeded', currency: 'egp', amount: expected, payment_intent: intent.id, charge: charge.id };
    const validate = (b = cancelled, p = settledPayment, c = settledCharge, records = [{ stored, actual }]) =>
      assertPaymentEvidence(b, p, intent, 'flight', c, records);
    assert.doesNotThrow(() => validate());
    assert.doesNotThrow(() => validate(cancelled, settledPayment, settledCharge,
      [{ stored, actual: { ...actual, payment_intent: { id: intent.id }, charge: { id: charge.id } } }]));
    assert.throws(() => validate(cancelled, settledPayment, settledCharge, []), /recorded successful Refunds/);
    assert.throws(() => validate({ ...cancelled, refundId: 'wrong' }), /refundId/);
    assert.throws(() => validate({ ...cancelled, refundDue: true }), /unsettled/);
    assert.throws(() => validate(cancelled, { ...settledPayment, status: expected === 100000 ? 'SUCCEEDED' : 'REFUNDED' }), /Payment status/);
    for (const changed of [{ amount: actual.amount - 1 }, { payment_intent: 'pi_other' }, { charge: 'ch_other' },
      { status: 'pending' }, { currency: 'usd' }, { id: 're_other' }]) {
      assert.throws(() => validate(cancelled, settledPayment, settledCharge, [{ stored, actual: { ...actual, ...changed } }]));
    }
    for (const changed of [{ userId: 'other' }, { paymentId: 'other' }, { flightBookingId: 'other' }, { status: 'PENDING' }, { currency: 'USD' }]) {
      assert.throws(() => validate(cancelled, settledPayment, settledCharge, [{ stored: { ...stored, ...changed }, actual }]));
    }
    assert.throws(() => validate(cancelled, settledPayment, settledCharge, [{ stored, actual }, { stored, actual }]), /duplicated/);
    if (expected === 50000) assert.throws(() => validate(cancelled, settledPayment,
      { ...charge, amount_refunded: 100000, refunded: true }), /Charge refunds differ/);
  }
});

test('provider evidence uses only real-object read methods and inspects a separately retrieved latest Charge', async () => {
  const { booking, payment, intent, charge } = paidFixture();
  const calls = [];
  const stripe = {
    paymentIntents: { retrieve: async (id, options) => { calls.push(['intent', id, options]); return intent; } },
    charges: { retrieve: async id => { calls.push(['charge', id]); return charge; } },
  };
  const result = await retrievePaymentEvidence(stripe, booking, payment, 'flight', []);
  assert.equal(result.charge.id, charge.id);
  assert.deepEqual(calls, [['intent', intent.id, { expand: ['latest_charge'] }], ['charge', charge.id]]);
  await assert.rejects(() => retrievePaymentEvidence({ paymentIntents: stripe.paymentIntents }, booking, payment, 'flight', []), /Charge retrieval unavailable/);
  calls.length = 0;
  const expanded = { paymentIntents: { retrieve: async () => ({ ...intent, latest_charge: charge }) } };
  assert.equal((await retrievePaymentEvidence(expanded, booking, payment, 'flight', [])).charge.id, charge.id);
});
