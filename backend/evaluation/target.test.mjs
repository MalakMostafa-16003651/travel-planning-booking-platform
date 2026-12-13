import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluationDate, dateOffset, validateTarget, assertOwnedDatabase } from './target.mjs';

test('evaluation dates use calendar days across year/leap boundaries', () => {
  assert.equal(dateOffset('2026-12-13', 5), '2026-12-18');
  assert.equal(dateOffset('2026-12-13', 30), '2027-01-12');
  assert.equal(dateOffset('2028-02-28', 1), '2028-02-29');
  assert.throws(() => evaluationDate('2026-02-29'));
  assert.throws(() => evaluationDate('2026-2-3'));
});

test('all mutation modes refuse ordinary, demo, wrong-date and ambiguous database targets', () => {
  for (const database of ['travel-booking-demo', 'travelbooking', '', 'travel-booking-eval-2026-12-14', 'travel-booking-eval-2026-12-13/other']) {
    assert.throws(() => validateTarget(`mongodb://localhost:27017/${database}`, '2026-12-13'));
  }
  assert.equal(validateTarget('mongodb://localhost:27017/travel-booking-eval-2026-12-13', '2026-12-13').database, 'travel-booking-eval-2026-12-13');
  assert.throws(() => validateTarget('mongodb://localhost:27017/travel-booking-eval-2026-12-13', '2026-12-13', 'mongodb://localhost:27017/travel-booking-eval-2026-12-13'));
});

test('reset requires an exact marker and exact target, not just a matching prefix', () => {
  const database = 'travel-booking-eval-2026-12-13';
  const marker = { _id: 'sp1-final-evaluation', database, evaluationDate: '2026-12-13' };
  assert.doesNotThrow(() => assertOwnedDatabase(database, marker, '2026-12-13'));
  assert.throws(() => assertOwnedDatabase(database, null, '2026-12-13'));
  assert.throws(() => assertOwnedDatabase('travel-booking-demo', marker, '2026-12-13'));
});
