import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  ErrorCode,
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
import { createHash } from 'node:crypto';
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
import { addQualificationsFor } from '../org/teaching-qualifications';

interface PendingSignup {
  name: string;
  passwordHash: string;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: PolicyService,
    private readonly otp: OtpService,
    private readonly sessions: SessionService,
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

  async signupStart(input: SignupStartInput, ip: string) {
    await this.rate.enforce(`signup:ip:${ip}`, 300, 3600, 'Too many sign-up attempts from this network. Try again later.');
    const { policy } = await this.orgFor(input.email);
    this.checkEmail(input.email, policy);
    const problem = passwordProblem(input.password, policy.auth.passwordMinLength);
    if (problem) throw AppError.badRequest(ErrorCode.WEAK_PASSWORD, problem);
    const existing = await this.prisma.user.findUnique({ where: { email: input.email } });
    if (existing) throw AppError.conflict(ErrorCode.ACCOUNT_EXISTS, 'An account with this email already exists. Sign in, or use “Forgot password?”.');
    const payload: PendingSignup = { name: input.name, passwordHash: await hashPassword(input.password) };
    await this.otp.issue(input.email, 'SIGNUP', policy, { ...payload });
  }

  async signupVerify(email: string, code: string) {
    const { org, policy } = await this.orgFor(email);
    const parsed = this.checkEmail(email, policy);
    const payload = (await this.otp.verify(email, 'SIGNUP', code, policy)) as PendingSignup | null;
    if (!payload?.passwordHash) throw AppError.badRequest(ErrorCode.OTP_INVALID, 'This code is wrong or has expired. Ask for a new one.');

    const roster = await this.prisma.rosterEntry.findUnique({ where: { orgId_email: { orgId: org.id, email } } });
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

      // Role, name, enrollment ID and section come from the roster — never from the email (FR-3/4).
      const idMismatch = !!(roster.enrollmentId && parsed.enrollmentId && roster.enrollmentId !== parsed.enrollmentId);
      const user = await tx.user.create({
        data: {
          orgId: org.id,
          email,
          name: roster.name,
          passwordHash: payload.passwordHash,
          role: roster.role,
          status: 'ACTIVE',
          enrollmentId: roster.enrollmentId,
          emailEnrollmentId: parsed.enrollmentId,
          idMismatch,
          department: roster.department,
        },
      });
      let convId: string | null = null;
      if (roster.sectionId) {
        await tx.unitMember.create({
          data: { unitId: roster.sectionId, userId: user.id, memberRole: roster.role === 'STUDENT' ? 'STUDENT' : 'TEACHER' },
        });
        convId = await this.sectionChat.addMember(tx, roster.sectionId, user.id, roster.role === 'STUDENT' ? 'MEMBER' : 'MOD');
      }
      // Staff placement recorded by a roster import before the person signed up.
      const extra = (roster.extra ?? {}) as { assignments?: { sectionId: string; subjectId: string }[]; headOf?: string };
      for (const a of extra.assignments ?? []) {
        await tx.teachingAssignment.upsert({
          where: { teacherId_sectionId_subjectId: { teacherId: user.id, sectionId: a.sectionId, subjectId: a.subjectId } },
          create: { teacherId: user.id, sectionId: a.sectionId, subjectId: a.subjectId },
          update: {},
        });
        await tx.unitMember.upsert({
          where: { unitId_userId: { unitId: a.sectionId, userId: user.id } },
          create: { unitId: a.sectionId, userId: user.id, memberRole: 'TEACHER' },
          update: {},
        });
        await this.sectionChat.addMember(tx, a.sectionId, user.id, 'MOD');
      }
      await addQualificationsFor(tx, user.id, extra.assignments ?? []);
      if (extra.headOf) await tx.unitMember.create({ data: { unitId: extra.headOf, userId: user.id, memberRole: 'HEAD' } });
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
    return `login:fail:${createHash('sha256').update(email).digest('hex').slice(0, 24)}`;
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

  async resetStart(input: ResetStartInput, ip: string) {
    await this.rate.enforce(`reset:ip:${ip}`, 300, 3600, 'Too many reset attempts from this network. Try again later.');
    const { policy } = await this.orgFor(input.email);
    this.checkEmail(input.email, policy);
    const problem = passwordProblem(input.newPassword, policy.auth.passwordMinLength);
    if (problem) throw AppError.badRequest(ErrorCode.WEAK_PASSWORD, problem);
    const user = await this.prisma.user.findUnique({ where: { email: input.email } });
    // Same response whether or not the account exists (no account enumeration).
    if (!user || user.status === 'BLOCKED') return;
    await this.otp.issue(input.email, 'RESET', policy, { passwordHash: await hashPassword(input.newPassword) });
  }

  async resetVerify(email: string, code: string) {
    const { policy } = await this.orgFor(email);
    const payload = (await this.otp.verify(email, 'RESET', code, policy)) as { passwordHash?: string } | null;
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!payload?.passwordHash || !user) throw AppError.badRequest(ErrorCode.OTP_INVALID, 'This code is wrong or has expired. Ask for a new one.');
    await this.prisma.user.update({ where: { id: user.id }, data: { passwordHash: payload.passwordHash, passwordChangedAt: new Date() } });
    // "We signed you out on your other devices."
    await this.sessions.revokeAllForUser(user.id);
    await this.redis.del(`${this.failKey(email)}:lock`);
    await this.audit.log({ actorId: user.id, action: 'user.password.reset', entityType: 'user', entityId: user.id, summary: 'Password reset by email code · signed out everywhere' });
  }

  async resend(email: string, purpose: 'SIGNUP' | 'RESET' | 'CHANGE_PASSWORD') {
    const { policy } = await this.orgFor(email);
    // Silent no-op when there is no active flow (reset must not reveal accounts).
    await this.otp.resend(email, purpose, policy);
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
    await this.prisma.user.update({ where: { id: userId }, data: { passwordHash: payload.passwordHash, passwordChangedAt: new Date() } });
    const others = await this.sessions.revokeAllForUser(userId, { exceptSessionId: sessionId });
    await this.audit.log({ actorId: userId, action: 'user.password.change', entityType: 'user', entityId: userId, after: { otherSessionsSignedOut: others } });
    return { otherSessionsSignedOut: others };
  }
}
