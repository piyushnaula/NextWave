import { Injectable } from '@nestjs/common';
import { allowedChildTypes, ErrorCode, placementError, UnitType } from '@nextwave/shared';
import type { OrgUnit } from '@prisma/client';
import { z } from 'zod';
import { AuditService } from '../../audit/audit.service';
import type { AuthUser } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import { PrismaService, Tx } from '../../database/prisma.service';
import { OrgQueryService } from '../org/org-query.service';
import { SectionChatService } from '../org/section-chat.service';
import { assignTeacherSchema, createUnitSchema, subjectSchema, timetableSlotSchema, updateUnitSchema } from '@nextwave/shared';

/**
 * University → Course (→ Course …) → Year → Section. Placement rules live in @nextwave/shared
 * (`placementError`) so the Org structure screen offers exactly what the API accepts.
 */
const DEFAULT_CHILD: Record<UnitType, UnitType | null> = {
  UNIVERSITY: 'COURSE',
  COURSE: 'YEAR',
  YEAR: 'SECTION',
  SECTION: null,
};

export const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'unit';

export interface TreeNode {
  id: string;
  parentId: string | null;
  type: UnitType;
  name: string;
  shortName: string;
  path: string;
  students: number;
  teachers: number;
  archived: boolean;
}

@Injectable()
export class OrgAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly org: OrgQueryService,
    private readonly sectionChat: SectionChatService,
    private readonly audit: AuditService,
  ) {}

  /** Whole tree with student counts aggregated up the levels (the tree is small: hundreds of units). */
  async tree(orgId: string, includeArchived = false): Promise<TreeNode[]> {
    const units = await this.prisma.orgUnit.findMany({
      where: { orgId, ...(includeArchived ? {} : { archivedAt: null }) },
      orderBy: [{ path: 'asc' }],
    });
    const counts = await this.prisma.unitMember.groupBy({ by: ['unitId', 'memberRole'], _count: { _all: true }, where: { user: { status: 'ACTIVE' } } });
    const direct = new Map<string, { students: number; teachers: number }>();
    for (const c of counts) {
      const e = direct.get(c.unitId) ?? { students: 0, teachers: 0 };
      if (c.memberRole === 'STUDENT') e.students += c._count._all;
      else if (c.memberRole === 'TEACHER') e.teachers += c._count._all;
      direct.set(c.unitId, e);
    }
    const byId = new Map(units.map((u) => [u.id, u]));
    const agg = new Map<string, number>();
    for (const u of units) {
      const n = direct.get(u.id)?.students ?? 0;
      for (let cur: OrgUnit | undefined = u; cur; cur = cur.parentId ? byId.get(cur.parentId) : undefined) {
        agg.set(cur.id, (agg.get(cur.id) ?? 0) + n);
      }
    }
    return units.map((u) => ({
      id: u.id,
      parentId: u.parentId,
      type: u.type,
      name: u.name,
      shortName: u.shortName,
      path: u.path,
      students: agg.get(u.id) ?? 0,
      teachers: direct.get(u.id)?.teachers ?? 0,
      archived: !!u.archivedAt,
    }));
  }

  async unitDetail(orgId: string, unitId: string) {
    const unit = await this.prisma.orgUnit.findFirst({ where: { id: unitId, orgId } });
    if (!unit) throw AppError.notFound('Unit not found.');
    const [label, chat, teaching, slots] = await Promise.all([
      this.org.unitLabel(unit.id),
      this.prisma.conversation.findFirst({ where: { unitId: unit.id, type: { in: ['SECTION', 'BROADCAST'] } }, select: { id: true, type: true, readOnly: true } }),
      unit.type === 'SECTION'
        ? this.prisma.teachingAssignment.findMany({
            where: { sectionId: unit.id },
            include: { teacher: { select: { id: true, name: true } }, subject: true },
            orderBy: { createdAt: 'asc' },
          })
        : Promise.resolve([]),
      unit.type === 'SECTION'
        ? this.prisma.timetableSlot.findMany({ where: { sectionId: unit.id }, include: { subject: true, teacher: { select: { name: true } } }, orderBy: [{ startTime: 'asc' }, { dayOfWeek: 'asc' }] })
        : Promise.resolve([]),
    ]);
    const heads =
      unit.type === 'COURSE'
        ? await this.prisma.unitMember.findMany({ where: { unitId: unit.id, memberRole: 'HEAD' }, include: { user: { select: { id: true, name: true } } } })
        : [];
    return {
      id: unit.id,
      type: unit.type,
      name: unit.name,
      shortName: unit.shortName,
      path: unit.path,
      label,
      archived: !!unit.archivedAt,
      chat: chat ? { id: chat.id, readOnly: chat.readOnly } : null,
      heads: heads.map((h) => h.user),
      teaching: teaching.map((t) => ({ id: t.id, teacher: t.teacher, subject: { id: t.subject.id, name: t.subject.name, shortName: t.subject.shortName } })),
      timetable: groupSlots(slots),
    };
  }

  async create(actor: AuthUser, input: z.infer<typeof createUnitSchema>) {
    const parent = await this.prisma.orgUnit.findFirst({ where: { id: input.parentId, orgId: actor.orgId, archivedAt: null } });
    if (!parent) throw AppError.notFound('Parent unit not found.');
    const nodes = await this.org.orgUnits(actor.orgId);
    // Under a course the caller says which; a course already holding sub-courses defaults to another one.
    const type = input.type ?? (parent.type === 'COURSE' && allowedChildTypes(parent, nodes).every((t) => t === 'COURSE') ? 'COURSE' : DEFAULT_CHILD[parent.type]);
    if (!type) throw AppError.unprocessable(ErrorCode.VALIDATION, 'A section cannot have children.');
    const placement = placementError(type, null, parent, nodes);
    if (placement) throw AppError.unprocessable(ErrorCode.VALIDATION, placement);
    const shortName = input.shortName ?? input.name;
    const path = `${parent.path}/${slug(shortName)}`;
    if (await this.prisma.orgUnit.findFirst({ where: { orgId: actor.orgId, path } }))
      throw AppError.conflict(ErrorCode.CONFLICT, `“${shortName}” already exists here.`);

    const unit = await this.prisma.$transaction(async (tx) => {
      const u = await tx.orgUnit.create({ data: { orgId: actor.orgId, parentId: parent.id, type, name: input.name, shortName, path } });
      // FR-8: a section chat is created together with the section.
      if (type === 'SECTION') {
        const [, year, course] = await this.org.ancestors(u.id, tx);
        await this.sectionChat.ensureForSection(tx, u, { course: course?.shortName ?? '', year: year?.shortName ?? '' });
      }
      await this.audit.log({ actorId: actor.id, action: 'org.create', entityType: 'org_unit', entityId: u.id, summary: `${type.toLowerCase()} ${path}`, after: { type, name: u.name, path } }, tx);
      return u;
    });
    return unit;
  }

  async update(actor: AuthUser, unitId: string, input: z.infer<typeof updateUnitSchema>) {
    const unit = await this.prisma.orgUnit.findFirst({ where: { id: unitId, orgId: actor.orgId } });
    if (!unit) throw AppError.notFound('Unit not found.');
    if (unit.type === 'UNIVERSITY' && input.parentId) throw AppError.unprocessable(ErrorCode.VALIDATION, 'The university cannot be moved.');

    let newParent: OrgUnit | null = null;
    if (input.parentId && input.parentId !== unit.parentId) {
      newParent = await this.prisma.orgUnit.findFirst({ where: { id: input.parentId, orgId: actor.orgId, archivedAt: null } });
      if (!newParent) throw AppError.notFound('New parent not found.');
      // Type level, mixing, cycles and depth: same rules the Move dialog uses.
      const placement = placementError(unit.type, unit.id, newParent, await this.org.orgUnits(actor.orgId));
      if (placement) throw AppError.unprocessable(ErrorCode.VALIDATION, placement);
    }
    const shortName = input.shortName ?? unit.shortName;
    const parentPath = newParent?.path ?? unit.path.slice(0, unit.path.lastIndexOf('/'));
    const path = unit.type === 'UNIVERSITY' ? unit.path : `${parentPath}/${slug(shortName)}`;
    if (path !== unit.path && (await this.prisma.orgUnit.findFirst({ where: { orgId: actor.orgId, path } })))
      throw AppError.conflict(ErrorCode.CONFLICT, `Something called “${shortName}” already exists there.`);

    await this.prisma.$transaction(async (tx) => {
      await tx.orgUnit.update({ where: { id: unit.id }, data: { name: input.name ?? unit.name, shortName, parentId: newParent?.id ?? unit.parentId, path } });
      if (path !== unit.path) {
        // Re-root every descendant path (materialised path stays consistent).
        await tx.$executeRaw`UPDATE org_units SET path = ${path} || substr(path, ${unit.path.length + 1}::int) WHERE org_id = ${actor.orgId}::uuid AND path LIKE ${`${unit.path}/%`}`;
      }
      await this.refreshSectionChatTitles(tx, unit.id);
      await this.audit.log(
        {
          actorId: actor.id,
          action: newParent ? 'org.move' : 'org.rename',
          entityType: 'org_unit',
          entityId: unit.id,
          summary: newParent ? `${unit.path} → ${path}` : `${unit.name} → ${input.name ?? unit.name}`,
          before: { name: unit.name, path: unit.path },
          after: { name: input.name ?? unit.name, path },
        },
        tx,
      );
    });
    // Moving changes who is "under" which announcement target.
    await this.org.invalidateAll();
    return this.unitDetail(actor.orgId, unit.id);
  }

  /** Soft delete: keeps history (attendance, chat) but hides the unit and closes its chat for posting. */
  async archive(actor: AuthUser, unitId: string) {
    const unit = await this.prisma.orgUnit.findFirst({ where: { id: unitId, orgId: actor.orgId, archivedAt: null } });
    if (!unit) throw AppError.notFound('Unit not found.');
    if (unit.type === 'UNIVERSITY') throw AppError.unprocessable(ErrorCode.VALIDATION, 'The university cannot be archived.');
    const ids = await this.org.descendantIds(unit.id);
    await this.prisma.$transaction(async (tx) => {
      await tx.orgUnit.updateMany({ where: { id: { in: ids } }, data: { archivedAt: new Date() } });
      await tx.conversation.updateMany({ where: { unitId: { in: ids }, type: 'SECTION' }, data: { readOnly: true } });
      await this.audit.log({ actorId: actor.id, action: 'org.archive', entityType: 'org_unit', entityId: unit.id, summary: `${unit.path} (${ids.length} units)` }, tx);
    });
    await this.org.invalidateAll();
  }

  private async refreshSectionChatTitles(tx: Tx, unitId: string) {
    const ids = await tx.$queryRaw<{ id: string }[]>`
      WITH RECURSIVE t AS (SELECT id FROM org_units WHERE id = ${unitId}::uuid UNION ALL SELECT u.id FROM org_units u JOIN t ON u.parent_id = t.id)
      SELECT id FROM t`;
    const sections = await tx.orgUnit.findMany({ where: { id: { in: ids.map((r) => r.id) }, type: 'SECTION' } });
    for (const s of sections) {
      const [, year, course] = await this.org.ancestors(s.id, tx);
      await tx.conversation.updateMany({
        where: { unitId: s.id, type: 'SECTION' },
        data: { title: `${course?.shortName} ${year?.shortName} · Section ${s.shortName}`, shortTitle: `${course?.shortName} ${year?.shortName} · Sec ${s.shortName}` },
      });
    }
  }

  // ── teaching assignments (teacher × section × subject) ──

  async assignTeacher(actor: AuthUser, sectionId: string, input: z.infer<typeof assignTeacherSchema>) {
    const section = await this.prisma.orgUnit.findFirst({ where: { id: sectionId, orgId: actor.orgId, type: 'SECTION', archivedAt: null } });
    if (!section) throw AppError.notFound('Section not found.');
    const teacher = await this.prisma.user.findFirst({ where: { id: input.teacherId, orgId: actor.orgId, role: { in: ['FACULTY', 'HEAD'] }, status: 'ACTIVE' } });
    if (!teacher) throw AppError.unprocessable(ErrorCode.VALIDATION, 'Choose an active faculty member.');
    const subject = await this.prisma.subject.findFirst({ where: { id: input.subjectId, orgId: actor.orgId } });
    if (!subject) throw AppError.unprocessable(ErrorCode.VALIDATION, 'Choose a subject.');
    const exists = await this.prisma.teachingAssignment.findUnique({ where: { teacherId_sectionId_subjectId: { teacherId: teacher.id, sectionId, subjectId: subject.id } } });
    if (exists) throw AppError.conflict(ErrorCode.CONFLICT, `${teacher.name} already teaches ${subject.shortName} here.`);
    // The admin decides each teacher's branches and can-teach subjects first (Admin › Users › teacher).
    // A branch covers its sub-courses (design 08, D6): B.Tech as a branch allows B.Tech ECE sections.
    const chain = await this.org.ancestors(sectionId);
    const course = chain[2];
    const courseIds = chain.filter((u) => u.type === 'COURSE').map((u) => u.id);
    const [inBranch, canTeach] = await Promise.all([
      courseIds.length ? this.prisma.teacherCourse.count({ where: { teacherId: teacher.id, courseId: { in: courseIds } } }) : 0,
      this.prisma.teacherSubject.count({ where: { teacherId: teacher.id, subjectId: subject.id } }),
    ]);
    if (!inBranch)
      throw AppError.unprocessable(ErrorCode.VALIDATION, `${course?.name ?? 'This course'} is not one of ${teacher.name}’s branches. Add it on their profile first.`);
    if (!canTeach)
      throw AppError.unprocessable(ErrorCode.VALIDATION, `${subject.shortName} is not in ${teacher.name}’s “can teach” subjects. Add it on their profile first.`);

    const convId = await this.prisma.$transaction(async (tx) => {
      await tx.teachingAssignment.create({ data: { teacherId: teacher.id, sectionId, subjectId: subject.id } });
      await tx.unitMember.upsert({
        where: { unitId_userId: { unitId: sectionId, userId: teacher.id } },
        create: { unitId: sectionId, userId: teacher.id, memberRole: 'TEACHER' },
        update: {},
      });
      const conv = await this.sectionChat.addMember(tx, sectionId, teacher.id, 'MOD');
      await this.audit.log({ actorId: actor.id, action: 'teaching.assign', entityType: 'org_unit', entityId: sectionId, summary: `${teacher.name} · ${subject.shortName} · ${section.path}` }, tx);
      return conv;
    });
    await this.org.invalidateUser(teacher.id);
    await this.sectionChat.syncSockets(teacher.id, { joinSection: sectionId, joinConv: convId });
  }

  async removeAssignment(actor: AuthUser, sectionId: string, assignmentId: string) {
    const a = await this.prisma.teachingAssignment.findFirst({
      where: { id: assignmentId, sectionId, section: { orgId: actor.orgId } },
      include: { teacher: true, subject: true, section: true },
    });
    if (!a) throw AppError.notFound('Assignment not found.');
    let leftSection = false;
    let leftConv: string | null = null;
    await this.prisma.$transaction(async (tx) => {
      await tx.teachingAssignment.delete({ where: { id: a.id } });
      const still = await tx.teachingAssignment.count({ where: { teacherId: a.teacherId, sectionId } });
      if (!still) {
        leftSection = true;
        await tx.unitMember.deleteMany({ where: { unitId: sectionId, userId: a.teacherId, memberRole: 'TEACHER' } });
        leftConv = await this.sectionChat.removeMember(tx, sectionId, a.teacherId);
      }
      await this.audit.log({ actorId: actor.id, action: 'teaching.remove', entityType: 'org_unit', entityId: sectionId, summary: `${a.teacher.name} · ${a.subject.shortName} · ${a.section.path}` }, tx);
    });
    await this.org.invalidateUser(a.teacherId);
    // Open sockets must leave the chat room too, or they keep receiving messages until they reconnect.
    if (leftSection) await this.sectionChat.syncSockets(a.teacherId, { leaveSection: sectionId, leaveConv: leftConv });
  }

  async setHead(actor: AuthUser, courseId: string, userId: string | null, tx?: Tx) {
    const run = async (db: Tx) => {
      const course = await db.orgUnit.findFirst({ where: { id: courseId, orgId: actor.orgId, type: 'COURSE' } });
      if (!course) throw AppError.notFound('Course not found.');
      if (userId) {
        await db.unitMember.upsert({
          where: { unitId_userId: { unitId: courseId, userId } },
          create: { unitId: courseId, userId, memberRole: 'HEAD' },
          update: { memberRole: 'HEAD' },
        });
      }
      return course;
    };
    return tx ? run(tx) : this.prisma.$transaction(run);
  }

  // ── subjects ──

  listSubjects(orgId: string) {
    return this.prisma.subject.findMany({ where: { orgId }, orderBy: { code: 'asc' } });
  }

  async createSubject(actor: AuthUser, input: z.infer<typeof subjectSchema>) {
    if (await this.prisma.subject.findFirst({ where: { orgId: actor.orgId, code: input.code } }))
      throw AppError.conflict(ErrorCode.CONFLICT, `Subject code ${input.code} already exists.`);
    const s = await this.prisma.subject.create({ data: { orgId: actor.orgId, ...input } });
    await this.audit.log({ actorId: actor.id, action: 'subject.create', entityType: 'subject', entityId: s.id, summary: `${s.code} · ${s.name}` });
    return s;
  }

  // ── timetable ──

  async addSlots(actor: AuthUser, sectionId: string, input: z.infer<typeof timetableSlotSchema>) {
    const section = await this.prisma.orgUnit.findFirst({ where: { id: sectionId, orgId: actor.orgId, type: 'SECTION' } });
    if (!section) throw AppError.notFound('Section not found.');
    if (!(await this.org.teaches(input.teacherId, sectionId, input.subjectId)))
      throw AppError.unprocessable(ErrorCode.VALIDATION, 'Assign this teacher and subject to the section first.');
    await this.prisma.timetableSlot.createMany({
      data: [...new Set(input.days)].map((d) => ({
        sectionId,
        subjectId: input.subjectId,
        teacherId: input.teacherId,
        dayOfWeek: d,
        startTime: input.startTime,
        endTime: input.endTime,
        mode: input.mode,
        roomName: input.roomName ?? null,
      })),
    });
    await this.audit.log({ actorId: actor.id, action: 'timetable.add', entityType: 'org_unit', entityId: sectionId, summary: `${section.path} · ${input.startTime} · days ${input.days.join(',')}` });
  }

  async removeSlot(actor: AuthUser, sectionId: string, slotId: string) {
    const slot = await this.prisma.timetableSlot.findFirst({ where: { id: slotId, sectionId, section: { orgId: actor.orgId } } });
    if (!slot) throw AppError.notFound('Slot not found.');
    await this.prisma.timetableSlot.delete({ where: { id: slot.id } });
  }

  /** Active teachers with their branches and can-teach subjects (the section card filters by them). */
  async faculty(orgId: string) {
    const rows = await this.prisma.user.findMany({
      where: { orgId, role: { in: ['FACULTY', 'HEAD'] }, status: 'ACTIVE' },
      select: { id: true, name: true, email: true, role: true, teachesCourses: { select: { courseId: true } }, canTeach: { select: { subjectId: true } } },
      orderBy: { name: 'asc' },
    });
    return rows.map(({ teachesCourses, canTeach, ...u }) => ({ ...u, courseIds: teachesCourses.map((c) => c.courseId), subjectIds: canTeach.map((s) => s.subjectId) }));
  }
}

