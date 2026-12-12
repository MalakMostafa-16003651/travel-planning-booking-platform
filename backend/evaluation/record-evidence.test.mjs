import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { assertBuildSourceBinding, assertBrowserTestEvidence, assertCacheHeaderEvidence, deriveServiceEvidence } from './record-evidence.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
function sourceFixture() {
  const files = [{ path: 'frontend/package.json', sha256: sha('locked packages') },
    { path: 'frontend/src/proxy.ts', sha256: sha('reviewed visibility gate') }];
  const source = { head: 'a'.repeat(40), trackedDiffSha256: sha('evaluation changes'), files };
  const snapshot = { ...source, sha256: sha(JSON.stringify(source)) };
  return { metadata: { exitCode: 0, frontendSourceUnchanged: true, environment: { platformCurrency: 'EGP' },
    sourceBefore: snapshot, sourceAfter: snapshot }, current: { commit: 'b'.repeat(40), status: '',
    committedPaths: files.map(file => file.path), currentFiles: files } };
}

test('a final commit can bind an earlier build only with identical complete frontend bytes and clean Git source', () => {
  const { metadata, current } = sourceFixture();
  const result = assertBuildSourceBinding(metadata, current);
  assert.equal(result.commit, current.commit);
  assert.equal(result.originalBuildHead, metadata.sourceBefore.head);
  assert.equal(result.frontendFileCount, 2);
  assert.throws(() => assertBuildSourceBinding(metadata, { ...current, status: ' M frontend/src/proxy.ts' }), /not clean/);
  assert.throws(() => assertBuildSourceBinding(metadata, { ...current, currentFiles: current.currentFiles.slice(1) }), /bytes differ/);
  assert.throws(() => assertBuildSourceBinding(metadata, { ...current, currentFiles: [current.currentFiles[0],
    { ...current.currentFiles[1], sha256: sha('different visibility gate') }] }), /bytes differ/);
  assert.throws(() => assertBuildSourceBinding(metadata, { ...current, committedPaths: [...current.committedPaths, 'frontend/new.ts'] }), /file set differs/);
  assert.throws(() => assertBuildSourceBinding({ ...metadata, exitCode: 1 }, current), /must have succeeded/);
  assert.throws(() => assertBuildSourceBinding({ ...metadata, environment: { platformCurrency: 'USD' } }, current), /EGP/);
  assert.throws(() => assertBuildSourceBinding({ ...metadata, sourceAfter: { ...metadata.sourceAfter, sha256: 'changed' } }, current), /fingerprints/);
});

test('browser proof requires all tests passed on the retained production build, not just an exit label', () => {
  const metadata = { exitCode: 0, buildArtifactPreserved: true, buildId: 'evaluated-build' };
  assert.equal(assertBrowserTestEvidence(metadata, 'Running 27 tests using 1 worker\n27 passed (9.8m)', 27, 'evaluated-build').passed, 27);
  assert.throws(() => assertBrowserTestEvidence(metadata, 'Running 27 tests\n26 passed (9m)', 27, 'evaluated-build'), /complete browser suite/);
  assert.throws(() => assertBrowserTestEvidence(metadata, 'Running 27 tests\n27 passed (9m)', 27, 'different-build'), /complete browser suite/);
  assert.throws(() => assertBrowserTestEvidence({ ...metadata, buildArtifactPreserved: false },
    'Running 27 tests\n27 passed (9m)', 27, 'evaluated-build'), /complete browser suite/);
});

test('real cache headers can be observed after the browser run when bound to the current completed build', () => {
  const context = { buildId: 'final-evaluated-build', buildCompletedAt: '2026-12-12T22:08:37.792Z', now: new Date('2026-12-12T22:30:00Z') };
  // Suites may have finished before this live sample; no fabricated test-interval timestamp is needed.
  const headers = { BuildId: context.buildId, CheckedAt: '2026-12-12T22:29:00Z', Status: 200,
    NextCache: ['HIT'], CacheControl: ['no-store, private'] };
  assert.equal(assertCacheHeaderEvidence(headers, context).buildId, context.buildId);
  assert.equal(assertCacheHeaderEvidence({ ...headers, CheckedAt: context.buildCompletedAt }, context).status, 200);
  assert.equal(assertCacheHeaderEvidence({ ...headers, CheckedAt: '2026-12-12T22:30:59Z' }, context).nextCache, 'HIT');
  assert.throws(() => assertCacheHeaderEvidence({ ...headers, BuildId: 'previous-build' }, context), /current production build/);
  assert.throws(() => assertCacheHeaderEvidence({ ...headers, BuildId: undefined }, context), /current production build/);
  assert.throws(() => assertCacheHeaderEvidence({ ...headers, CheckedAt: '2026-12-12T17:40:56Z' }, context), /follow this build/);
  assert.throws(() => assertCacheHeaderEvidence({ ...headers, CheckedAt: '2026-12-12T22:31:01Z' }, context), /future/);
  assert.throws(() => assertCacheHeaderEvidence({ ...headers, CheckedAt: undefined }, context), /observation/);
  assert.throws(() => assertCacheHeaderEvidence({ ...headers, CheckedAt: 'not-a-date' }, context), /observation/);
  assert.throws(() => assertCacheHeaderEvidence(headers, { ...context, buildCompletedAt: undefined }), /observation/);
  for (const patch of [{ Status: 503 }, { Status: '200' }, { NextCache: undefined }, { NextCache: 'MISS' },
    { NextCache: 'NOT-HIT' }, { NextCache: ['MISS', 'HIT'] }, { CacheControl: undefined },
    { CacheControl: 'no-store' }, { CacheControl: 'private' }, { CacheControl: 'no-store, privatex' }]) {
    assert.throws(() => assertCacheHeaderEvidence({ ...headers, ...patch }, context), /header proof is missing/);
  }
});

