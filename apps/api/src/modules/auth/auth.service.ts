import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  ErrorCode,
  isStaffRole,
  LoginInput,
  LoginResponse,
  parseUniversityEmail,
  Policy,
  ResetStartInput,
  Rooms,
  SignupStartInput,
} from '@nextwave/shared';
import type { Request, Response } from 'express';
import Redis from 'ioredis';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { AuditService } from '../../audit/audit.service';
import { AppError } from '../../common/errors/app-error';
import { RateLimitService } from '../../common/rate-limit.service';
import { PrismaService } from '../../database/prisma.service';
import { PolicyService } from '../../policy/policy.service';
import { REDIS } from '../../redis/redis.module';
import { RealtimeService } from '../../realtime/realtime.service';
import { OrgQueryService } from '../org/org-query.service';
import { SectionChatService } from '../org/section-chat.service';
import { MeService } from '../users/me.service';
import { OtpService } from './otp.service';
import { burnPasswordCheck, hashPassword, passwordProblem, verifyPassword } from './password';
import { SessionService } from './session.service';
import { TokenService } from './token.service';

/** Redis key counting wrong sign-in tries for an email (`:lock` appended while locked out). */
export const loginFailKey = (email: string) => `login:fail:${createHash('sha256').update(email).digest('hex').slice(0, 24)}`;

interface PendingSignup {
  name: string;
  passwordHash: string;
  flowHash?: string;
}

