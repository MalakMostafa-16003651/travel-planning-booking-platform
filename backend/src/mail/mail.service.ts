import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport, Transporter } from 'nodemailer';
import { readMailConfiguration, readMailtrapSandboxConfiguration } from './mail.config';

@Injectable()
export class MailService {
  private readonly sandbox?: ReturnType<typeof readMailtrapSandboxConfiguration>;
  private readonly transport?: Transporter;
  private readonly from?: string;
  constructor(config: ConfigService) {
    this.sandbox = readMailtrapSandboxConfiguration(config);
    if (this.sandbox) return;
    const settings = readMailConfiguration(config);
    if (!settings) return;
    this.from = settings.from;
    this.transport = createTransport({
      host: settings.host, port: settings.port, secure: settings.port === 465,
      requireTLS: true, auth: { user: settings.user, pass: settings.pass },
      connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 10_000,
      logger: false, debug: false, disableFileAccess: true, disableUrlAccess: true,
    });
  }
  isConfigured(): boolean { return !!(this.sandbox || this.transport); }
  assertConfigured(): void {
    if (!this.isConfigured()) throw new ServiceUnavailableException('Password recovery is not configured');
  }
  async send(message: { to: string; subject: string; text: string }): Promise<void> {
    this.assertConfigured();
    if (this.sandbox) {
      const { token, inboxId, from } = this.sandbox;
      const { to, subject, text } = message;
      const response = await fetch(`https://sandbox.api.mailtrap.io/api/send/${inboxId}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: { email: from }, to: [{ email: to }], subject, text }),
        signal: AbortSignal.timeout(10_000),
        redirect: 'error',
      });
      await response.body?.cancel();
      if (!response.ok) throw new Error(`Mailtrap sandbox rejected delivery (HTTP ${response.status})`);
      return;
    }
    // Callers cannot override the trusted sender, transport, attachments or envelope.
    await this.transport!.sendMail({ from: this.from, to: message.to, subject: message.subject, text: message.text });
  }
}
