import { ConfigService } from '@nestjs/config';
import { isEmail } from 'class-validator';

export interface MailConfiguration { host: string; port: number; user: string; pass: string; from: string }
export function readMailConfiguration(config: ConfigService): MailConfiguration | undefined {
  const keys = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM'] as const;
  const values = keys.map((key) => config.get<unknown>(key));
  if (values.every((value) => value === undefined || value === '')) return undefined;
  if (values.some((value) => typeof value !== 'string' || value.length === 0 || /[\r\n]/.test(value))) {
    throw new Error('SMTP settings must all be configured without line breaks');
  }
  const [host, rawPort, user, pass, from] = values as string[];
  const port = Number(rawPort);
  if (!/^[a-zA-Z0-9.-]+$/.test(host) || !/^\d+$/.test(rawPort) || !Number.isInteger(port) || port < 1 || port > 65535 || !isEmail(from)) {
    throw new Error('SMTP host, port or sender configuration is invalid');
  }
  return { host, port, user, pass, from };
}

export function readMailtrapSandboxConfiguration(
  config: ConfigService,
): { token: string; inboxId: string; from: string } | undefined {
  const token = config.get<unknown>('MAILTRAP_SANDBOX_TOKEN');
  const inboxId = config.get<unknown>('MAILTRAP_SANDBOX_INBOX_ID');
  const from = config.get<unknown>('MAILTRAP_SANDBOX_FROM');
  if ([token, inboxId, from].every(value => value === undefined || value === '')) return undefined;
  if (
    typeof token !== 'string' || !/^[!-~]+$/.test(token)
    || typeof inboxId !== 'string' || !/^[1-9]\d*$/.test(inboxId)
    || typeof from !== 'string' || !isEmail(from)
  ) {
    throw new Error('Mailtrap sandbox requires a token, numeric inbox ID and sender address');
  }
  return { token, inboxId, from };
}

export function readPasswordResetUrl(config: ConfigService): string | undefined { return readTrustedMailUrl(config, 'PASSWORD_RESET_URL'); }

export function readTrustedMailUrl(config: ConfigService, key: 'PASSWORD_RESET_URL' | 'EMAIL_VERIFICATION_URL'): string | undefined {
  const value = config.get<unknown>(key);
  if (value === undefined || value === '') return undefined;
  try {
    if (typeof value !== 'string' || /[\r\n]/.test(value)) throw new Error();
    const url = new URL(value);
    const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((!localHttp && url.protocol !== 'https:') || url.username || url.password || url.search || url.hash) throw new Error();
    return url.toString();
  } catch { throw new Error(key + ' must be a trusted HTTPS URL without credentials, query or fragment (HTTP allowed only on loopback)'); }
}
