import test from 'node:test';
import assert from 'node:assert/strict';
import { flightPlan, idOf, refreshTimes, seedAccountsAndFlights } from './accounts-flights.mjs';

const date = offset => new Date(Date.UTC(2026, 11, 13 + offset)).toISOString().slice(0, 10);

test('a raw cabin uses its own identity rather than the parent flight identity', () => {
  assert.equal(idOf({ _id: 'cabin-id', flightId: 'flight-id' }), 'cabin-id');
  assert.equal(idOf({ cabinId: 'cabin-dto-id' }), 'cabin-dto-id');
  assert.equal(idOf({ userId: 'user-dto-id' }), 'user-dto-id');
});

test('missing official airport references stop the seeder before account/provider writes', async () => {
  let mutated = false;
  const airports = [...new Set(flightPlan(date).flatMap(row => [row.from, row.to]).concat(['HND', 'FRA']))]
    .filter(code => code !== 'LXR').map(code => ({ code, timeZone: 'Etc/UTC' }));
  await assert.rejects(seedAccountsAndFlights({
    date,
    connection: { models: { Airport: { find: () => ({ lean: () => ({ exec: async () => airports }) }) } } },
    api: async () => { mutated = true; }, save: async () => { mutated = true; },
  }), /missing airport\/time-zone records: LXR/);
  assert.equal(mutated, false);
});

test('re-applying timed fixtures keeps U2 active login separate from the expired S1 cookie', async () => {
  const writes = [];
  const sessionId = '0123456789abcdef01234567';
  const claims = Buffer.from(JSON.stringify({ sid: sessionId })).toString('base64url');
  const staleCookie = `__Host-accessToken=header.${claims}.signature; __Host-refreshToken=refresh`;
  const ctx = {
    state: { accounts: {
      U2: { id: '111111111111111111111111', token: 'active-u2-cookie', password: 'private-fixture' },
      U4: { id: '222222222222222222222222', token: 'old-u4-cookie' },
    } },
    connection: { models: {
      User: { updateOne: (filter, update) => ({ exec: async () => { writes.push({ model: 'User', filter, update }); return { matchedCount: 1 }; } }) },
      AuthSession: { updateOne: (filter, update) => ({ exec: async () => { writes.push({ model: 'AuthSession', filter, update }); return { matchedCount: 1 }; } }) },
    } },
    login: async entry => { entry.token = staleCookie; }, save: async () => {},
  };
  const before = Date.now();
  await refreshTimes(ctx);
  assert.equal(ctx.state.accounts.U2.token, 'active-u2-cookie');
  assert.equal(ctx.state.accounts.U2.inactiveToken, staleCookie);
  assert.equal(ctx.state.sessions.S1.token, staleCookie);
  assert.equal(ctx.state.sessions.S1.sessionId, sessionId);
  assert.equal(ctx.state.accounts.U4.token, null);
  assert.equal(writes[0].update.$set.failedLoginAttempts, 5);
  assert.ok(writes[0].update.$set.lockedUntil.getTime() >= before + 15 * 60_000);
  assert.ok(writes[1].update.$set.lastActivityAt.getTime() <= before - 30 * 60_000);
  assert.deepEqual(writes[1].filter, { _id: sessionId, userId: ctx.state.accounts.U2.id });
});

test('a missing newly-created session is an error, not a reported ready S1 fixture', async () => {
  const claims = Buffer.from(JSON.stringify({ sid: '0123456789abcdef01234567' })).toString('base64url');
  const state = { accounts: { U2: { id: '111111111111111111111111' }, U4: { id: '222222222222222222222222' } } };
  await assert.rejects(refreshTimes({
    state,
    connection: { models: {
      User: { updateOne: () => ({ exec: async () => ({ matchedCount: 1 }) }) },
      AuthSession: { updateOne: () => ({ exec: async () => ({ matchedCount: 0 }) }) },
    } },
    login: async entry => { entry.token = `__Host-accessToken=h.${claims}.s`; }, save: async () => {},
  }), /newly created session was not found/);
  assert.equal(state.sessions, undefined);
});