test('missing or declared service facts cannot manufacture dashboard, inbox or listener readiness', () => {
  const empty = deriveServiceEvidence({});
  assert.equal(empty.configuration.stripeTest, false);
  assert.equal(empty.configuration.fxConfigured, false);
  assert.equal(empty.configuration.backendSecretsOnly, false);
  assert.equal(empty.configuration.mailConfigured, false);
  assert.equal(empty.webhookForwarding.active, false);
  assert.equal(empty.stripeDashboard.ready, false);
  assert.equal(empty.bonuses.inboxReady, false);

  const now = new Date('2026-12-12T20:00:00Z');
  const observations = { stripeDashboard: { ready: true, mode: 'authenticatedTest', observedAt: '2026-12-12T19:30:00Z' },
    bonuses: { declared: true, mail: true, inboxReady: false, flightChange: true, analytics: true, deployment: false } };
  const listener = { active: true, pid: 123, forwardTo: 'http://localhost:3200/api/payments/webhook',
    events: ['payment_intent.succeeded', 'payment_intent.payment_failed', 'charge.refunded', 'refund.updated'] };
  const input = { config: { STRIPE_SECRET_KEY: 'sk_test_' + 'a'.repeat(24), FXRATES_API_KEY: 'configured-provider-key',
    SMTP_HOST: 'smtp.example.test', SMTP_PORT: '587', SMTP_USER: 'private-user', SMTP_PASS: 'private-password', SMTP_FROM: 'evaluation@example.test' },
    frontendInspected: true, observations, listener, listenerLog: 'Ready! sandbox connected', now,
    listenerProcess: { pid: 123, name: 'stripe.exe', commandLine: 'stripe listen --forward-to localhost:3200/api/payments/webhook' } };
  const evidence = deriveServiceEvidence(input);
  assert.equal(evidence.stripeDashboard.ready, true);
  assert.equal(evidence.configuration.stripeTest, true);
  assert.equal(evidence.configuration.fxConfigured, true);
  assert.equal(evidence.configuration.backendSecretsOnly, true);
  assert.equal(evidence.configuration.mailConfigured, true);
  assert.equal(evidence.webhookForwarding.active, true);
  assert.equal(evidence.webhookForwarding.deliveriesVerified, false);
  assert.equal(evidence.bonuses.inboxReady, false); // SMTP configuration is not an observed inbox.
  assert.equal(evidence.bonuses.deployment, false);
  assert.equal(JSON.stringify(evidence).includes('private-password'), false);
  assert.equal(JSON.stringify(evidence).includes(input.config.STRIPE_SECRET_KEY), false);
  assert.equal(deriveServiceEvidence({ ...input, listenerProcess: null }).webhookForwarding.active, false);
  assert.equal(deriveServiceEvidence({ ...input, listenerProcess: { ...input.listenerProcess, name: 'unrelated.exe' } }).webhookForwarding.active, false);
  assert.equal(deriveServiceEvidence({ ...input, observations: { ...observations,
    stripeDashboard: { ...observations.stripeDashboard, observedAt: '2026-12-10T19:30:00Z' } } }).stripeDashboard.ready, false);
  assert.equal(deriveServiceEvidence({ ...input, frontendConfig: { NEXT_PUBLIC_STRIPE_SECRET_KEY: input.config.STRIPE_SECRET_KEY } }).configuration.backendSecretsOnly, false);
  assert.equal(deriveServiceEvidence({ ...input, listenerLog: 'Ready! sandbox connected\n<-- [200] POST http://localhost:3200/api/payments/webhook' }).webhookForwarding.deliveriesVerified, true);
});
