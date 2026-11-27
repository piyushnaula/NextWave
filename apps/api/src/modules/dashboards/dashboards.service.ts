import { Injectable } from '@nestjs/common';
import {
  FacultyDashboard,
  istDay,
  Period,
  periodStart,
  previousMonth,
  StudentDashboard,
  studentReason,
} from '@nextwave/shared';
import type { AuthUser } from '../../common/decorators/auth.decorators';
import { PrismaService } from '../../database/prisma.service';
import { PolicyService } from '../../policy/policy.service';
import { AnnouncementsService } from '../announcements/announcements.service';
import { AppealsService } from '../appeals/appeals.service';
import { OrgQueryService } from '../org/org-query.service';
import { MyAttendanceService } from '../reports/my-attendance.service';
import { summarize } from '../reports/report.logic';
import { StatsService } from '../reports/stats.service';
import { BadgesService } from '../users/badges.service';

const REVIEW_QUEUE = 5;
const RECENT_SESSIONS = 5;
const DAY_MS = 86_400_000;

/** "Dr. Meera Joshi" → "Dr. Joshi"; "Piyush Naula" → "Piyush". */
export function salutation(name: string): string {
  const m = name.match(/^(Dr|Prof|Mr|Ms|Mrs)\.?\s+(.+)$/i);
  if (m) return `${m[1]}. ${m[2]!.trim().split(/\s+/).at(-1)}`;
  return name.trim().split(/\s+/)[0] ?? name;
}

/**
 * Pairs today's timetable slots with attendance already taken today. Both lists are in time
 * order; the n-th class of a subject gets the n-th session of it (double periods).
 */
export function pairTaken<S extends { subjectId: string }, T extends { subjectId: string }>(
  slots: S[],
  taken: T[],
): (T | null)[] {
  const queue = new Map<string, T[]>();
  for (const t of taken) queue.set(t.subjectId, [...(queue.get(t.subjectId) ?? []), t]);
  return slots.map((s) => queue.get(s.subjectId)?.shift() ?? null);
}

