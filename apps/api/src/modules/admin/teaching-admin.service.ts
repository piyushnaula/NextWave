import { Injectable } from '@nestjs/common';
import { courseChainLabel, ErrorCode, teachingAssignSchema, TeacherTeaching, teachingProfileSchema, TeachingSubject } from '@nextwave/shared';
import { z } from 'zod';
import { AuditService } from '../../audit/audit.service';
import type { AuthUser } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../database/prisma.service';
import { OrgQueryService } from '../org/org-query.service';
import { OrgAdminService } from './org-admin.service';

const subjectDto = (s: { id: string; code: string; shortName: string; name: string }): TeachingSubject => ({
  id: s.id,
  code: s.code,
  shortName: s.shortName,
  name: s.name,
});

/**
 * A teacher's teaching profile, managed only by the admin: branches (courses), the subjects they
 * can teach, and the classes they teach (section × subject). Assignments go through
 * OrgAdminService.assignTeacher, which enforces "section in a branch, subject in can-teach".
 */
@Injectable()
export class TeachingAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly org: OrgQueryService,
    private readonly orgAdmin: OrgAdminService,
    private readonly audit: AuditService,
  ) {}

  private async teacher(orgId: string, userId: string) {
    const t = await this.prisma.user.findFirst({ where: { id: userId, orgId }, select: { id: true, name: true, role: true, status: true } });
    if (!t) throw AppError.notFound('User not found.');
    if (t.role !== 'FACULTY' && t.role !== 'HEAD') throw AppError.unprocessable(ErrorCode.VALIDATION, 'Only faculty and heads have a teaching profile. Change the role first.');
    return t;
  }

  async get(orgId: string, userId: string): Promise<TeacherTeaching> {
    const t = await this.teacher(orgId, userId);
    const [courses, subjects, assignments, units, allSubjects] = await Promise.all([
      this.prisma.teacherCourse.findMany({ where: { teacherId: t.id }, include: { course: true } }),
      this.prisma.teacherSubject.findMany({ where: { teacherId: t.id }, include: { subject: true } }),
      this.prisma.teachingAssignment.findMany({ where: { teacherId: t.id }, include: { subject: true, section: { include: { parent: true } } } }),
      this.prisma.orgUnit.findMany({ where: { orgId, archivedAt: null, type: { in: ['COURSE', 'YEAR', 'SECTION'] } }, orderBy: [{ name: 'asc' }] }),
      this.prisma.subject.findMany({ where: { orgId }, orderBy: { shortName: 'asc' } }),
    ]);
    const byParent = (id: string, type: string) => units.filter((u) => u.parentId === id && u.type === type);
    const unitById = new Map(units.map((u) => [u.id, u]));
    // Every course above a section (nearest first): a branch on any of them covers it (design 08, D6).
    const coursesAbove = (sectionId: string) => {
      const out: string[] = [];
      for (let cur = unitById.get(sectionId); cur; cur = cur.parentId ? unitById.get(cur.parentId) : undefined) if (cur.type === 'COURSE') out.push(cur.id);
      return out;
    };
    const labels = new Map(await Promise.all([...new Set(assignments.map((a) => a.sectionId))].map(async (id) => [id, (await this.org.sectionInfo(id))?.label ?? ''] as const)));
    return {
      teacher: t,
      courses: courses.map((c) => ({ id: c.course.id, name: courseChainLabel(c.course.id, units) || c.course.name })).sort((a, b) => a.name.localeCompare(b.name)),
      subjects: subjects.map((s) => subjectDto(s.subject)).sort((a, b) => a.shortName.localeCompare(b.shortName)),
      assignments: assignments
        .map((a) => ({
          id: a.id,
          sectionId: a.sectionId,
          courseId: a.section.parent?.parentId ?? null,
          /** The nearest course and every course above it. */
          courseIds: coursesAbove(a.sectionId),
          section: labels.get(a.sectionId) ?? a.section.name,
          subject: subjectDto(a.subject),
        }))
        .sort((a, b) => a.section.localeCompare(b.section) || a.subject.shortName.localeCompare(b.subject.shortName)),
      options: {
        courses: units
          .filter((u) => u.type === 'COURSE')
          .map((c) => ({
            id: c.id,
            name: courseChainLabel(c.id, units),
            years: byParent(c.id, 'YEAR').map((y) => ({ id: y.id, name: y.name, sections: byParent(y.id, 'SECTION').map((s) => ({ id: s.id, name: s.shortName })) })),
          })),
        subjects: allSubjects.map(subjectDto),
      },
    };
  }

  /** Replaces the branches and can-teach list. Removing one still used by a class is refused (remove the class first). */
  async setProfile(actor: AuthUser, userId: string, input: z.infer<typeof teachingProfileSchema>) {
    const t = await this.teacher(actor.orgId, userId);
    const courseIds = [...new Set(input.courseIds)];
    const subjectIds = [...new Set(input.subjectIds)];
    const [courses, subjects] = await Promise.all([
      this.prisma.orgUnit.findMany({ where: { id: { in: courseIds }, orgId: actor.orgId, type: 'COURSE', archivedAt: null }, select: { id: true, name: true } }),
      this.prisma.subject.findMany({ where: { id: { in: subjectIds }, orgId: actor.orgId }, select: { id: true, shortName: true } }),
    ]);
    if (courses.length !== courseIds.length) throw AppError.unprocessable(ErrorCode.VALIDATION, 'One of the branches does not exist.');
    if (subjects.length !== subjectIds.length) throw AppError.unprocessable(ErrorCode.VALIDATION, 'One of the subjects does not exist.');

    const current = await this.get(actor.orgId, userId);
    // A class stays covered while any course above it is still a branch.
    const blocked = current.assignments.filter((a) => (a.courseIds.length > 0 && !a.courseIds.some((id) => courseIds.includes(id))) || !subjectIds.includes(a.subject.id));
    if (blocked.length)
      throw AppError.conflict(
        ErrorCode.CONFLICT,
        `${t.name} still teaches ${blocked.map((a) => `${a.section} · ${a.subject.shortName}`).slice(0, 4).join(', ')}${blocked.length > 4 ? ` and ${blocked.length - 4} more` : ''}. Remove those classes first.`,
      );

    const before = { courses: current.courses.map((c) => c.name), subjects: current.subjects.map((s) => s.shortName) };
    const after = { courses: courses.map((c) => c.name).sort(), subjects: subjects.map((s) => s.shortName).sort() };
    await this.prisma.$transaction(async (tx) => {
      await tx.teacherCourse.deleteMany({ where: { teacherId: t.id, courseId: { notIn: courseIds } } });
      await tx.teacherSubject.deleteMany({ where: { teacherId: t.id, subjectId: { notIn: subjectIds } } });
      await tx.teacherCourse.createMany({ data: courseIds.map((courseId) => ({ teacherId: t.id, courseId })), skipDuplicates: true });
      await tx.teacherSubject.createMany({ data: subjectIds.map((subjectId) => ({ teacherId: t.id, subjectId })), skipDuplicates: true });
      await this.audit.log(
        {
          actorId: actor.id,
          action: 'teaching.profile',
          entityType: 'user',
          entityId: t.id,
          summary: `${t.name}: branches ${after.courses.join(', ') || '—'} · can teach ${after.subjects.join(', ') || '—'}`,
          before,
          after,
        },
        tx,
      );
    });
    return this.get(actor.orgId, userId);
  }

  /** One subject in several sections; sections already taught with that subject are skipped. */
  async assign(actor: AuthUser, userId: string, input: z.infer<typeof teachingAssignSchema>) {
    const t = await this.teacher(actor.orgId, userId);
    const existing = await this.prisma.teachingAssignment.findMany({ where: { teacherId: t.id, subjectId: input.subjectId, sectionId: { in: input.sectionIds } }, select: { sectionId: true } });
    const skip = new Set(existing.map((e) => e.sectionId));
    for (const sectionId of [...new Set(input.sectionIds)]) if (!skip.has(sectionId)) await this.orgAdmin.assignTeacher(actor, sectionId, { teacherId: t.id, subjectId: input.subjectId });
    return this.get(actor.orgId, userId);
  }

  async remove(actor: AuthUser, userId: string, assignmentId: string) {
    const t = await this.teacher(actor.orgId, userId);
    const a = await this.prisma.teachingAssignment.findFirst({ where: { id: assignmentId, teacherId: t.id, section: { orgId: actor.orgId } }, select: { sectionId: true } });
    if (!a) throw AppError.notFound('Class not found.');
    await this.orgAdmin.removeAssignment(actor, a.sectionId, assignmentId);
    return this.get(actor.orgId, userId);
  }
}