const DAY = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Collapse per-day rows into "Mon–Fri 09:00" style entries (AdminOrg timetable card). */
function groupSlots(
  slots: { id: string; dayOfWeek: number; startTime: string; endTime: string; mode: string; roomName: string | null; subject: { shortName: string; name: string }; teacher: { name: string } }[],
) {
  const groups = new Map<string, { ids: string[]; days: number[]; startTime: string; endTime: string; mode: string; roomName: string | null; subject: string; teacher: string }>();
  for (const s of slots) {
    const key = `${s.startTime}|${s.endTime}|${s.subject.shortName}|${s.teacher.name}|${s.mode}|${s.roomName}`;
    const g = groups.get(key) ?? { ids: [], days: [], startTime: s.startTime, endTime: s.endTime, mode: s.mode, roomName: s.roomName, subject: s.subject.shortName, teacher: s.teacher.name };
    g.ids.push(s.id);
    g.days.push(s.dayOfWeek);
    groups.set(key, g);
  }
  return [...groups.values()].map((g) => ({ ...g, daysLabel: daysLabel(g.days) }));
}

export function daysLabel(days: number[]): string {
  const d = [...new Set(days)].sort((a, b) => a - b);
  const contiguous = d.length > 2 && d.every((x, i) => i === 0 || x === d[i - 1]! + 1);
  if (contiguous) return `${DAY[d[0]!]}–${DAY[d[d.length - 1]!]}`;
  return d.map((x) => DAY[x]).join(', ');
}
