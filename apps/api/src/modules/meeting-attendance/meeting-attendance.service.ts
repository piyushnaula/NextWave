import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import {
  ErrorCode,
  Ev,
  MeetingAttendanceRow,
  MeetingAttendanceView,
  PresenceCheckState,
  PresencePrompt,
  TakeAttendanceInput,
  teacherReason,
} from '@nextwave/shared';
import { Prisma, RecordStatus } from '@prisma/client';
import { Queue } from 'bullmq';
import { AuditService } from '../../audit/audit.service';
import type { AuthUser } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import { RateLimitService } from '../../common/rate-limit.service';
import { PrismaService, Tx } from '../../database/prisma.service';
import { FeatureFlagsService } from '../../policy/feature-flags.service';
import { PolicyService } from '../../policy/policy.service';
import { Q } from '../../queue/queues';
import { RealtimeService } from '../../realtime/realtime.service';
import { sessionPolicy } from '../attendance/attendance.types';
import { SessionLifecycleService } from '../attendance/session-lifecycle.service';
import { LiveKitService } from '../meetings/livekit.service';
import { MeetingsService } from '../meetings/meetings.service';
import { OrgQueryService } from '../org/org-query.service';
import { SettingsService } from '../users/settings.service';
import {
  classMinutes,
  decideMeetingStudent,
  intervalsOf,
  isSystemDecided,
  PresenceEvent,
  reconnectingAt,
  shortStayBar,
} from './meeting-decision.engine';

/** What a run froze at snapshot time (stored on presence_checks.snapshot). */
interface CheckSnapshot {
  connected: string[];
  reconnecting: string[];
  guests: string[];
  /** Where "connected" came from: the media server, or our webhook log when it was unreachable. */
  source: 'livekit' | 'events';
  leftEarlyPct: number;
  shortStayMin: number;
  reconnectGraceS: number;
  showGuests: boolean;
}

/** Answers that reach us this late after the deadline still count (network latency). */
const ANSWER_GRACE_MS = 1500;
const RECENT_ANSWERS = 3;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type CheckRow = Prisma.PresenceCheckGetPayload<{ include: { session: true } }>;

/**
 * Meeting attendance (M8): a snapshot of who is in the call by their GEHU login, an optional
 * "I'm here" pop-up with a server deadline, and the rule engine. Results live in the same
 * attendance session/record tables as roll call, so review, finalize, CSV, audit and
 * appeals are shared. A meeting has one session; each "Take attendance" is a new run that
 * recomputes SYSTEM-decided records only (teacher decisions are kept).
 */
@Injectable()
export class MeetingAttendanceService {
  private readonly logger = new Logger(MeetingAttendanceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly meetings: MeetingsService,
    private readonly livekit: LiveKitService,
    private readonly org: OrgQueryService,
    private readonly policies: PolicyService,
    private readonly flags: FeatureFlagsService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
    private readonly lifecycle: SessionLifecycleService,
    private readonly settings: SettingsService,
    private readonly rate: RateLimitService,
    @InjectQueue(Q.attendance) private readonly queue: Queue,
  ) {}

  // ── take a snapshot ──

