import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode, OtpPurpose, Policy } from '@nextwave/shared';
import { Prisma } from '@prisma/client';
import Redis from 'ioredis';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { AppError } from '../../common/errors/app-error';
import { AppConfig } from '../../config/config.module';
import { PrismaService } from '../../database/prisma.service';
import { MailService } from '../../mail/mail.service';
import { REDIS } from '../../redis/redis.module';

const RESEND_COOLDOWN_S = 60;
/** Codes one address can be sent per hour (each new code is a fresh 1-in-a-million guess target). */
const MAX_ISSUES_PER_HOUR = 8;

/**
 * Email one-time codes (sign-up, reset, change password).
 * - 6 random digits from a CSPRNG; only an HMAC (with a server pepper) is stored.
 * - TTL and lockout come from policy (default 10 min, 5 wrong → wait 15 min).
 * - A new code replaces the previous one; a code works once (conditional consume).
 */
@Injectable()
export class OtpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly config: AppConfig,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  private hash(email: string, purpose: OtpPurpose, code: string) {
    return createHmac('sha256', this.config.env.OTP_PEPPER).update(`${email}:${purpose}:${code}`).digest('hex');
  }
  private lockKey(email: string, purpose: OtpPurpose) {
    return `otp:lock:${purpose}:${email}`;
  }
  /**
   * Wrong tries are counted per (purpose, email) in Redis, NOT on the challenge row: asking for a
   * new code must not hand the guesser a fresh set of tries.
   */
  private failKey(email: string, purpose: OtpPurpose) {
    return `otp:fail:${purpose}:${email}`;
  }
  private async lockOut(email: string, purpose: OtpPurpose, challengeId: string, policy: Policy): Promise<never> {
    const lockS = policy.auth.lockout.lockoutMinutes * 60;
    await this.redis.set(this.lockKey(email, purpose), '1', 'EX', lockS);
    // The counter is NOT cleared here: guesses already past the lock check would start again
    // from one and test extra codes. It expires by itself before the lock does.
    await this.prisma.otpChallenge.updateMany({ where: { id: challengeId, consumedAt: null }, data: { consumedAt: new Date() } });
    throw AppError.tooMany(`Too many wrong codes. Wait ${policy.auth.lockout.lockoutMinutes} minutes and try again.`, lockS, ErrorCode.OTP_LOCKED);
  }

  private async assertNotLocked(email: string, purpose: OtpPurpose) {
    const ttl = await this.redis.ttl(this.lockKey(email, purpose));
    if (ttl > 0) {
      throw AppError.tooMany(`Too many wrong codes. Wait ${Math.ceil(ttl / 60)} minutes and try again.`, ttl, ErrorCode.OTP_LOCKED);
    }
  }

  /** Issue a fresh code (replacing any earlier one) and email it. */
  async issue(email: string, purpose: OtpPurpose, policy: Policy, payload?: Prisma.InputJsonValue): Promise<void> {
    await this.assertNotLocked(email, purpose);
    const last = await this.prisma.otpChallenge.findFirst({
      where: { email, purpose, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (last && Date.now() - last.lastSentAt.getTime() < RESEND_COOLDOWN_S * 1000) {
      const wait = Math.ceil((RESEND_COOLDOWN_S * 1000 - (Date.now() - last.lastSentAt.getTime())) / 1000);
      throw AppError.tooMany(`Please wait ${wait} s before asking for another code.`, wait, ErrorCode.OTP_COOLDOWN);
    }
    const issuedKey = `otp:issued:${purpose}:${email}`;
    const issued = await this.redis.incr(issuedKey);
    if (issued === 1) await this.redis.expire(issuedKey, 3600);
    if (issued > MAX_ISSUES_PER_HOUR) {
      const wait = Math.max(60, await this.redis.ttl(issuedKey));
      throw AppError.tooMany('Too many codes were requested for this email. Try again in an hour.', wait, ErrorCode.OTP_COOLDOWN);
    }
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.otpChallenge.updateMany({ where: { email, purpose, consumedAt: null }, data: { consumedAt: now } }),
      this.prisma.otpChallenge.create({
        data: {
          email,
          purpose,
          codeHash: this.hash(email, purpose, code),
          payload: payload ?? (last?.payload as Prisma.InputJsonValue | undefined) ?? Prisma.JsonNull,
          expiresAt: new Date(now.getTime() + policy.auth.otpTtlMinutes * 60_000),
          lastSentAt: now,
        },
      }),
    ]);
    await this.mail.sendOtp(email, code, purpose, policy.auth.otpTtlMinutes);
  }

  /**
   * Swaps what the active code will apply (used when "send code" is pressed again inside the
   * cooldown: no new email goes out, but the latest request is the one the code confirms).
   */
  async replacePayload(email: string, purpose: OtpPurpose, payload: Prisma.InputJsonValue): Promise<void> {
    const active = await this.prisma.otpChallenge.findFirst({ where: { email, purpose, consumedAt: null }, orderBy: { createdAt: 'desc' }, select: { id: true } });
    if (active) await this.prisma.otpChallenge.update({ where: { id: active.id }, data: { payload } });
  }

  /** Re-send for an existing flow; keeps the stored payload (e.g. pending sign-up data). */
  async resend(email: string, purpose: OtpPurpose, policy: Policy): Promise<boolean> {
    const active = await this.prisma.otpChallenge.findFirst({ where: { email, purpose, consumedAt: null }, orderBy: { createdAt: 'desc' } });
    if (!active) return false;
    await this.issue(email, purpose, policy);
    return true;
  }

  /** Check a code. Returns the stored payload on success; consumes the challenge exactly once. */
  async verify(email: string, purpose: OtpPurpose, code: string, policy: Policy): Promise<Prisma.JsonValue | null> {
    await this.assertNotLocked(email, purpose);
    const ch = await this.prisma.otpChallenge.findFirst({
      where: { email, purpose, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (!ch) throw AppError.badRequest(ErrorCode.OTP_INVALID, 'This code is wrong or has expired. Ask for a new one.');
    if (ch.expiresAt.getTime() < Date.now()) throw AppError.badRequest(ErrorCode.OTP_EXPIRED, 'This code has expired. Tap “Resend code” for a new one.');

    // Reserve the try BEFORE comparing (atomic INCR): guesses sent in parallel each use one up,
    // so a burst cannot test more codes than the limit allows.
    const max = policy.auth.lockout.maxAttempts;
    const fail = this.failKey(email, purpose);
    const tries = await this.redis.incr(fail);
    if (tries === 1) await this.redis.expire(fail, policy.auth.lockout.lockoutMinutes * 60);
    if (tries > max) await this.lockOut(email, purpose, ch.id, policy);

    const expected = Buffer.from(ch.codeHash, 'hex');
    const got = Buffer.from(this.hash(email, purpose, code), 'hex');
    if (!timingSafeEqual(expected, got)) {
      await this.prisma.otpChallenge.update({ where: { id: ch.id }, data: { attempts: { increment: 1 } } });
      if (tries >= max) await this.lockOut(email, purpose, ch.id, policy);
      const left = max - tries;
      throw AppError.badRequest(ErrorCode.OTP_INVALID, `That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.`, { triesLeft: left });
    }
    // Conditional consume: if two requests race with the right code, only one succeeds.
    const consumed = await this.prisma.otpChallenge.updateMany({ where: { id: ch.id, consumedAt: null }, data: { consumedAt: new Date() } });
    if (consumed.count !== 1) throw AppError.badRequest(ErrorCode.OTP_INVALID, 'This code was already used. Ask for a new one.');
    await this.redis.del(fail);
    return ch.payload;
  }
}