const flowHashOf = (flowId: string) => createHash('sha256').update(flowId).digest('hex');
const newFlowId = () => randomBytes(24).toString('base64url');

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: PolicyService,
    private readonly otp: OtpService,
    private readonly sessions: SessionService,
    private readonly tokens: TokenService,
    private readonly me: MeService,
    private readonly org: OrgQueryService,
    private readonly sectionChat: SectionChatService,
    private readonly rate: RateLimitService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** There is one organization per deployment today (multi-tenant later via email domain). */
  private async orgFor(email: string) {
    const domain = email.split('@')[1] ?? '';
    const org = await this.prisma.organization.findFirst({ where: { emailDomain: domain } });
    if (!org) throw AppError.badRequest(ErrorCode.NOT_UNIVERSITY_EMAIL, 'Only @gehu.ac.in emails can sign in.');
    return { org, policy: await this.policies.get(org.id) };
  }

  /** Domain + configured pattern check shared by sign-up and reset. */
  private checkEmail(raw: string, policy: Policy) {
    const parsed = parseUniversityEmail(raw, {
      domain: policy.auth.allowedDomain,
      studentPattern: policy.auth.studentEmailPattern,
      staffPattern: policy.auth.staffEmailPattern,
    });
    if (!parsed.domainOk) throw AppError.badRequest(ErrorCode.NOT_UNIVERSITY_EMAIL, 'This is not a @gehu.ac.in email.');
    if (parsed.kind === 'INVALID')
      throw AppError.badRequest(ErrorCode.BAD_EMAIL_FORMAT, 'This email does not match the university email format. Ask the Admin Office.');
    return parsed;
  }

  // ───────────── Sign-up ─────────────

  /**
   * Sign-up is for students only (design 09). Staff (faculty, head, admin) get their account from
   * an admin, with a temporary password. The roster decides when it knows the email; otherwise the
   * email format does. The answer depends only on roster/format, so it reveals no account.
   */
  private refuseStaffSignup(kind: 'STUDENT' | 'STAFF' | 'INVALID', roster: { role: string; active: boolean } | null) {
    const staff = roster?.active ? isStaffRole(roster.role) : kind === 'STAFF';
    if (staff)
      throw AppError.forbidden(
        'Staff accounts are created by the Admin Office. Sign in with the email and temporary password they gave you.',
        ErrorCode.STAFF_SIGNUP_CLOSED,
      );
  }

  /**
   * The emailed code proves the mailbox; the flow id proves this is the browser that chose the
   * password. Both are needed. Checked after the code, so a wrong flow tells a guesser nothing.
   */
  private assertFlow(payload: { flowHash?: string } | null, flowId: string) {
    const a = Buffer.from(payload?.flowHash ?? '', 'hex');
    const b = Buffer.from(flowHashOf(flowId), 'hex');
    if (a.length !== b.length || !timingSafeEqual(a, b))
      throw AppError.badRequest(ErrorCode.OTP_INVALID, 'This request was started again from another device or tab. Go back and start again here.');
  }

  async signupStart(input: SignupStartInput, ip: string): Promise<{ flowId: string }> {
    await this.rate.enforce(`signup:ip:${ip}`, 300, 3600, 'Too many sign-up attempts from this network. Try again later.');
    const { org, policy } = await this.orgFor(input.email);
    const parsed = this.checkEmail(input.email, policy);
    this.refuseStaffSignup(parsed.kind, await this.prisma.rosterEntry.findUnique({ where: { orgId_email: { orgId: org.id, email: input.email } } }));
    const problem = passwordProblem(input.password, policy.auth.passwordMinLength);
    if (problem) throw AppError.badRequest(ErrorCode.WEAK_PASSWORD, problem);
    const existing = await this.prisma.user.findUnique({ where: { email: input.email } });
    if (existing) throw AppError.conflict(ErrorCode.ACCOUNT_EXISTS, 'An account with this email already exists. Sign in, or use “Forgot password?”.');
    const flowId = newFlowId();
    const payload: PendingSignup = { name: input.name, passwordHash: await hashPassword(input.password), flowHash: flowHashOf(flowId) };
    await this.otp.issue(input.email, 'SIGNUP', policy, { ...payload });
    return { flowId };
  }

  /** Code guessing is also capped per network, on top of the per-email lockout in OtpService. */
  private verifyLimit(ip: string) {
    return this.rate.enforce(`otpverify:ip:${ip}`, 600, 600, 'Too many code attempts from this network. Wait a few minutes.');
  }

  async signupVerify(email: string, code: string, flowId: string, ip: string) {
    await this.verifyLimit(ip);
    const { org, policy } = await this.orgFor(email);
    const parsed = this.checkEmail(email, policy);
    const payload = (await this.otp.verify(email, 'SIGNUP', code, policy)) as PendingSignup | null;
    if (!payload?.passwordHash) throw AppError.badRequest(ErrorCode.OTP_INVALID, 'This code is wrong or has expired. Ask for a new one.');
    this.assertFlow(payload, flowId);

    const roster = await this.prisma.rosterEntry.findUnique({ where: { orgId_email: { orgId: org.id, email } } });
    // Checked again here: the roster may have changed between "send code" and "verify".
    this.refuseStaffSignup(parsed.kind, roster);
    const result = await this.prisma.$transaction(async (tx) => {
      if (await tx.user.findUnique({ where: { email } }))
        throw AppError.conflict(ErrorCode.ACCOUNT_EXISTS, 'An account with this email already exists. Sign in instead.');

      if (!roster || !roster.active) {
        // Real GEHU email, but not in the roster → waits for an admin (FR-3).
        const user = await tx.user.create({
          data: {
            orgId: org.id,
            email,
            name: payload.name,
            passwordHash: payload.passwordHash,
            role: 'STUDENT',
            status: 'PENDING',
            emailEnrollmentId: parsed.enrollmentId,
            requestedAt: new Date(),
          },
        });
        await this.audit.log({ actorId: user.id, action: 'user.signup.pending', entityType: 'user', entityId: user.id, summary: `${email} signed up · not in roster` }, tx);
        return { user, rosterMatch: false as const, sectionId: null, convId: null };
      }

      // Name, enrollment ID and section come from the roster — never from the email (FR-3/4).
      // The role is always STUDENT here: staff rows were refused above.
      const idMismatch = !!(roster.enrollmentId && parsed.enrollmentId && roster.enrollmentId !== parsed.enrollmentId);
      const user = await tx.user.create({
        data: {
          orgId: org.id,
          email,
          name: roster.name,
          passwordHash: payload.passwordHash,
          role: 'STUDENT',
          status: 'ACTIVE',
          enrollmentId: roster.enrollmentId,
          emailEnrollmentId: parsed.enrollmentId,
          idMismatch,
          department: roster.department,
        },
      });
      let convId: string | null = null;
      if (roster.sectionId) {
        await tx.unitMember.create({ data: { unitId: roster.sectionId, userId: user.id, memberRole: 'STUDENT' } });
        convId = await this.sectionChat.addMember(tx, roster.sectionId, user.id, 'MEMBER');
      }
      if (idMismatch) {
        await tx.adminFlag.create({
          data: { type: 'ID_MISMATCH', userId: user.id, data: { fromEmail: parsed.enrollmentId, fromRoster: roster.enrollmentId } },
        });
      }
      await tx.userSettings.create({ data: { userId: user.id } });
      await this.audit.log(
        { actorId: user.id, action: 'user.signup', entityType: 'user', entityId: user.id, summary: `Account created · email OTP verified · roster match${idMismatch ? ' · ID mismatch' : ''}`, after: { role: user.role, idMismatch } },
        tx,
      );
      return { user, rosterMatch: true as const, sectionId: roster.sectionId, convId };
    });

    if (!result.rosterMatch || result.user.idMismatch) this.realtime.toRoom(Rooms.admins(), 'badges:update', {});
    const section = result.sectionId ? await this.org.sectionInfo(result.sectionId) : null;
    return {
      rosterMatch: result.rosterMatch,
      role: result.user.role,
      sectionLabel: section?.label ?? null,
      firstName: result.user.name.replace(/^(Dr\.|Prof\.|Mr\.|Ms\.|Mrs\.)\s+/i, '').split(' ')[0],
      idMismatch: result.user.idMismatch,
    };
  }

  // ───────────── Sign-in ─────────────

  private failKey(email: string) {
    return loginFailKey(email);
  }

  async login(input: LoginInput, req: Request, res: Response): Promise<LoginResponse> {
    const ip = req.ip ?? 'unknown';
    // Per-IP ceiling sized for campus NAT (thousands of students share one public IP at 9 AM);
    // password guessing is stopped by the per-account lockout below, not by this.
    await this.rate.enforce(`login:ip:${ip}`, 600, 60, 'Too many sign-in attempts from this network. Wait a minute.');
    const { policy } = await this.orgFor(input.email);
    const { maxAttempts, lockoutMinutes } = policy.auth.lockout;

    const lockTtl = await this.redis.ttl(`${this.failKey(input.email)}:lock`);
    if (lockTtl > 0) {
      throw AppError.tooMany(`Too many wrong tries. Wait ${Math.ceil(lockTtl / 60)} minutes, or reset your password.`, lockTtl, ErrorCode.ACCOUNT_LOCKED);
    }

    const user = await this.prisma.user.findUnique({ where: { email: input.email } });
    const ok = user ? await verifyPassword(user.passwordHash, input.password) : (await burnPasswordCheck(input.password), false);
    if (!user || !ok) {
      const key = this.failKey(input.email);
      const { count } = await this.rate.hit(key, lockoutMinutes * 60);
      if (count >= maxAttempts) {
        await this.redis.set(`${key}:lock`, '1', 'EX', lockoutMinutes * 60);
        await this.rate.reset(key);
        throw AppError.tooMany(`Too many wrong tries. Wait ${lockoutMinutes} minutes, or reset your password.`, lockoutMinutes * 60, ErrorCode.ACCOUNT_LOCKED);
      }
      throw AppError.unauthorized('Wrong email or password.', ErrorCode.INVALID_CREDENTIALS);
    }
    if (user.status === 'BLOCKED') throw AppError.forbidden('This account is blocked. Contact the Admin Office.', ErrorCode.ACCOUNT_BLOCKED);
    await this.rate.reset(this.failKey(input.email));
    // Only reached with the right password, so this does not reveal which accounts exist.
    if (user.mustChangePassword && user.tempPasswordExpiresAt && user.tempPasswordExpiresAt <= new Date())
      throw AppError.unauthorized('This temporary password has expired. Ask the Admin Office for a new one.', ErrorCode.TEMP_PASSWORD_EXPIRED);

    const { accessToken } = await this.sessions.create(user, {
      remember: input.remember,
      req,
      res,
      sessionTtlDays: policy.auth.sessionTtlDays,
    });
    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    return { accessToken, user: await this.me.build(user.id) };
  }

  async refresh(req: Request, res: Response) {
    const { accessToken, userId } = await this.sessions.rotate(req, res);
    return { accessToken, user: await this.me.build(userId) };
  }

  // ───────────── Password reset / change ─────────────

  async resetStart(input: ResetStartInput, ip: string): Promise<{ flowId: string }> {
    // Made up front and returned in every case, so the answer looks the same with or without an account.
    const flowId = newFlowId();
    await this.rate.enforce(`reset:ip:${ip}`, 300, 3600, 'Too many reset attempts from this network. Try again later.');
    const { policy } = await this.orgFor(input.email);
    this.checkEmail(input.email, policy);
    const problem = passwordProblem(input.newPassword, policy.auth.passwordMinLength);
    if (problem) throw AppError.badRequest(ErrorCode.WEAK_PASSWORD, problem);
    const user = await this.prisma.user.findUnique({ where: { email: input.email } });
    // Same response whether or not the account exists (no account enumeration).
    // Hash in every case so the response time does not depend on whether the account exists.
    const passwordHash = await hashPassword(input.newPassword);
    if (!user || user.status === 'BLOCKED') return { flowId };
    try {
      await this.otp.issue(input.email, 'RESET', policy, { passwordHash, flowHash: flowHashOf(flowId) });
    } catch (err) {
      // "Wait 60 s" would only ever be sent for a real account: swallow it (no enumeration).
      // The code already in the inbox now confirms THIS request (this browser, this password);
      // whoever does not hold that code gains nothing from having pressed the button.
      if (err instanceof AppError && err.code === ErrorCode.OTP_COOLDOWN) {
        await this.otp.replacePayload(input.email, 'RESET', { passwordHash, flowHash: flowHashOf(flowId) });
        return { flowId };
      }
      if (err instanceof AppError && err.code === ErrorCode.OTP_LOCKED) return { flowId };
      throw err;
    }
    return { flowId };
  }

  async resetVerify(email: string, code: string, flowId: string, ip: string) {
    await this.verifyLimit(ip);
    const { policy } = await this.orgFor(email);
    const payload = (await this.otp.verify(email, 'RESET', code, policy)) as { passwordHash?: string; flowHash?: string } | null;
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!payload?.passwordHash || !user) throw AppError.badRequest(ErrorCode.OTP_INVALID, 'This code is wrong or has expired. Ask for a new one.');
    this.assertFlow(payload, flowId);
    // A password chosen through the emailed code is a permanent one: it also replaces a temporary password.
    await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: payload.passwordHash, passwordChangedAt: new Date(), mustChangePassword: false, tempPasswordExpiresAt: null },
    });
    // "We signed you out on your other devices."
    await this.sessions.revokeAllForUser(user.id);
    await this.redis.del(`${this.failKey(email)}:lock`);
    await this.audit.log({ actorId: user.id, action: 'user.password.reset', entityType: 'user', entityId: user.id, summary: 'Password reset by email code · signed out everywhere' });
  }

  async resend(email: string, purpose: 'SIGNUP' | 'RESET' | 'CHANGE_PASSWORD') {
    const { policy } = await this.orgFor(email);
    // Silent no-op when there is no active flow (reset must not reveal accounts).
    try {
      await this.otp.resend(email, purpose, policy);
    } catch (err) {
      if (purpose === 'RESET' && err instanceof AppError && (err.code === ErrorCode.OTP_COOLDOWN || err.code === ErrorCode.OTP_LOCKED)) return;
      throw err;
    }
  }

  async changePasswordStart(userId: string, currentPassword: string, newPassword: string) {
    await this.rate.enforce(`pwchange:${userId}`, 5, 3600);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const policy = await this.policies.get(user.orgId);
    if (!(await verifyPassword(user.passwordHash, currentPassword))) throw AppError.badRequest(ErrorCode.INVALID_CREDENTIALS, 'Your current password is not right.');
    const problem = passwordProblem(newPassword, policy.auth.passwordMinLength);
    if (problem) throw AppError.badRequest(ErrorCode.WEAK_PASSWORD, problem);
    await this.otp.issue(user.email, 'CHANGE_PASSWORD', policy, { passwordHash: await hashPassword(newPassword) });
    return { sentTo: user.email };
  }

  async changePasswordVerify(userId: string, sessionId: string, code: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const policy = await this.policies.get(user.orgId);
    const payload = (await this.otp.verify(user.email, 'CHANGE_PASSWORD', code, policy)) as { passwordHash?: string } | null;
    if (!payload?.passwordHash) throw AppError.badRequest(ErrorCode.OTP_INVALID, 'This code is wrong or has expired.');
    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash: payload.passwordHash, passwordChangedAt: new Date(), mustChangePassword: false, tempPasswordExpiresAt: null },
    });
    const others = await this.sessions.revokeAllForUser(userId, { exceptSessionId: sessionId });
    await this.audit.log({ actorId: userId, action: 'user.password.change', entityType: 'user', entityId: userId, after: { otherSessionsSignedOut: others } });
    return { otherSessionsSignedOut: others };
  }

  /**
   * First sign-in of an admin-created staff account: swap the temporary password for a permanent
   * one. No email code here: the person just proved they hold the temporary password, and the
   * session can do nothing else until this succeeds. Returns a fresh, unrestricted access token.
   */
  async setInitialPassword(userId: string, sessionId: string, currentPassword: string, newPassword: string): Promise<LoginResponse> {
    await this.rate.enforce(`pwinitial:${userId}`, 10, 3600);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.mustChangePassword) throw AppError.conflict(ErrorCode.CONFLICT, 'Your password is already set. Use Settings to change it.');
    if (user.tempPasswordExpiresAt && user.tempPasswordExpiresAt <= new Date())
      throw AppError.unauthorized('This temporary password has expired. Ask the Admin Office for a new one.', ErrorCode.TEMP_PASSWORD_EXPIRED);
    if (!(await verifyPassword(user.passwordHash, currentPassword)))
      throw AppError.badRequest(ErrorCode.INVALID_CREDENTIALS, 'The temporary password is not right.');
    const policy = await this.policies.get(user.orgId);
    const problem = passwordProblem(newPassword, policy.auth.passwordMinLength);
    if (problem) throw AppError.badRequest(ErrorCode.WEAK_PASSWORD, problem);
    if (newPassword === currentPassword) throw AppError.badRequest(ErrorCode.WEAK_PASSWORD, 'Choose a password different from the temporary one.');

    // Conditional update: two tabs submitting together cannot both "win" with different passwords.
    const done = await this.prisma.user.updateMany({
      where: { id: userId, mustChangePassword: true, passwordHash: user.passwordHash },
      data: { passwordHash: await hashPassword(newPassword), passwordChangedAt: new Date(), mustChangePassword: false, tempPasswordExpiresAt: null },
    });
    if (done.count !== 1) throw AppError.conflict(ErrorCode.CONFLICT, 'Your password was already set. Sign in again.');
    await this.sessions.revokeAllForUser(userId, { exceptSessionId: sessionId });
    await this.audit.log({ actorId: userId, action: 'user.password.initial', entityType: 'user', entityId: userId, summary: 'Temporary password replaced at first sign-in' });
    // The token that got us here carries the "temporary password" mark; hand back one without it.
    const accessToken = await this.tokens.signAccess({ id: user.id, role: user.role, orgId: user.orgId, mustChangePassword: false }, sessionId);
    return { accessToken, user: await this.me.build(userId) };
  }
}