  async take(
    user: AuthUser,
    meetingId: string,
    input: TakeAttendanceInput,
  ): Promise<PresenceCheckState> {
    await this.flags.assertOn('meeting_attendance');
    const m = await this.meetings.loadMeeting(meetingId);
    if (m.hostId !== user.id) throw AppError.notFound('Meeting not found.');
    // Each run recomputes every record and writes audit rows: a click storm is not a feature.
    await this.rate.enforce(`mt:att:${user.id}`, 10, 60, 'Slow down a little.');
    if (m.status !== 'LIVE' || !m.startedAt)
      throw AppError.conflict(
        ErrorCode.MEETING_NOT_STARTED,
        'Attendance can only be taken while the class is live.',
      );
    const unavailable = this.unavailableReason(m);
    if (unavailable) throw AppError.unprocessable(ErrorCode.ATTENDANCE_NOT_AVAILABLE, unavailable);
    const running = await this.prisma.presenceCheck.findFirst({
      where: { meetingId, decidedAt: null },
    });
    if (running)
      throw AppError.conflict(ErrorCode.CHECK_RUNNING, 'A presence check is already running.');

    const policy = await this.policies.get(user.orgId);
    const roster = await this.org.sectionStudentIds(m.unitId!);
    const rosterSet = new Set(roster);
    const now = new Date();
    const events = await this.events(meetingId);
    const { live, source } = await this.liveIdentities(m.mediaRoomName, events);
    const connected = roster.filter((id) => live.has(id));
    const graceS = policy.meeting.reconnectGraceS;
    const reconnecting = roster.filter(
      (id) => !live.has(id) && reconnectingAt(events.get(id) ?? [], now, graceS),
    );
    const guests = [...live].filter((id) => !rosterSet.has(id) && id !== m.hostId);
    const snapshot: CheckSnapshot = {
      connected,
      reconnecting,
      guests,
      source,
      leftEarlyPct: input.leftEarlyPct,
      shortStayMin: input.shortStayMin,
      reconnectGraceS: graceS,
      showGuests: input.showGuests,
    };
    const deadline = new Date(now.getTime() + (input.presenceCheck ? input.answerS * 1000 : 0));

    const check = await this.prisma.$transaction(async (tx) => {
      // Serialises concurrent "Take attendance" clicks and session creation for this meeting.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`meeting-att:${meetingId}`}))`;
      if (await tx.presenceCheck.findFirst({ where: { meetingId, decidedAt: null } }))
        throw AppError.conflict(ErrorCode.CHECK_RUNNING, 'A presence check is already running.');
      let session = await tx.attendanceSession.findUnique({ where: { meetingId } });
      if (session?.status === 'FINAL')
        throw AppError.conflict(
          ErrorCode.SESSION_FINAL,
          'Attendance for this class is final. Ask the admin to unlock it to take it again.',
        );
      const frozen = {
        ...sessionPolicy({}),
        presenceAnswerS: input.answerS,
        leftEarlyPct: input.leftEarlyPct,
        shortStayMin: input.shortStayMin,
        reconnectGraceS: graceS,
        lowWarningPct: policy.attendance.lowWarningPct,
      };
      if (!session) {
        // Born in REVIEW: the running state lives on the presence check, not the session.
        session = await tx.attendanceSession.create({
          data: {
            sectionId: m.unitId!,
            subjectId: m.subjectId!,
            teacherId: m.hostId,
            mode: 'MEETING',
            meetingId,
            opensAt: m.startedAt!,
            closesAt: deadline,
            closedAt: deadline,
            status: 'REVIEW',
            policy: frozen as unknown as Prisma.InputJsonValue,
            rosterCount: roster.length,
          },
        });
      } else {
        session = await tx.attendanceSession.update({
          where: { id: session.id },
          data: {
            policy: { ...(session.policy as object), ...frozen } as Prisma.InputJsonValue,
            rosterCount: roster.length,
            closesAt: deadline,
            closedAt: deadline,
          },
        });
      }
      // Students who joined the section since the last run get a record too.
      await tx.attendanceRecord.createMany({
        data: roster.map((studentId) => ({ sessionId: session.id, studentId })),
        skipDuplicates: true,
      });
      const runNo = (await tx.presenceCheck.count({ where: { meetingId } })) + 1;
      const c = await tx.presenceCheck.create({
        data: {
          meetingId,
          sessionId: session.id,
          runNo,
          withCheck: input.presenceCheck,
          answerS: input.answerS,
          startedAt: now,
          deadlineAt: deadline,
          snapshot: snapshot as unknown as Prisma.InputJsonValue,
        },
        include: { session: true },
      });
      await this.audit.log(
        {
          actorId: user.id,
          action: 'attendance.meeting.snapshot',
          entityType: 'attendance_session',
          entityId: session.id,
          summary: `Snapshot #${runNo} · ${connected.length + reconnecting.length} of ${roster.length} in the call${input.presenceCheck ? ` · “I’m here” ${input.answerS} s` : ' · no pop-up'}${guests.length ? ` · ${guests.length} guest${guests.length === 1 ? '' : 's'}` : ''}`,
        },
        tx,
      );
      return c;
    });

    if (input.presenceCheck) {
      const prompt = {
        meetingId,
        checkId: check.id,
        startedAt: now.toISOString(),
        deadlineAt: deadline.toISOString(),
        serverNow: now.toISOString(),
        answered: false,
      } satisfies PresencePrompt;
      this.realtime.toUser([...connected, ...reconnecting], Ev.meetingPresenceCheck, prompt);
      await this.queue.add(
        'presence-decide',
        { checkId: check.id },
        {
          jobId: `presence-${check.id}`,
          delay: Math.max(0, deadline.getTime() + ANSWER_GRACE_MS - Date.now()),
          attempts: 8,
          backoff: { type: 'fixed', delay: 1000 },
        },
      );
    } else {
      await this.decideCheck(check.id, true);
    }
    return this.state(check.id);
  }

