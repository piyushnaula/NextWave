import { Injectable } from '@nestjs/common';
import {
  APPEAL_REASONS,
  AppealCard,
  AppealReasonCode,
  CreateAppealInput,
  DecideAppealInput,
  ErrorCode,
  Ev,
  MyAppeal,
} from '@nextwave/shared';
import { Prisma } from '@prisma/client';
import { AuditService } from '../../audit/audit.service';
import type { AuthUser } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../database/prisma.service';
import { PolicyService } from '../../policy/policy.service';
import { RealtimeService } from '../../realtime/realtime.service';
import { sessionPolicy } from '../attendance/attendance.types';
import { NotificationsService } from '../notifications/notifications.service';
import { OrgQueryService } from '../org/org-query.service';
import { buildEvidence } from './appeal-evidence';

/** Chat activity counts as "during the class" for this long after a roll-call class time. */
const CLASS_MIN = 60;
const DECIDED_LIST_MAX = 100;
const APPEALABLE = new Set(['REVIEW', 'ABSENT']);

const sessionTitle = (subject: string, at: Date) =>
  `${subject} · ${at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })}`;

/**
 * Appeals: a student says "I was there" about a REVIEW or ABSENT record. The session's teacher
 * (or the head of the course) decides with a reply; accepting marks the record PRESENT
 * (decided_by APPEAL) even on a finalized session. Everything is audited and both sides notified.
 */
