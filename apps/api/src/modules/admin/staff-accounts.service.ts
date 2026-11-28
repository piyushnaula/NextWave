import { Inject, Injectable } from '@nestjs/common';
import { CreateStaffInput, ErrorCode, isStaffRole, parseUniversityEmail, StaffCredentials, StaffRole, suggestStaffEmail, TEMP_PASSWORD_TTL_DAYS } from '@nextwave/shared';
import { Prisma } from '@prisma/client';
import Redis from 'ioredis';
import { randomInt } from 'node:crypto';
import { AuditService } from '../../audit/audit.service';
import type { AuthUser } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import { PrismaService, Tx } from '../../database/prisma.service';
import { MailService } from '../../mail/mail.service';
import { PolicyService } from '../../policy/policy.service';
import { REDIS } from '../../redis/redis.module';
import { loginFailKey } from '../auth/auth.service';
import { hashPassword } from '../auth/password';
import { SessionService } from '../auth/session.service';
import { OrgQueryService } from '../org/org-query.service';
import { SectionChatService } from '../org/section-chat.service';
import { addQualificationsFor } from '../org/teaching-qualifications';

/** No 0/O, 1/l/I: the password is read off a screen or a slip of paper and typed by hand. */
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz';
const DIGITS = '23456789';
const ALPHABET = LETTERS + DIGITS;

/**
 * "K7mq-R2xd-9Tnp": 12 characters from a 55-symbol alphabet (about 69 bits) drawn from the OS
 * CSPRNG. Redrawn until it has a letter and a digit, so it passes the same rule users must follow.
 */
export function generateTempPassword(): string {
  for (;;) {
    const chars = Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]!);
    if (!chars.some((c) => DIGITS.includes(c)) || !chars.some((c) => LETTERS.includes(c))) continue;
    return [chars.slice(0, 4), chars.slice(4, 8), chars.slice(8, 12)].map((g) => g.join('')).join('-');
  }
}

const tempExpiry = () => new Date(Date.now() + TEMP_PASSWORD_TTL_DAYS * 86_400_000);

/**
 * Staff accounts (faculty, head, admin) — design 09.
 * Staff never sign up: an admin creates the account, the server generates a temporary password,
 * and the person must replace it at first sign-in. The clear-text password leaves the server
 * exactly once (in the response to the admin); only its argon2 hash is stored, and it is never
 * logged, audited or emailed.
 */
