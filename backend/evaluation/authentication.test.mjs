import assert from 'node:assert/strict';
import { test } from 'node:test';
import { authenticateEvaluationMode } from './authentication.mjs';

function fixture() {
  const calls = [];
  const state = { accounts: Object.fromEntries(['A1', 'U2', 'U3', 'U5', 'U6', 'U7', 'M5'].map(key => [key, { id: key, token: 'old-token' }])) };
  const users = { A1: { status: 'ACTIVE' }, U2: { status: 'ACTIVE' }, U3: { status: 'SUSPENDED' },
    U5: { status: 'DEACTIVATED' }, U6: { status: 'SUSPENDED' }, U7: { status: 'ACTIVE', mustChangePassword: true }, M5: { status: 'SUSPENDED' } };
  return { calls, state, users,
    connection: { models: { User: { findById: key => ({ select: () => ({ lean: () => ({ exec: async () => users[key] }) }) }) } } },
    async login(account) { calls.push(account.id); account.token = 'fresh-token'; },
  };
}

test('serve does not attempt seed-account logins; refresh only logs in A1 and U2', async () => {
  const ctx = fixture();
  await authenticateEvaluationMode(ctx, 'serve');
  assert.deepEqual(ctx.calls, []);
  await authenticateEvaluationMode(ctx, 'refresh');
  assert.deepEqual(ctx.calls, ['A1', 'U2']);
  assert.equal(ctx.users.U5.status, 'DEACTIVATED');
  assert.equal(ctx.users.U7.mustChangePassword, true);
});

test('verify skips evaluator-ineligible accounts without restoring statuses or credentials', async () => {
  const ctx = fixture();
  await authenticateEvaluationMode(ctx, 'verify');
  assert.deepEqual(ctx.calls, ['A1', 'U2']);
  for (const key of ['U3', 'U5', 'U6', 'U7', 'M5']) {
    assert.equal(ctx.state.authenticationChecks[key].status, 'skipped');
    assert.equal(ctx.state.accounts[key].token, null);
  }
  assert.equal(ctx.users.U5.status, 'DEACTIVATED');
});

test('verify records changed-password authorization failures but propagates service/database failures', async () => {
  const ctx = fixture();
  ctx.login = async account => { if (account.id === 'U2') throw Object.assign(new Error('changed fixture password'), { status: 401 }); };
  await authenticateEvaluationMode(ctx, 'verify');
  assert.equal(ctx.state.authenticationChecks.U2.reason, 'credentials-no-longer-eligible');
  ctx.login = async () => { throw Object.assign(new Error('synthetic infrastructure failure'), { status: 503 }); };
  await assert.rejects(authenticateEvaluationMode(ctx, 'verify'), /synthetic infrastructure failure/);
  ctx.login = async () => { throw Object.assign(new Error('fixture owner is deactivated'), { status: 401 }); };
  await assert.rejects(authenticateEvaluationMode(ctx, 'refresh'), /fixture owner is deactivated/);
});
