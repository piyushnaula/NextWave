import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  courseChainLabel,
  CreateMeetingInput,
  ErrorCode,
  Ev,
  JoinTokenResponse,
  MeetingFormOptions,
  MeetingLists,
  MeetingPerson,
  MeetingRole,
  MeetingSummary,
  Rooms,
} from '@nextwave/shared';
import { Meeting, Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { randomBytes } from 'node:crypto';
import type { AuthUser } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import { RateLimitService } from '../../common/rate-limit.service';
import { AppConfig } from '../../config/config.module';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { Q } from '../../queue/queues';
import { RealtimeService } from '../../realtime/realtime.service';
import { REDIS } from '../../redis/redis.module';
import { NotificationsService } from '../notifications/notifications.service';
import { OrgQueryService } from '../org/org-query.service';
import { unitChipLabel, UnitRow } from '../announcements/targeting';
import { SettingsService } from '../users/settings.service';
import { LiveKitService } from './livekit.service';
import { buildIcs, canCreate, decideJoin, minutesIn } from './meeting-rules';

const REMINDER_LEAD_MS = 10 * 60_000;
/** A LIVE meeting nobody ended is closed this long after its planned end (lazy, on read). */
const STALE_LIVE_MS = 2 * 3600_000;
const ENDED_LIST_MAX = 20;
const JOINS_PER_MIN = 30;

const handsKey = (id: string) => `mt:${id}:hands`;
const micLockKey = (id: string) => `mt:${id}:miclock`;
const micOkKey = (id: string) => `mt:${id}:micok`;

type MeetingWithHost = Meeting & { host: { id: string; name: string; orgId: string }; _count?: { invites: number } };

const DENIED: Record<string, { status: 403 | 404 | 409; message: string }> = {
  NOT_FOUND: { status: 404, message: 'Meeting not found.' },
  MEETING_ENDED: { status: 409, message: 'This meeting has ended.' },
  REMOVED_FROM_MEETING: { status: 403, message: 'The host removed you from this meeting.' },
  SECTION_RESTRICTED: { status: 403, message: 'Only the class this meeting is for can join.' },
  NOT_INVITED: { status: 403, message: 'This meeting is invite only.' },
};

/**
 * Meetings: closed online classes. Joining always goes through `decideJoin` (section / course /
 * whole-org / invite, bans, ended), and the media server only admits our short-lived tokens.
 */
@Injectable()
export class MeetingsService {
  private readonly logger = new Logger(MeetingsService.name);
  /** Other modules (canvas) react to these without a circular dependency. */
  private readonly endedHooks: ((meetingId: string) => Promise<void>)[] = [];
  private readonly removedHooks: ((meetingId: string, userId: string) => Promise<void>)[] = [];

  onEnded(fn: (meetingId: string) => Promise<void>) {
    this.endedHooks.push(fn);
  }
  onRemoved(fn: (meetingId: string, userId: string) => Promise<void>) {
    this.removedHooks.push(fn);
  }
  private readonly joinExtras: ((user: AuthUser, meetingId: string) => Promise<Record<string, unknown>>)[] = [];
  /** Extra fields for the `meeting:join` ack (meeting attendance adds a pending "I'm here" prompt). */
  onSocketJoin(fn: (user: AuthUser, meetingId: string) => Promise<Record<string, unknown>>) {
    this.joinExtras.push(fn);
  }
  private async fireEnded(meetingId: string) {
    for (const fn of this.endedHooks) await fn(meetingId).catch((e) => this.logger.warn(`ended hook: ${(e as Error).message}`));
  }

  /** Meeting row + host, for modules that run their own access flow (canvas). */
  async loadMeeting(id: string) {
    return this.load(id);
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly org: OrgQueryService,
    private readonly livekit: LiveKitService,
    private readonly realtime: RealtimeService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly rate: RateLimitService,
    private readonly settings: SettingsService,
    private readonly config: AppConfig,
    @Inject(REDIS) private readonly redis: Redis,
    @InjectQueue(Q.maintenance) private readonly maintenance: Queue,
  ) {}

  // ── context helpers ──

  private async studentUnits(userId: string): Promise<Set<string>> {
    const rows = await this.prisma.unitMember.findMany({ where: { userId, memberRole: 'STUDENT' }, select: { unitId: true } });
    const set = new Set<string>();
    for (const r of rows) for (const u of await this.org.ancestors(r.unitId)) set.add(u.id);
    return set;
  }

  private async units(orgId: string) {
    const list = (await this.org.orgUnits(orgId)) as UnitRow[];
    return new Map(list.map((u) => [u.id, u]));
  }

  private async load(id: string): Promise<MeetingWithHost> {
    const m = await this.prisma.meeting.findUnique({ where: { id }, include: { host: { select: { id: true, name: true, orgId: true } }, _count: { select: { invites: true } } } });
    if (!m) throw AppError.notFound('Meeting not found.');
    return m;
  }

  /** Everything decideJoin needs about one user, for a batch of meetings (a few queries total). */
  private async joinContext(user: AuthUser, meetingIds: string[]) {
    const [memberUnits, studentUnits, invites, bans] = await Promise.all([
      this.org.userUnitIdsWithAncestors(user.id).then((ids) => new Set(ids)),
      this.studentUnits(user.id),
      this.prisma.meetingInvite.findMany({ where: { meetingId: { in: meetingIds }, userId: user.id }, select: { meetingId: true } }),
      this.prisma.meetingBan.findMany({ where: { meetingId: { in: meetingIds }, userId: user.id }, select: { meetingId: true } }),
    ]);
    return { memberUnits, studentUnits, invited: new Set(invites.map((r) => r.meetingId)), banned: new Set(bans.map((r) => r.meetingId)) };
  }

  private decideWith(user: AuthUser, m: MeetingWithHost, ctx: Awaited<ReturnType<MeetingsService['joinContext']>>) {
    return decideJoin({
      meeting: { access: m.access, unitId: m.unitId, hostId: m.hostId, status: m.status, orgId: m.host.orgId },
      user: { id: user.id, role: user.role, orgId: user.orgId },
      memberUnits: ctx.memberUnits,
      studentUnits: ctx.studentUnits,
      invited: ctx.invited.has(m.id),
      banned: ctx.banned.has(m.id),
    });
  }

  /** "B.Tech · 2023 · A" for a section meeting, the course name for a course meeting (shown on the "not allowed in" page). */
  private async audienceLabel(m: Meeting): Promise<string | null> {
    if (!m.unitId) return null;
    const section = await this.org.sectionInfo(m.unitId);
    if (section) return section.label;
    return (await this.prisma.orgUnit.findUnique({ where: { id: m.unitId }, select: { name: true } }))?.name ?? null;
  }

  /** Who may join, as what. Throws the matching error when they may not. */
  async decide(user: AuthUser, m: MeetingWithHost) {
    const d = this.decideWith(user, m, await this.joinContext(user, [m.id]));
    if (!d.ok) {
      const e = DENIED[d.code]!;
      throw new AppError(e.status, d.code === 'NOT_FOUND' ? ErrorCode.NOT_FOUND : d.code, e.message, d.code === 'SECTION_RESTRICTED' ? { title: m.title, audience: await this.audienceLabel(m) } : undefined);
    }
    return d;
  }

  private assertHost(user: AuthUser, m: MeetingWithHost, allowAdmin = true) {
    const ok = m.hostId === user.id || (allowAdmin && user.role === 'ADMIN' && m.host.orgId === user.orgId);
    if (!ok) throw AppError.notFound('Meeting not found.');
  }

  private accessLabel(m: MeetingWithHost, units: Map<string, UnitRow>): string {
    const u = m.unitId ? units.get(m.unitId) : undefined;
    switch (m.access) {
      case 'SECTION':
        return u ? unitChipLabel(u, units) : 'Section';
      case 'COURSE':
        return `${u ? courseChainLabel(u.id, units) || u.name : 'Course'} · course`;
      case 'ORG':
        return 'Whole GEHU';
      case 'INVITE':
        return `invite only · ${m._count?.invites ?? 0} ${m._count?.invites === 1 ? 'person' : 'people'}`;
    }
  }

  private async rosterCount(m: Meeting): Promise<number | null> {
    if (m.access === 'INVITE') return this.prisma.meetingInvite.count({ where: { meetingId: m.id } });
    if (m.access === 'ORG' || !m.unitId) return null;
    const ids = m.access === 'SECTION' ? [m.unitId] : await this.org.sectionsUnder(m.unitId);
    return this.prisma.unitMember.count({ where: { unitId: { in: ids }, memberRole: 'STUDENT', user: { status: 'ACTIVE' } } });
  }

  /** People whose latest presence event is a JOIN. */
  private async liveCounts(ids: string[]): Promise<Map<string, number>> {
    if (!ids.length) return new Map();
    const rows = await this.prisma.$queryRaw<{ meeting_id: string; n: number }[]>`
      SELECT meeting_id, count(*)::int AS n FROM (
        SELECT DISTINCT ON (meeting_id, user_id) meeting_id, user_id, event
        FROM meeting_presence_events WHERE meeting_id = ANY(${ids}::uuid[]) AND event IN ('JOIN', 'LEAVE')
        ORDER BY meeting_id, user_id, at DESC
      ) last WHERE event = 'JOIN' GROUP BY meeting_id`;
    return new Map(rows.map((r) => [r.meeting_id, r.n]));
  }

  private async summarize(user: AuthUser, rows: MeetingWithHost[], roles: Map<string, MeetingRole>): Promise<MeetingSummary[]> {
    const units = await this.units(user.orgId);
    const live = await this.liveCounts(rows.filter((r) => r.status === 'LIVE').map((r) => r.id));
    const reminders = new Set(
      (await this.prisma.meetingReminder.findMany({ where: { userId: user.id, meetingId: { in: rows.map((r) => r.id) } }, select: { meetingId: true } })).map((r) => r.meetingId),
    );
    const endedIds = rows.filter((r) => r.status === 'ENDED').map((r) => r.id);
    const myEvents = endedIds.length
      ? await this.prisma.meetingPresenceEvent.findMany({ where: { meetingId: { in: endedIds }, userId: user.id }, select: { meetingId: true, event: true, at: true } })
      : [];
    const hosted = rows.filter((r) => r.hostId === user.id).map((r) => r.id);
    const sessions = new Map(
      (hosted.length ? await this.prisma.attendanceSession.findMany({ where: { meetingId: { in: hosted } }, select: { id: true, meetingId: true } }) : []).map((s) => [s.meetingId!, s.id]),
    );
    return Promise.all(
      rows.map(async (m) => {
        const start = m.startedAt ?? m.startsAt;
        const end = m.endedAt ?? new Date(start.getTime() + m.durationMin * 60_000);
        const ended = m.status === 'ENDED';
        return {
          id: m.id,
          title: m.title,
          status: m.status,
          access: m.access,
          accessLabel: this.accessLabel(m, units),
          host: { id: m.host.id, name: m.host.name },
          myRole: roles.get(m.id) ?? (m.hostId === user.id ? 'host' : 'participant'),
          canvasMode: m.canvasMode,
          startsAt: m.startsAt.toISOString(),
          durationMin: m.durationMin,
          startedAt: m.startedAt?.toISOString() ?? null,
          endedAt: m.endedAt?.toISOString() ?? null,
          camerasOffAtJoin: m.camerasOffAtJoin,
          liveCount: live.get(m.id) ?? 0,
          rosterCount: await this.rosterCount(m),
          reminderOn: reminders.has(m.id),
          myMinutes: ended && m.hostId !== user.id && m.startedAt ? minutesIn(myEvents.filter((e) => e.meetingId === m.id), start, end) : null,
          meetingMinutes: ended && m.startedAt ? Math.max(1, Math.round((end.getTime() - start.getTime()) / 60_000)) : null,
          attendanceSessionId: sessions.get(m.id) ?? null,
        };
      }),
    );
  }

  // ── form options + create ──

  async formOptions(user: AuthUser): Promise<MeetingFormOptions> {
    const units = await this.units(user.orgId);
    const taught = await this.prisma.teachingAssignment.findMany({ where: { teacherId: user.id }, select: { sectionId: true, subject: { select: { id: true, name: true } } } });
    const bySection = new Map<string, { id: string; name: string }[]>();
    for (const t of taught) bySection.set(t.sectionId, [...(bySection.get(t.sectionId) ?? []), t.subject]);
    let courseIds: string[] = [];
    if (user.role === 'HEAD') {
      // Whole-course meetings: the branch and every course above it (B.Tech). Sections: own branch only.
      courseIds = await this.org.headedCoursesWithAncestors(user.id);
      for (const c of await this.org.headedCourseIds(user.id)) for (const s of await this.org.sectionsUnder(c)) if (!bySection.has(s)) bySection.set(s, []);
    }
    if (user.role === 'ADMIN') {
      courseIds = [...units.values()].filter((u) => u.type === 'COURSE').map((u) => u.id);
      for (const u of units.values()) if (u.type === 'SECTION' && !bySection.has(u.id)) bySection.set(u.id, []);
    }
    const sectionLabel = (id: string) => {
      const s = units.get(id);
      const y = s?.parentId ? units.get(s.parentId) : undefined;
      const c = y?.parentId ? units.get(y.parentId) : undefined;
      return `${c?.shortName ?? ''} · ${y?.shortName ?? ''} · ${s?.name ?? ''}`;
    };
    const { facultyDefaults: d } = await this.settings.get(user.id);
    return {
      sections: [...bySection.entries()]
        .filter(([id]) => units.has(id))
        .map(([sectionId, subjects]) => ({ sectionId, label: sectionLabel(sectionId), subjects }))
        .sort((a, b) => a.label.localeCompare(b.label)),
      courses: courseIds.filter((id) => units.has(id)).map((id) => ({ id, label: courseChainLabel(id, units) || units.get(id)!.name })),
      canOrg: user.role === 'HEAD' || user.role === 'ADMIN',
      defaults: { canvasMode: d.canvasMode, camerasOffAtJoin: d.camerasOffAtJoin, postPackToChat: d.postRecapToChat },
    };
  }

  async create(user: AuthUser, input: CreateMeetingInput): Promise<{ id: string; status: string }> {
    await this.rate.enforce(`mt:create:${user.id}`, 20, 3600, 'You have created many meetings in the last hour. Try again later.');
    const unit = input.unitId ? await this.prisma.orgUnit.findFirst({ where: { id: input.unitId, orgId: user.orgId, archivedAt: null }, select: { id: true, type: true } }) : null;
    if (input.unitId && !unit) throw AppError.badRequest(ErrorCode.VALIDATION, 'That section or course does not exist.');
    const isHead = user.role === 'HEAD';
    const [taught, headedCourses, addressableCourses] = await Promise.all([
      this.org.taughtSectionIds(user.id),
      isHead ? this.org.headedCourseIds(user.id) : Promise.resolve([]),
      isHead ? this.org.headedCoursesWithAncestors(user.id) : Promise.resolve([]),
    ]);
    const headedSections = new Set<string>();
    for (const c of headedCourses) for (const s of await this.org.sectionsUnder(c)) headedSections.add(s);
    const denied = canCreate(input.access, input.access === 'SECTION' || input.access === 'COURSE' ? unit : null, {
      role: user.role as 'FACULTY' | 'HEAD' | 'ADMIN',
      taughtSections: new Set(taught),
      headedSections,
      // A branch HOD may open a whole-course meeting for their branch or any course above it.
      headedCourses: new Set(addressableCourses),
    });
    if (denied) throw AppError.forbidden(denied);

    let subjectId: string | null = null;
    if (input.access === 'SECTION') {
      const subjects = await this.prisma.teachingAssignment.findMany({ where: { teacherId: user.id, sectionId: unit!.id }, select: { subjectId: true } });
      if (input.subjectId) {
        const ok = subjects.some((s) => s.subjectId === input.subjectId) || ((user.role === 'HEAD' || user.role === 'ADMIN') && (await this.prisma.subject.count({ where: { id: input.subjectId, orgId: user.orgId } })) > 0);
        if (!ok) throw AppError.forbidden('You do not teach that subject in this section.');
        subjectId = input.subjectId;
      } else if (subjects.length === 1) subjectId = subjects[0]!.subjectId;
    }
    const invitees = [...new Set(input.inviteeIds)].filter((id) => id !== user.id);
    if (invitees.length) {
      const ok = await this.prisma.user.count({ where: { id: { in: invitees }, orgId: user.orgId, status: 'ACTIVE' } });
      if (ok !== invitees.length) throw AppError.badRequest(ErrorCode.VALIDATION, 'Someone you invited is not an active GEHU member.');
    }
    if (input.access === 'INVITE' && !invitees.length) throw AppError.badRequest(ErrorCode.VALIDATION, 'Invite at least one person.');

    const startNow = !input.startsAt;
    const startsAt = input.startsAt ?? new Date();
    const m = await this.prisma.$transaction(async (tx) => {
      const meeting = await tx.meeting.create({
        data: {
          hostId: user.id,
          unitId: input.access === 'SECTION' || input.access === 'COURSE' ? unit!.id : null,
          subjectId,
          title: input.title,
          access: input.access,
          canvasMode: input.canvasMode,
          // Unguessable room name: knowing it does not help without a token anyway.
          mediaRoomName: `nw-${randomBytes(12).toString('hex')}`,
          startsAt,
          durationMin: input.durationMin,
          camerasOffAtJoin: input.camerasOffAtJoin,
          postPackToChat: input.postPackToChat,
          invites: invitees.length ? { createMany: { data: invitees.map((userId) => ({ userId })) } } : undefined,
        },
      });
      // In-meeting chat (kept for the recap). Members are added as they join.
      await tx.conversation.create({
        data: { type: 'MEETING', meetingId: meeting.id, title: input.title, shortTitle: input.title, createdById: user.id, members: { create: { userId: user.id, role: 'MOD' } } },
      });
      await this.audit.log(
        { actorId: user.id, action: 'meeting.create', entityType: 'meeting', entityId: meeting.id, summary: `“${input.title}” · ${input.access.toLowerCase()}${startNow ? ' · now' : ''}`, after: { access: input.access, unitId: meeting.unitId, invitees: invitees.length, startsAt } },
        tx,
      );
      return meeting;
    });
    if (!startNow && startsAt.getTime() - REMINDER_LEAD_MS > Date.now())
      await this.maintenance.add('meeting-reminder', { meetingId: m.id }, { jobId: `meeting-reminder-${m.id}`, delay: startsAt.getTime() - REMINDER_LEAD_MS - Date.now(), removeOnComplete: true, removeOnFail: 50 });
    if (invitees.length)
      await this.notifications.notify({
        userIds: invitees,
        category: 'MEETING',
        kind: 'meeting_invite',
        title: `Invited: ${input.title}`,
        body: `${(await this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { name: true } })).name} · ${startNow ? 'starting now' : startsAt.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' })}`,
        link: `/meetings`,
        badge: { label: 'invited', tone: 'ok' },
        pref: 'meetingPresence',
      });
    return { id: m.id, status: m.status };
  }

  /** Hosts may cancel a meeting that has not started. */
  async cancel(user: AuthUser, id: string) {
    const m = await this.load(id);
    this.assertHost(user, m);
    if (m.status !== 'SCHEDULED') throw AppError.conflict(ErrorCode.CONFLICT, 'Only a meeting that has not started can be cancelled.');
    await this.prisma.$transaction(async (tx) => {
      await tx.conversation.deleteMany({ where: { meetingId: id } });
      await tx.meeting.delete({ where: { id } });
      await this.audit.log({ actorId: user.id, action: 'meeting.cancel', entityType: 'meeting', entityId: id, summary: `“${m.title}” cancelled` }, tx);
    });
    await this.maintenance.remove(`meeting-reminder-${id}`).catch(() => undefined);
    return { ok: true };
  }

  // ── lists ──

  /** Meetings I host, am invited to, or whose audience includes me. */
  private async visibleWhere(user: AuthUser): Promise<Prisma.MeetingWhereInput> {
    const units = await this.org.userUnitIdsWithAncestors(user.id);
    const sectionMemberships = (await this.prisma.unitMember.findMany({ where: { userId: user.id }, select: { unitId: true } })).map((r) => r.unitId);
    return {
      host: { orgId: user.orgId },
      OR: [
        { hostId: user.id },
        { invites: { some: { userId: user.id } } },
        { access: 'ORG' },
        { access: 'SECTION', unitId: { in: sectionMemberships } },
        { access: 'COURSE', unitId: { in: units } },
      ],
    };
  }

  /** Closes LIVE meetings long past their end (nobody pressed "End", room already empty). */
  private async closeStale(rows: MeetingWithHost[]) {
    const now = Date.now();
    for (const m of rows) {
      if (m.status !== 'LIVE' || !m.startedAt) continue;
      if (m.startedAt.getTime() + m.durationMin * 60_000 + STALE_LIVE_MS < now) {
        const endedAt = new Date(m.startedAt.getTime() + m.durationMin * 60_000);
        const n = await this.prisma.meeting.updateMany({ where: { id: m.id, status: 'LIVE' }, data: { status: 'ENDED', endedAt } });
        if (n.count) {
          Object.assign(m, { status: 'ENDED', endedAt });
          await this.fireEnded(m.id);
        }
      }
    }
  }

  async lists(user: AuthUser): Promise<MeetingLists> {
    const where = await this.visibleWhere(user);
    const include = { host: { select: { id: true, name: true, orgId: true } }, _count: { select: { invites: true } } } as const;
    const now = new Date();
    const [liveAndScheduled, ended] = await Promise.all([
      this.prisma.meeting.findMany({ where: { AND: [where, { status: { in: ['LIVE', 'SCHEDULED'] } }] }, include, orderBy: { startsAt: 'asc' }, take: 100 }),
      this.prisma.meeting.findMany({ where: { AND: [where, { status: 'ENDED' }] }, include, orderBy: { startsAt: 'desc' }, take: ENDED_LIST_MAX }),
    ]);
    await this.closeStale(liveAndScheduled);
    const roles = new Map<string, MeetingRole>();
    const all = [...liveAndScheduled, ...ended];
    const ctx = await this.joinContext(user, all.map((m) => m.id));
    for (const m of all) {
      const d = this.decideWith(user, { ...m, status: m.status === 'ENDED' ? 'LIVE' : m.status }, ctx);
      roles.set(m.id, d.ok ? d.role : 'guest');
    }
    const summaries = await this.summarize(user, all, roles);
    const byId = new Map(summaries.map((s) => [s.id, s]));
    const pick = (rows: MeetingWithHost[]) => rows.map((r) => byId.get(r.id)!);
    return {
      live: pick(liveAndScheduled.filter((m) => m.status === 'LIVE')),
      // A scheduled meeting stays "coming up" until its planned end; after that it was simply missed.
      upcoming: pick(liveAndScheduled.filter((m) => m.status === 'SCHEDULED' && m.startsAt.getTime() + m.durationMin * 60_000 > now.getTime())),
      ended: pick([...liveAndScheduled.filter((m) => m.status === 'ENDED'), ...ended]),
    };
  }

  async detail(user: AuthUser, id: string): Promise<MeetingSummary> {
    const m = await this.load(id);
    const role = m.status === 'ENDED' ? (m.hostId === user.id ? 'host' : null) : (await this.decide(user, m)).role;
    if (!role) await this.decide(user, { ...m, status: 'LIVE' }); // ended: still only for people who could have joined
    const [s] = await this.summarize(user, [m], new Map([[m.id, role ?? 'participant']]));
    return s!;
  }

  async toggleReminder(user: AuthUser, id: string, on: boolean) {
    const m = await this.load(id);
    await this.decide(user, m);
    if (m.status !== 'SCHEDULED') throw AppError.conflict(ErrorCode.CONFLICT, 'Reminders are only for meetings that have not started.');
    if (on) await this.prisma.meetingReminder.createMany({ data: [{ meetingId: id, userId: user.id }], skipDuplicates: true });
    else await this.prisma.meetingReminder.deleteMany({ where: { meetingId: id, userId: user.id } });
    return { reminderOn: on };
  }

  /** Worker: push "starts in 10 minutes" to everyone who asked. Idempotent (job id per meeting). */
  async sendReminders(meetingId: string) {
    const m = await this.prisma.meeting.findUnique({ where: { id: meetingId }, include: { host: { select: { name: true } }, reminders: { select: { userId: true } } } });
    if (!m || m.status === 'ENDED' || !m.reminders.length) return 0;
    const at = m.startsAt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' });
    await this.notifications.notify({
      userIds: m.reminders.map((r) => r.userId),
      category: 'MEETING',
      kind: 'meeting_reminder',
      title: `${m.title} starts at ${at}`,
      body: `${m.host.name} · online · tap to join when it starts.`,
      link: `/meetings`,
      pref: 'meetingPresence',
    });
    return m.reminders.length;
  }

  async ics(user: AuthUser, id: string) {
    const m = await this.load(id);
    await this.decide(user, m);
    const url = `${this.config.env.WEB_ORIGIN}/meetings`;
    return {
      filename: `${m.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'meeting'}.ics`,
      body: buildIcs({ uid: m.id, title: m.title, start: m.startsAt, durationMin: m.durationMin, url, description: `NextWave online class with ${m.host.name}. Sign in with your GEHU account to join.` }),
    };
  }

  // ── joining ──

  private async micAllowed(meetingId: string, userId: string) {
    const [locked, ok] = await Promise.all([this.redis.exists(micLockKey(meetingId)), this.redis.sismember(micOkKey(meetingId), userId)]);
    return !locked || ok === 1;
  }

  async joinToken(user: AuthUser, id: string): Promise<JoinTokenResponse> {
    await this.rate.enforce(`mt:join:${user.id}`, JOINS_PER_MIN, 60, 'Too many join attempts. Wait a moment.');
    let m = await this.load(id);
    const d = await this.decide(user, m);
    if (m.status === 'SCHEDULED') {
      if (d.role !== 'host') throw AppError.conflict(ErrorCode.MEETING_NOT_STARTED, 'The host has not started this meeting yet.', { startsAt: m.startsAt.toISOString() });
      const started = await this.prisma.meeting.updateMany({ where: { id, status: 'SCHEDULED' }, data: { status: 'LIVE', startedAt: new Date() } });
      m = await this.load(id);
      if (started.count) await this.onStarted(m);
    }
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { name: true } });
    const chat = await this.prisma.conversation.findUnique({ where: { meetingId: id }, select: { id: true } });
    if (chat)
      await this.prisma.conversationMember.upsert({
        where: { conversationId_userId: { conversationId: chat.id, userId: user.id } },
        create: { conversationId: chat.id, userId: user.id, role: d.role === 'host' ? 'MOD' : 'MEMBER' },
        update: { removedAt: null },
      });
    const micAllowed = d.role === 'host' || (await this.micAllowed(id, user.id));
    const token = await this.livekit.token({
      room: m.mediaRoomName,
      identity: user.id,
      name: me.name,
      metadata: { role: d.role, inRoster: d.inRoster },
      host: d.role === 'host',
      micAllowed,
    });
    const [summary] = await this.summarize(user, [m], new Map([[m.id, d.role]]));
    return { token, url: this.livekit.url, identity: user.id, role: d.role, meeting: { ...summary!, chatId: chat?.id ?? null }, micAllowed };
  }

  private async onStarted(m: MeetingWithHost) {
    await this.audit.log({ actorId: m.hostId, action: 'meeting.start', entityType: 'meeting', entityId: m.id, summary: `“${m.title}” started` });
    // Tell the class (roster + invitees). Whole-org meetings notify invitees only.
    let ids: string[] = (await this.prisma.meetingInvite.findMany({ where: { meetingId: m.id }, select: { userId: true } })).map((r) => r.userId);
    if (m.unitId && (m.access === 'SECTION' || m.access === 'COURSE')) {
      const sections = m.access === 'SECTION' ? [m.unitId] : await this.org.sectionsUnder(m.unitId);
      const students = await this.prisma.unitMember.findMany({ where: { unitId: { in: sections }, memberRole: 'STUDENT', user: { status: 'ACTIVE' } }, select: { userId: true } });
      ids = [...ids, ...students.map((s) => s.userId)];
    }
    await this.notifications.notify({
      userIds: ids.filter((x) => x !== m.hostId),
      category: 'MEETING',
      kind: 'meeting_live',
      title: `${m.title} has started`,
      body: `${m.host.name} · online now. Join from Meetings.`,
      link: `/meetings/${m.id}/room`,
      badge: { label: 'live', tone: 'ok' },
      highlight: true,
      pref: 'meetingPresence',
      urgent: true,
      tag: `meeting-${m.id}`,
    });
    this.realtime.toUser(ids, Ev.meetingState, { meetingId: m.id, status: 'LIVE' });
  }

  // ── in-room state ──

  async hands(meetingId: string): Promise<string[]> {
    return this.redis.smembers(handsKey(meetingId));
  }

  async setHand(user: AuthUser, meetingId: string, up: boolean) {
    if (up) await this.redis.multi().sadd(handsKey(meetingId), user.id).expire(handsKey(meetingId), 24 * 3600).exec();
    else await this.redis.srem(handsKey(meetingId), user.id);
    const name = (await this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { name: true } })).name;
    this.realtime.toRoom(Rooms.meeting(meetingId), Ev.meetingHand, { meetingId, userId: user.id, name, up });
    return { up };
  }

  /** Socket `meeting:join`: access check, then this socket gets room events and the meeting chat. */
  async socketJoin(user: AuthUser, meetingId: string) {
    const m = await this.load(meetingId);
    const d = await this.decide(user, m);
    if (m.status !== 'LIVE') throw AppError.conflict(ErrorCode.MEETING_NOT_STARTED, 'The meeting is not live.');
    const chat = await this.prisma.conversation.findUnique({ where: { meetingId }, select: { id: true } });
    const extras = await Promise.all(this.joinExtras.map((fn) => fn(user, meetingId).catch(() => ({}))));
    return {
      role: d.role,
      chatId: chat?.id ?? null,
      hands: await this.hands(meetingId),
      micLocked: (await this.redis.exists(micLockKey(meetingId))) === 1,
      ...Object.assign({}, ...extras),
    };
  }

  async people(user: AuthUser, id: string): Promise<MeetingPerson[]> {
    const m = await this.load(id);
    this.assertHost(user, m);
    const events = await this.prisma.meetingPresenceEvent.findMany({ where: { meetingId: id, event: { in: ['JOIN', 'LEAVE'] } }, orderBy: { at: 'asc' }, select: { userId: true, event: true, at: true } });
    const live = await this.livekit.participants(m.mediaRoomName).catch(() => []);
    const onlineIds = new Set(live.map((p) => p.identity));
    const ids = [...new Set([...events.map((e) => e.userId), ...onlineIds])].filter((x) => /^[0-9a-f-]{36}$/i.test(x));
    const users = await this.prisma.user.findMany({ where: { id: { in: ids }, orgId: user.orgId }, select: { id: true, name: true, role: true } });
    const [hands, locked, micOk, units] = await Promise.all([
      this.hands(id),
      this.redis.exists(micLockKey(id)),
      this.redis.smembers(micOkKey(id)),
      this.units(user.orgId),
    ]);
    // Roster membership in memory: each user's student sections and their ancestors, plus invites.
    const studentRows = await this.prisma.unitMember.findMany({ where: { userId: { in: ids }, memberRole: 'STUDENT' }, select: { userId: true, unitId: true } });
    const invitedIds = new Set((await this.prisma.meetingInvite.findMany({ where: { meetingId: id, userId: { in: ids } }, select: { userId: true } })).map((r) => r.userId));
    const ancestorsOf = (unitId: string) => {
      const out = new Set<string>();
      for (let u = units.get(unitId); u; u = u.parentId ? units.get(u.parentId) : undefined) out.add(u.id);
      return out;
    };
    const studentUnitsOf = new Map<string, Set<string>>();
    const sectionOf = new Map<string, string>();
    for (const r of studentRows) {
      sectionOf.set(r.userId, r.unitId);
      const set = studentUnitsOf.get(r.userId) ?? new Set<string>();
      for (const a of ancestorsOf(r.unitId)) set.add(a);
      studentUnitsOf.set(r.userId, set);
    }
    const out: MeetingPerson[] = [];
    for (const u of users) {
      const mine = events.filter((e) => e.userId === u.id);
      const joins = mine.filter((e) => e.event === 'JOIN');
      const roster =
        u.id !== m.hostId &&
        (m.access === 'INVITE' ? invitedIds.has(u.id) : m.access === 'ORG' ? u.role === 'STUDENT' : !!m.unitId && !!studentUnitsOf.get(u.id)?.has(m.unitId));
      const sec = sectionOf.get(u.id);
      const secUnit = sec ? units.get(sec) : undefined;
      out.push({
        userId: u.id,
        name: u.name,
        inRoster: roster,
        meta: !roster && secUnit ? `${units.get(secUnit.parentId ?? '')?.shortName ?? ''} · ${secUnit.shortName}` : null,
        firstJoinAt: joins[0]?.at.toISOString() ?? null,
        reconnected: joins.length > 1,
        online: onlineIds.has(u.id) || mine.at(-1)?.event === 'JOIN',
        handUp: hands.includes(u.id),
        micAllowed: u.id === m.hostId || !locked || micOk.includes(u.id),
        isHost: u.id === m.hostId,
      });
    }
    return out.sort((a, b) => Number(b.isHost) - Number(a.isHost) || Number(b.handUp) - Number(a.handUp) || a.name.localeCompare(b.name));
  }

  // ── host controls ──

  private async hostLive(user: AuthUser, id: string) {
    const m = await this.load(id);
    this.assertHost(user, m);
    if (m.status !== 'LIVE') throw AppError.conflict(ErrorCode.CONFLICT, 'The meeting is not live.');
    return m;
  }

  private async targetName(meeting: Meeting, userId: string) {
    if (userId === meeting.hostId) throw AppError.badRequest(ErrorCode.VALIDATION, 'That is the host.');
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
    if (!u) throw AppError.notFound('Person not found.');
    return u.name;
  }

  async muteParticipant(user: AuthUser, id: string, targetId: string) {
    const m = await this.hostLive(user, id);
    const name = await this.targetName(m, targetId);
    const n = await this.livekit.muteMic(m.mediaRoomName, targetId);
    await this.audit.log({ actorId: user.id, action: 'meeting.mute', entityType: 'meeting', entityId: id, summary: `${name} muted in “${m.title}”` });
    return { muted: n };
  }

  /** "Allow mic": the person may publish audio again (after "Mute all"), and their hand goes down. */
  async allowMic(user: AuthUser, id: string, targetId: string) {
    const m = await this.hostLive(user, id);
    const name = await this.targetName(m, targetId);
    await this.redis.multi().sadd(micOkKey(id), targetId).expire(micOkKey(id), 24 * 3600).srem(handsKey(id), targetId).exec();
    await this.livekit.setMicAllowed(m.mediaRoomName, targetId, true);
    this.realtime.toRoom(Rooms.meeting(id), Ev.meetingHand, { meetingId: id, userId: targetId, name, up: false });
    this.realtime.toUser(targetId, Ev.meetingState, { meetingId: id, micAllowed: true });
    await this.audit.log({ actorId: user.id, action: 'meeting.allow_mic', entityType: 'meeting', entityId: id, summary: `${name} may speak in “${m.title}”` });
    return { ok: true };
  }

  /** Mute everyone but the host and lock mics until the host allows a person (hand-raise flow). */
  async muteAll(user: AuthUser, id: string, lock: boolean) {
    const m = await this.hostLive(user, id);
    if (lock) {
      await this.redis.multi().set(micLockKey(id), '1', 'EX', 24 * 3600).del(micOkKey(id)).exec();
      const people = (await this.livekit.participants(m.mediaRoomName)).filter((p) => p.identity !== m.hostId);
      for (const p of people) {
        await this.livekit.muteMic(m.mediaRoomName, p.identity);
        await this.livekit.setMicAllowed(m.mediaRoomName, p.identity, false);
      }
    } else {
      await this.redis.del(micLockKey(id), micOkKey(id));
      for (const p of (await this.livekit.participants(m.mediaRoomName)).filter((x) => x.identity !== m.hostId)) await this.livekit.setMicAllowed(m.mediaRoomName, p.identity, true);
    }
    this.realtime.toRoom(Rooms.meeting(id), Ev.meetingState, { meetingId: id, micLocked: lock });
    await this.audit.log({ actorId: user.id, action: lock ? 'meeting.mute_all' : 'meeting.unlock_mics', entityType: 'meeting', entityId: id, summary: `${lock ? 'Muted everyone' : 'Mics unlocked'} in “${m.title}”` });
    return { micLocked: lock };
  }

  /** Remove someone and stop them rejoining this meeting. */
  async removeParticipant(user: AuthUser, id: string, targetId: string) {
    const m = await this.hostLive(user, id);
    const name = await this.targetName(m, targetId);
    await this.prisma.meetingBan.upsert({ where: { meetingId_userId: { meetingId: id, userId: targetId } }, create: { meetingId: id, userId: targetId, byId: user.id }, update: {} });
    await this.redis.srem(handsKey(id), targetId);
    await this.livekit.remove(m.mediaRoomName, targetId);
    await this.realtime.removeUserFrom(targetId, Rooms.meeting(id));
    // The class chat goes with the room: without this the removed person kept reading and posting.
    const chat = await this.prisma.conversation.findUnique({ where: { meetingId: id }, select: { id: true } });
    if (chat) {
      await this.prisma.conversationMember.updateMany({ where: { conversationId: chat.id, userId: targetId, removedAt: null }, data: { removedAt: new Date() } });
      await this.realtime.removeUserFrom(targetId, Rooms.conversation(chat.id));
    }
    this.realtime.toUser(targetId, Ev.meetingEnded, { meetingId: id, reason: 'removed' });
    for (const fn of this.removedHooks) await fn(id, targetId).catch(() => undefined);
    await this.audit.log({ actorId: user.id, action: 'meeting.remove', entityType: 'meeting', entityId: id, summary: `${name} removed from “${m.title}”` });
    return { ok: true };
  }

  /** End for all: closes the media room, marks the meeting ENDED (once), tells every client. */
  async end(user: AuthUser, id: string) {
    const m = await this.load(id);
    this.assertHost(user, m);
    if (m.status === 'ENDED') return { ok: true, already: true };
    const n = await this.prisma.meeting.updateMany({ where: { id, status: { not: 'ENDED' } }, data: { status: 'ENDED', endedAt: new Date(), startedAt: m.startedAt ?? new Date() } });
    if (!n.count) return { ok: true, already: true };
    await this.livekit.endRoom(m.mediaRoomName).catch((e) => this.logger.warn(`end room: ${(e as Error).message}`));
    await this.redis.del(handsKey(id), micLockKey(id), micOkKey(id));
    this.realtime.toRoom(Rooms.meeting(id), Ev.meetingEnded, { meetingId: id, reason: 'ended' });
    await this.audit.log({ actorId: user.id, action: 'meeting.end', entityType: 'meeting', entityId: id, summary: `“${m.title}” ended` });
    await this.fireEnded(id);
    return { ok: true, already: false };
  }

  // ── webhooks ──

  /**
   * Safety net for tokens issued earlier (a modified client can reconnect with a still-valid
   * token): banned people are kicked, nobody may revive an ended meeting, and "Mute all" is
   * re-applied to people who were not allowed to speak.
   */
  private async enforceOnJoin(m: { id: string; status: string; hostId: string }, room: string, identity: string) {
    if (identity === m.hostId) return;
    if (m.status === 'ENDED') {
      await this.livekit.remove(room, identity).catch(() => undefined);
      await this.livekit.endRoom(room).catch(() => undefined);
      return;
    }
    const banned = await this.prisma.meetingBan.count({ where: { meetingId: m.id, userId: identity } });
    if (banned) {
      await this.livekit.remove(room, identity).catch(() => undefined);
      await this.audit.log({ actorId: null, action: 'meeting.ban_enforced', entityType: 'meeting', entityId: m.id, summary: 'Removed a banned person who rejoined with an old token' });
      return;
    }
    if (!(await this.micAllowed(m.id, identity))) await this.livekit.setMicAllowed(room, identity, false).catch(() => undefined);
  }

  /** Signed LiveKit webhook → presence events (deduplicated by event id) and room end. */
  async webhook(rawBody: string, auth: string | undefined) {
    const ev = await this.livekit.verifyWebhook(rawBody, auth);
    const roomName = ev.room?.name;
    if (!roomName) return { ok: true };
    const m = await this.prisma.meeting.findUnique({ where: { mediaRoomName: roomName }, select: { id: true, status: true, hostId: true, startedAt: true, durationMin: true } });
    if (!m) return { ok: true };
    const at = ev.createdAt ? new Date(Number(ev.createdAt) * 1000) : new Date();
    const identity = ev.participant?.identity ?? '';
    if ((ev.event === 'participant_joined' || ev.event === 'participant_left') && /^[0-9a-f-]{36}$/i.test(identity)) {
      const exists = await this.prisma.user.count({ where: { id: identity } });
      if (exists) {
        const created = await this.prisma.meetingPresenceEvent.createMany({
          data: [{ meetingId: m.id, userId: identity, event: ev.event === 'participant_joined' ? 'JOIN' : 'LEAVE', at, sourceEventId: ev.id || null }],
          skipDuplicates: true,
        });
        if (created.count) this.realtime.toRoom(Rooms.meeting(m.id), Ev.meetingState, { meetingId: m.id, people: true });
        if (ev.event === 'participant_joined') await this.enforceOnJoin(m, roomName, identity);
      }
    }
    // LiveKit closes an empty room ~20 s after the last person leaves. That is not the end of the
    // class (the host may step out, everyone may drop for a moment): only treat it as the end once
    // the planned class time is over. Otherwise the room is simply recreated on the next join.
    const plannedEnd = m.startedAt ? m.startedAt.getTime() + m.durationMin * 60_000 : Infinity;
    if (ev.event === 'room_finished' && m.status === 'LIVE' && at.getTime() >= plannedEnd) {
      const n = await this.prisma.meeting.updateMany({ where: { id: m.id, status: 'LIVE' }, data: { status: 'ENDED', endedAt: at } });
      if (n.count) {
        await this.redis.del(handsKey(m.id), micLockKey(m.id), micOkKey(m.id));
        this.realtime.toRoom(Rooms.meeting(m.id), Ev.meetingEnded, { meetingId: m.id, reason: 'empty' });
        await this.audit.log({ actorId: null, action: 'meeting.end', entityType: 'meeting', entityId: m.id, summary: 'Room closed after everyone left' });
        await this.fireEnded(m.id);
      }
    }
    return { ok: true };
  }
}