@Injectable()
export class StaffAccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: PolicyService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly sessions: SessionService,
    private readonly org: OrgQueryService,
    private readonly sectionChat: SectionChatService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async create(actor: AuthUser, input: CreateStaffInput): Promise<StaffCredentials> {
    const policy = await this.policies.get(actor.orgId);
    const email = input.email ?? suggestStaffEmail(input.name, policy.auth.allowedDomain);
    if (!email) throw AppError.unprocessable(ErrorCode.VALIDATION, 'Type the email: it could not be built from this name.');

    const parsed = parseUniversityEmail(email, {
      domain: policy.auth.allowedDomain,
      studentPattern: policy.auth.studentEmailPattern,
      staffPattern: policy.auth.staffEmailPattern,
    });
    if (!parsed.domainOk) throw AppError.unprocessable(ErrorCode.NOT_UNIVERSITY_EMAIL, `Staff emails must end with @${policy.auth.allowedDomain}.`);
    if (parsed.kind === 'STUDENT')
      throw AppError.unprocessable(ErrorCode.ROLE_CATEGORY_LOCKED, 'This is a student email (it carries an enrollment ID). A staff account needs a staff email.');
    if (parsed.kind !== 'STAFF')
      throw AppError.unprocessable(ErrorCode.BAD_EMAIL_FORMAT, 'This email does not match the staff email format set in Policies (for example meera.joshi@gehu.ac.in).');
    if (input.role === 'HEAD' && !input.courseId) throw AppError.unprocessable(ErrorCode.VALIDATION, 'Choose the course this head runs.');

    const existing = await this.prisma.user.findUnique({ where: { email: parsed.email }, select: { status: true } });
    if (existing)
      throw AppError.conflict(
        ErrorCode.ACCOUNT_EXISTS,
        existing.status === 'PENDING'
          ? 'A sign-up with this email is waiting under Pending approvals. Reject it first, then create the staff account.'
          : 'An account with this email already exists.',
      );
    const roster = await this.prisma.rosterEntry.findUnique({ where: { orgId_email: { orgId: actor.orgId, email: parsed.email } } });
    if (roster?.active && !isStaffRole(roster.role))
      throw AppError.unprocessable(ErrorCode.ROLE_CATEGORY_LOCKED, 'The roster lists this email as a student. A student cannot become staff; fix the roster first.');

    const temporaryPassword = generateTempPassword();
    const passwordHash = await hashPassword(temporaryPassword);
    const expiresAt = tempExpiry();
    const name = input.name;

    let userId: string;
    try {
      userId = await this.prisma.$transaction(async (tx) => {
        const course =
          input.role === 'HEAD' ? await tx.orgUnit.findFirst({ where: { id: input.courseId!, orgId: actor.orgId, type: 'COURSE', archivedAt: null } }) : null;
        if (input.role === 'HEAD' && !course) throw AppError.notFound('Course not found.');

        const user = await tx.user.create({
          data: {
            orgId: actor.orgId,
            email: parsed.email,
            name,
            passwordHash,
            role: input.role,
            status: 'ACTIVE',
            mustChangePassword: true,
            tempPasswordExpiresAt: expiresAt,
            approvedById: actor.id,
            department: roster?.department ?? null,
          },
        });
        // Same rule as approvals: the person is also in the roster, so "who is who" stays in one place.
        await tx.rosterEntry.upsert({
          where: { orgId_email: { orgId: actor.orgId, email: parsed.email } },
          create: { orgId: actor.orgId, email: parsed.email, name, role: input.role, extra: course ? { headOf: course.id } : {} },
          update: { role: input.role, active: true },
        });
        if (course) await tx.unitMember.create({ data: { unitId: course.id, userId: user.id, memberRole: 'HEAD' } });
        // Classes a roster import recorded for this email before the account existed.
        if (roster?.active) await this.applyRosterPlacement(tx, actor.orgId, user.id, input.role, roster.extra);
        await tx.userSettings.create({ data: { userId: user.id } });
        await this.audit.log(
          {
            actorId: actor.id,
            action: 'user.staff.create',
            entityType: 'user',
            entityId: user.id,
            summary: `${parsed.email.split('@')[0]} created as ${input.role.toLowerCase()}${course ? ` · ${course.name}` : ''} · temporary password issued`,
            after: { role: input.role, email: parsed.email, tempPasswordExpiresAt: expiresAt.toISOString() },
          },
          tx,
        );
        return user.id;
      });
    } catch (err) {
      // Two admins creating the same person at once: the unique email index decides.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
        throw AppError.conflict(ErrorCode.ACCOUNT_EXISTS, 'An account with this email already exists.');
      throw err;
    }
    await this.org.invalidateUser(userId);
    // The password is deliberately NOT in this email: the admin hands it over.
    await this.mail
      .send(
        parsed.email,
        'Your NextWave staff account',
        `Hello ${name}, the Admin Office created a NextWave ${input.role.toLowerCase()} account for ${parsed.email}. Ask the Admin Office for your temporary password, sign in within ${TEMP_PASSWORD_TTL_DAYS} days, and choose your own password when asked. The Admin Office will never ask for your new password.`,
      )
      .catch(() => undefined);
    return { id: userId, name, email: parsed.email, role: input.role, temporaryPassword, expiresAt: expiresAt.toISOString() };
  }

  /**
   * Applies `{ assignments, headOf }` stored on a roster row. Ids that no longer exist (section
   * archived, subject removed since the import) are skipped instead of failing the whole creation.
   */
  private async applyRosterPlacement(tx: Tx, orgId: string, userId: string, role: StaffRole, extraRaw: Prisma.JsonValue) {
    const extra = (extraRaw ?? {}) as { assignments?: { sectionId: string; subjectId: string }[]; headOf?: string };
    if (role !== 'ADMIN' && extra.assignments?.length) {
      const [sections, subjects] = await Promise.all([
        tx.orgUnit.findMany({ where: { orgId, type: 'SECTION', archivedAt: null, id: { in: extra.assignments.map((a) => a.sectionId) } }, select: { id: true } }),
        tx.subject.findMany({ where: { orgId, id: { in: extra.assignments.map((a) => a.subjectId) } }, select: { id: true } }),
      ]);
      const okSection = new Set(sections.map((s) => s.id));
      const okSubject = new Set(subjects.map((s) => s.id));
      const valid = extra.assignments.filter((a) => okSection.has(a.sectionId) && okSubject.has(a.subjectId));
      await addQualificationsFor(tx, userId, valid);
      for (const a of valid) {
        await tx.teachingAssignment.upsert({
          where: { teacherId_sectionId_subjectId: { teacherId: userId, sectionId: a.sectionId, subjectId: a.subjectId } },
          create: { teacherId: userId, sectionId: a.sectionId, subjectId: a.subjectId },
          update: {},
        });
        await tx.unitMember.upsert({
          where: { unitId_userId: { unitId: a.sectionId, userId } },
          create: { unitId: a.sectionId, userId, memberRole: 'TEACHER' },
          update: {},
        });
        await this.sectionChat.addMember(tx, a.sectionId, userId, 'MOD');
      }
    }
    if (role === 'HEAD' && extra.headOf) {
      const course = await tx.orgUnit.findFirst({ where: { id: extra.headOf, orgId, type: 'COURSE', archivedAt: null }, select: { id: true } });
      if (course)
        await tx.unitMember.upsert({
          where: { unitId_userId: { unitId: course.id, userId } },
          create: { unitId: course.id, userId, memberRole: 'HEAD' },
          update: {},
        });
    }
  }

  /**
   * New temporary password for a staff account (lost slip, expired, or the person forgot their
   * password and has no working mailbox). Every open session ends; the old password stops working.
   */
  async reissue(actor: AuthUser, userId: string): Promise<StaffCredentials> {
    const u = await this.prisma.user.findFirst({ where: { id: userId, orgId: actor.orgId } });
    if (!u) throw AppError.notFound('User not found.');
    if (!isStaffRole(u.role))
      throw AppError.unprocessable(ErrorCode.ROLE_CATEGORY_LOCKED, 'Students reset their own password with the emailed code (“Forgot password?”).');
    if (u.id === actor.id) throw AppError.unprocessable(ErrorCode.VALIDATION, 'Change your own password in Settings.');

    const temporaryPassword = generateTempPassword();
    const passwordHash = await hashPassword(temporaryPassword);
    const expiresAt = tempExpiry();
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: u.id }, data: { passwordHash, mustChangePassword: true, tempPasswordExpiresAt: expiresAt } });
      await this.audit.log(
        {
          actorId: actor.id,
          action: 'user.temp_password',
          entityType: 'user',
          entityId: u.id,
          summary: `${u.email.split('@')[0]} · new temporary password issued · signed out everywhere`,
          after: { tempPasswordExpiresAt: expiresAt.toISOString() },
        },
        tx,
      );
    });
    await this.sessions.revokeAllForUser(u.id);
    // A lockout from earlier wrong tries must not block the brand-new password.
    await this.redis.del(loginFailKey(u.email), `${loginFailKey(u.email)}:lock`);
    return { id: u.id, name: u.name, email: u.email, role: u.role, temporaryPassword, expiresAt: expiresAt.toISOString() };
  }
}
