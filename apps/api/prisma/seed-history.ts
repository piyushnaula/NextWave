/**
 * Development seed, part 2 — eight weeks of attendance history so reports and dashboards have
 * self-consistent numbers (06-ui-decisions #32). Reads the org created by `seed.ts`, so it runs
 * at the end of the normal seed and also on its own against an existing dev database:
 *
 *   npm run db:seed:history      (add-only; skipped when history is already there)
 *
 * Deterministic: the same students get the same attendance on every machine.
 * DEV-ONLY. Never run against production.
 */
import { Prisma, PrismaClient, RecordStatus } from '@prisma/client';

const WEEKS = 8;
const MARK = 'seed-history';
const DAY_MS = 86_400_000;
const IST_MS = 330 * 60_000;

function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

/** Instant of an IST wall-clock time on the IST date `daysAgo` days before today. */
function istAt(daysAgo: number, hh: number, mm: number) {
  const now = new Date(Date.now() + IST_MS);
  const day =
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - daysAgo * DAY_MS;
  return new Date(day + (hh * 60 + mm) * 60_000 - IST_MS);
}
const isoDow = (d: Date) => ((new Date(d.getTime() + IST_MS).getUTCDay() + 6) % 7) + 1;

export async function seedHistory(prisma: PrismaClient): Promise<number> {
  const done = await prisma.$queryRaw<
    { n: bigint }[]
  >`SELECT COUNT(*)::bigint AS n FROM attendance_sessions WHERE policy->>'seed' = ${MARK}`;
  if (Number(done[0]!.n) > 0) {
    console.log('History seed skipped: already present.');
    return 0;
  }
  const org = await prisma.organization.findFirst();
  if (!org) throw new Error('Run the main seed first.');
  const rand = rng(424242);
  const assignments = await prisma.teachingAssignment.findMany({
    include: { subject: true, teacher: { select: { email: true } } },
    orderBy: [{ sectionId: 'asc' }, { subjectId: 'asc' }],
  });
  const members = await prisma.unitMember.findMany({
    where: { memberRole: 'STUDENT', user: { status: 'ACTIVE' } },
    select: { unitId: true, user: { select: { id: true, email: true, enrollmentId: true } } },
  });
  const studentsBy = new Map<
    string,
    { id: string; email: string; enrollmentId: string | null }[]
  >();
  for (const m of members) studentsBy.set(m.unitId, [...(studentsBy.get(m.unitId) ?? []), m.user]);
  const piyush = members.find((m) => m.user.email.startsWith('piyushnaula.'))?.user;

  // Each student has a steady habit; the design's protagonist is fine overall but low in CN.
  const habit = new Map<string, number>();
  // Most students attend well (88–98 %); about one in twelve struggles (55–75 %). With ~16 classes
  // per subject, a wider spread would put half the course "below" in at least one subject.
  for (const m of members)
    habit.set(m.user.id, rand() < 0.08 ? 0.55 + rand() * 0.2 : 0.88 + rand() * 0.1);
  const chance = (studentId: string) => (studentId === piyush?.id ? 0.95 : habit.get(studentId)!);
  // The design's story, made deterministic: Piyush is fine overall but misses CN 2 classes in 7
  // (≈ 71 %), including the most recent one he appeals.
  let piyushCn = 0;
  const piyushMissesCn = (back: number) => {
    const i = piyushCn++;
    return i % 7 === 1 || i % 7 === 4 || (back <= 7 && back > 2 && i % 7 !== 0);
  };

  const sessions: Prisma.AttendanceSessionCreateManyInput[] = [];
  const records: Prisma.AttendanceRecordCreateManyInput[] = [];
  const audits: Prisma.AuditLogCreateManyInput[] = [];

  for (const [ai, a] of assignments.entries()) {
    const roster = studentsBy.get(a.sectionId) ?? [];
    if (!roster.length) continue;
    // Two (labs: one) classes a week on fixed weekdays, newest last.
    const days = a.subject.shortName.includes('Lab')
      ? [1 + (ai % 5)]
      : [1 + (ai % 5), 1 + ((ai + 2) % 5)];
    const online = a.subject.shortName === 'OS';
    let classNo = 0;
    for (let back = WEEKS * 7; back >= 1; back--) {
      const opensAt = istAt(back, 9 + (ai % 6), 2);
      if (!days.includes(isoDow(opensAt))) continue;
      const id = crypto.randomUUID();
      const recent = back <= 2; // still waiting for the teacher
      // In-person classes are roll calls; every sixth one was imported from a CSV sheet instead.
      const mode = online ? 'MEETING' : classNo++ % 6 === 5 ? 'CSV_IMPORT' : 'ROLL_CALL';
      const fileName =
        mode === 'CSV_IMPORT'
          ? `${a.subject.shortName.toLowerCase().replace(/\W+/g, '-')}-${opensAt.toISOString().slice(0, 10)}.csv`
          : undefined;
      sessions.push({
        id,
        sectionId: a.sectionId,
        subjectId: a.subjectId,
        teacherId: a.teacherId,
        mode,
        opensAt,
        closesAt: online ? new Date(opensAt.getTime() + 55 * 60_000) : opensAt,
        closedAt: online
          ? new Date(opensAt.getTime() + 55 * 60_000)
          : new Date(opensAt.getTime() + (5 + Math.floor(rand() * 10)) * 60_000),
        status: recent ? 'REVIEW' : 'FINAL',
        finalizedAt: recent ? null : new Date(opensAt.getTime() + 3_600_000),
        finalizedBy: recent ? null : a.teacherId,
        policy: {
          seed: MARK,
          ...(online ? { classMinutes: 55 } : {}),
          ...(fileName ? { fileName } : {}),
        },
        rosterCount: roster.length,
      });
      for (const st of roster) {
        const forcedAbsent =
          st.id === piyush?.id && a.subject.shortName === 'CN' && piyushMissesCn(back);
        const r = forcedAbsent ? 1 : rand();
        const p = chance(st.id);
        let status: RecordStatus = 'PRESENT';
        // Roll call / CSV marks are the teacher's own; only meetings decide by themselves.
        let reasonCodes: string[] = online ? [] : [mode];
        let decidedBy: 'SYSTEM' | 'TEACHER' = online ? 'SYSTEM' : 'TEACHER';
        let note: string | null = null;
        if (r >= p) {
          const k = forcedAbsent ? 1 : rand();
          if (k < 0.06)
            [status, decidedBy, note] = ['EXCUSED', 'TEACHER', 'Medical / approved leave'];
          else if (online && k < 0.24) {
            [status, reasonCodes] = ['REVIEW', ['NO_CHECK_RESPONSE']];
            // Older reviews were mostly settled by the teacher before finalizing.
            if (!recent && rand() < 0.6)
              [status, decidedBy, note] = ['PRESENT', 'TEACHER', 'Saw student in class'];
          } else if (online) [status, reasonCodes] = ['ABSENT', ['NO_SHOW']];
          else status = 'ABSENT';
        }
        records.push({
          sessionId: id,
          studentId: st.id,
          status,
          decidedBy,
          reasonCodes,
          note,
          updatedBy: decidedBy === 'TEACHER' ? a.teacherId : null,
          ...(online
            ? {
                totalMinutes:
                  status === 'PRESENT'
                    ? 45 + Math.round(rand() * 10)
                    : status === 'REVIEW'
                      ? 40 + Math.round(rand() * 10)
                      : 0,
                presenceCheck:
                  status === 'PRESENT' ? 'ANSWERED' : status === 'REVIEW' ? 'MISSED' : 'NOT_ASKED',
                joinAt:
                  status === 'ABSENT' || status === 'EXCUSED'
                    ? null
                    : new Date(opensAt.getTime() + Math.round(rand() * 4) * 60_000),
              }
            : {}),
        });
        if (online && decidedBy === 'TEACHER' && status !== 'EXCUSED')
          audits.push({
            actorId: a.teacherId,
            action: 'attendance.record.update',
            entityType: 'attendance_session',
            entityId: id,
            summary: `${st.enrollmentId ?? ''} review → present`,
            note,
            at: new Date(opensAt.getTime() + 1_800_000),
          });
      }
    }
  }

  await prisma.attendanceSession.createMany({ data: sessions });
  for (let i = 0; i < records.length; i += 5000)
    await prisma.attendanceRecord.createMany({ data: records.slice(i, i + 5000) });
  if (audits.length) await prisma.auditLog.createMany({ data: audits });

  // Appeals from the designs: Piyush (CN, open), a DBMS late-arrival appeal (open), one rejected.
  const appealOn = async (
    subject: string,
    reasonCode: string,
    text: string,
    status: 'OPEN' | 'REJECTED' = 'OPEN',
    who?: string,
  ) => {
    const rec = await prisma.attendanceRecord.findFirst({
      where: {
        ...(who ? { studentId: who } : {}),
        status: { in: ['ABSENT', 'REVIEW'] },
        session: {
          subject: { shortName: subject },
          policy: { path: ['seed'], equals: MARK },
          opensAt: { gte: new Date(Date.now() - 10 * DAY_MS) },
        },
      },
      include: { session: true },
      orderBy: { session: { opensAt: 'desc' } },
    });
    if (!rec) return;
    await prisma.attendanceAppeal.create({
      data: {
        sessionId: rec.sessionId,
        studentId: rec.studentId,
        reasonCode,
        reason: text,
        status,
        ...(status === 'REJECTED'
          ? {
              teacherReply:
                'Official duty needs a letter from the placement cell. Bring it to the department office.',
              decidedBy: rec.session.teacherId,
              decidedAt: new Date(),
            }
          : {}),
        createdAt: new Date(rec.session.opensAt.getTime() + 2 * 3_600_000),
      },
    });
  };
  if (piyush)
    await appealOn(
      'CN',
      'MARKED_WRONG',
      'I was in the 2nd row for the whole class. I think my name was missed in the roll call.',
      'OPEN',
      piyush.id,
    );
  await appealOn(
    'DBMS',
    'LATE',
    'I came 10 minutes late after the lab and stayed for the rest of the class.',
  );
  await appealOn('DAA', 'OTHER', 'I was at the placement cell for an aptitude test.', 'REJECTED');

  console.log(
    `History: ${sessions.length} sessions, ${records.length} records over ${WEEKS} weeks.`,
  );
  return sessions.length;
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('prisma/seed-history.ts')) {
  const prisma = new PrismaClient();
  seedHistory(prisma)
    .catch((e) => {
      console.error(e);
      process.exit(1);
    })
    .finally(() => prisma.$disconnect());
}