@Injectable()
export class AppealsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly org: OrgQueryService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeService,
    private readonly policies: PolicyService,
  ) {}

  // ── student ──

  async create(student: AuthUser, input: CreateAppealInput): Promise<MyAppeal> {
    const rec = await this.prisma.attendanceRecord.findUnique({
      where: { sessionId_studentId: { sessionId: input.sessionId, studentId: student.id } },
      include: { session: { include: { subject: true } } },
    });
    // Someone else's session (or one without a record for me) looks like it does not exist.
    if (!rec || rec.isGuest) throw AppError.notFound('Class not found.');
    const s = rec.session;
    if (!APPEALABLE.has(rec.status))
      throw AppError.unprocessable(
        ErrorCode.VALIDATION,
        'Only classes marked “review” or “absent” can be appealed.',
      );
    // The window is an org setting (Policies → Data keeping), not a constant.
    const windowDays = (await this.policies.get(student.orgId)).retention.appealWindowDays;
    if (Date.now() - s.opensAt.getTime() > windowDays * 86_400_000)
      throw AppError.unprocessable(
        ErrorCode.VALIDATION,
        `Appeals are possible for ${windowDays} days after the class.`,
      );

    // One appeal per class: a rejected appeal is final (the admin unlock path remains).
    const earlier = await this.prisma.attendanceAppeal.findFirst({
      where: { sessionId: s.id, studentId: student.id },
      select: { status: true },
    });
    if (earlier)
      throw AppError.conflict(
        ErrorCode.CONFLICT,
        earlier.status === 'OPEN'
          ? 'You already have an open appeal for this class.'
          : 'This class was already appealed and decided.',
      );

    let appeal;
    try {
      appeal = await this.prisma.$transaction(async (tx) => {
        const a = await tx.attendanceAppeal.create({
          data: {
            sessionId: s.id,
            studentId: student.id,
            reasonCode: input.reasonCode,
            reason: input.details,
          },
        });
        await this.audit.log(
          {
            actorId: student.id,
            action: 'attendance.appeal.create',
            entityType: 'attendance_session',
            entityId: s.id,
            summary: `Appeal · ${APPEAL_REASONS[input.reasonCode]}`,
            note: input.details,
          },
          tx,
        );
        return a;
      });
    } catch (err) {
      // Partial unique index: one OPEN appeal per student per session.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
        throw AppError.conflict(
          ErrorCode.CONFLICT,
          'You already have an open appeal for this class.',
        );
      throw err;
    }

    const me = await this.prisma.user.findUniqueOrThrow({
      where: { id: student.id },
      select: { name: true },
    });
    await this.notifications.notify({
      userIds: [s.teacherId],
      category: 'APPEAL',
      kind: 'appeal_new',
      title: `New appeal · ${sessionTitle(s.subject.shortName, s.opensAt)}`,
      body: `${me.name}: “${input.details.slice(0, 120)}”`,
      link: '/faculty/appeals',
      badge: { label: 'appeal', tone: 'warn' },
      pref: 'appealNew',
    });
    this.realtime.toUser(s.teacherId, Ev.badgesUpdate, {});
    return this.toMine({ ...appeal, session: s }, null);
  }

  async mine(student: AuthUser): Promise<MyAppeal[]> {
    const rows = await this.prisma.attendanceAppeal.findMany({
      where: { studentId: student.id },
      include: { session: { include: { subject: true } } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    const deciders = await this.names(rows.map((r) => r.decidedBy));
    return rows.map((r) =>
      this.toMine(r, r.decidedBy ? (deciders.get(r.decidedBy) ?? null) : null),
    );
  }

  private toMine(
    r: {
      id: string;
      sessionId: string;
      status: 'OPEN' | 'ACCEPTED' | 'REJECTED';
      reason: string;
      teacherReply: string | null;
      createdAt: Date;
      session: { opensAt: Date; subject: { shortName: string } };
    },
    decidedBy: string | null,
  ): MyAppeal {
    return {
      id: r.id,
      sessionId: r.sessionId,
      title: sessionTitle(r.session.subject.shortName, r.session.opensAt),
      status: r.status,
      details: r.reason,
      reply: r.teacherReply,
      decidedBy,
      createdAt: r.createdAt.toISOString(),
    };
  }

  // ── staff ──

  /** Appeals for my sessions, plus (head) every session in my course. */
  private async scope(user: AuthUser): Promise<Prisma.AttendanceAppealWhereInput> {
    if (user.role === 'HEAD') {
      // Head authority = sections under headed courses only (not sections the head merely teaches in).
      const ids = await this.org.headedSectionIds(user.id);
      return {
        session: { OR: [{ teacherId: user.id }, { sectionId: { in: ids } }] },
      };
    }
    return { session: { teacherId: user.id } };
  }

  async list(
    user: AuthUser,
    view: 'open' | 'decided',
  ): Promise<{ items: AppealCard[]; open: number; decided: number }> {
    const where = await this.scope(user);
    const [rows, open, decided] = await Promise.all([
      this.prisma.attendanceAppeal.findMany({
        where: { ...where, status: view === 'open' ? 'OPEN' : { in: ['ACCEPTED', 'REJECTED'] } },
        include: {
          session: { include: { subject: true } },
          student: { select: { id: true, name: true, enrollmentId: true } },
        },
        orderBy: view === 'open' ? { createdAt: 'asc' } : { decidedAt: 'desc' },
        take: view === 'open' ? 200 : DECIDED_LIST_MAX,
      }),
      this.prisma.attendanceAppeal.count({ where: { ...where, status: 'OPEN' } }),
      this.prisma.attendanceAppeal.count({
        where: { ...where, status: { in: ['ACCEPTED', 'REJECTED'] } },
      }),
    ]);
    const deciders = await this.names(rows.map((r) => r.decidedBy));
    const items: AppealCard[] = [];
    for (const r of rows) {
      const rec = await this.prisma.attendanceRecord.findUnique({
        where: { sessionId_studentId: { sessionId: r.sessionId, studentId: r.studentId } },
      });
      items.push({
        id: r.id,
        student: r.student,
        session: {
          id: r.sessionId,
          subject: r.session.subject.shortName,
          date: r.session.opensAt.toISOString(),
          mode: r.session.mode,
          recordStatus: rec?.status ?? 'ABSENT',
        },
        reasonCode: r.reasonCode as AppealReasonCode,
        reason: APPEAL_REASONS[r.reasonCode as AppealReasonCode] ?? r.reasonCode,
        details: r.reason,
        status: r.status,
        createdAt: r.createdAt.toISOString(),
        decidedAt: r.decidedAt?.toISOString() ?? null,
        decidedBy: r.decidedBy
          ? r.decidedBy === user.id
            ? 'you'
            : (deciders.get(r.decidedBy) ?? null)
          : null,
        reply: r.teacherReply,
        evidence: rec
          ? await this.evidence(r.session, rec)
          : ['No attendance record for this student'],
      });
    }
    return { items, open, decided };
  }

  private async evidence(
    s: {
      id: string;
      mode: 'ROLL_CALL' | 'CSV_IMPORT' | 'MEETING';
      meetingId: string | null;
      sectionId: string;
      opensAt: Date;
      policy: Prisma.JsonValue;
    },
    rec: Prisma.AttendanceRecordGetPayload<object>,
  ) {
    const policy = sessionPolicy(s.policy);
    const meeting = s.meetingId
      ? await this.prisma.meeting.findUnique({
          where: { id: s.meetingId },
          select: { startedAt: true, endedAt: true },
        })
      : null;
    const from = meeting?.startedAt ?? s.opensAt;
    const to = meeting
      ? (meeting.endedAt ?? new Date())
      : new Date(s.opensAt.getTime() + CLASS_MIN * 60_000);
    // Chat activity in this class's conversations only (section chat; the meeting chat for meetings).
    const convs = await this.prisma.conversation.findMany({
      where: {
        OR: [
          { type: 'SECTION', unitId: s.sectionId },
          ...(s.meetingId ? [{ meetingId: s.meetingId }] : []),
        ],
      },
      select: { id: true },
    });
    const chat = await this.prisma.message.aggregate({
      where: {
        conversationId: { in: convs.map((c) => c.id) },
        senderId: rec.studentId,
        createdAt: { gte: from, lte: to },
      },
      _count: { _all: true },
      _min: { createdAt: true },
    });
    return buildEvidence({
      mode: s.mode,
      session: {
        opensAt: s.opensAt,
        classMinutes: policy.classMinutes ?? null,
        fileName: policy.fileName ?? null,
      },
      record: {
        status: rec.status,
        decidedBy: rec.decidedBy,
        note: rec.note,
        totalMinutes: rec.totalMinutes,
        presenceCheck: rec.presenceCheck,
        joinAt: rec.joinAt,
        leaveAt: rec.leaveAt,
      },
      chat: { count: chat._count._all, firstAt: chat._min.createdAt },
    });
  }

  async decide(
    user: AuthUser,
    id: string,
    input: DecideAppealInput,
  ): Promise<{ status: 'ACCEPTED' | 'REJECTED' }> {
    const a = await this.prisma.attendanceAppeal.findFirst({
      where: { id, ...(await this.scope(user)) },
      include: {
        session: { include: { subject: true, section: true } },
        student: { select: { name: true, enrollmentId: true } },
      },
    });
    if (!a) throw AppError.notFound('Appeal not found.');
    const status = input.decision === 'ACCEPT' ? 'ACCEPTED' : 'REJECTED';
    const now = new Date();
    const title = sessionTitle(a.session.subject.shortName, a.session.opensAt);

    await this.prisma.$transaction(async (tx) => {
      // Only the first decision counts (two teachers, double click).
      const n = await tx.attendanceAppeal.updateMany({
        where: { id, status: 'OPEN' },
        data: { status, teacherReply: input.reply, decidedBy: user.id, decidedAt: now },
      });
      if (n.count !== 1)
        throw AppError.conflict(ErrorCode.CONFLICT, 'This appeal was already decided.');
      const rec = await tx.attendanceRecord.findUnique({
        where: { sessionId_studentId: { sessionId: a.sessionId, studentId: a.studentId } },
      });
      // The teacher may have changed the mark since the appeal was filed (e.g. to EXCUSED, or
      // already to PRESENT). Accepting must not overwrite that with a plain "present".
      if (status === 'ACCEPTED' && rec && (rec.status === 'ABSENT' || rec.status === 'REVIEW' || rec.status === 'NOT_MARKED')) {
        // Allowed on a FINAL session: an accepted appeal is one of the two ways to change it.
        await tx.attendanceRecord.update({
          where: { sessionId_studentId: { sessionId: a.sessionId, studentId: a.studentId } },
          data: { status: 'PRESENT', decidedBy: 'APPEAL', note: input.reply, updatedBy: user.id },
        });
      }
      await this.audit.log(
        {
          actorId: user.id,
          action: status === 'ACCEPTED' ? 'attendance.appeal.accept' : 'attendance.appeal.reject',
          entityType: 'attendance_session',
          entityId: a.sessionId,
          summary: `${a.student.name} (${a.student.enrollmentId ?? '—'}) · ${title} · appeal ${status === 'ACCEPTED' ? `accepted → present${a.session.status === 'FINAL' ? ' (final session)' : ''}` : 'rejected'}`,
          note: input.reply,
          before: rec ? { status: rec.status, decidedBy: rec.decidedBy } : null,
          after: status === 'ACCEPTED' ? { status: 'PRESENT', decidedBy: 'APPEAL' } : null,
        },
        tx,
      );
    });

    const by = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { name: true },
    });
    await this.notifications.notify({
      userIds: [a.studentId],
      category: 'APPEAL',
      kind: status === 'ACCEPTED' ? 'appeal_accepted' : 'appeal_rejected',
      title: `Appeal ${status === 'ACCEPTED' ? 'accepted' : 'rejected'} · ${title}`,
      body: `${by.name}: “${input.reply.slice(0, 160)}”${status === 'ACCEPTED' ? ' You are marked present.' : ''}`,
      link: '/attendance/me',
      badge:
        status === 'ACCEPTED'
          ? { label: 'accepted', tone: 'ok' }
          : { label: 'rejected', tone: 'bad' },
    });
    this.realtime.toUser([user.id, a.session.teacherId], Ev.badgesUpdate, {});
    return { status };
  }

  /** Faculty home: how many appeals wait for me, and since when. */
  async openSummary(
    user: AuthUser,
  ): Promise<{ count: number; oldestAt: Date | null; olderThanDay: number }> {
    const where = { ...(await this.scope(user)), status: 'OPEN' as const };
    const [count, oldest, olderThanDay] = await Promise.all([
      this.prisma.attendanceAppeal.count({ where }),
      this.prisma.attendanceAppeal.findFirst({
        where,
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true },
      }),
      this.prisma.attendanceAppeal.count({
        where: { ...where, createdAt: { lt: new Date(Date.now() - 86_400_000) } },
      }),
    ]);
    return { count, oldestAt: oldest?.createdAt ?? null, olderThanDay };
  }

  /** Nav "Appeals" badge: open appeals for my sessions (head: also my course). */
  async openCount(user: AuthUser): Promise<number> {
    if (user.role !== 'FACULTY' && user.role !== 'HEAD') return 0;
    return this.prisma.attendanceAppeal.count({
      where: { ...(await this.scope(user)), status: 'OPEN' },
    });
  }

  private async names(ids: (string | null)[]) {
    const list = [...new Set(ids.filter((x): x is string => !!x))];
    if (!list.length) return new Map<string, string>();
    return new Map(
      (
        await this.prisma.user.findMany({
          where: { id: { in: list } },
          select: { id: true, name: true },
        })
      ).map((u) => [u.id, u.name]),
    );
  }
}
