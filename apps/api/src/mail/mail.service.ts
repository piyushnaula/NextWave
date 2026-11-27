import { Global, Injectable, Logger, Module } from '@nestjs/common';
import nodemailer, { Transporter } from 'nodemailer';
import { AppConfig } from '../config/config.module';

/** Transactional email (OTP codes, approval notices). Mailpit catches everything locally. */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transport: Transporter;
  /** Test-only outbox so integration tests can read OTP codes without SMTP. */
  readonly testOutbox: { to: string; subject: string; text: string }[] = [];

  constructor(private readonly config: AppConfig) {
    const e = config.env;
    this.transport = nodemailer.createTransport({
      host: e.SMTP_HOST,
      port: e.SMTP_PORT,
      secure: e.SMTP_SECURE,
      auth: e.SMTP_USER ? { user: e.SMTP_USER, pass: e.SMTP_PASS } : undefined,
      connectionTimeout: 5000,
      socketTimeout: 10000,
    });
  }

  async send(to: string, subject: string, text: string, html?: string) {
    if (this.config.isTest) {
      this.testOutbox.push({ to, subject, text });
      return;
    }
    await this.transport.sendMail({ from: this.config.env.MAIL_FROM, to, subject, text, html });
  }

  async sendOtp(to: string, code: string, purpose: 'SIGNUP' | 'RESET' | 'CHANGE_PASSWORD', ttlMin: number) {
    const what =
      purpose === 'SIGNUP' ? 'create your NextWave account' : purpose === 'RESET' ? 'reset your NextWave password' : 'change your NextWave password';
    const text = `Your code to ${what} is ${code}.\n\nIt expires in ${ttlMin} minutes. Never share this code with anyone — NextWave staff will never ask for it.\n\nIf you did not request this, you can ignore this email.`;
    const html = `<div style="font-family:Inter,Segoe UI,sans-serif;color:#15161c"><p>Your code to ${what} is</p><p style="font:700 28px 'JetBrains Mono',monospace;letter-spacing:.2em;background:#ddf75b;display:inline-block;padding:8px 14px;border:2px solid #15161c;border-radius:12px">${code}</p><p>It expires in ${ttlMin} minutes. Never share this code with anyone.</p><p style="color:#6f6c62">If you did not request this, you can ignore this email.</p></div>`;
    try {
      await this.send(to, `NextWave code: ${code}`, text, html);
    } catch (err) {
      this.logger.error(`OTP email to ${to} failed: ${(err as Error).message}`);
      throw err;
    }
  }
}

@Global()
@Module({ providers: [MailService], exports: [MailService] })
export class MailModule {}