@Injectable()
export class DashboardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: PolicyService,
    private readonly org: OrgQueryService,
    private readonly stats: StatsService,
    private readonly mine: MyAttendanceService,
    private readonly appeals: AppealsService,
    private readonly announcements: AnnouncementsService,
    private readonly badges: BadgesService,
  ) {}

  // ── StudentHome ──

  async student(user: AuthUser, period: Period): Promise<StudentDashboard> {
    const now = new Date();
    const limit = (await this.policies.get(user.orgId)).attendance.lowWarningPct;
    const from = periodStart(period, now);
    const month = periodStart('month', now);
    const prev = previousMonth(now);
    const pct = async (a: Date, b: Date) => {
      const rows = await this.stats.tallies({ sectionIds: [], studentId: user.id, from: a, to: b });
      const t = rows.reduce((acc, r) => ({ p: acc.p + r.present, t: acc.t + r.total }), {
        p: 0,
        t: 0,
      });
      return t.t ? (t.p / t.t) * 100 : null;
    };
    const [
      rows,
      thisMonth,
      lastMonth,
      badges,
      mustAck,
      openAppeals,
      subjects,
      recentRows,
      section,
    ] = await Promise.all([
      this.mine.rows(user.id, from),
      pct(month, now),
      pct(prev.from, prev.to),
      this.badges.forUser(user),
      this.announcements.mustAck(user),
      this.prisma.attendanceAppeal.count({ where: { studentId: user.id, status: 'OPEN' } }),
      this.mine.subjects(user, periodStart('semester', now)),
      this.mine.rows(user.id, periodStart('semester', now), 4),
      this.org.studentSection(user.id),
    ]);
    const present = rows.filter((r) => r.status === 'PRESENT').length;
    const review = rows.filter((r) => r.status === 'REVIEW').length;
    const classes = rows.filter(
      (r) => r.status === 'PRESENT' || r.status === 'REVIEW' || r.status === 'ABSENT',
    ).length;

    // Today's timetable for my section, with live status.
    const day = istDay(now);
    const [slots, todayRecords, liveMeetings] = section
      ? await Promise.all([
          this.prisma.timetableSlot.findMany({
            where: { sectionId: section.id, dayOfWeek: day.isoDow },
            include: { subject: true, teacher: { select: { name: true } } },
            orderBy: { startTime: 'asc' },
          }),
          this.prisma.attendanceRecord.findMany({
            where: {
              studentId: user.id,
              isGuest: false,
              session: { sectionId: section.id, opensAt: { gte: day.start } },
            },
            select: { sessionId: true, status: true, session: { select: { subjectId: true } } },
            orderBy: { session: { opensAt: 'asc' } },
          }),
          this.prisma.meeting.findMany({
            where: { status: 'LIVE', access: 'SECTION', unitId: section.id },
            select: { id: true, subjectId: true },
          }),
        ])
      : [[], [], []];
    const marks = pairTaken(
      slots,
      todayRecords.map((r) => ({ ...r, subjectId: r.session.subjectId })),
    );
    const todaySlots = slots.map((s, i) => {
      const taken = marks[i];
      const live =
        liveMeetings.find((m) => m.subjectId === s.subjectId) ??
        (s.mode === 'ONLINE' ? liveMeetings[0] : undefined);
      const status: 'JOIN' | 'LATER' | 'DONE' = live
        ? 'JOIN'
        : s.endTime <= day.hhmm
          ? 'DONE'
          : 'LATER';
      return {
        start: s.startTime,
        end: s.endTime,
        subject: s.subject.shortName,
        place: s.mode === 'ONLINE' ? 'Online' : (s.roomName ?? (s.mode === 'LAB' ? 'Lab' : 'Room')),
        teacher: s.teacher.name,
        status,
        // NOT_MARKED only exists while a meeting check is still running.
        mark: taken && taken.status !== 'NOT_MARKED' ? taken.status : null,
        sessionId: taken?.sessionId ?? null,
        meetingId: live?.id ?? null,
      };
    });

    return {
      period,
      limit,
      stats: {
        percent: classes ? Math.round((present / classes) * 100) : 0,
        trend: thisMonth != null && lastMonth != null ? Math.round(thisMonth - lastMonth) : null,
        classes,
        present,
        review,
        unread: badges.chatUnread,
        chatsWithUnread: badges.chatsWithUnread,
        mustAck: mustAck.count,
        mustAckTitle: mustAck.firstTitle,
        openAppeals,
      },
      subjects,
      today: { date: day.start.toISOString(), slots: todaySlots },
      recent: await this.mine.toRecords(user, recentRows),
      liveMeetingId: liveMeetings[0]?.id ?? null,
    };
  }

  // ── FacultyHome ──

  async faculty(user: AuthUser): Promise<FacultyDashboard> {
    const now = new Date();
    const day = istDay(now);
    const weekStart = periodStart('week', now);
    const semester = periodStart('semester', now);
    const limit = (await this.policies.get(user.orgId)).attendance.lowWarningPct;
    const me = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { name: true },
    });

    const [slots, assignments, week, reviewRecords, appeals] = await Promise.all([
      this.prisma.timetableSlot.findMany({
        where: { teacherId: user.id, dayOfWeek: day.isoDow },
        include: { subject: true },
        orderBy: { startTime: 'asc' },
      }),
      this.prisma.teachingAssignment.findMany({ where: { teacherId: user.id } }),
      this.prisma.attendanceSession.findMany({
        where: { teacherId: user.id, opensAt: { gte: weekStart } },
        select: { id: true, mode: true, opensAt: true, sectionId: true, subjectId: true },
        orderBy: { opensAt: 'asc' },
      }),
      this.prisma.attendanceRecord.findMany({
        where: {
          status: 'REVIEW',
          isGuest: false,
          session: { teacherId: user.id, status: { in: ['REVIEW', 'UNLOCKED'] } },
        },
        include: {
          student: { select: { name: true, enrollmentId: true } },
          session: { select: { opensAt: true } },
        },
        orderBy: { session: { opensAt: 'asc' } },
      }),
      this.appeals.openSummary(user),
    ]);

    // Today's classes.
    const sectionIds = [
      ...new Set([...slots.map((s) => s.sectionId), ...assignments.map((a) => a.sectionId)]),
    ];
    const [roster, todaysMeetings] = await Promise.all([
      this.prisma.unitMember.groupBy({
        by: ['unitId'],
        where: { unitId: { in: sectionIds }, memberRole: 'STUDENT', user: { status: 'ACTIVE' } },
        _count: { _all: true },
      }),
      this.prisma.meeting.findMany({
        where: {
          hostId: user.id,
          status: { in: ['LIVE', 'SCHEDULED'] },
          startsAt: { gte: day.start, lt: new Date(day.start.getTime() + DAY_MS) },
        },
        select: { id: true, unitId: true, status: true },
      }),
    ]);
    const labels = new Map(
      await Promise.all(
        sectionIds.map(async (id) => [id, (await this.org.sectionInfo(id))?.label ?? ''] as const),
      ),
    );
    const takenToday = week.filter((w) => w.opensAt >= day.start);
    const today = slots.map((s) => ({
      start: s.startTime,
      end: s.endTime,
      kind: s.mode,
      now: s.startTime <= day.hhmm && day.hhmm < s.endTime,
      subject: s.subject.shortName,
      subjectId: s.subjectId,
      sectionId: s.sectionId,
      sectionLabel: labels.get(s.sectionId) ?? '',
      students: roster.find((r) => r.unitId === s.sectionId)?._count._all ?? 0,
      room: s.roomName,
      meetingId: todaysMeetings.find((m) => m.unitId === s.sectionId)?.id ?? null,
    }));
    // Taken classes are matched per section (a teacher may teach one subject to several sections).
    const taken = new Map<number, string>();
    for (const sectionId of new Set(slots.map((s) => s.sectionId))) {
      const idx = slots.flatMap((s, i) => (s.sectionId === sectionId ? [i] : []));
      const paired = pairTaken(
        idx.map((i) => slots[i]!),
        takenToday.filter((t) => t.sectionId === sectionId),
      );
      paired.forEach((t, k) => t && taken.set(idx[k]!, t.id));
    }

    // Below the limit in my own (section, subject) pairs.
    const pairs = new Set(assignments.map((a) => `${a.sectionId}:${a.subjectId}`));
    const tally = (
      await this.stats.tallies({
        sectionIds: [...new Set(assignments.map((a) => a.sectionId))],
        from: semester,
        to: now,
      })
    ).filter((r) => pairs.has(`${r.sectionId}:${r.subjectId}`));
    const belowLimit = [...summarize(tally, limit).values()].filter((s) => s.below).length;

    return {
      greetingName: salutation(me.name),
      limit,
      stats: {
        sessionsThisWeek: week.length,
        rollCallThisWeek: week.filter((s) => s.mode === 'ROLL_CALL').length,
        csvThisWeek: week.filter((s) => s.mode === 'CSV_IMPORT').length,
        meetingThisWeek: week.filter((s) => s.mode === 'MEETING').length,
        review: reviewRecords.length,
        reviewSessions: new Set(reviewRecords.map((r) => r.sessionId)).size,
        openAppeals: appeals.count,
        oldestAppealH: appeals.oldestAt
          ? Math.floor((now.getTime() - appeals.oldestAt.getTime()) / 3_600_000)
          : null,
        belowLimit,
      },
      today: today.map((t, i) => ({ ...t, takenSessionId: taken.get(i) ?? null })),
      reviewQueue: reviewRecords.slice(0, REVIEW_QUEUE).map((r) => ({
        sessionId: r.sessionId,
        studentId: r.studentId,
        name: r.student.name,
        enrollmentId: r.student.enrollmentId,
        reason: studentReason({
          status: r.status,
          reasonCodes: r.reasonCodes,
          totalMinutes: r.totalMinutes,
          note: r.note,
          decidedBy: r.decidedBy,
        }),
      })),
      insights: this.insights(appeals.olderThanDay),
      recent: await this.recent(user.id),
    };
  }

  /** Info-only hints for the teacher to judge — never an automatic penalty. */
  private insights(appealsOld: number): FacultyDashboard['insights'] {
    return appealsOld
      ? [
          {
            tone: 'info',
            text: `${appealsOld} appeal${appealsOld === 1 ? '' : 's'} waiting for more than 1 day.`,
          },
        ]
      : [];
  }

  private async recent(teacherId: string): Promise<FacultyDashboard['recent']> {
    const sessions = await this.prisma.attendanceSession.findMany({
      where: { teacherId },
      orderBy: { opensAt: 'desc' },
      take: RECENT_SESSIONS,
      select: {
        id: true,
        meetingId: true,
        opensAt: true,
        mode: true,
        status: true,
        sectionId: true,
      },
    });
    const ids = sessions.map((s) => s.id);
    const [counts, checks] = await Promise.all([
      this.prisma.attendanceRecord.groupBy({
        by: ['sessionId', 'status'],
        where: { sessionId: { in: ids }, isGuest: false },
        _count: { _all: true },
      }),
      this.prisma.presenceCheck.findMany({
        where: { sessionId: { in: ids }, decidedAt: { not: null } },
        orderBy: { runNo: 'desc' },
        select: { sessionId: true, startedAt: true, decidedAt: true },
      }),
    ]);
    const n = (id: string, st: string) =>
      counts.find((c) => c.sessionId === id && c.status === st)?._count._all ?? 0;
    return Promise.all(
      sessions.map(async (s) => {
        const info = await this.org.sectionInfo(s.sectionId);
        const check = checks.find((c) => c.sessionId === s.id);
        // Time taken: meeting presence check started → decided, shown once final. Roll call has
        // no measured duration (the teacher records it in one go).
        const taken =
          s.status === 'FINAL' && check
            ? check.decidedAt!.getTime() - check.startedAt.getTime()
            : null;
        return {
          id: s.id,
          meetingId: s.meetingId,
          opensAt: s.opensAt.toISOString(),
          section: info ? `${info.year} · ${info.letter}` : '',
          mode: s.mode,
          present: n(s.id, 'PRESENT'),
          review: n(s.id, 'REVIEW'),
          absent: n(s.id, 'ABSENT'),
          timeTakenS: taken == null ? null : Math.round(taken / 1000),
          status: s.status,
        };
      }),
    );
  }
}
