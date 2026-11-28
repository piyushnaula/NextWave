import { Injectable } from '@nestjs/common';
import { addRecordSchema, editRecordSchema, ErrorCode, Ev, sessionsQuerySchema, teacherReason } from '@nextwave/shared';
import { Prisma, RecordStatus } from '@prisma/client';
import { z } from 'zod';
import { AuditService } from '../../audit/audit.service';
import type { AuthUser } from '../../common/decorators/auth.decorators';
import { decodeKeysetCursor } from '../../common/csv';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../database/prisma.service';
import { PolicyService } from '../../policy/policy.service';
import { RealtimeService } from '../../realtime/realtime.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OrgQueryService } from '../org/org-query.service';
import { sessionPolicy } from './attendance.types';
import { buildErpCsv, CsvRecord, formatDate } from './erp-csv';
import { SessionLifecycleService } from './session-lifecycle.service';

const IST = 'Asia/Kolkata';
const hhmmss = (d: Date) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: IST });

@Injectable()
export class AttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly org: OrgQueryService,
    private readonly policies: PolicyService,
    private readonly lifecycle: SessionLifecycleService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
    private readonly notifications: NotificationsService,
  ) {}

  // ───────────── scope helpers ─────────────

  /** Owner, the head of the section's course, or an admin may read; owner or head may change. */
  private async loadForStaff(user: AuthUser, sessionId: string, mode: 'read' | 'write') {
    const s = await this.prisma.attendanceSession.findUnique({
      where: { id: sessionId },
      include: { subject: true, section: true, teacher: { select: { id: true, name: true } } },
    });
    if (!s || s.section.orgId !== user.orgId) throw AppError.notFound('Session not found.');
    const isOwner = s.teacherId === user.id;
    const isHead = await this.org.isHeadOfSection(user.id, user.role, s.sectionId);
    const isAdmin = user.role === 'ADMIN';
    if (!(isOwner || isHead || (isAdmin && mode === 'read'))) throw AppError.notFound('Session not found.');
    return s;
  }

  // ───────────── what the teacher teaches ─────────────

  /** Sections × subjects the teacher may take attendance for, with roster sizes and today's slot (prefill). */
  async teaching(user: AuthUser) {
    const assignments = await this.prisma.teachingAssignment.findMany({
      where: { teacherId: user.id, section: { archivedAt: null } },
      include: { subject: true },
    });
    const sectionIds = [...new Set(assignments.map((a) => a.sectionId))];
    const [labels, rosterCounts] = await Promise.all([
      Promise.all(sectionIds.map(async (id) => [id, await this.org.sectionInfo(id)] as const)),
      this.prisma.unitMember.groupBy({ by: ['unitId'], where: { unitId: { in: sectionIds }, memberRole: 'STUDENT', user: { status: 'ACTIVE' } }, _count: { _all: true } }),
    ]);
    const label = new Map(labels);
    // Today's timetable slot for prefill (campus time).
    const now = new Date();
    const istNow = new Date(now.toLocaleString('en-US', { timeZone: IST }));
    const dow = ((istNow.getDay() + 6) % 7) + 1;
    const hm = `${String(istNow.getHours()).padStart(2, '0')}:${String(istNow.getMinutes()).padStart(2, '0')}`;
    const slots = await this.prisma.timetableSlot.findMany({ where: { teacherId: user.id, dayOfWeek: dow }, orderBy: { startTime: 'asc' } });
    const current = slots.find((s) => s.startTime <= hm && hm < s.endTime) ?? slots.find((s) => s.startTime > hm) ?? null;
    return {
      sections: sectionIds
        .map((id) => ({
          id,
          label: label.get(id)?.label ?? '',
          name: label.get(id)?.name ?? '',
          students: rosterCounts.find((r) => r.unitId === id)?._count._all ?? 0,
          subjects: assignments.filter((a) => a.sectionId === id).map((a) => ({ id: a.subject.id, name: a.subject.name, shortName: a.subject.shortName })),
        }))
        .sort((a, b) => a.label.localeCompare(b.label)),
      suggestion: current ? { sectionId: current.sectionId, subjectId: current.subjectId, roomName: current.roomName, startTime: current.startTime } : null,
    };
  }

  // ───────────── review / summary view ─────────────

  async view(user: AuthUser, sessionId: string) {
    const s = await this.loadForStaff(user, sessionId, 'read');
    const policy = sessionPolicy(s.policy);
    const [records, counts, auditRows, section] = await Promise.all([
      this.prisma.attendanceRecord.findMany({
        where: { sessionId },
        include: { student: { select: { id: true, name: true, enrollmentId: true, email: true } } },
        orderBy: { student: { name: 'asc' } },
      }),
      this.lifecycle.counts(sessionId),
      this.prisma.auditLog.findMany({ where: { entityType: 'attendance_session', entityId: sessionId }, orderBy: { at: 'asc' }, include: { actor: { select: { name: true } } } }),
      this.org.sectionInfo(s.sectionId),
    ]);

    const edits = auditRows.filter((a) => a.action.startsWith('attendance.record')).length;
    const presentBy = { system: 0, teacher: 0 };
    for (const r of records) {
      if (r.status !== 'PRESENT') continue;
      if (r.decidedBy === 'SYSTEM') presentBy.system++;
      else presentBy.teacher++;
    }

    return {
      id: s.id,
      mode: s.mode,
      status: s.status,
      subject: { id: s.subject.id, name: s.subject.name, shortName: s.subject.shortName },
      section: { id: s.sectionId, label: section?.label ?? '', name: section?.name ?? '', letter: section?.letter ?? '', year: section?.year ?? '' },
      teacher: s.teacher,
      /** CSV imports: the file the marks came from. */
      fileName: policy.fileName ?? null,
      opensAt: s.opensAt.toISOString(),
      closesAt: s.closesAt.toISOString(),
      closedAt: s.closedAt?.toISOString() ?? null,
      finalizedAt: s.finalizedAt?.toISOString() ?? null,
      finalizedBy: s.finalizedBy ? (await this.prisma.user.findUnique({ where: { id: s.finalizedBy }, select: { name: true } }))?.name ?? null : null,
      unlockReason: s.unlockReason,
      serverNow: new Date().toISOString(),
      counts,
      stats: {
        roster: s.rosterCount,
        edits,
        presentBySystem: presentBy.system,
        presentByTeacher: presentBy.teacher,
      },
      records: records.map((r) => ({
        studentId: r.studentId,
        name: r.student.name,
        enrollmentId: r.student.enrollmentId,
        status: r.status,
        decidedBy: r.decidedBy,
        reasonCodes: r.reasonCodes,
        note: r.note,
        reason: teacherReason({
          status: r.status,
          reasonCodes: r.reasonCodes,
          note: r.note,
          decidedBy: r.decidedBy,
          totalMinutes: r.totalMinutes,
          meetingMinutes: policy.classMinutes ?? null,
          presenceAnswered: r.presenceCheck === 'ANSWERED',
        }),
      })),
      audit: auditRows.map((a) => ({ at: a.at.toISOString(), time: hhmmss(a.at), action: a.action, summary: a.summary ?? a.action, note: a.note, actor: a.actor?.name ?? 'system' })),
    };
  }

  // ───────────── human-in-the-loop edits ─────────────

  /**
   * Locks the session row for the rest of the transaction and refuses a FINAL session. The check
   * in loadForStaff runs before the transaction, so without this an edit that started just before
   * "Finalize" could still write afterwards and change a locked session. Finalize updates the same
   * row, so it now waits for the edit (or the edit sees FINAL and stops).
   */
  private async lockEditable(tx: Prisma.TransactionClient, sessionId: string) {
    const rows = await tx.$queryRaw<{ status: string }[]>`SELECT status::text AS status FROM attendance_sessions WHERE id = ${sessionId}::uuid FOR UPDATE`;
    if (!rows[0]) throw AppError.notFound('Session not found.');
    if (rows[0].status === 'FINAL') throw AppError.conflict(ErrorCode.SESSION_FINAL, 'This session is final. Only an appeal or an admin unlock can change it.');
  }

  async editRecord(user: AuthUser, sessionId: string, studentId: string, input: z.infer<typeof editRecordSchema>) {
    const s = await this.loadForStaff(user, sessionId, 'write');
    if (s.status === 'FINAL') throw AppError.conflict(ErrorCode.SESSION_FINAL, 'This session is final. Only an appeal or an admin unlock can change it.');
    const rec = await this.prisma.attendanceRecord.findUnique({ where: { sessionId_studentId: { sessionId, studentId } }, include: { student: true } });
    if (!rec) throw AppError.notFound('This student is not in this session.');
    if (rec.status === input.status && rec.note === input.note) return this.view(user, sessionId);

    await this.prisma.$transaction(async (tx) => {
      await this.lockEditable(tx, sessionId);
      await tx.attendanceRecord.update({
        where: { sessionId_studentId: { sessionId, studentId } },
        data: { status: input.status as RecordStatus, decidedBy: 'TEACHER', note: input.note, updatedBy: user.id },
      });
      await this.audit.log(
        {
          actorId: user.id,
          action: 'attendance.record.update',
          entityType: 'attendance_session',
          entityId: sessionId,
          summary: `${rec.student.name} (${rec.student.enrollmentId ?? '—'}) ${rec.status.toLowerCase()} → ${input.status.toLowerCase()}`,
          note: input.note,
          before: { status: rec.status, decidedBy: rec.decidedBy, note: rec.note },
          after: { status: input.status, decidedBy: 'TEACHER', note: input.note },
        },
        tx,
      );
    });
    await this.lifecycle.broadcastCounts(sessionId);
    this.realtime.toUser(user.id, Ev.badgesUpdate, {});
    return this.view(user, sessionId);
  }

  /** "Add a student by hand" (joined the section after the class was recorded). */
  async addRecord(user: AuthUser, sessionId: string, input: z.infer<typeof addRecordSchema>) {
    const s = await this.loadForStaff(user, sessionId, 'write');
    if (s.status === 'FINAL') throw AppError.conflict(ErrorCode.SESSION_FINAL, 'This session is final.');
    if (!(await this.org.isStudentInSection(input.studentId, s.sectionId))) throw AppError.unprocessable(ErrorCode.NOT_IN_SECTION, 'This student is not in this section.');
    const student = await this.prisma.user.findUniqueOrThrow({ where: { id: input.studentId } });
    const existing = await this.prisma.attendanceRecord.findUnique({ where: { sessionId_studentId: { sessionId, studentId: input.studentId } } });
    await this.prisma.$transaction(async (tx) => {
      await this.lockEditable(tx, sessionId);
      await tx.attendanceRecord.upsert({
        where: { sessionId_studentId: { sessionId, studentId: input.studentId } },
        create: { sessionId, studentId: input.studentId, status: input.status as RecordStatus, decidedBy: 'TEACHER', reasonCodes: ['MANUAL_ADD'], note: input.note, updatedBy: user.id },
        update: { status: input.status as RecordStatus, decidedBy: 'TEACHER', reasonCodes: [...new Set([...(existing?.reasonCodes ?? []), 'MANUAL_ADD'])], note: input.note, updatedBy: user.id },
      });
      await this.audit.log(
        {
          actorId: user.id,
          action: 'attendance.record.add',
          entityType: 'attendance_session',
          entityId: sessionId,
          summary: `${student.name} added by hand → ${input.status.toLowerCase()}`,
          note: input.note,
        },
        tx,
      );
    });
    await this.lifecycle.broadcastCounts(sessionId);
    return this.view(user, sessionId);
  }

  /** Roster search for manual add (name or enrollment ID, only this section). */
  async searchRoster(user: AuthUser, sessionId: string, q: string) {
    const s = await this.loadForStaff(user, sessionId, 'write');
    const rows = await this.prisma.user.findMany({
      where: {
        memberships: { some: { unitId: s.sectionId, memberRole: 'STUDENT' } },
        OR: [{ name: { contains: q, mode: 'insensitive' } }, { enrollmentId: { startsWith: q } }],
      },
      select: { id: true, name: true, enrollmentId: true, attendanceRecords: { where: { sessionId }, select: { status: true } } },
      take: 8,
      orderBy: { name: 'asc' },
    });
    return rows.map((r) => ({ id: r.id, name: r.name, enrollmentId: r.enrollmentId, status: r.attendanceRecords[0]?.status ?? null }));
  }

  // ───────────── finalize / unlock ─────────────

  async finalize(user: AuthUser, sessionId: string) {
    const s = await this.loadForStaff(user, sessionId, 'write');
    if (s.mode === 'MEETING' && (await this.prisma.presenceCheck.count({ where: { sessionId, decidedAt: null } })))
      throw AppError.conflict(ErrorCode.CHECK_RUNNING, 'Wait for the presence check to finish before finalizing.');
    // NOT_MARKED means "the system has not decided yet". Locked like that, the student is left out
    // of every percentage but exported to the ERP as absent. Make the teacher (or a re-run) decide.
    const undecided = await this.prisma.attendanceRecord.count({ where: { sessionId, status: 'NOT_MARKED' } });
    if (undecided)
      throw AppError.conflict(ErrorCode.CHECK_RUNNING, `${undecided} ${undecided === 1 ? 'student is' : 'students are'} not decided yet. Wait a moment and reload, or mark them by hand, then finalize.`);
    const counts = await this.lifecycle.counts(sessionId);
    const now = new Date();
    const ok = await this.prisma.$transaction(async (tx) => {
      const n = await tx.attendanceSession.updateMany({
        where: { id: sessionId, status: { in: ['REVIEW', 'UNLOCKED'] } },
        data: { status: 'FINAL', finalizedAt: now, finalizedBy: user.id },
      });
      if (n.count !== 1) return false;
      await this.audit.log(
        {
          actorId: user.id,
          action: 'attendance.finalize',
          entityType: 'attendance_session',
          entityId: sessionId,
          summary: `${s.subject.shortName} · ${s.section.name} · ${formatDate(s.opensAt, 'DD/MM/YYYY')} — ${counts.present} present, ${counts.absent + counts.review} absent, ${counts.excused} excused${counts.review ? ` (${counts.review} left in review)` : ''}`,
        },
        tx,
      );
      return true;
    });
    if (!ok) throw AppError.conflict(ErrorCode.SESSION_FINAL, 'This session is already final.');
    this.realtime.toUser(user.id, Ev.badgesUpdate, {});
    return this.view(user, sessionId);
  }

  async finalizeBulk(user: AuthUser, ids: string[]) {
    const results: { id: string; ok: boolean; message?: string }[] = [];
    for (const id of ids) {
      try {
        const s = await this.loadForStaff(user, id, 'write');
        if (s.status !== 'REVIEW' && s.status !== 'UNLOCKED') {
          results.push({ id, ok: false, message: `skipped (${s.status.toLowerCase()})` });
          continue;
        }
        await this.finalize(user, id);
        results.push({ id, ok: true });
      } catch (e) {
        results.push({ id, ok: false, message: (e as Error).message });
      }
    }
    return { finalized: results.filter((r) => r.ok).length, results };
  }

  async unlock(admin: AuthUser, sessionId: string, reason: string) {
    if (admin.role !== 'ADMIN') throw AppError.forbidden();
    const s = await this.prisma.attendanceSession.findUnique({ where: { id: sessionId }, include: { subject: true, section: true } });
    if (!s || s.section.orgId !== admin.orgId) throw AppError.notFound('Session not found.');
    const ok = await this.prisma.$transaction(async (tx) => {
      const n = await tx.attendanceSession.updateMany({ where: { id: sessionId, status: 'FINAL' }, data: { status: 'UNLOCKED', unlockedBy: admin.id, unlockReason: reason } });
      if (n.count !== 1) return false;
      await this.audit.log(
        { actorId: admin.id, action: 'attendance.unlock', entityType: 'attendance_session', entityId: sessionId, summary: `${s.subject.shortName} · ${s.section.name} · ${formatDate(s.opensAt, 'DD/MM/YYYY')}`, note: reason },
        tx,
      );
      return true;
    });
    if (!ok) throw AppError.conflict(ErrorCode.CONFLICT, 'Only a final session can be unlocked.');
    await this.notifications.notify({
      userIds: [s.teacherId],
      category: 'ATTENDANCE',
      title: `Session unlocked · ${s.subject.shortName}`,
      body: `The admin unlocked ${s.section.name} (${formatDate(s.opensAt, 'DD/MM/YYYY')}): “${reason}”. Review and finalize again.`,
      link: `/faculty/attendance/${s.id}/review`,
      kind: 'session_unlocked',
      badge: { label: 'review', tone: 'warn' },
    });
    return { ok: true };
  }

  async finalSessionsForAdmin(orgId: string) {
    const rows = await this.prisma.attendanceSession.findMany({
      where: { status: 'FINAL', section: { orgId } },
      include: { subject: true, section: { include: { parent: true } } },
      orderBy: { finalizedAt: 'desc' },
      take: 50,
    });
    return rows.map((s) => ({
      id: s.id,
      label: `${s.subject.shortName} · ${s.section.parent?.shortName ?? ''} ${s.section.shortName} · ${s.opensAt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: IST })} · final`,
    }));
  }

  // ───────────── lists & export ─────────────

  async list(user: AuthUser, q: z.infer<typeof sessionsQuerySchema>) {
    // Who may see which sessions. Kept as its own clause and combined with AND below: the
    // `sectionId` filter used to share a key with the head's scope and silently replaced it.
    const scope: Prisma.AttendanceSessionWhereInput =
      user.role === 'ADMIN'
        ? { section: { orgId: user.orgId } }
        : user.role === 'HEAD'
          ? { OR: [{ teacherId: user.id }, { sectionId: { in: await this.org.headedSectionIds(user.id) } }] }
          : { teacherId: user.id };
    const where: Prisma.AttendanceSessionWhereInput = {
      AND: [
        scope,
        q.status === 'REVIEW' ? { status: { in: ['REVIEW', 'UNLOCKED'] } } : q.status ? { status: q.status } : {},
        q.sectionId ? { sectionId: q.sectionId } : {},
        q.mode ? { mode: q.mode } : {},
      ],
    };
    const cursor = q.cursor ? decodeKeysetCursor(q.cursor) : null;
    const rows = await this.prisma.attendanceSession.findMany({
      where: cursor ? { AND: [where, { OR: [{ opensAt: { lt: cursor.at } }, { opensAt: cursor.at, id: { lt: cursor.id } }] }] } : where,
      orderBy: [{ opensAt: 'desc' }, { id: 'desc' }],
      take: q.limit + 1,
      include: { subject: true, section: { include: { parent: true } } },
    });
    const page = rows.slice(0, q.limit);
    const ids = page.map((s) => s.id);
    const [grouped, edits] = await Promise.all([
      this.prisma.attendanceRecord.groupBy({ by: ['sessionId', 'status'], where: { sessionId: { in: ids }, isGuest: false }, _count: { _all: true } }),
      this.prisma.auditLog.groupBy({ by: ['entityId'], where: { entityType: 'attendance_session', entityId: { in: ids }, action: { startsWith: 'attendance.record' } }, _count: { _all: true } }),
    ]);
    const total = await this.prisma.attendanceSession.count({ where });
    const get = (id: string, st: string) => grouped.find((g) => g.sessionId === id && g.status === st)?._count._all ?? 0;
    return {
      total,
      items: await Promise.all(
        page.map(async (s) => {
          return {
            id: s.id,
            opensAt: s.opensAt.toISOString(),
            mode: s.mode,
            meetingId: s.meetingId,
            status: s.status,
            section: `${s.section.parent?.shortName ?? ''} · ${s.section.shortName}`,
            sectionId: s.sectionId,
            subject: s.subject.shortName,
            present: get(s.id, 'PRESENT'),
            review: get(s.id, 'REVIEW'),
            absent: get(s.id, 'ABSENT'),
            excused: get(s.id, 'EXCUSED'),
            waiting: get(s.id, 'NOT_MARKED'),
            edits: edits.find((e) => e.entityId === s.id)?._count._all ?? 0,
            teacherId: s.teacherId,
          };
        }),
      ),
      nextCursor: rows.length > q.limit ? Buffer.from(JSON.stringify({ at: page.at(-1)!.opensAt.toISOString(), id: page.at(-1)!.id })).toString('base64url') : null,
    };
  }

  async exportCsv(user: AuthUser, sessionIds: string[]): Promise<{ filename: string; csv: string }> {
    const sessions = [];
    for (const id of sessionIds) sessions.push(await this.loadForStaff(user, id, 'read'));
    const org = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { orgId: true } });
    const policy = await this.policies.get(org.orgId);
    const records: CsvRecord[] = [];
    for (const s of sessions) {
      const section = await this.org.sectionInfo(s.sectionId);
      const rows = await this.prisma.attendanceRecord.findMany({
        where: { sessionId: s.id, isGuest: false },
        include: { student: { select: { name: true, email: true, enrollmentId: true } } },
        orderBy: { student: { enrollmentId: 'asc' } },
      });
      for (const r of rows) {
        records.push({
          enrollmentId: r.student.enrollmentId,
          name: r.student.name,
          email: r.student.email,
          section: section ? `${section.year}-${section.letter}` : '',
          date: s.opensAt,
          subject: s.subject.shortName,
          status: r.status,
          decidedBy: r.decidedBy,
          reasonCodes: r.reasonCodes,
          joinAt: r.joinAt,
          leaveAt: r.leaveAt,
          totalMinutes: r.totalMinutes,
          presenceCheck: r.presenceCheck,
          note: r.note,
        });
      }
    }
    const multi = sessions.length > 1;
    const csv = buildErpCsv(records, policy.erp, multi ? ['date', 'subject'] : []);
    const first = sessions[0]!;
    const sec = await this.org.sectionInfo(first.sectionId);
    const filename = multi
      ? `attendance_${sessions.length}_sessions_${formatDate(new Date(), 'YYYY-MM-DD')}.csv`
      : `${first.subject.shortName.toLowerCase().replace(/[^a-z0-9]+/g, '')}_${sec?.year ?? ''}${sec?.letter ?? ''}_${formatDate(first.opensAt, 'YYYY-MM-DD')}.csv`;
    return { filename, csv };
  }

  /** Records still waiting for this teacher's decision (sidebar "Review" badge). */
  async reviewBadge(user: AuthUser): Promise<number> {
    if (user.role !== 'FACULTY' && user.role !== 'HEAD') return 0;
    return this.prisma.attendanceRecord.count({ where: { status: 'REVIEW', session: { teacherId: user.id, status: { in: ['REVIEW', 'UNLOCKED'] } } } });
  }

  /** Oldest session that still has review work (nav "Review" target). */
  async nextToReview(user: AuthUser) {
    const s = await this.prisma.attendanceSession.findFirst({
      where: { teacherId: user.id, status: { in: ['REVIEW', 'UNLOCKED'] } },
      orderBy: { opensAt: 'asc' },
      select: { id: true },
    });
    return { sessionId: s?.id ?? null };
  }
}
