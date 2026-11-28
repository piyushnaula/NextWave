import { Inject, Injectable } from '@nestjs/common';
import Redis from 'ioredis';
import { REDIS } from '../../redis/redis.module';
import { approvalDecisionSchema, ErrorCode, roleCategory, updateUserSchema, usersQuerySchema } from '@nextwave/shared';
import { Prisma, Role } from '@prisma/client';
import { z } from 'zod';
import { AuditService } from '../../audit/audit.service';
import type { AuthUser } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import { PrismaService, Tx } from '../../database/prisma.service';
import { MailService } from '../../mail/mail.service';
import { PolicyService } from '../../policy/policy.service';
import { SessionService } from '../auth/session.service';
import { TokenService } from '../auth/token.service';
import { OrgQueryService } from '../org/org-query.service';
import { SectionChatService } from '../org/section-chat.service';
import { StatsService } from '../reports/stats.service';

const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const dec = <T>(s?: string): T | null => {
  if (!s) return null;
  try {
    return JSON.parse(Buffer.from(s, 'base64url').toString()) as T;
  } catch {
    return null;
  }
};

@Injectable()
export class UsersAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly org: OrgQueryService,
    private readonly sectionChat: SectionChatService,
    private readonly sessions: SessionService,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly policies: PolicyService,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly statsService: StatsService,
  ) {}

  // ───────────── console stats ─────────────

  async stats(orgId: string) {
    const [users, students, pending, mismatches, sections, courses, live, online] = await Promise.all([
      this.prisma.user.count({ where: { orgId, status: { not: 'PENDING' } } }),
      this.prisma.user.count({ where: { orgId, role: 'STUDENT', status: 'ACTIVE' } }),
      this.prisma.user.count({ where: { orgId, status: 'PENDING' } }),
      this.prisma.adminFlag.count({ where: { type: 'ID_MISMATCH', status: 'OPEN' } }),
      this.prisma.orgUnit.count({ where: { orgId, type: 'SECTION', archivedAt: null } }),
      this.prisma.orgUnit.count({ where: { orgId, type: 'COURSE', archivedAt: null } }),
      this.prisma.meeting.count({ where: { status: 'LIVE', host: { orgId } } }),
      this.onlineUsers(),
    ]);
    return { users, students, pending, mismatches, sections, courses, liveMeetings: live, online };
  }

  /** Users with at least one live socket (presence keys expire, so crashed instances do not inflate this). */
  private async onlineUsers(): Promise<number> {
    let n = 0;
    let cursor = '0';
    do {
      const [next, keys] = await this.redis.scan(cursor, 'MATCH', 'presence:*', 'COUNT', 1000);
      cursor = next;
      n += keys.length;
    } while (cursor !== '0');
    return n;
  }

  // ───────────── users list / detail ─────────────

  async list(orgId: string, q: z.infer<typeof usersQuerySchema>) {
    const raw = dec<{ name?: unknown; id?: unknown }>(q.cursor);
    // The cursor comes from the client: accept plain strings only, never a Prisma operator object.
    if (q.cursor && !(raw && typeof raw.name === 'string' && typeof raw.id === 'string')) throw AppError.badRequest(ErrorCode.VALIDATION, 'This page link is not valid. Start the list again.');
    const cursor = raw as { name: string; id: string } | null;
    // Search and "after the cursor" are two separate OR groups that must BOTH hold. (They used to
    // share the key `OR`, so page 2 silently dropped the search.)
    const search: Prisma.UserWhereInput | null = q.q
      ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { email: { contains: q.q.toLowerCase() } }, { enrollmentId: { startsWith: q.q } }] }
      : null;
    const after: Prisma.UserWhereInput | null = cursor ? { OR: [{ name: { gt: cursor.name } }, { name: cursor.name, id: { gt: cursor.id } }] } : null;
    const where: Prisma.UserWhereInput = {
      orgId,
      ...(q.role ? { role: q.role } : {}),
      ...(q.status ? { status: q.status } : { status: { not: 'PENDING' } }),
      AND: [search, after].filter((x): x is Prisma.UserWhereInput => !!x),
    };
    const rows = await this.prisma.user.findMany({
      where,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: q.limit + 1,
      select: { id: true, name: true, email: true, role: true, status: true, blockedReason: true, enrollmentId: true, idMismatch: true, updatedAt: true, mustChangePassword: true },
    });
    const page = rows.slice(0, q.limit);
    const contexts = await this.contexts(page.map((u) => ({ id: u.id, role: u.role })));
    return {
      items: page.map((u) => ({ ...u, context: contexts.get(u.id) ?? '' })),
      nextCursor: rows.length > q.limit ? enc({ name: page.at(-1)!.name, id: page.at(-1)!.id }) : null,
    };
  }

  /** "teaches 2023 A, B · 2024 C" / "2023 · B" / "B.Tech CSE". */
  private async contexts(users: { id: string; role: Role }[]): Promise<Map<string, string>> {
    const ids = users.map((u) => u.id);
    const [teaching, members] = await Promise.all([
      this.prisma.teachingAssignment.findMany({ where: { teacherId: { in: ids } }, include: { section: { include: { parent: true } } } }),
      this.prisma.unitMember.findMany({ where: { userId: { in: ids } }, include: { unit: { include: { parent: true } } } }),
    ]);
    const out = new Map<string, string>();
    for (const u of users) {
      if (u.role === 'STUDENT') {
        const m = members.find((x) => x.userId === u.id && x.memberRole === 'STUDENT');
        out.set(u.id, m ? `${m.unit.parent?.shortName ?? ''} · ${m.unit.shortName}` : 'no section');
      } else if (u.role === 'HEAD') {
        out.set(u.id, members.filter((x) => x.userId === u.id && x.memberRole === 'HEAD').map((x) => x.unit.name).join(', ') || 'no course');
      } else if (u.role === 'FACULTY') {
        const byYear = new Map<string, Set<string>>();
        for (const t of teaching.filter((x) => x.teacherId === u.id)) {
          const y = t.section.parent?.shortName ?? '';
          byYear.set(y, (byYear.get(y) ?? new Set()).add(t.section.shortName));
        }
        out.set(u.id, byYear.size ? `teaches ${[...byYear].map(([y, s]) => `${y} ${[...s].sort().join(', ')}`).join(' · ')}` : 'no classes yet');
      } else out.set(u.id, 'admin');
    }
    return out;
  }

  async detail(orgId: string, userId: string) {
    const u = await this.prisma.user.findFirst({ where: { id: userId, orgId } });
    if (!u) throw AppError.notFound('User not found.');
    const [section, convs, history, roster, headOf, appeals] = await Promise.all([
      u.role === 'STUDENT' ? this.org.studentSection(u.id) : Promise.resolve(null),
      this.prisma.conversationMember.findMany({ where: { userId, removedAt: null }, include: { conversation: { select: { type: true, title: true, readOnly: true } } }, take: 12 }),
      this.prisma.auditLog.findMany({ where: { OR: [{ entityId: userId }, { actorId: userId, action: { startsWith: 'user.' } }] }, orderBy: { at: 'desc' }, take: 12 }),
      this.prisma.rosterEntry.findFirst({ where: { orgId, email: u.email } }),
      this.prisma.unitMember.findMany({ where: { userId, memberRole: 'HEAD' }, include: { unit: true } }),
      this.prisma.attendanceAppeal.groupBy({ by: ['status'], where: { studentId: userId }, _count: { _all: true } }),
    ]);
    const attendance = u.role === 'STUDENT' ? await this.statsService.studentSubjects(u.id, orgId) : null;
    const reviewThisMonth =
      u.role === 'STUDENT'
        ? await this.prisma.attendanceRecord.count({ where: { studentId: u.id, status: 'REVIEW', session: { opensAt: { gte: new Date(Date.now() - 30 * 86_400_000) } } } })
        : 0;
    return {
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      status: u.status,
      blockedReason: u.blockedReason,
      enrollmentId: u.enrollmentId,
      emailEnrollmentId: u.emailEnrollmentId,
      idMismatch: u.idMismatch,
      inRoster: !!roster,
      roleOverridden: u.roleOverridden,
      category: roleCategory(u.role),
      // Staff only: still on the admin-issued temporary password (and until when it works).
      mustChangePassword: u.mustChangePassword,
      tempPasswordExpiresAt: u.mustChangePassword ? u.tempPasswordExpiresAt : null,
      createdAt: u.createdAt,
      lastLoginAt: u.lastLoginAt,
      section,
      headOf: headOf.map((h) => ({ id: h.unitId, name: h.unit.name })),
      memberships: convs.map((c) => ({ type: c.conversation.type, title: c.conversation.title, readOnly: c.conversation.readOnly })),
      appeals: Object.fromEntries(appeals.map((a) => [a.status, a._count._all])),
      attendance: attendance && {
        overall: attendance.overall.percent,
        total: attendance.overall.total,
        lowest: attendance.subjects.filter((x) => x.total > 0).sort((a, b) => a.percent - b.percent)[0] ?? null,
        reviewThisMonth,
      },
      history: history.map((h) => ({ at: h.at, action: h.action, summary: h.summary ?? h.action })),
    };
  }

  // ───────────── role / section changes ─────────────

  async update(actor: AuthUser, userId: string, input: z.infer<typeof updateUserSchema>) {
    const u = await this.prisma.user.findFirst({ where: { id: userId, orgId: actor.orgId } });
    if (!u) throw AppError.notFound('User not found.');
    if (u.id === actor.id && input.role && input.role !== 'ADMIN') throw AppError.unprocessable(ErrorCode.VALIDATION, 'You cannot remove your own admin role.');
    // Students and staff are separate kinds of account (design 09): a role never crosses the line.
    // A student is not promoted to teacher; the admin creates a staff account instead.
    if (input.role && roleCategory(input.role) !== roleCategory(u.role))
      throw AppError.unprocessable(
        ErrorCode.ROLE_CATEGORY_LOCKED,
        u.role === 'STUDENT'
          ? 'A student account cannot become a staff account. Create a staff account under Users › Add staff.'
          : 'A staff account cannot become a student account.',
      );
    const role = input.role ?? u.role;
    if (role === 'HEAD' && !input.courseId && !(await this.prisma.unitMember.count({ where: { userId, memberRole: 'HEAD' } })))
      throw AppError.unprocessable(ErrorCode.VALIDATION, 'Choose which course this head is responsible for.');

    let move: { from: string | null; to: string | null; convFrom: string | null; convTo: string | null } | null = null;
    await this.prisma.$transaction(async (tx) => {
      if (input.role && input.role !== u.role) {
        // Only staff ↔ staff reaches here (faculty, head, admin).
        await tx.user.update({ where: { id: u.id }, data: { role: input.role, roleOverridden: true } });
        if (u.role === 'HEAD' && input.role !== 'HEAD') await tx.unitMember.deleteMany({ where: { userId, memberRole: 'HEAD' } });
        await this.audit.log(
          {
            actorId: actor.id,
            action: 'user.role',
            entityType: 'user',
            entityId: u.id,
            summary: `${u.email.split('@')[0]} ${u.role.toLowerCase()} → ${input.role.toLowerCase()}`,
            before: { role: u.role },
            after: { role: input.role },
          },
          tx,
        );
      }
      if (role === 'HEAD' && input.courseId) {
        const course = await tx.orgUnit.findFirst({ where: { id: input.courseId, orgId: actor.orgId, type: 'COURSE' } });
        if (!course) throw AppError.notFound('Course not found.');
        // The form has one "Head of" field, so choosing a course REPLACES the old one (it used to add a second).
        await tx.unitMember.deleteMany({ where: { userId, memberRole: 'HEAD', unitId: { not: course.id } } });
        await tx.unitMember.upsert({ where: { unitId_userId: { unitId: course.id, userId } }, create: { unitId: course.id, userId, memberRole: 'HEAD' }, update: { memberRole: 'HEAD' } });
      }
      if (input.sectionId !== undefined && role === 'STUDENT') {
        move = await this.moveStudent(tx, actor, u.id, u.email, input.sectionId);
      }
    });
    // The role lives in the access token and in the socket's rooms: end every session and socket so
    // the person signs in again with the new role (a token bump alone left sockets and refresh alive).
    if (input.role && input.role !== u.role) await this.sessions.revokeAllForUser(u.id);
    if (move) {
      const m = move as { from: string | null; to: string | null; convFrom: string | null; convTo: string | null };
      await this.sectionChat.syncSockets(u.id, { leaveSection: m.from ?? undefined, joinSection: m.to ?? undefined, leaveConv: m.convFrom, joinConv: m.convTo });
    }
    await this.org.invalidateUser(u.id);
    return this.detail(actor.orgId, u.id);
  }

  /** Section change cascades: membership, section chat and (from now on) the attendance roster. */
  private async moveStudent(tx: Tx, actor: AuthUser, userId: string, email: string, sectionId: string | null) {
    const cur = await tx.unitMember.findFirst({ where: { userId, memberRole: 'STUDENT' } });
    if ((cur?.unitId ?? null) === sectionId) return null;
    if (sectionId) {
      const sec = await tx.orgUnit.findFirst({ where: { id: sectionId, orgId: actor.orgId, type: 'SECTION', archivedAt: null } });
      if (!sec) throw AppError.notFound('Section not found.');
    }
    let convFrom: string | null = null;
    let convTo: string | null = null;
    if (cur) {
      await tx.unitMember.delete({ where: { unitId_userId: { unitId: cur.unitId, userId } } });
      convFrom = await this.sectionChat.removeMember(tx, cur.unitId, userId);
    }
    if (sectionId) {
      await tx.unitMember.create({ data: { unitId: sectionId, userId, memberRole: 'STUDENT' } });
      convTo = await this.sectionChat.addMember(tx, sectionId, userId);
    }
    await tx.rosterEntry.updateMany({ where: { orgId: actor.orgId, email }, data: { sectionId } });
    const [fromLabel, toLabel] = await Promise.all([cur ? this.org.unitLabel(cur.unitId) : '—', sectionId ? this.org.unitLabel(sectionId) : '—']);
    await this.audit.log({ actorId: actor.id, action: 'user.section', entityType: 'user', entityId: userId, summary: `${email.split('@')[0]} ${fromLabel} → ${toLabel}` }, tx);
    return { from: cur?.unitId ?? null, to: sectionId, convFrom, convTo };
  }

  async block(actor: AuthUser, userId: string, reason: string) {
    const u = await this.prisma.user.findFirst({ where: { id: userId, orgId: actor.orgId } });
    if (!u) throw AppError.notFound('User not found.');
    if (u.id === actor.id) throw AppError.unprocessable(ErrorCode.VALIDATION, 'You cannot block yourself.');
    // Unblock always makes the account ACTIVE, so blocking a pending sign-up would approve it by the back door.
    if (u.status === 'PENDING') throw AppError.unprocessable(ErrorCode.VALIDATION, 'This sign-up is still waiting for approval. Reject it under Pending approvals instead.');
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: u.id }, data: { status: 'BLOCKED', blockedReason: reason } });
      await this.audit.log({ actorId: actor.id, action: 'user.block', entityType: 'user', entityId: u.id, summary: `${u.email.split('@')[0]} blocked`, note: reason }, tx);
    });
    // "This person is signed out and cannot sign in, chat or join classes."
    await this.sessions.revokeAllForUser(u.id);
  }

  async unblock(actor: AuthUser, userId: string) {
    const u = await this.prisma.user.findFirst({ where: { id: userId, orgId: actor.orgId, status: 'BLOCKED' } });
    if (!u) throw AppError.notFound('Blocked user not found.');
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: u.id }, data: { status: 'ACTIVE', blockedReason: null } });
      await this.audit.log({ actorId: actor.id, action: 'user.unblock', entityType: 'user', entityId: u.id, summary: `${u.email.split('@')[0]} unblocked` }, tx);
    });
  }

  async signOutEverywhere(actor: AuthUser, userId: string) {
    const u = await this.prisma.user.findFirst({ where: { id: userId, orgId: actor.orgId } });
    if (!u) throw AppError.notFound('User not found.');
    const n = await this.sessions.revokeAllForUser(u.id);
    await this.audit.log({ actorId: actor.id, action: 'user.signout_all', entityType: 'user', entityId: u.id, summary: `${u.email.split('@')[0]} · ${n} sessions ended` });
  }

  // ───────────── approvals (not in roster) ─────────────

  async pending(orgId: string) {
    const rows = await this.prisma.user.findMany({ where: { orgId, status: 'PENDING' }, orderBy: { requestedAt: 'asc' } });
    const policy = await this.policies.get(orgId);
    const latestYear = await this.prisma.orgUnit.findFirst({ where: { orgId, type: 'YEAR' }, orderBy: { shortName: 'desc' }, select: { shortName: true } });
    return rows.map((u) => {
      const staff = new RegExp(policy.auth.staffEmailPattern).test(u.email);
      // Hint: an ID whose batch prefix is newer than any year in the tree suggests a late admission.
      const prefix = u.emailEnrollmentId?.slice(0, 2);
      const late = !!(prefix && latestYear && Number(`20${prefix}`) > Number(latestYear.shortName));
      return {
        id: u.id,
        name: u.name,
        email: u.email,
        requestedAt: u.requestedAt,
        emailEnrollmentId: u.emailEnrollmentId,
        staffPattern: staff,
        hint: late ? 'late admission?' : null,
      };
    });
  }

  async decide(actor: AuthUser, userId: string, input: z.infer<typeof approvalDecisionSchema>) {
    const u = await this.prisma.user.findFirst({ where: { id: userId, orgId: actor.orgId, status: 'PENDING' } });
    if (!u) throw AppError.notFound('This request was already handled.');

    if (input.decision === 'REJECT') {
      // Remove the unverified account so the person can sign up again once the roster is fixed.
      await this.prisma.$transaction(async (tx) => {
        await this.audit.log({ actorId: actor.id, action: 'user.reject', entityType: 'user', entityId: u.id, summary: `${u.email} rejected`, note: input.reason ?? null }, tx);
        await tx.user.delete({ where: { id: u.id } });
      });
      await this.mail
        .send(u.email, 'Your NextWave request', `Your NextWave sign-up was not approved.${input.reason ? ` Reason: ${input.reason}` : ''} Contact the Admin Office if this is a mistake.`)
        .catch(() => undefined);
      return { ok: true };
    }

    // Approvals are for students only (design 09): a sign-up is never approved into a staff role.
    const sectionId = input.sectionId;
    if (!sectionId) throw AppError.unprocessable(ErrorCode.VALIDATION, 'Choose a section for a student.');
    let convId: string | null = null;
    await this.prisma.$transaction(async (tx) => {
      const sec = await tx.orgUnit.findFirst({ where: { id: sectionId, orgId: actor.orgId, type: 'SECTION', archivedAt: null } });
      if (!sec) throw AppError.notFound('Section not found.');
      await tx.user.update({ where: { id: u.id }, data: { status: 'ACTIVE', role: 'STUDENT', approvedById: actor.id, enrollmentId: u.emailEnrollmentId } });
      // Approval adds the person to the roster, so "role comes from the roster" stays true.
      await tx.rosterEntry.upsert({
        where: { orgId_email: { orgId: actor.orgId, email: u.email } },
        create: { orgId: actor.orgId, email: u.email, name: u.name, role: 'STUDENT', enrollmentId: u.emailEnrollmentId, sectionId },
        update: { role: 'STUDENT', sectionId, extra: {}, active: true },
      });
      await tx.unitMember.create({ data: { unitId: sectionId, userId: u.id, memberRole: 'STUDENT' } });
      convId = await this.sectionChat.addMember(tx, sectionId, u.id);
      await tx.userSettings.upsert({ where: { userId: u.id }, create: { userId: u.id }, update: {} });
      await this.audit.log({ actorId: actor.id, action: 'user.approve', entityType: 'user', entityId: u.id, summary: `${u.email.split('@')[0]} → student · ${await this.org.unitLabel(sectionId)}` }, tx);
    });
    await this.org.invalidateUser(u.id);
    if (convId) await this.sectionChat.syncSockets(u.id, { joinSection: sectionId, joinConv: convId });
    await this.mail.send(u.email, 'You are in — NextWave', 'Your NextWave account was approved. Sign in with your university email and password.').catch(() => undefined);
    return { ok: true };
  }

  // ───────────── flags ─────────────

  async flags(orgId: string, type: 'ID_MISMATCH' | 'ROSTER_DISPUTE') {
    const rows = await this.prisma.adminFlag.findMany({
      where: { type, status: 'OPEN', user: { orgId } },
      include: { user: { select: { id: true, name: true, email: true, enrollmentId: true, emailEnrollmentId: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((f) => ({ id: f.id, type: f.type, createdAt: f.createdAt, data: f.data, user: f.user }));
  }

  async resolveFlag(actor: AuthUser, flagId: string, resolution: 'USE_EMAIL' | 'USE_ROSTER' | 'DISMISS') {
    const f = await this.prisma.adminFlag.findFirst({ where: { id: flagId, status: 'OPEN', user: { orgId: actor.orgId } }, include: { user: true } });
    if (!f) throw AppError.notFound('This flag was already handled.');
    await this.prisma.$transaction(async (tx) => {
      if (f.type === 'ID_MISMATCH' && (resolution === 'USE_EMAIL' || resolution === 'USE_ROSTER')) {
        const id = resolution === 'USE_EMAIL' ? f.user.emailEnrollmentId : f.user.enrollmentId;
        if (id) {
          const clash = await tx.user.findFirst({ where: { enrollmentId: id, id: { not: f.userId } } });
          if (clash) throw AppError.conflict(ErrorCode.CONFLICT, `Enrollment ID ${id} already belongs to ${clash.email}.`);
          await tx.user.update({ where: { id: f.userId }, data: { enrollmentId: id, idMismatch: false } });
          await tx.rosterEntry.updateMany({ where: { orgId: actor.orgId, email: f.user.email }, data: { enrollmentId: id } });
        } else await tx.user.update({ where: { id: f.userId }, data: { idMismatch: false } });
      }
      await tx.adminFlag.update({ where: { id: f.id }, data: { status: resolution === 'DISMISS' ? 'DISMISSED' : 'RESOLVED', resolvedBy: actor.id, resolvedAt: new Date() } });
      await this.audit.log({ actorId: actor.id, action: 'flag.resolve', entityType: 'user', entityId: f.userId, summary: `${f.type.toLowerCase()} · ${f.user.email.split('@')[0]} · ${resolution.toLowerCase()}` }, tx);
    });
    return { ok: true };
  }
}
