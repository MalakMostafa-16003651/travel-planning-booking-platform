import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const port = process.env.PORT ?? '10000';
const apiPort = '3000';
const apiOrigin = `http://127.0.0.1:${apiPort}`;
const railwayDomain = process.env.RAILWAY_PUBLIC_DOMAIN;
const publicOrigin = process.env.FRONTEND_ORIGIN
  ?? process.env.RENDER_EXTERNAL_URL
  ?? (railwayDomain ? `https://${railwayDomain}` : undefined);
if (Number(port) === Number(apiPort)) {
  throw new Error('The Render web port must differ from the internal API port.');
}

const children = new Set();
let stopping = false;

function stop(exitCode) {
  if (stopping) return;
  stopping = true;
  process.exitCode = exitCode;
  for (const child of children) child.kill('SIGTERM');
  setTimeout(() => {
    for (const child of children) child.kill('SIGKILL');
  }, 5000).unref();
}

function start(name, directory, args, env) {
  const child = spawn(process.execPath, args, {
    cwd: new URL(`../${directory}/`, import.meta.url),
    env: { ...process.env, NODE_ENV: 'production', ...env },
    stdio: 'inherit',
  });
  children.add(child);
  child.on('error', () => {
    console.error(`${name} could not start.`);
    children.delete(child);
    stop(1);
  });
  child.on('exit', (code, signal) => {
    children.delete(child);
    if (!stopping) {
      console.error(`${name} stopped unexpectedly (${code ?? signal}).`);
      stop(1);
    }
  });
}

process.on('SIGTERM', () => stop(0));
process.on('SIGINT', () => stop(0));

const emailLinks = publicOrigin ? {
  EMAIL_VERIFICATION_URL: process.env.EMAIL_VERIFICATION_URL ?? new URL('/verify-email', publicOrigin).href,
  PASSWORD_RESET_URL: process.env.PASSWORD_RESET_URL ?? new URL('/reset-password', publicOrigin).href,
} : {};

// On-demand ISR: the API asks Next.js (on this same machine) to expire cached public pages after content writes
// that did not go through the Next.js proxy. A fresh shared secret per start, unless one is configured.
const revalidateSecret = process.env.REVALIDATE_SECRET || randomBytes(32).toString('hex');

start('NestJS', 'backend', ['dist/main.js'], {
  PORT: apiPort,
  BACKEND_HOST: '127.0.0.1',
  FRONTEND_REVALIDATE_URL: `http://127.0.0.1:${port}/api/revalidate`,
  REVALIDATE_SECRET: revalidateSecret,
  ...emailLinks,
});

const deadline = Date.now() + 90_000;
while (!stopping && Date.now() < deadline) {
  const response = await fetch(`${apiOrigin}/api/auth/me`, {
    signal: AbortSignal.timeout(1000),
  }).catch(() => undefined);
  // Without a session, 401 confirms Nest has finished initializing and is serving routes.
  if (response?.status === 401) {
    await response.body?.cancel();
    start('Next.js', 'frontend', [
      'node_modules/next/dist/bin/next', 'start', '--hostname', '0.0.0.0', '--port', port,
    ], {
      BACKEND_URL: apiOrigin,
      REVALIDATE_SECRET: revalidateSecret,
      ...(publicOrigin ? { FRONTEND_ORIGIN: publicOrigin } : {}),
    });
    break;
  }
  await response?.body?.cancel();
  await delay(500);
}

if (!stopping && children.size < 2) {
  console.error('NestJS did not become ready before the startup deadline.');
  stop(1);
}
