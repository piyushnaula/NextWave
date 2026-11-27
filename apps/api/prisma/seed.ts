/**
 * Development seed — a small, self-consistent GEHU.
 *
 *   GEHU (UNIVERSITY)
 *    └── B.Tech CSE (COURSE)        head: Prof. Rakesh Bisht
 *         ├── 2023 (YEAR) → Sections A, B, C   (60 students each)
 *         └── 2024 (YEAR) → Sections A, B      (40 students each)
 *
 * DEV-ONLY credentials: every seeded account uses the password in DEMO_PASSWORD below.
 * Never run this seed against a production database.
 *
 * Re-run safely with `npm run db:reset` (drops everything, migrates, seeds).
 */
import { hash } from '@node-rs/argon2';
import { PrismaClient, Role, UnitType } from '@prisma/client';
import { DEFAULT_POLICY } from '@nextwave/shared';
import { recipientsSql } from '../src/modules/announcements/recipients.sql';
import { addQualificationsFor } from '../src/modules/org/teaching-qualifications';
import { seedHistory } from './seed-history';

const prisma = new PrismaClient();
export const DEMO_PASSWORD = 'Nextwave@2026';

// Deterministic PRNG so every developer gets the same names and IDs.
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}
const rand = rng(20261022);
const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rand() * arr.length)]!;

const FIRST = [
  'Aman',
  'Neha',
  'Rahul',
  'Ritika',
  'Kriti',
  'Ankit',
  'Isha',
  'Kunal',
  'Pooja',
  'Arjun',
  'Sneha',
  'Rohit',
  'Divya',
  'Harsh',
  'Priya',
  'Varun',
  'Tanya',
  'Nikhil',
  'Shreya',
  'Mohit',
  'Ayesha',
  'Deepak',
  'Kavya',
  'Saurabh',
  'Anjali',
  'Yash',
  'Simran',
  'Gaurav',
  'Megha',
  'Abhishek',
  'Ishita',
  'Manish',
  'Nidhi',
  'Prateek',
  'Riya',
  'Sahil',
  'Tanvi',
  'Vikas',
  'Aditi',
  'Karan',
] as const;
const LAST = [
  'Rawat',
  'Bhatt',
  'Negi',
  'Rana',
  'Tiwari',
  'Pant',
  'Dobhal',
  'Joshi',
  'Bisht',
  'Saklani',
  'Semwal',
  'Thapliyal',
  'Chauhan',
  'Uniyal',
  'Kandari',
  'Gusain',
  'Butola',
  'Nautiyal',
  'Rautela',
  'Kothari',
] as const;

const SUBJECTS = [
  { code: 'TCS-501', name: 'Database Management (DBMS)', shortName: 'DBMS' },
  { code: 'TCS-502', name: 'Operating Systems', shortName: 'OS' },
  { code: 'TCS-503', name: 'Design & Analysis of Algorithms', shortName: 'DAA' },
  { code: 'TCS-504', name: 'Software Engineering', shortName: 'SE' },
  { code: 'TCS-505', name: 'Computer Networks', shortName: 'CN' },
  { code: 'PCS-505', name: 'Computer Networks Lab', shortName: 'CN Lab' },
  { code: 'TCS-301', name: 'Data Structures', shortName: 'DS' },
  { code: 'TCS-302', name: 'Discrete Mathematics', shortName: 'DM' },
] as const;

const FACULTY = [
  { email: 'meera.joshi@gehu.ac.in', name: 'Dr. Meera Joshi' },
  { email: 'arjun.rawat@gehu.ac.in', name: 'Prof. Arjun Rawat' },
  { email: 'sakshi.pant@gehu.ac.in', name: 'Ms. Sakshi Pant' },
  { email: 'vivek.bisht@gehu.ac.in', name: 'Dr. Vivek Bisht' },
  { email: 'kavita.negi@gehu.ac.in', name: 'Dr. Kavita Negi' },
  { email: 'manoj.semwal@gehu.ac.in', name: 'Mr. Manoj Semwal' },
] as const;

