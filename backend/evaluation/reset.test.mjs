import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resetEvaluationDatabase } from './reset.mjs';

const date = '2026-12-13', host = 'evaluation-cluster.example.invalid';
const databaseName = `travel-booking-eval-${date}`;
const oldRun = '111111111111111111111111', newRun = '222222222222222222222222', transitionId = '333333333333333333333333';
const clone = value => structuredClone(value);

function fixture() {
  const f = { state: { evaluationDate: date, database: databaseName, targetHost: host, runId: oldRun,
    password: 'synthetic-private-password', jwtSecret: 'synthetic-private-jwt', accounts: { U1: { id: 'old-user' } } },
    journal: undefined, events: [], writes: [] };
  const documents = new Map([
    ['_evaluation_setup', [{ _id: 'sp1-final-evaluation', database: databaseName, evaluationDate: date, runId: oldRun }]],
    ['users', [{ _id: 'old-user' }]], ['payments', [{ _id: 'old-payment' }]],
    ['created-live-during-evaluation', [{ _id: 'live-row' }]], ['system.profile', [{ _id: 'system-row' }]],
  ]);
  const matches = (record, filter) => Object.entries(filter).every(([key, expected]) => {
    const actual = key.split('.').reduce((value, field) => value?.[field], record);
    return expected && typeof expected === 'object' && '$exists' in expected
      ? (actual !== undefined) === expected.$exists : actual === expected;
  });
  f.database = { databaseName,
    listCollections: () => ({ toArray: async () => [...documents.keys()].map(name => ({ name, type: 'collection' })) }),
    collection(name) { return {
      async findOne() { return clone(documents.get(name)?.[0] ?? null); },
      async deleteMany(filter) {
        assert.deepEqual(filter, {}); f.events.push(`clear:${name}`); f.writes.push(name);
        if (f.failClear === name) { f.failClear = null; throw new Error('synthetic clear interruption'); }
        const count = documents.get(name)?.length ?? 0; documents.set(name, []);
        return { acknowledged: true, deletedCount: count };
      },
      async updateOne(filter, update) {
        const record = documents.get(name)?.[0];
        if (!record || !matches(record, filter)) return { acknowledged: true, matchedCount: 0 };
        f.events.push(`marker:${Object.hasOwn(update.$set ?? {}, 'runId') ? 'rotate' : update.$unset ? 'finalize' : 'bind'}`);
        Object.assign(record, clone(update.$set ?? {}));
        for (const key of Object.keys(update.$unset ?? {})) delete record[key];
        return { acknowledged: true, matchedCount: 1 };
      },
    }; },
    async dropDatabase() { throw new Error('Dropping databases is forbidden in this test and is never needed.'); },
  };
  f.marker = () => documents.get('_evaluation_setup')[0];
  f.documents = documents;
  return f;
}

function options(f, extra = {}) {
  const generated = [transitionId, newRun];
  return { database: f.database, date, host, state: f.state, journal: f.journal,
    newId: () => generated.shift(),
    saveJournal: async value => { f.journal = clone(value); },
    saveState: async value => { f.state = clone(value); },
    closePayments: async () => { f.events.push('payments-closed'); },
    ...extra };
}

test('owned reset closes payments then clears all user collections, preserving marker/system documents and indexes', async () => {
  const f = fixture();
  const state = await resetEvaluationDatabase(options(f));
  assert.ok(f.events.indexOf('payments-closed') < f.events.indexOf('clear:payments'));
  assert.deepEqual([...f.writes].sort(), ['created-live-during-evaluation', 'payments', 'users']);
  assert.equal(f.documents.get('system.profile').length, 1);
  assert.equal(f.documents.get('_evaluation_setup').length, 1);
  assert.equal(f.marker().runId, newRun);
  assert.equal(f.marker().resetTransition, undefined);
  assert.equal(f.marker().lastResetTransition.id, transitionId);
  assert.equal(f.journal.phase, 'complete');
  assert.equal(state.runId, newRun);
  assert.equal(state.password, 'synthetic-private-password');
  assert.equal(state.jwtSecret, 'synthetic-private-jwt');
  assert.deepEqual(state.accounts, {});
});

test('foreign targets, hosts, run IDs and transition journals are rejected before payment or document writes', async () => {
  for (const mutate of [
    f => { f.database.databaseName = 'travel-booking-demo'; },
    f => { f.state.targetHost = 'foreign-cluster.invalid'; },
    f => { f.marker().runId = '444444444444444444444444'; },
    f => { f.marker().resetTransition = { id: '444444444444444444444444' }; },
    f => { f.journal = { version: 1, database: databaseName, evaluationDate: date, targetHost: 'foreign-cluster.invalid',
      transitionId, fromRunId: oldRun, toRunId: newRun, phase: 'prepared' }; },
  ]) {
    const f = fixture(); mutate(f);
    await assert.rejects(resetEvaluationDatabase(options(f)));
    assert.deepEqual(f.events, []);
  }
});

test('a payment closure failure leaves all documents intact and the same transition can be resumed', async () => {
  const f = fixture();
  await assert.rejects(resetEvaluationDatabase(options(f, { closePayments: async () => { throw new Error('synthetic Stripe outage'); } })), /synthetic Stripe outage/);
  assert.equal(f.journal.phase, 'prepared');
  assert.equal(f.writes.length, 0);
  await resetEvaluationDatabase(options(f));
  assert.equal(f.journal.phase, 'complete');
});

test('interrupted document clearing resumes without repeating already-completed payment closure', async () => {
  const f = fixture(); f.failClear = 'payments';
  await assert.rejects(resetEvaluationDatabase(options(f)), /synthetic clear interruption/);
  assert.equal(f.journal.phase, 'payments-closed');
  await resetEvaluationDatabase(options(f));
  assert.equal(f.events.filter(value => value === 'payments-closed').length, 1);
  assert.equal(f.journal.phase, 'complete');
});

for (const stopPhase of ['marker-rotated', 'state-rotated', 'complete']) {
  test(`resume recovers a crash before journal phase ${stopPhase} after its preceding database/state write`, async () => {
    const f = fixture();
    await assert.rejects(resetEvaluationDatabase(options(f, {
      saveJournal: async value => {
        if (value.phase === stopPhase) throw new Error('synthetic process crash');
        f.journal = clone(value);
      },
    })), /synthetic process crash/);
    await resetEvaluationDatabase(options(f));
    assert.equal(f.journal.phase, 'complete');
    assert.equal(f.marker().runId, newRun);
    assert.equal(f.state.runId, newRun);
    assert.equal(f.marker().resetTransition, undefined);
    assert.equal(f.events.filter(value => value === 'payments-closed').length, 1);
  });
}
