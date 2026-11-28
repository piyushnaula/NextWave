import { Inject, Injectable } from '@nestjs/common';
import { courseChainLabel, type SectionInfo } from '@nextwave/shared';
import type { OrgUnit } from '@prisma/client';
import Redis from 'ioredis';
import { PrismaService, Tx } from '../../database/prisma.service';
import { REDIS } from '../../redis/redis.module';

const ANC_TTL_S = 300;

/**
 * Read-side helpers for the org tree, used everywhere for scope checks and labels.
 * The tree is tiny (hundreds of units) and rarely changes, so ancestor lists are cached
 * in Redis and invalidated on membership/tree changes.
 */
@Injectable()
export class OrgQueryService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** Unit chain from the unit up to the root: [section, year, course, university]. */
  async ancestors(unitId: string, db: PrismaService | Tx = this.prisma): Promise<OrgUnit[]> {
    const chain: OrgUnit[] = [];
    let id: string | null = unitId;
    for (let guard = 0; id && guard < 10; guard++) {
      const u: OrgUnit | null = await db.orgUnit.findUnique({ where: { id } });
      if (!u) break;
      chain.push(u);
      id = u.parentId;
    }
    return chain;
  }

  /** Every live unit of the org (hundreds of rows): labels and trees are built in memory from it. */
  async orgUnits(orgId: string) {
    return this.prisma.orgUnit.findMany({
      where: { orgId, archivedAt: null },
      select: { id: true, parentId: true, type: true, name: true, shortName: true },
    });
  }

  /** All descendant unit ids (including the unit itself). */
  async descendantIds(unitId: string): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      WITH RECURSIVE t AS (
        SELECT id FROM org_units WHERE id = ${unitId}::uuid
        UNION ALL
        SELECT u.id FROM org_units u JOIN t ON u.parent_id = t.id WHERE u.archived_at IS NULL
      ) SELECT id FROM t`;
    return rows.map((r) => r.id);
  }

  /** Section ids under a unit (a section returns itself). */
  async sectionsUnder(unitId: string): Promise<string[]> {
    const ids = await this.descendantIds(unitId);
    const rows = await this.prisma.orgUnit.findMany({ where: { id: { in: ids }, type: 'SECTION', archivedAt: null }, select: { id: true } });
    return rows.map((r) => r.id);
  }

  /** The user's units plus every ancestor (announcement visibility: fan-out on read). Cached. */
  async userUnitIdsWithAncestors(userId: string): Promise<string[]> {
    const key = `units:anc:${userId}`;
    const cached = await this.redis.get(key);
    if (cached) return JSON.parse(cached) as string[];
    const memberships = await this.prisma.unitMember.findMany({ where: { userId }, select: { unitId: true } });
    const set = new Set<string>();
    for (const m of memberships) for (const u of await this.ancestors(m.unitId)) set.add(u.id);
    // Everyone in the org sees university-wide notices even without a unit membership (e.g. admins).
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { orgId: true } });
    if (user) {
      const root = await this.prisma.orgUnit.findFirst({ where: { orgId: user.orgId, type: 'UNIVERSITY' }, select: { id: true } });
      if (root) set.add(root.id);
    }
    const ids = [...set];
    await this.redis.set(key, JSON.stringify(ids), 'EX', ANC_TTL_S);
    return ids;
  }

  async invalidateUser(userId: string) {
    await this.redis.del(`units:anc:${userId}`);
  }

  async invalidateAll() {
    const keys = await this.redis.keys('units:anc:*');
    if (keys.length) await this.redis.del(...keys);
  }

  /** "B.Tech · 2023 · B" style info for a section unit. */
  async sectionInfo(sectionId: string, db: PrismaService | Tx = this.prisma): Promise<SectionInfo | null> {
    const [sec, year, course] = await this.ancestors(sectionId, db);
    if (!sec || sec.type !== 'SECTION' || !year || !course) return null;
    return {
      id: sec.id,
      name: sec.name,
      letter: sec.shortName,
      year: year.shortName,
      course: course.shortName,
      courseId: course.id,
      yearId: year.id,
      label: `${course.shortName} · ${year.shortName} · ${sec.shortName}`,
    };
  }

  /** The (first) section a student belongs to. */
  async studentSection(userId: string, db: PrismaService | Tx = this.prisma): Promise<SectionInfo | null> {
    const m = await db.unitMember.findFirst({
      where: { userId, memberRole: 'STUDENT', unit: { type: 'SECTION', archivedAt: null } },
      select: { unitId: true },
    });
    return m ? this.sectionInfo(m.unitId, db) : null;
  }

  /** Human label for any unit: "GEHU", "B.Tech", "B.Tech · 2023", "Section B". */
  async unitLabel(unitId: string): Promise<string> {
    const chain = await this.ancestors(unitId);
    const [u] = chain;
    if (!u) return '';
    if (u.type === 'UNIVERSITY') return u.shortName;
    // Nested courses read as a chain ("B.Tech › ECE"); a top-level course is just its short name.
    if (u.type === 'COURSE') return chain[1]?.type === 'COURSE' ? courseChainLabel(u.id, chain) : u.shortName;
    if (u.type === 'YEAR') return `${chain[1]?.shortName ?? ''} · ${u.shortName}`;
    return `${chain[2]?.shortName ?? ''} · ${chain[1]?.shortName ?? ''} · ${u.shortName}`;
  }

  // ── scope checks used by attendance, announcements, meetings, reports ──

  async teaches(teacherId: string, sectionId: string, subjectId?: string): Promise<boolean> {
    const n = await this.prisma.teachingAssignment.count({ where: { teacherId, sectionId, ...(subjectId ? { subjectId } : {}) } });
    return n > 0;
  }

  async taughtSectionIds(teacherId: string): Promise<string[]> {
    const rows = await this.prisma.teachingAssignment.findMany({ where: { teacherId }, select: { sectionId: true }, distinct: ['sectionId'] });
    return rows.map((r) => r.sectionId);
  }

  async headedCourseIds(userId: string): Promise<string[]> {
    const rows = await this.prisma.unitMember.findMany({ where: { userId, memberRole: 'HEAD', unit: { type: 'COURSE' } }, select: { unitId: true } });
    return rows.map((r) => r.unitId);
  }

  /**
   * Courses a HOD may address as a whole (nested courses, design 08): the courses they head plus every
   * course above them. The HOD of B.Tech CSE gets B.Tech too, for announcements, course meetings and the
   * read-only course report. Never used for editing: that stays on manageableSectionIds (own branch).
   */
  async headedCoursesWithAncestors(userId: string): Promise<string[]> {
    const set = new Set<string>();
    for (const c of await this.headedCourseIds(userId)) for (const u of await this.ancestors(c)) if (u.type === 'COURSE') set.add(u.id);
    return [...set];
  }

  /** Sections a staff member may manage: taught sections + every section under headed courses. */
  async manageableSectionIds(userId: string, role: string): Promise<string[] | 'ALL'> {
    if (role === 'ADMIN') return 'ALL';
    const set = new Set(await this.taughtSectionIds(userId));
    if (role === 'HEAD') for (const c of await this.headedCourseIds(userId)) for (const s of await this.sectionsUnder(c)) set.add(s);
    return [...set];
  }

  /**
   * Sections under the courses this person HEADS. This is the only source of head authority
   * (editing other teachers' sessions, deciding appeals, reading every subject's register).
   * manageableSectionIds also contains sections the head merely teaches in; using it for head
   * checks gave a head who teaches one class in another course head powers over that section.
   */
  async headedSectionIds(userId: string): Promise<string[]> {
    const set = new Set<string>();
    for (const c of await this.headedCourseIds(userId)) for (const s of await this.sectionsUnder(c)) set.add(s);
    return [...set];
  }

  async isHeadOfSection(userId: string, role: string, sectionId: string): Promise<boolean> {
    return role === 'HEAD' && (await this.headedSectionIds(userId)).includes(sectionId);
  }

  async canManageSection(userId: string, role: string, sectionId: string): Promise<boolean> {
    const ids = await this.manageableSectionIds(userId, role);
    return ids === 'ALL' || ids.includes(sectionId);
  }

  async isStudentInSection(userId: string, sectionId: string): Promise<boolean> {
    const n = await this.prisma.unitMember.count({ where: { userId, unitId: sectionId, memberRole: 'STUDENT' } });
    return n > 0;
  }

  async sectionStudentIds(sectionId: string, db: PrismaService | Tx = this.prisma): Promise<string[]> {
    const rows = await db.unitMember.findMany({
      where: { unitId: sectionId, memberRole: 'STUDENT', user: { status: 'ACTIVE' } },
      select: { userId: true },
    });
    return rows.map((r) => r.userId);
  }
}
