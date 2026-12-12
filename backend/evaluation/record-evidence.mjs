#!/usr/bin/env node
/** Bind actual local build/test/service observations to an evaluated commit. No service or DB mutations. */
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { evaluationDate, validateTarget } from './target.mjs';

const check = (value, message) => { if (!value) throw new Error(`Evaluation evidence: ${message}`); };
const sha = value => createHash('sha256').update(value).digest('hex');
const sorted = values => [...values].sort();
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const manifest = files => [...files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
const fingerprintHash = value => sha(JSON.stringify({ head: value.head, trackedDiffSha256: value.trackedDiffSha256, files: value.files }));
const parseJson = text => JSON.parse(text.replace(/^\uFEFF/, ''));
const textValue = value => Array.isArray(value) ? value.join(', ') : String(value ?? '');
const validDate = value => Number.isFinite(Date.parse(value));

/** A later commit can own the original build only when every committed frontend file still matches its bytes. */
export function assertBuildSourceBinding(metadata, { commit, status, currentFiles, committedPaths }) {
  check(metadata?.exitCode === 0 && metadata.frontendSourceUnchanged === true, 'The default production build must have succeeded with unchanged source.');
  check(metadata.environment?.platformCurrency === 'EGP', 'The evaluated build must use EGP.');
  const before = metadata.sourceBefore, after = metadata.sourceAfter;
  check(before?.sha256 === after?.sha256 && before?.sha256 === fingerprintHash(before)
    && after?.sha256 === fingerprintHash(after), 'Build source fingerprints are missing or inconsistent.');
  check(/^[a-f\d]{40,64}$/i.test(commit), 'Current Git commit is invalid.');
  check(!String(status).trim(), 'Frontend source is not clean in Git; commit the tested frontend before binding evidence.');
  const files = manifest(after.files ?? []);
  check(files.length > 0 && new Set(files.map(file => file.path)).size === files.length
    && files.every(file => file.path.startsWith('frontend/') && !file.path.split('/').includes('..') && /^[a-f\d]{64}$/.test(file.sha256)),
  'Build manifest paths/hashes are invalid.');
  check(equal(files.map(file => file.path), sorted(committedPaths)), 'The committed frontend file set differs from the evaluated build.');
  check(equal(files, manifest(currentFiles)), 'Frontend source bytes differ from the evaluated build; rebuild and re-test before binding.');
  return { commit, originalBuildHead: after.head, frontendManifestSha256: sha(JSON.stringify(files)),
    frontendFileCount: files.length, frontendWorkingTreeClean: true, files };
}

export function assertBrowserTestEvidence(metadata, log, minimum, buildId) {
  const total = Number(/Running\s+(\d+)\s+tests?/.exec(log)?.[1]);
  const passed = Number(/\b(\d+)\s+passed\s*\(/.exec(log)?.[1]);
  check(metadata?.exitCode === 0 && metadata.buildArtifactPreserved === true && metadata.buildId === buildId
    && total === passed && passed >= minimum, 'A successful complete browser suite for this build is missing.');
  return { total, passed, buildId, startedAt: metadata.startedAt, completedAt: metadata.completedAt };
}

/** A real live sample may follow the suites, but must identify the current build and follow its completion. */
export function assertCacheHeaderEvidence(headers, { buildId, buildCompletedAt, now = new Date() }) {
  check(typeof buildId === 'string' && buildId.length > 0 && headers?.BuildId === buildId,
    'Actual cache header proof does not identify the current production build.');
  const directives = textValue(headers.CacheControl).split(',').map(value => value.trim().toLowerCase());
  check(headers.Status === 200 && textValue(headers.NextCache).trim() === 'HIT'
    && directives.includes('no-store') && directives.includes('private'),
  'Actual HTTP 200 cache HIT/no-store/private header proof is missing.');
  const checkedAt = Date.parse(headers.CheckedAt), completedAt = Date.parse(buildCompletedAt), currentTime = now.getTime();
  check(typeof headers.CheckedAt === 'string' && Number.isFinite(checkedAt) && Number.isFinite(completedAt)
    && Number.isFinite(currentTime) && checkedAt >= completedAt && checkedAt <= currentTime + 60_000,
  'Cache header observation must follow this build and cannot be in the future (60-second clock tolerance).');
  return { buildId, checkedAt: headers.CheckedAt, status: headers.Status, nextCache: 'HIT', cacheControl: textValue(headers.CacheControl) };
}

const hasRoute = (log, path, flag) => log.split(/\r?\n/).some(line => line.trimEnd().endsWith(' ' + path) && flag.test(line));

/** Service readiness never comes from a declaration or configuration value alone. */
export function deriveServiceEvidence({ config = {}, frontendConfig = {}, publicEnvironment = {}, observations = {},
  listener = {}, listenerLog = '', listenerProcess = null, now = new Date(), frontendInspected = false, frontendSecretLikeValue = false }) {
  const configured = key => typeof config[key] === 'string' && config[key].trim().length > 0 && !/[<>]/.test(config[key]);
  const sensitive = /^(?:MONGODB_URI|EVAL_MONGODB_URI|PROTECTED_MONGODB_URI|JWT_SECRET|STRIPE_SECRET_KEY|STRIPE_WEBHOOK_SECRET|FXRATES_API_KEY|SMTP_(?:PASS|USER)|MAILTRAP_SANDBOX_TOKEN)$/;
  const publicSensitive = /^NEXT_PUBLIC_.*(?:SECRET|PASSWORD|SMTP|MONGODB|FXRATES|MAILTRAP|TOKEN)/i;
  const frontendKeys = [...Object.keys(frontendConfig), ...Object.keys(publicEnvironment)];
  const backendSecretsOnly = frontendInspected && !frontendSecretLikeValue && !frontendKeys.some(key => sensitive.test(key) || publicSensitive.test(key));
  const stamp = observations.stripeDashboard?.observedAt;
  const dashboard = observations.stripeDashboard;
  const dashboardFresh = validDate(stamp) && Date.parse(stamp) <= now.getTime() + 5 * 60_000
    && Date.parse(stamp) >= now.getTime() - 24 * 60 * 60_000;
  const dashboardReady = dashboard?.ready === true && /test|sandbox/i.test(dashboard.mode ?? '') && dashboardFresh;
  const expectedEvents = ['payment_intent.succeeded', 'payment_intent.payment_failed', 'charge.refunded', 'refund.updated'];
  const forwardTo = textValue(listener.forwardTo);
  const liveListener = listener.active === true && Number.isInteger(listener.pid) && listener.pid > 0
    && listenerProcess?.pid === listener.pid && /^stripe(?:\.exe)?$/i.test(listenerProcess.name ?? '')
    && /\blisten\b/i.test(listenerProcess.commandLine ?? '') && /3200\/api\/payments\/webhook/.test(listenerProcess.commandLine ?? '')
    && /3200\/api\/payments\/webhook/.test(forwardTo) && expectedEvents.every(event => listener.events?.includes(event))
    && /Ready!/i.test(listenerLog);
  const deliveriesVerified = Boolean(liveListener && /\[200\].*\/api\/payments\/webhook/i.test(listenerLog));
  const smtpConfigured = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM'].every(configured);
  const mailtrapConfigured = ['MAILTRAP_SANDBOX_TOKEN', 'MAILTRAP_SANDBOX_INBOX_ID', 'MAILTRAP_SANDBOX_FROM'].every(configured);
  const declared = observations.bonuses?.declared === true;
  return {
    configuration: { stripeTest: /^sk_test_[A-Za-z0-9]+$/.test(config.STRIPE_SECRET_KEY ?? ''),
      fxConfigured: configured('FXRATES_API_KEY'), backendSecretsOnly,
      mailConfigured: smtpConfigured || mailtrapConfigured, mailTransport: mailtrapConfigured ? 'mailtrap' : smtpConfigured ? 'smtp' : null,
      verificationUrlConfigured: configured('EMAIL_VERIFICATION_URL'), resetUrlConfigured: configured('PASSWORD_RESET_URL') },
    webhookForwarding: { active: Boolean(liveListener), pid: liveListener ? listener.pid : null,
      forwardTo: liveListener ? forwardTo : null, deliveriesVerified },
    stripeDashboard: { ready: Boolean(dashboardReady), mode: dashboardReady ? dashboard.mode : null,
      observedAt: dashboardReady ? stamp : null, requiresLiveRecheck: true },
    bonuses: { declared, mail: declared && observations.bonuses.mail === true,
      inboxReady: declared && observations.bonuses.inboxReady === true,
      flightChange: declared && observations.bonuses.flightChange === true, analytics: declared && observations.bonuses.analytics === true,
      analyticsPeriod: declared && typeof observations.bonuses.analyticsPeriod === 'string' ? observations.bonuses.analyticsPeriod : null,
      deployment: declared && observations.bonuses.deployment === true },
  };
}

function processObservation(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    const script = `$p=Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}' -ErrorAction Stop; if($p){[pscustomobject]@{pid=[int]$p.ProcessId;name=$p.Name;commandLine=$p.CommandLine}|ConvertTo-Json -Compress}`;
    return parseJson(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
      { encoding: 'utf8', windowsHide: true, timeout: 15000, stdio: ['ignore', 'pipe', 'ignore'] }));
  } catch { return null; }
}