  /** Attendance needs one roster: a single-section class with a subject. */
  private unavailableReason(m: {
    access: string;
    unitId: string | null;
    subjectId: string | null;
  }): string | null {
    if (m.access !== 'SECTION' || !m.unitId)
      return 'Attendance works for classes for one section. This meeting is open to more people than one roster.';
    if (!m.subjectId) return 'This class has no subject, so attendance cannot be saved for it.';
    return null;
  }

  /** Who the media server says is in the room now (identity = user id); our event log if it is unreachable. */
  private async liveIdentities(
    room: string,
    events: Map<string, PresenceEvent[]>,
  ): Promise<{ live: Set<string>; source: CheckSnapshot['source'] }> {
    try {
      const parts = await this.livekit.participants(room);
      return {
        live: new Set(parts.map((p) => p.identity).filter((id) => UUID.test(id))),
        source: 'livekit',
      };
    } catch (err) {
      this.logger.warn(`snapshot falls back to presence events: ${(err as Error).message}`);
      const live = new Set<string>();
      for (const [id, ev] of events) {
        const last = ev.filter((e) => e.event !== 'CHECK_OK').at(-1);
        if (last?.event === 'JOIN') live.add(id);
      }
      return { live, source: 'events' };
    }
  }

  private async events(meetingId: string): Promise<Map<string, PresenceEvent[]>> {
    const rows = await this.prisma.meetingPresenceEvent.findMany({
      where: { meetingId, event: { in: ['JOIN', 'LEAVE'] } },
      orderBy: { at: 'asc' },
      select: { userId: true, event: true, at: true },
    });
    const map = new Map<string, PresenceEvent[]>();
    for (const r of rows)
      map.set(r.userId, [...(map.get(r.userId) ?? []), { event: r.event, at: r.at }]);
    return map;
  }

  // ── "I'm here" ──