async function main() {
  if (await prisma.organization.findFirst()) {
    console.log(
      'Seed skipped: data already present (use `npm run db:reset` for a fresh database).',
    );
    return;
  }
  const passwordHash = await hash(DEMO_PASSWORD, {
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });

  const org = await prisma.organization.create({
    data: { name: 'Graphic Era Hill University', emailDomain: 'gehu.ac.in' },
  });
  const unit = (type: UnitType, name: string, shortName: string, path: string, parentId?: string) =>
    prisma.orgUnit.create({ data: { orgId: org.id, type, name, shortName, path, parentId } });

  // ── Org tree ──
  const root = await unit('UNIVERSITY', 'GEHU', 'GEHU', 'gehu');
  const btech = await unit('COURSE', 'B.Tech CSE', 'B.Tech', 'gehu/btech', root.id);
  const y2023 = await unit('YEAR', '2023', '2023', 'gehu/btech/2023', btech.id);
  const y2024 = await unit('YEAR', '2024', '2024', 'gehu/btech/2024', btech.id);
  const sections: Record<string, { id: string; year: string; letter: string; size: number }> = {};
  for (const [year, yUnit, letters, size] of [
    ['2023', y2023, ['A', 'B', 'C'], 60],
    ['2024', y2024, ['A', 'B'], 40],
  ] as const) {
    for (const letter of letters) {
      const s = await unit(
        'SECTION',
        `Section ${letter}`,
        letter,
        `gehu/btech/${year}/${letter.toLowerCase()}`,
        yUnit.id,
      );
      sections[`${year}${letter}`] = { id: s.id, year, letter, size };
    }
  }

  // ── Subjects ──
  const subj: Record<string, string> = {};
  for (const s of SUBJECTS)
    subj[s.shortName] = (await prisma.subject.create({ data: { orgId: org.id, ...s } })).id;

  // ── Staff ──
  const mkUser = (email: string, name: string, role: Role, extra: Record<string, unknown> = {}) =>
    prisma.user.create({
      data: {
        orgId: org.id,
        email,
        name,
        role,
        status: 'ACTIVE',
        passwordHash,
        onboardedAt: new Date(),
        ...extra,
      },
    });
  const admin = await mkUser('admin.office@gehu.ac.in', 'Admin Office', 'ADMIN', {
    department: 'Administration',
  });
  const head = await mkUser('rakesh.bisht@gehu.ac.in', 'Prof. Rakesh Bisht', 'HEAD', {
    department: 'CSE',
  });
  await prisma.unitMember.create({
    data: { unitId: btech.id, userId: head.id, memberRole: 'HEAD' },
  });
  const fac: Record<string, string> = {};
  for (const f of FACULTY)
    fac[f.email.split('.')[0]!] = (
      await mkUser(f.email, f.name, 'FACULTY', { department: 'CSE' })
    ).id;
  for (const u of [admin, head])
    await prisma.rosterEntry.create({
      data: { orgId: org.id, email: u.email, name: u.name, role: u.role, department: u.department },
    });
  for (const f of FACULTY)
    await prisma.rosterEntry.create({
      data: { orgId: org.id, email: f.email, name: f.name, role: 'FACULTY', department: 'CSE' },
    });

  // ── Teaching assignments (teacher × section × subject) ──
  const teach: [string, string, string][] = [
    ['meera', '2023A', 'DBMS'],
    ['meera', '2023B', 'DBMS'],
    ['arjun', '2023A', 'OS'],
    ['arjun', '2023B', 'OS'],
    ['arjun', '2023C', 'OS'],
    ['sakshi', '2023B', 'CN'],
    ['sakshi', '2023B', 'CN Lab'],
    ['sakshi', '2023C', 'CN'],
    ['vivek', '2023A', 'DAA'],
    ['vivek', '2023B', 'DAA'],
    ['vivek', '2023C', 'DAA'],
    ['kavita', '2023B', 'SE'],
    ['kavita', '2023A', 'SE'],
    ['kavita', '2023C', 'DBMS'],
    ['manoj', '2024A', 'DS'],
    ['manoj', '2024B', 'DS'],
    ['manoj', '2024A', 'DM'],
    ['manoj', '2024B', 'DM'],
  ];
  for (const [t, s, sub] of teach) {
    await prisma.teachingAssignment.create({
      data: { teacherId: fac[t]!, sectionId: sections[s]!.id, subjectId: subj[sub]! },
    });
    // Branch + can-teach subject (the admin-managed qualifications every assignment needs).
    await addQualificationsFor(prisma, fac[t]!, [
      { sectionId: sections[s]!.id, subjectId: subj[sub]! },
    ]);
    await prisma.unitMember.upsert({
      where: { unitId_userId: { unitId: sections[s]!.id, userId: fac[t]! } },
      create: { unitId: sections[s]!.id, userId: fac[t]!, memberRole: 'TEACHER' },
      update: {},
    });
  }

  // ── Students + roster ──
  const usedNames = new Set<string>();
  const studentsBySection: Record<string, string[]> = {};
  for (const [key, sec] of Object.entries(sections)) {
    studentsBySection[key] = [];
    const yy = sec.year.slice(2);
    const sectionDigit = { A: 0, B: 1, C: 2 }[sec.letter as 'A' | 'B' | 'C'];
    for (let i = 1; i <= sec.size; i++) {
      let first: string, last: string;
      // The design's protagonist, kept exactly as in the screens.
      if (key === '2023B' && i === 47) [first, last] = ['Piyush', 'Naula'];
      else {
        do {
          first = pick(FIRST);
          last = pick(LAST);
        } while (usedNames.has(`${first}${last}${key}`));
      }
      usedNames.add(`${first}${last}${key}`);
      // Pattern yy0111 + section digit + roll (e.g. 230111147); Piyush keeps the ID from the designs.
      const enrollmentId =
        first === 'Piyush' && last === 'Naula'
          ? '230111547'
          : `${yy}0111${sectionDigit}${String(i).padStart(2, '0')}`;
      const email = `${first.toLowerCase()}${last.toLowerCase()}.${enrollmentId}@gehu.ac.in`;
      const name = `${first} ${last}`;
      await prisma.rosterEntry.create({
        data: {
          orgId: org.id,
          email,
          name,
          enrollmentId,
          role: 'STUDENT',
          sectionId: sec.id,
          department: 'CSE',
        },
      });
      // A few roster students have not signed up yet (to demo sign-up → roster match).
      if (i > sec.size - 3) continue;
      const u = await mkUser(email, name, 'STUDENT', {
        enrollmentId,
        emailEnrollmentId: enrollmentId,
        department: 'CSE',
      });
      await prisma.unitMember.create({
        data: { unitId: sec.id, userId: u.id, memberRole: 'STUDENT' },
      });
      studentsBySection[key]!.push(u.id);
    }
  }

  // ── Access-state demo accounts ──
  // Not in roster → pending approval.
  await prisma.user.create({
    data: {
      orgId: org.id,
      email: 'kavyarawat.240121088@gehu.ac.in',
      name: 'Kavya Rawat',
      role: 'STUDENT',
      status: 'PENDING',
      passwordHash,
      emailEnrollmentId: '240121088',
      requestedAt: new Date(),
    },
  });
  // Enrollment ID in email differs from roster → flagged; attendance blocked until fixed.
  const mismatchSection = sections['2023B']!;
  await prisma.rosterEntry.create({
    data: {
      orgId: org.id,
      email: 'tusharkandari.230111599@gehu.ac.in',
      name: 'Tushar Kandari',
      enrollmentId: '230111959',
      role: 'STUDENT',
      sectionId: mismatchSection.id,
      department: 'CSE',
    },
  });
  const mismatch = await mkUser('tusharkandari.230111599@gehu.ac.in', 'Tushar Kandari', 'STUDENT', {
    enrollmentId: '230111959',
    emailEnrollmentId: '230111599',
    idMismatch: true,
    department: 'CSE',
  });
  await prisma.unitMember.create({
    data: { unitId: mismatchSection.id, userId: mismatch.id, memberRole: 'STUDENT' },
  });
  await prisma.adminFlag.create({
    data: {
      type: 'ID_MISMATCH',
      userId: mismatch.id,
      data: { fromEmail: '230111599', fromRoster: '230111959' },
    },
  });

  // ── Section chats (auto-created per section) + course broadcast channel ──
  for (const [key, sec] of Object.entries(sections)) {
    const conv = await prisma.conversation.create({
      data: {
        type: 'SECTION',
        unitId: sec.id,
        title: `B.Tech ${sec.year} · Section ${sec.letter}`,
        shortTitle: `B.Tech ${sec.year} · Sec ${sec.letter}`,
        about: `Made when Section ${sec.letter} was created. Members come from the roster.`,
      },
    });
    const teachers = await prisma.unitMember.findMany({
      where: { unitId: sec.id, memberRole: 'TEACHER' },
    });
    await prisma.conversationMember.createMany({
      data: [
        ...studentsBySection[key]!.map((userId) => ({ conversationId: conv.id, userId })),
        ...teachers.map((t) => ({
          conversationId: conv.id,
          userId: t.userId,
          role: 'MOD' as const,
        })),
      ],
    });
  }
  // Demo thread in 2023 B (the Chat design): two classmates, the DBMS teacher, and Piyush.
  {
    const conv = await prisma.conversation.findFirstOrThrow({
      where: { type: 'SECTION', unitId: sections['2023B']!.id },
    });
    const piyushId = (
      await prisma.user.findUniqueOrThrow({
        where: { email: 'piyushnaula.230111547@gehu.ac.in' },
        select: { id: true },
      })
    ).id;
    const classmates = studentsBySection['2023B']!.filter((id) => id !== piyushId).slice(0, 2);
    const base = Date.now() - 50 * 60_000;
    const lines: [string | null, string][] = [
      [classmates[0]!, 'Good morning! Is the CN lab moved to 12 today?'],
      [classmates[1]!, 'Yes, the new lab timetable is on the notice board.'],
      [fac.meera!, 'Unit 3 notes for tomorrow. Please read before class.'],
      [piyushId, 'Thank you ma’am. Will the quiz cover joins too?'],
      [fac.meera!, 'Yes — inner and outer joins only.'],
      [classmates[0]!, 'Is the lab moved to 12?'],
    ];
    for (const [i, [senderId, body]] of lines.entries()) {
      await prisma.message.create({
        data: {
          conversationId: conv.id,
          seq: BigInt(i + 1),
          senderId,
          body,
          createdAt: new Date(base + i * 4 * 60_000),
        },
      });
      // Sending implies having read everything before it.
      if (senderId)
        await prisma.conversationMember.update({
          where: { conversationId_userId: { conversationId: conv.id, userId: senderId } },
          data: { lastReadSeq: BigInt(i + 1), lastDeliveredSeq: BigInt(i + 1) },
        });
    }
    await prisma.conversation.update({
      where: { id: conv.id },
      data: {
        lastSeq: BigInt(lines.length),
        lastMessageAt: new Date(base + (lines.length - 1) * 4 * 60_000),
      },
    });
  }
  const broadcast = await prisma.conversation.create({
    data: {
      type: 'BROADCAST',
      unitId: btech.id,
      title: 'B.Tech CSE · All years',
      shortTitle: 'B.Tech CSE · All years',
      readOnly: true,
      about: 'Read only · announcements from the department.',
    },
  });
  const allStudents = Object.values(studentsBySection).flat();
  await prisma.conversationMember.createMany({
    data: [
      ...allStudents.map((userId) => ({ conversationId: broadcast.id, userId })),
      { conversationId: broadcast.id, userId: head.id, role: 'OWNER' as const },
      ...Object.values(fac).map((userId) => ({
        conversationId: broadcast.id,
        userId,
        role: 'MOD' as const,
      })),
    ],
  });

  // ── Timetable (2023 B, from the StudentHome design) ──
  const b = sections['2023B']!.id;
  const slots = [
    {
      day: 3,
      start: '09:00',
      end: '10:00',
      sub: 'DBMS',
      t: 'meera',
      mode: 'IN_PERSON',
      room: 'Room 204',
    },
    { day: 3, start: '10:00', end: '11:00', sub: 'OS', t: 'arjun', mode: 'ONLINE', room: null },
    {
      day: 3,
      start: '11:30',
      end: '13:30',
      sub: 'CN Lab',
      t: 'sakshi',
      mode: 'LAB',
      room: 'Lab 3',
    },
    {
      day: 3,
      start: '14:00',
      end: '15:00',
      sub: 'DAA',
      t: 'vivek',
      mode: 'IN_PERSON',
      room: 'Room 311',
    },
  ] as const;
  for (let day = 1; day <= 5; day++) {
    for (const s of slots) {
      await prisma.timetableSlot.create({
        data: {
          sectionId: b,
          subjectId: subj[s.sub]!,
          teacherId: fac[s.t]!,
          dayOfWeek: day,
          startTime: s.start,
          endTime: s.end,
          mode: s.mode,
          roomName: s.room,
        },
      });
    }
  }

  // ── Meetings (StudentMeetings / Meetings designs) ──
  {
    const piyushId = (
      await prisma.user.findUniqueOrThrow({
        where: { email: 'piyushnaula.230111547@gehu.ac.in' },
        select: { id: true },
      })
    ).id;
    const b23 = sections['2023B']!.id;
    const now = Date.now();
    const H = 3600_000;
    const day = (d: number, h: number, m = 0) => {
      // IST wall clock d days from today
      const ist = new Date(now + 5.5 * H);
      ist.setUTCDate(ist.getUTCDate() + d);
      ist.setUTCHours(h, m, 0, 0);
      return new Date(ist.getTime() - 5.5 * H);
    };
    const mk = async (o: {
      host: string;
      title: string;
      access: 'SECTION' | 'INVITE';
      subject?: string;
      startsAt: Date;
      status: 'SCHEDULED' | 'LIVE' | 'ENDED';
      mode?: 'HOST_ONLY' | 'DRAW_ALL_EDIT_OWN' | 'ALL_FULL';
      invite?: string[];
    }) => {
      const m = await prisma.meeting.create({
        data: {
          hostId: o.host,
          unitId: o.access === 'SECTION' ? b23 : null,
          subjectId: o.subject ? subj[o.subject]! : null,
          title: o.title,
          access: o.access,
          canvasMode: o.mode ?? 'DRAW_ALL_EDIT_OWN',
          status: o.status,
          mediaRoomName: `nw-seed-${Math.random().toString(16).slice(2, 14)}`,
          startsAt: o.startsAt,
          durationMin: 55,
          startedAt: o.status === 'SCHEDULED' ? null : o.startsAt,
          endedAt: o.status === 'ENDED' ? new Date(o.startsAt.getTime() + 55 * 60_000) : null,
          invites: o.invite
            ? { createMany: { data: o.invite.map((userId) => ({ userId })) } }
            : undefined,
        },
      });
      await prisma.conversation.create({
        data: {
          type: 'MEETING',
          meetingId: m.id,
          title: o.title,
          shortTitle: o.title,
          createdById: o.host,
          members: { create: { userId: o.host, role: 'MOD' } },
        },
      });
      return m;
    };
    await mk({
      host: fac.arjun!,
      title: 'Operating Systems · Deadlocks',
      access: 'SECTION',
      subject: 'OS',
      startsAt: new Date(now - 10 * 60_000),
      status: 'LIVE',
    });
    const doubt = await mk({
      host: fac.meera!,
      title: 'DBMS doubt session',
      access: 'SECTION',
      subject: 'DBMS',
      startsAt: day(1, 10),
      status: 'SCHEDULED',
    });
    await prisma.meetingReminder.create({ data: { meetingId: doubt.id, userId: piyushId } });
    await mk({
      host: fac.sakshi!,
      title: 'CN lab viva prep',
      access: 'SECTION',
      subject: 'CN',
      startsAt: day(2, 14),
      status: 'SCHEDULED',
    });
    const team = studentsBySection['2023B']!.filter((id) => id !== piyushId).slice(0, 4);
    await mk({
      host: fac.meera!,
      title: 'PBL review · NextWave team',
      access: 'INVITE',
      startsAt: day(4, 9),
      status: 'SCHEDULED',
      mode: 'ALL_FULL',
      invite: [piyushId, ...team],
    });
    // Past classes with Piyush's time in the call (52 of 55, and 31 of 55).
    const past = [
      { title: 'OS · Paging', host: fac.arjun!, subject: 'OS', at: day(-3, 10), spans: [[0, 52]] },
      {
        title: 'DBMS · Joins practice',
        host: fac.meera!,
        subject: 'DBMS',
        at: day(-6, 9),
        spans: [
          [2, 20],
          [30, 43],
        ],
      },
    ];
    for (const p of past) {
      const m = await mk({
        host: p.host,
        title: p.title,
        access: 'SECTION',
        subject: p.subject,
        startsAt: p.at,
        status: 'ENDED',
      });
      for (const [a, b] of p.spans as [number, number][]) {
        await prisma.meetingPresenceEvent.createMany({
          data: [
            {
              meetingId: m.id,
              userId: piyushId,
              event: 'JOIN',
              at: new Date(p.at.getTime() + a * 60_000),
            },
            {
              meetingId: m.id,
              userId: piyushId,
              event: 'LEAVE',
              at: new Date(p.at.getTime() + b * 60_000),
            },
          ],
        });
      }
    }
  }

  // ── Announcements (the five notices from the Announcements design) ──
  // Recipients use the same rule as the API; reads/acks are spread deterministically so the
  // poster's stats page has realistic numbers. Piyush has seen the placement talk (design: "✓ seen").
  const H = 3600_000;
  const now = Date.now();
  const notices = [
    {
      author: head.id,
      sender: 'HOD Office',
      targets: [y2023.id],
      priority: 'IMPORTANT',
      ack: true,
      ago: 2 * H,
      expires: 24 * 24 * H,
      due: null,
      readPct: 72,
      ackPct: 61,
      title: 'Mid-semester exams start 3 November',
      body: 'The date sheet for all B.Tech 2023 sections is attached. Bring your ID card to every paper. Students below 75% attendance must meet their class coordinator before 30 October.',
    },
    {
      author: fac.meera!,
      sender: 'Dr. Meera Joshi',
      targets: [sections['2023B']!.id],
      priority: 'NORMAL',
      ack: false,
      ago: 5 * H,
      expires: 3 * 24 * H,
      due: 2 * 24 * H,
      readPct: 64,
      ackPct: 0,
      title: 'DBMS assignment 3 uploaded — due Friday',
      body: 'Questions on normalization (1NF to BCNF). Submit as one PDF in the Section B chat.',
    },
    {
      author: admin.id,
      sender: 'Admin Office',
      targets: [root.id],
      priority: 'NORMAL',
      ack: false,
      ago: 26 * H,
      expires: null,
      due: null,
      readPct: 58,
      ackPct: 0,
      title: 'Library open till 10 PM during exams',
      body: 'From 27 October to 20 November the central library stays open till 10 PM, Monday to Saturday.',
    },
    {
      author: admin.id,
      sender: 'Training & Placement',
      targets: [btech.id],
      priority: 'IMPORTANT',
      ack: false,
      ago: 50 * H,
      expires: 6 * 24 * H,
      due: null,
      readPct: 81,
      ackPct: 0,
      title: 'Pre-placement talk on 28 October, 11 AM',
      body: 'All 3rd and 4th year B.Tech students. Venue: Main Auditorium.',
    },
    {
      author: fac.arjun!,
      sender: 'Prof. Arjun Rawat',
      targets: [sections['2023B']!.id],
      priority: 'NORMAL',
      ack: false,
      ago: 10 * 24 * H,
      expires: -7 * 24 * H,
      due: null,
      readPct: 90,
      ackPct: 0,
      title: 'OS class moved online on 14 October',
      body: 'The OS class on 14 October will be online. The link is in the Meetings tab.',
    },
  ] as const;
  const piyush = await prisma.user.findUniqueOrThrow({
    where: { email: 'piyushnaula.230111547@gehu.ac.in' },
    select: { id: true },
  });
  for (const n of notices) {
    const createdAt = new Date(now - n.ago);
    const a = await prisma.announcement.create({
      data: {
        authorId: n.author,
        senderLabel: n.sender,
        title: n.title,
        body: n.body,
        priority: n.priority,
        requiresAck: n.ack,
        createdAt,
        expiresAt: n.expires === null ? null : new Date(now + n.expires),
        dueAt: n.due === null ? null : new Date(now + n.due),
        targets: { createMany: { data: n.targets.map((unitId) => ({ unitId })) } },
      },
    });
    const count = await prisma.$executeRaw`
      INSERT INTO announcement_recipients (announcement_id, user_id, section_id)
      SELECT ${a.id}::uuid, r.user_id, r.section_id FROM (${recipientsSql([...n.targets], org.id, n.author)}) r`;
    await prisma.announcement.update({ where: { id: a.id }, data: { recipientCount: count } });
    // Deterministic subset by hash; read times spread over the first two hours after posting.
    await prisma.$executeRaw`
      INSERT INTO announcement_reads (announcement_id, user_id, read_at)
      SELECT announcement_id, user_id, ${createdAt}::timestamptz + make_interval(mins => abs(hashtext(user_id::text)) % 120)
      FROM announcement_recipients WHERE announcement_id = ${a.id}::uuid AND user_id <> ${piyush.id}::uuid
        AND abs(hashtext(user_id::text || ${a.id})) % 100 < ${n.readPct}`;
    if (n.ack)
      await prisma.$executeRaw`
        INSERT INTO announcement_acks (announcement_id, user_id, ack_at)
        SELECT announcement_id, user_id, read_at + interval '3 minutes' FROM announcement_reads
        WHERE announcement_id = ${a.id}::uuid AND abs(hashtext(user_id::text || 'ack')) % 100 < ${Math.round((n.ackPct / n.readPct) * 100)}`;
    if (n.title.startsWith('Pre-placement') || n.title.startsWith('OS class'))
      await prisma.announcementRead.create({
        data: {
          announcementId: a.id,
          userId: piyush.id,
          readAt: new Date(createdAt.getTime() + H),
        },
      });
    // Inbox rows for the newest three, as the notify fan-out would have written them.
    if (n.ago <= 26 * H) {
      await prisma.$executeRaw`
        INSERT INTO notifications (id, user_id, category, title, body, link, data, read_at, created_at)
        SELECT gen_random_uuid(), r.user_id, 'ANNOUNCEMENT',
               ${n.priority === 'IMPORTANT' ? `Important notice from ${n.sender}` : `New notice from ${n.sender}`}, ${n.title}, ${`/announcements/${a.id}`},
               ${JSON.stringify({ kind: 'announcement', ...(n.ack ? { badge: { label: 'acknowledge', tone: 'ink' } } : {}) })}::jsonb,
               rd.read_at, ${createdAt}::timestamptz
        FROM announcement_recipients r
        LEFT JOIN announcement_reads rd ON rd.announcement_id = r.announcement_id AND rd.user_id = r.user_id
        WHERE r.announcement_id = ${a.id}::uuid`;
    }
  }

  // ── Policy v1 + feature flags ──
  await prisma.policyVersion.create({
    data: { orgId: org.id, version: 1, data: DEFAULT_POLICY, createdBy: admin.id },
  });
  for (const key of ['chat', 'canvas', 'meeting_attendance', 'push']) {
    await prisma.featureFlag.create({ data: { key, enabled: true, updatedBy: admin.id } });
  }
  await prisma.userSettings.createMany({ data: [admin, head].map((u) => ({ userId: u.id })) });

  // ── Attendance history (8 weeks; reports, dashboards, appeals) ──
  await seedHistory(prisma);

  const counts = await Promise.all([
    prisma.user.count(),
    prisma.rosterEntry.count(),
    prisma.orgUnit.count(),
    prisma.conversation.count(),
    prisma.announcement.count(),
    prisma.meeting.count(),
  ]);
  console.log(
    `Seeded: ${counts[0]} users, ${counts[1]} roster entries, ${counts[2]} units, ${counts[3]} conversations, ${counts[4]} announcements, ${counts[5]} meetings.`,
  );
  console.log(`Demo password for every seeded account is in prisma/seed.ts (DEMO_PASSWORD).`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
