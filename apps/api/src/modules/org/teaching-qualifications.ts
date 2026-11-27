import type { Prisma, PrismaClient } from '@prisma/client';

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Makes a teacher qualified for the given (section, subject) pairs: adds each section's course to
 * their branches and each subject to their can-teach list. Used where assignments are created
 * from data the admin already approved (roster import, sign-up from the roster, the seed), so
 * the "branch + can-teach" rule never rejects them. Idempotent.
 */
export async function addQualificationsFor(db: Db, teacherId: string, assignments: { sectionId: string; subjectId: string }[]) {
  if (!assignments.length) return;
  const sections = await db.orgUnit.findMany({
    where: { id: { in: [...new Set(assignments.map((a) => a.sectionId))] } },
    select: { parent: { select: { parentId: true } } },
  });
  const courseIds = [...new Set(sections.map((s) => s.parent?.parentId).filter((id): id is string => !!id))];
  const subjectIds = [...new Set(assignments.map((a) => a.subjectId))];
  await db.teacherCourse.createMany({ data: courseIds.map((courseId) => ({ teacherId, courseId })), skipDuplicates: true });
  await db.teacherSubject.createMany({ data: subjectIds.map((subjectId) => ({ teacherId, subjectId })), skipDuplicates: true });
}