  async respond(user: AuthUser, meetingId: string, checkId: string) {
    const check = await this.prisma.presenceCheck.findUnique({ where: { id: checkId } });
    if (!check || check.meetingId !== meetingId || !check.withCheck)
      throw AppError.notFound('Presence check not found.');
    const now = new Date();
    if (check.decidedAt || now.getTime() > check.deadlineAt.getTime() + ANSWER_GRACE_MS)
      throw AppError.conflict(ErrorCode.CHECK_CLOSED, 'Time is up.');
    const snap = check.snapshot as unknown as CheckSnapshot;
    if (!snap.connected.includes(user.id) && !snap.reconnecting.includes(user.id))
      throw AppError.forbidden(
        'You were not in the call when attendance was taken.',
        ErrorCode.NOT_IN_SNAPSHOT,
      );
    const latencyMs = Math.max(0, now.getTime() - check.startedAt.getTime());
    const { count } = await this.prisma.presenceResponse.createMany({
      data: [{ checkId, userId: user.id, answeredAt: now, latencyMs }],
      skipDuplicates: true,
    });
    const mine = await this.prisma.presenceResponse.findUniqueOrThrow({
      where: { checkId_userId: { checkId, userId: user.id } },
    });
    if (count) {
      const meeting = await this.prisma.meeting.findUniqueOrThrow({
        where: { id: meetingId },
        select: { hostId: true },
      });
      const [answered, me] = await Promise.all([
        this.prisma.presenceResponse.count({ where: { checkId } }),
        this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { name: true } }),
      ]);
      this.realtime.toUser(meeting.hostId, Ev.meetingPresenceAnswer, {
        meetingId,
        checkId,
        answered,
        name: me.name,
      });
    }
    return {
      answeredAt: mine.answeredAt.toISOString(),
      latencyMs: mine.latencyMs,
      duplicate: count === 0,
    };
  }

  /** Host: "Stop early" closes the answer window now. */
  async stop(user: AuthUser, meetingId: string, checkId: string) {
    const m = await this.meetings.loadMeeting(meetingId);
    if (m.hostId !== user.id) throw AppError.notFound('Meeting not found.');
    const now = new Date();
    const { count } = await this.prisma.presenceCheck.updateMany({
      where: { id: checkId, meetingId, decidedAt: null },
      data: { deadlineAt: now },
    });
    if (count) await this.decideCheck(checkId, true);
    else if (!(await this.prisma.presenceCheck.findFirst({ where: { id: checkId, meetingId } })))
      throw AppError.notFound('Presence check not found.');
    return this.state(checkId);
  }

  /** Prompt for a student who (re)joins the meeting room while a check is running. */
  async promptFor(user: AuthUser, meetingId: string): Promise<PresencePrompt | null> {
    const check = await this.prisma.presenceCheck.findFirst({
      where: { meetingId, decidedAt: null, withCheck: true, deadlineAt: { gt: new Date() } },
    });
    if (!check) return null;
    const snap = check.snapshot as unknown as CheckSnapshot;
    if (!snap.connected.includes(user.id) && !snap.reconnecting.includes(user.id)) return null;
    const answered = !!(await this.prisma.presenceResponse.findUnique({
      where: { checkId_userId: { checkId: check.id, userId: user.id } },
    }));
    return {
      meetingId,
      checkId: check.id,
      startedAt: check.startedAt.toISOString(),
      deadlineAt: check.deadlineAt.toISOString(),
      serverNow: new Date().toISOString(),
      answered,
    };
  }

  // ── decisions ──

  /**
   * Closes a run once its deadline passed and applies the rules. Idempotent: only the caller that
   * flips `decided_at` does the work (job, lazy read, "Stop early", meeting end). A run is due once
   * its deadline plus the answer grace passed; `force` (stop early, meeting end) skips the wait.
   * Returns false when the run is not due yet (the job then retries).
   */
  async decideCheck(checkId: string, force = false): Promise<boolean> {
    const now = new Date();
    const due = force ? {} : { deadlineAt: { lte: new Date(now.getTime() - ANSWER_GRACE_MS) } };
    const { count } = await this.prisma.presenceCheck.updateMany({
      where: { id: checkId, decidedAt: null, ...due },
      data: { decidedAt: now },
    });
    if (count !== 1) return false;
    const check = await this.prisma.presenceCheck.findUniqueOrThrow({
      where: { id: checkId },
      include: { session: true },
    });
    await this.recompute(check.sessionId, now);
    const snap = check.snapshot as unknown as CheckSnapshot;
    const meeting = await this.prisma.meeting.findUniqueOrThrow({
      where: { id: check.meetingId },
      select: { hostId: true },
    });
    this.realtime.toUser(
      [meeting.hostId, ...snap.connected, ...snap.reconnecting],
      Ev.meetingPresenceDone,
      { meetingId: check.meetingId, checkId },
    );
    await this.lifecycle.broadcastCounts(check.sessionId);
    this.realtime.toUser(meeting.hostId, Ev.badgesUpdate, {});
    return true;
  }

  /** Worker job at the deadline. Throws while not due so BullMQ retries (clock skew between processes). */
  async decideJob(checkId: string) {
    const done = await this.decideCheck(checkId);
    if (!done) {
      const c = await this.prisma.presenceCheck.findUnique({
        where: { id: checkId },
        select: { decidedAt: true },
      });
      if (c && !c.decidedAt) throw new Error('presence check not due yet');
    }
    return { decided: done };
  }

  /**
   * Re-applies the rules from the latest decided run. SYSTEM-decided records get a new status;
   * records a teacher, an appeal or an admin decided keep their status (only the evidence —
   * minutes, join/leave, presence answer — is refreshed). A FINAL session is never touched.
   */
  async recompute(sessionId: string, evalAt: Date) {
    await this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`att-recompute:${sessionId}`}))`;
        // Same row lock a teacher's edit and finalize take: the records read below cannot change
        // under us, so a mark the teacher just set is seen (and kept) instead of being overwritten.
        await tx.$queryRaw`SELECT 1 FROM attendance_sessions WHERE id = ${sessionId}::uuid FOR UPDATE`;
        const session = await tx.attendanceSession.findUniqueOrThrow({ where: { id: sessionId } });
        if (session.status === 'FINAL' || !session.meetingId) return;
        const check = await tx.presenceCheck.findFirst({
          where: { sessionId, decidedAt: { not: null } },
          orderBy: { runNo: 'desc' },
        });
        if (!check) return;
        const meeting = await tx.meeting.findUniqueOrThrow({ where: { id: session.meetingId } });
        const classStart = meeting.startedAt ?? session.opensAt;
        const at = meeting.endedAt && meeting.endedAt < evalAt ? meeting.endedAt : evalAt;
        const snap = check.snapshot as unknown as CheckSnapshot;
        const answered = new Set(
          (
            await tx.presenceResponse.findMany({
              where: {
                checkId: check.id,
                answeredAt: { lte: new Date(check.deadlineAt.getTime() + ANSWER_GRACE_MS) },
              },
              select: { userId: true },
            })
          ).map((r) => r.userId),
        );
        const ctx = {
          classStart,
          evalAt: at,
          snapshotAt: check.startedAt,
          connected: new Set(snap.connected),
          reconnecting: new Set(snap.reconnecting),
          answered,
          policy: {
            withCheck: check.withCheck,
            leftEarlyPct: snap.leftEarlyPct,
            shortStayMin: snap.shortStayMin,
          },
        };
        const events = await this.eventsTx(tx, session.meetingId);
        const records = await tx.attendanceRecord.findMany({ where: { sessionId } });
        let changed = 0;
        for (const r of records) {
          const d = decideMeetingStudent(r.studentId, events.get(r.studentId) ?? [], ctx);
          const evidence = {
            totalMinutes: d.totalMinutes,
            joinAt: d.joinAt,
            leaveAt: d.leaveAt,
            presenceCheck: d.presenceCheck,
          };
          const data = isSystemDecided(r.decidedBy)
            ? {
                ...evidence,
                status: d.status as RecordStatus,
                reasonCodes: d.reasonCodes,
                decidedBy: 'SYSTEM' as const,
              }
            : evidence;
          if (isSystemDecided(r.decidedBy) && r.status !== d.status) changed++;
          await tx.attendanceRecord.update({
            where: { sessionId_studentId: { sessionId, studentId: r.studentId } },
            data,
          });
        }
        await tx.attendanceSession.update({
          where: { id: sessionId },
          data: {
            policy: {
              ...(session.policy as object),
              classMinutes: Math.round(classMinutes(ctx)),
            } as Prisma.InputJsonValue,
          },
        });
        await this.audit.log(
          {
            actorId: null,
            action: 'attendance.meeting.decide',
            entityType: 'attendance_session',
            entityId: sessionId,
            summary: `Rules applied from snapshot #${check.runNo} · ${Math.round(classMinutes(ctx))} min of class${changed ? ` · ${changed} changed` : ''}`,
          },
          tx,
        );
      },
      { timeout: 20_000 },
    );
  }

  private async eventsTx(tx: Tx, meetingId: string) {
    const rows = await tx.meetingPresenceEvent.findMany({
      where: { meetingId, event: { in: ['JOIN', 'LEAVE'] } },
      orderBy: { at: 'asc' },
      select: { userId: true, event: true, at: true },
    });
    const map = new Map<string, PresenceEvent[]>();
    for (const r of rows)
      map.set(r.userId, [...(map.get(r.userId) ?? []), { event: r.event, at: r.at }]);
    return map;
  }

  /** Meeting ended: decide a still-running run now, then recompute with the full class time. */
  async onMeetingEnded(meetingId: string) {
    const running = await this.prisma.presenceCheck.findMany({
      where: { meetingId, decidedAt: null },
    });
    for (const c of running) {
      await this.prisma.presenceCheck.updateMany({
        where: { id: c.id, decidedAt: null, deadlineAt: { gt: new Date() } },
        data: { deadlineAt: new Date() },
      });
      await this.decideCheck(c.id, true);
    }
    const session = await this.prisma.attendanceSession.findUnique({ where: { meetingId } });
    const m = await this.prisma.meeting.findUnique({
      where: { id: meetingId },
      select: { endedAt: true },
    });
    if (session && m?.endedAt) await this.recompute(session.id, m.endedAt);
  }

  // ── reads ──

  async state(checkId: string): Promise<PresenceCheckState> {
    const check = (await this.prisma.presenceCheck.findUniqueOrThrow({
      where: { id: checkId },
      include: { session: true },
    })) as CheckRow;
    return this.stateOf(check);
  }

  private async stateOf(check: CheckRow): Promise<PresenceCheckState> {
    const snap = check.snapshot as unknown as CheckSnapshot;
    const inCall = snap.connected.length + snap.reconnecting.length;
    const responses = await this.prisma.presenceResponse.findMany({
      where: { checkId: check.id },
      orderBy: { answeredAt: 'desc' },
      select: { userId: true },
    });
    const recentIds = responses.slice(0, RECENT_ANSWERS).map((r) => r.userId);
    const names = new Map(
      (
        await this.prisma.user.findMany({
          where: { id: { in: recentIds } },
          select: { id: true, name: true },
        })
      ).map((u) => [u.id, u.name]),
    );
    const roster = check.session.rosterCount;
    const inCallSet = new Set([...snap.connected, ...snap.reconnecting]);
    const joinedBefore = new Set(
      (
        await this.prisma.meetingPresenceEvent.findMany({
          where: { meetingId: check.meetingId, event: 'JOIN', at: { lte: check.startedAt } },
          select: { userId: true },
          distinct: ['userId'],
        })
      ).map((e) => e.userId),
    );
    const rosterIds = (
      await this.prisma.attendanceRecord.findMany({
        where: { sessionId: check.sessionId, isGuest: false },
        select: { studentId: true },
      })
    ).map((r) => r.studentId);
    const neverJoined = rosterIds.filter(
      (id) => !inCallSet.has(id) && !joinedBefore.has(id),
    ).length;
    return {
      checkId: check.id,
      sessionId: check.sessionId,
      runNo: check.runNo,
      withCheck: check.withCheck,
      answerS: check.answerS,
      startedAt: check.startedAt.toISOString(),
      deadlineAt: check.deadlineAt.toISOString(),
      decidedAt: check.decidedAt?.toISOString() ?? null,
      serverNow: new Date().toISOString(),
      rosterCount: roster,
      inCall,
      answered: responses.length,
      notInCall: Math.max(0, roster - inCall),
      neverJoined,
      guests: snap.guests.length,
      recent: recentIds.map((id) => names.get(id) ?? 'Someone'),
    };
  }

  /** Host (edit), head of the section's course or admin (read). Everyone else: 404. */
  private async access(
    user: AuthUser,
    m: { hostId: string; unitId: string | null; host: { orgId: string } },
  ) {
    if (m.host.orgId !== user.orgId) throw AppError.notFound('Meeting not found.');
    if (m.hostId === user.id) return { canEdit: true };
    if (user.role === 'ADMIN') return { canEdit: false };
    if (
      user.role === 'HEAD' &&
      m.unitId &&
      (await this.org.isHeadOfSection(user.id, user.role, m.unitId))
    )
      return { canEdit: true };
    throw AppError.notFound('Meeting not found.');
  }

  async view(user: AuthUser, meetingId: string): Promise<MeetingAttendanceView> {
    const m = await this.meetings.loadMeeting(meetingId);
    const { canEdit } = await this.access(user, m);
    // Lazy: a run whose deadline passed while the worker was down is decided on read.
    const due = await this.prisma.presenceCheck.findFirst({
      where: {
        meetingId,
        decidedAt: null,
        deadlineAt: { lte: new Date(Date.now() - ANSWER_GRACE_MS) },
      },
    });
    if (due) await this.decideCheck(due.id);

    const session = await this.prisma.attendanceSession.findUnique({
      where: { meetingId },
      include: { subject: true },
    });
    const meetingOut = {
      id: m.id,
      title: m.title,
      status: m.status,
      startedAt: m.startedAt?.toISOString() ?? null,
      endedAt: m.endedAt?.toISOString() ?? null,
    };
    const emptyCounts = { roster: 0, present: 0, review: 0, absent: 0, excused: 0, guests: 0 };
    const unavailable = this.unavailableReason(m);
    const defaults = await this.defaults(user);
    if (!session)
      return {
        meeting: meetingOut,
        session: null,
        check: null,
        rules: null,
        window: null,
        counts: emptyCounts,
        rows: [],
        canEdit: canEdit && !unavailable,
        defaults,
        unavailable,
      };

    const check = (await this.prisma.presenceCheck.findFirst({
      where: { sessionId: session.id },
      orderBy: { runNo: 'desc' },
      include: { session: true },
    })) as CheckRow | null;
    const snap = check ? (check.snapshot as unknown as CheckSnapshot) : null;
    const policy = sessionPolicy(session.policy) as ReturnType<typeof sessionPolicy> & {
      classMinutes?: number;
    };
    const start = m.startedAt ?? session.opensAt;
    const end = m.endedAt ?? new Date();
    const span = Math.max(1, end.getTime() - start.getTime());
    const pct = (t: Date) =>
      Math.min(100, Math.max(0, Math.round(((t.getTime() - start.getTime()) / span) * 1000) / 10));
    const events = await this.events(meetingId);
    const segmentsOf = (id: string): [number, number][] =>
      intervalsOf(events.get(id) ?? [], start, end).map((i) => [pct(i.from), pct(i.to)]);
    const latency = new Map(
      check
        ? (
            await this.prisma.presenceResponse.findMany({
              where: { checkId: check.id },
              select: { userId: true, latencyMs: true },
            })
          ).map((r) => [r.userId, Math.round(r.latencyMs / 1000)])
        : [],
    );
    const meetingMinutes = policy.classMinutes ?? Math.round(span / 60_000);

    const records = await this.prisma.attendanceRecord.findMany({
      where: { sessionId: session.id, isGuest: false },
      include: { student: { select: { name: true, enrollmentId: true } } },
      orderBy: { student: { name: 'asc' } },
    });
    const rows: MeetingAttendanceRow[] = records.map((r) => ({
      studentId: r.studentId,
      name: r.student.name,
      enrollmentId: r.student.enrollmentId,
      meta: null,
      status: r.status,
      decidedBy: r.decidedBy,
      reasonCodes: r.reasonCodes,
      reason:
        r.status === 'NOT_MARKED'
          ? 'Waiting for the presence check to finish'
          : teacherReason({
              status: r.status,
              reasonCodes: r.reasonCodes,
              totalMinutes: r.totalMinutes,
              meetingMinutes,
              presenceAnswered: r.presenceCheck === 'ANSWERED',
              note: r.note,
              decidedBy: r.decidedBy,
            }),
      totalMinutes: Math.round(r.totalMinutes ?? 0),
      segments: segmentsOf(r.studentId),
      answeredInS: r.presenceCheck === 'ANSWERED' ? (latency.get(r.studentId) ?? null) : null,
      presenceCheck: r.presenceCheck,
      note: r.note,
    }));

    // Guests: in the call but not on this roster (never stored as records, never counted).
    const rosterSet = new Set(records.map((r) => r.studentId));
    const guestIds =
      snap?.showGuests === false
        ? []
        : [...new Set([...(snap?.guests ?? []), ...events.keys()])].filter(
            (id) => !rosterSet.has(id) && id !== m.hostId,
          );
    const guestUsers = guestIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: guestIds }, orgId: user.orgId },
          select: { id: true, name: true, enrollmentId: true },
        })
      : [];
    for (const g of guestUsers) {
      const sec = await this.org.studentSection(g.id);
      const minutes =
        intervalsOf(events.get(g.id) ?? [], start, end).reduce(
          (n, i) => n + (i.to.getTime() - i.from.getTime()),
          0,
        ) / 60_000;
      rows.push({
        studentId: g.id,
        name: g.name,
        enrollmentId: g.enrollmentId,
        meta: sec ? `${sec.year} · ${sec.name}` : null,
        status: 'GUEST',
        decidedBy: null,
        reasonCodes: ['GUEST'],
        reason: 'Not on this roster · shown, not counted',
        totalMinutes: Math.round(minutes),
        segments: segmentsOf(g.id),
        answeredInS: null,
        presenceCheck: 'NOT_ASKED',
        note: null,
      });
    }

    const count = (s: string) => records.filter((r) => r.status === s).length;
    const sectionInfo = await this.org.sectionInfo(session.sectionId);
    const classMin = classMinutes({
      classStart: start,
      evalAt: check?.decidedAt && !m.endedAt ? check.decidedAt : end,
    });
    return {
      meeting: meetingOut,
      session: {
        id: session.id,
        status: session.status,
        subject: session.subject.shortName,
        section: sectionInfo ? `${sectionInfo.year} · ${sectionInfo.name}` : '',
        finalizedAt: session.finalizedAt?.toISOString() ?? null,
      },
      check: check ? await this.stateOf(check) : null,
      rules:
        check && snap
          ? {
              withCheck: check.withCheck,
              answerS: check.answerS,
              leftEarlyPct: snap.leftEarlyPct,
              shortStayMin: snap.shortStayMin,
              shortStayBarMin: Math.round(
                shortStayBar(
                  {
                    withCheck: check.withCheck,
                    leftEarlyPct: snap.leftEarlyPct,
                    shortStayMin: snap.shortStayMin,
                  },
                  classMin,
                ),
              ),
              reconnectGraceS: snap.reconnectGraceS,
              showGuests: snap.showGuests,
            }
          : null,
      window: {
        start: start.toISOString(),
        end: end.toISOString(),
        snapshotPct: check ? pct(check.startedAt) : null,
      },
      counts: {
        roster: records.length,
        present: count('PRESENT'),
        review: count('REVIEW'),
        absent: count('ABSENT'),
        excused: count('EXCUSED'),
        guests: guestUsers.length,
      },
      rows,
      canEdit: canEdit && session.status !== 'FINAL',
      defaults,
      unavailable,
    };
  }

  private async defaults(user: AuthUser): Promise<MeetingAttendanceView['defaults']> {
    const [policy, mine] = await Promise.all([
      this.policies.get(user.orgId),
      this.settings.get(user.id),
    ]);
    return {
      presenceCheck: mine.facultyDefaults.presenceCheck,
      answerS: policy.meeting.presenceAnswerS,
      leftEarlyPct: policy.meeting.leftEarlyPct,
      shortStayMin: policy.meeting.shortStayMin,
    };
  }
}