async function optionalJson(path) { try { return parseJson(await readFile(path, 'utf8')); } catch { return {}; } }
async function optionalText(path) { try { return await readFile(path, 'utf8'); } catch { return ''; } }
async function atomicJson(path, data) {
  const temporary = path + '.' + randomBytes(6).toString('hex') + '.tmp';
  await writeFile(temporary, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  await rename(temporary, path);
}

export async function recordEvidence({ date, envFile, repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..') }) {
  date = evaluationDate(date);
  check(envFile, 'Use --env-file for the private evaluation configuration.');
  const require = createRequire(join(repo, 'backend/package.json'));
  const { parse } = require('dotenv');
  const config = { ...parse(await readFile(resolve(envFile))), ...process.env };
  const target = validateTarget(config.EVAL_MONGODB_URI, date, config.PROTECTED_MONGODB_URI);
  const directory = join(repo, 'backend/evaluation/.local', target.database);
  const state = parseJson(await readFile(join(directory, 'state.json'), 'utf8'));
  check(state.database === target.database && state.evaluationDate === date && state.targetHost === target.host,
    'Private state does not match the configured evaluation target.');
  const artifacts = join(repo, 'backend/evaluation/.local/evidence');
  const buildMetadataPath = join(artifacts, 'next-build-evaluated.json'), buildLogPath = join(artifacts, 'next-build-evaluated.log');
  const buildMetadata = parseJson(await readFile(buildMetadataPath, 'utf8')), buildLog = await readFile(buildLogPath, 'utf8');
  const git = args => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const commit = git(['rev-parse', 'HEAD']);
  const committedPaths = git(['ls-tree', '-r', '--name-only', 'HEAD', '--', 'frontend']).split(/\r?\n/).filter(Boolean);
  const currentFiles = await Promise.all(committedPaths.map(async path => ({ path, sha256: sha(await readFile(join(repo, path))) })));
  const binding = assertBuildSourceBinding(buildMetadata, { commit, committedPaths, currentFiles,
    status: git(['status', '--porcelain', '--untracked-files=all', '--', 'frontend']) });
  const buildId = (await readFile(join(repo, 'frontend/.next/BUILD_ID'), 'utf8')).trim();
  const blogMetadata = parseJson(await readFile(join(artifacts, 'blog-tests.json'), 'utf8'));
  const renderingMetadata = parseJson(await readFile(join(artifacts, 'rendering-tests.json'), 'utf8'));
  const blogLog = await readFile(join(artifacts, 'blog-tests.log'), 'utf8'), renderingLog = await readFile(join(artifacts, 'rendering-tests.log'), 'utf8');
  const blog = assertBrowserTestEvidence(blogMetadata, blogLog, 27, buildId), targeted = assertBrowserTestEvidence(renderingMetadata, renderingLog, 4, buildId);
  check(validDate(buildMetadata.completedAt) && [blog, targeted].every(test => validDate(test.startedAt) && validDate(test.completedAt)
    && Date.parse(test.startedAt) >= Date.parse(buildMetadata.completedAt) && Date.parse(test.completedAt) >= Date.parse(test.startedAt)),
  'Browser tests do not follow the recorded production build.');
  const headers = parseJson(await readFile(join(artifacts, 'public-cache-headers.json'), 'utf8'));
  assertCacheHeaderEvidence(headers, { buildId, buildCompletedAt: buildMetadata.completedAt });
  const readSource = path => readFile(join(repo, 'frontend/src', path), 'utf8');
  const publicPages = ['app/blog/[id]/page.tsx', 'app/authors/[id]/page.tsx', 'app/explore/itineraries/[id]/page.tsx'];
  const publicSources = await Promise.all(publicPages.map(readSource));
  const publicISR = publicSources.every(source => /export const dynamic = ['"]force-static['"]/.test(source)
    && /export const revalidate = 300/.test(source))
    && ['/blog/[id]', '/authors/[id]', '/explore/itineraries/[id]', '/public-content/[kind]/[id]/[revision]'].every(path => hasRoute(buildLog, path, /[○●]/));
  const privateDynamic = ['/blog', '/flights', '/itineraries/[id]', '/bookings', '/admin'].every(path => hasRoute(buildLog, path, /ƒ/));
  const editors = await Promise.all(['features/blog/post-editor.tsx', 'features/itineraries/itinerary-editor.tsx'].map(readSource));
  const clientEditors = editors.every(source => /^\s*['"]use client['"];/.test(source));
  const proxy = await readSource('proxy.ts'), cache = await readSource('features/public-content/server.ts');
  const visibilityGate = /cache: ['"]no-store['"]/.test(proxy) && /contentRevision/.test(proxy) && /public-content/.test(proxy)
    && /cache: ['"]force-cache['"]/.test(cache) && /revision !== expected/.test(cache)
    && !/headers:\s*\{[^}]*\b(?:Cookie|Authorization)\s*:/i.test(cache);
  check(publicISR && privateDynamic && clientEditors && visibilityGate, 'Current source/build does not establish all required rendering categories and the visibility gate.');

  const frontendConfig = {};
  for (const filename of ['.env', '.env.production', '.env.local', '.env.production.local'])
    Object.assign(frontendConfig, parse(await optionalText(join(repo, 'frontend', filename))));
  const publicEnvironment = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.startsWith('NEXT_PUBLIC_')));
  let frontendSecretLikeValue = false;
  for (const file of currentFiles.filter(file => file.path.startsWith('frontend/src/'))) {
    if (/(?:sk|rk)_(?:test|live)_[A-Za-z0-9]{12,}|whsec_[A-Za-z0-9]{12,}/.test(await readFile(join(repo, file.path), 'utf8'))) frontendSecretLikeValue = true;
  }
  const observations = await optionalJson(join(directory, 'ui-observations.json'));
  const listener = await optionalJson(join(directory, 'stripe-listen.json'));
  const services = deriveServiceEvidence({ config, frontendConfig, publicEnvironment, observations, listener,
    listenerLog: await optionalText(join(directory, 'stripe-listen.log')), listenerProcess: processObservation(listener.pid),
    frontendInspected: true, frontendSecretLikeValue });
  const renderingPath = join(artifacts, `rendering-bound-${commit}.json`), bindingPath = join(artifacts, `source-bound-${commit}.json`);
  await mkdir(artifacts, { recursive: true });
  await atomicJson(bindingPath, { recordedAt: new Date().toISOString(), buildId, ...binding,
    buildMetadataPath, buildMetadataSha256: sha(await readFile(buildMetadataPath)), buildLogPath, buildLogSha256: sha(buildLog) });
  await atomicJson(renderingPath, { commit, buildId, publicISR, privateDynamic, clientEditors, visibilityGate,
    blog, targeted, headers, sourceBindingPath: bindingPath, blogLogPath: join(artifacts, 'blog-tests.log'),
    renderingLogPath: join(artifacts, 'rendering-tests.log'), review: 'Anonymous revision-keyed ISR and fresh canonical/internal visibility gates reviewed; signed-in/paginated views remain dynamic.' });
  const previous = await optionalJson(join(directory, 'evidence.json'));
  const evidence = { ...previous, recordedAt: new Date().toISOString(), evaluationDate: date, database: target.database, runId: state.runId,
    revision: commit, build: { success: true, path: buildLogPath, commit, buildId, bindingPath,
      metadataPath: buildMetadataPath, frontendManifestSha256: binding.frontendManifestSha256 },
    rendering: { sourceChecked: true, browserChecked: true, publicISR, privateDynamic, clientEditors,
      path: renderingPath, commit, buildId, targetedTests: targeted.passed, blogTests: blog.passed },
    ...services, observationPath: join(directory, 'ui-observations.json') };
  await atomicJson(join(directory, 'evidence.json'), evidence);
  return { commit, buildId, frontendFilesMatched: binding.frontendFileCount, blogTests: blog.passed,
    renderingTests: targeted.passed, configuration: services.configuration, webhookActive: services.webhookForwarding.active,
    webhook200Observed: services.webhookForwarding.deliveriesVerified, stripeDashboardReady: services.stripeDashboard.ready,
    inboxReady: services.bonuses.inboxReady, evidencePath: join(directory, 'evidence.json') };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const option = name => { const inline = args.find(value => value.startsWith(name + '='));
    const index = args.indexOf(name); return inline ? inline.slice(name.length + 1) : index >= 0 ? args[index + 1] : undefined; };
  recordEvidence({ date: option('--date'), envFile: option('--env-file') }).then(value => console.log(JSON.stringify(value, null, 2)))
    .catch(error => { console.error(String(error.message).replace(/mongodb(?:\+srv)?:\/\/\S+/g, '[private database URI]')
      .replace(/(?:sk|rk)_(?:test|live)_[A-Za-z0-9]+|whsec_[A-Za-z0-9]+/g, '[private service key]')); process.exitCode = 1; });
}
