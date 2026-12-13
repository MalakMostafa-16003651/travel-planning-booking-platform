#!/usr/bin/env node
/** Run the real Stripe CLI with private environment values, without printing keys. */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluationDate, validateTarget } from './target.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(new URL('../package.json', import.meta.url));
const args = process.argv.slice(2);
const option = name => { const index = args.indexOf(name); return index < 0 ? undefined : args[index + 1]; };
const date = evaluationDate(option('--date'));
const file = resolve(option('--env-file') || '../.env.evaluation.local');
const cli = option('--stripe-cli');
if (!cli || !existsSync(cli)) throw new Error('Pass --stripe-cli with the installed official Stripe CLI executable.');
const { parse } = require('dotenv');
const environment = parse(readFileSync(file));
const target = validateTarget(environment.EVAL_MONGODB_URI, date, environment.PROTECTED_MONGODB_URI);
if (!/^sk_test_[A-Za-z0-9]+$/.test(environment.STRIPE_SECRET_KEY || '')) throw new Error('A real Stripe sandbox key is required.');
const directory = join(here, '.local', target.database);
mkdirSync(directory, { recursive: true });
const log = join(directory, 'stripe-listen.log');
const statusFile = join(directory, 'stripe-listen.json');
const port = environment.EVAL_PORT || '3200';
// Nest deliberately binds IPv4 loopback. Windows' localhost can resolve to ::1
// in the CLI, which would refuse every otherwise-valid signed callback.
const status = { active: false, startedAt: new Date().toISOString(), forwardTo: `http://127.0.0.1:${port}/api/payments/webhook`, events: ['payment_intent.succeeded', 'payment_intent.payment_failed', 'charge.refunded', 'refund.updated'] };
writeFileSync(log, '', { mode: 0o600 });
writeFileSync(statusFile, JSON.stringify(status, null, 2), { mode: 0o600 });
const child = spawn(cli, ['listen', '--events', status.events.join(','), '--forward-to', status.forwardTo], {
  env: { ...process.env, STRIPE_API_KEY: environment.STRIPE_SECRET_KEY }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
});
status.pid = child.pid;
let recent = '';
function receive(bytes) {
  const text = bytes.toString('utf8');
  recent = (recent + text).slice(-4000);
  const secret = /whsec_[A-Za-z0-9]+/.exec(recent)?.[0];
  if (secret && !status.active) {
    const updated = { ...parse(readFileSync(file)), STRIPE_WEBHOOK_SECRET: secret };
    writeFileSync(file, Object.entries(updated).map(([key, value]) => `${key}=${JSON.stringify(value)}`).join('\n') + '\n', { mode: 0o600 });
    status.active = true;
    status.readyAt = new Date().toISOString();
    writeFileSync(statusFile, JSON.stringify(status, null, 2), { mode: 0o600 });
    console.log('Real Stripe CLI forwarding is ready; signing secret saved privately. Start/restart the evaluation API with this environment.');
  }
  appendFileSync(log, text.replace(/whsec_[A-Za-z0-9]+/g, '[private signing secret]').replace(/(?:sk|rk)_(?:test|live)_[A-Za-z0-9]+/g, '[private API key]'));
  if (/\[200\].*POST/.test(text)) {
    status.lastSuccessfulDeliveryAt = new Date().toISOString();
    writeFileSync(statusFile, JSON.stringify(status, null, 2), { mode: 0o600 });
  }
}
child.stdout.on('data', receive);
child.stderr.on('data', receive);
child.once('error', error => { console.error(error.code || 'Stripe CLI failed to start'); process.exitCode = 1; });
child.once('exit', code => { status.active = false; status.exitCode = code; status.stoppedAt = new Date().toISOString(); writeFileSync(statusFile, JSON.stringify(status, null, 2), { mode: 0o600 }); process.exitCode = code || 0; });
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => child.kill());
