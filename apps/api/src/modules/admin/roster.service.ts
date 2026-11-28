import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { courseChainLabel, ErrorCode, Ev, normalizeEmail, parseUniversityEmail, roleCategory, RosterPreviewRow, RosterRowStatus, RosterTotals, ROSTER_COLUMNS } from '@nextwave/shared';
import { Prisma, Role } from '@prisma/client';
import { Queue } from 'bullmq';
import Papa from 'papaparse';
import { AuditService } from '../../audit/audit.service';
import type { AuthUser } from '../../common/decorators/auth.decorators';
import { toCsv } from '../../common/csv';
import { AppError } from '../../common/errors/app-error';
import { PrismaService, Tx } from '../../database/prisma.service';
import { PolicyService } from '../../policy/policy.service';
import { Q } from '../../queue/queues';
import { RealtimeService } from '../../realtime/realtime.service';
import { TokenService } from '../auth/token.service';
import { OrgQueryService } from '../org/org-query.service';
import { SectionChatService } from '../org/section-chat.service';
import { slug } from './org-admin.service';
import { addQualificationsFor } from '../org/teaching-qualifications';

const MAX_ROWS = 5000;
const CHUNK = 100;

/** A validated row as stored on the import record (resolved ids, ready to apply). */
export interface StoredRow extends RosterPreviewRow {
  enrollmentId: string | null;
  sectionId: string | null;
  courseId: string | null;
  assignments: { sectionId: string; subjectId: string }[];
}

interface UndoData {
  roster: { email: string; before: Prisma.JsonValue | null }[];
  moves: { userId: string; from: string | null; to: string }[];
  assignments: string[];
  heads: { userId: string; courseId: string }[];
  roles: { userId: string; before: Role }[];
  activated: string[];
}

/**
 * Roster CSV import (FR-7), two phases:
 *  1. validate → every row checked, nothing written except the import record (dry run preview);
 *  2. commit  → background job applies valid + mismatch rows, reports progress, keeps undo data.
 * Role always comes from the roster; the email only gives the enrollment ID to cross-check.
 * Students and staff are separate kinds of account (design 09): a row never turns one into the
 * other, and staff rows only record placement (classes, head-of) — the account itself is created
 * by an admin under Users › Add staff.
 */
@Injectable()
export class RosterService {
  private readonly logger = new Logger(RosterService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: PolicyService,
    private readonly audit: AuditService,
    private readonly org: OrgQueryService,
    private readonly sectionChat: SectionChatService,
    private readonly realtime: RealtimeService,
    private readonly tokens: TokenService,
    @InjectQueue(Q.roster) private readonly queue: Queue,
  ) {}

  template(): string {
    return [
      ROSTER_COLUMNS.join(','),
      'piyushnaula.230111547@gehu.ac.in,Piyush Naula,230111547,student,B.Tech,2023,B,',
      'meera.joshi@gehu.ac.in,Dr. Meera Joshi,,faculty,B.Tech,2023,"A, B",DBMS',
      'rakesh.bisht@gehu.ac.in,Prof. Rakesh Bisht,,head,B.Tech,,,',
    ].join('\n');
  }

  // ───────────── phase 1: validate ─────────────

  async validate(actor: AuthUser, fileName: string, content: string) {
    const parsed = Papa.parse<Record<string, string>>(content.replace(/^﻿/, ''), {
      header: true,
      skipEmptyLines: 'greedy',
      transformHeader: (h) => h.trim().toLowerCase(),
    });
    const headers = parsed.meta.fields ?? [];
    const missing = ['email', 'name', 'role', 'course'].filter((c) => !headers.includes(c));
    if (missing.length) throw AppError.badRequest(ErrorCode.VALIDATION, `The CSV must have these columns: ${ROSTER_COLUMNS.join(', ')}. Missing: ${missing.join(', ')}.`);
    if (parsed.data.length === 0) throw AppError.badRequest(ErrorCode.VALIDATION, 'The file has no rows.');
    if (parsed.data.length > MAX_ROWS) throw AppError.badRequest(ErrorCode.VALIDATION, `Up to ${MAX_ROWS} rows per file. Split the file and import in parts.`);

    const policy = await this.policies.get(actor.orgId);
    const lookup = await this.buildLookup(actor.orgId);
    const seen = new Map<string, number>();
    const seenIds = new Map<string, number>();
    const rows: StoredRow[] = parsed.data.map((raw, i) => this.checkRow(raw, i + 2, seen, seenIds, lookup, policy));

    const totals: RosterTotals = {
      rows: rows.length,
      valid: rows.filter((r) => r.status === 'valid').length,
      invalid: rows.filter((r) => r.status === 'invalid').length,
      duplicates: rows.filter((r) => r.status === 'duplicate').length,
      mismatch: rows.filter((r) => r.status === 'mismatch').length,
      importable: rows.filter((r) => r.status === 'valid' || r.status === 'mismatch').length,
    };
    const rec = await this.prisma.rosterImport.create({
      data: { uploadedBy: actor.id, fileName: fileName.slice(0, 200), totals: { ...totals }, rows: rows as unknown as Prisma.InputJsonValue },
    });
    return { id: rec.id, fileName: rec.fileName, status: rec.status, totals, rows: rows.map(preview) };
  }

  private async buildLookup(orgId: string) {
    const units = await this.prisma.orgUnit.findMany({ where: { orgId, archivedAt: null } });
    const subjects = await this.prisma.subject.findMany({ where: { orgId } });
    const roster = await this.prisma.rosterEntry.findMany({ where: { orgId, enrollmentId: { not: null } }, select: { email: true, enrollmentId: true, sectionId: true } });
    const rosterSection = await this.prisma.rosterEntry.findMany({ where: { orgId }, select: { email: true, sectionId: true } });
    const accounts = await this.prisma.user.findMany({ where: { orgId }, select: { email: true, role: true } });
    const keyOf = (s: string) => slug(s);
    // "B.Tech/ECE" → "b-tech/ece": the path form names a nested course unambiguously.
    const courseKey = (s: string) => s.split('/').map((p) => slug(p)).join('/');
    type Unit = (typeof units)[number];
    const courseUnits = units.filter((x) => x.type === 'COURSE');
    // Every name a course answers to → all courses with that name (nested courses may share one).
    const courses = new Map<string, Unit[]>();
    const add = (k: string, u: Unit) => {
      const list = courses.get(k) ?? [];
      if (!list.includes(u)) list.push(u);
      courses.set(k, list);
    };
    for (const u of courseUnits) {
      add(keyOf(u.shortName), u);
      add(keyOf(u.name), u);
      add(u.path.split('/').pop()!, u);
      add(u.path.split('/').slice(1).join('/'), u);
    }
    const holdsCourses = (u: Unit) => courseUnits.some((c) => c.parentId === u.id);
    const courseLabel = (u: Unit) => courseChainLabel(u.id, units);
    /**
     * The course a row names (design 08, D7). Students and faculty need a course that holds years;
     * heads may name any course. Ambiguous names are refused with the way to write them.
     */
    const findCourse = (raw: string, anyLevel: boolean): { course: Unit } | { error: string } => {
      const all = courses.get(courseKey(raw)) ?? [];
      const fit = anyLevel ? all : all.filter((u) => !holdsCourses(u));
      if (fit.length === 1) return { course: fit[0]! };
      if (fit.length > 1)
        return { error: `Course “${raw}” matches ${fit.length} courses: write it as ${fit.map((u) => u.path.split('/').slice(1).join('/')).join(' or ')}.` };
      if (all.length) {
        const sub = courseUnits.filter((c) => c.parentId === all[0]!.id);
        return { error: `${courseLabel(all[0]!)} holds courses, not years: name one of them${sub[0] ? `, e.g. ${sub[0].path.split('/').slice(1).join('/')}` : ''}.` };
      }
      return { error: `Course “${raw}” does not exist. Create it first.` };
    };
    const children = (parentId: string, key: string) =>
      units.find((u) => u.parentId === parentId && (keyOf(u.shortName) === key || keyOf(u.name) === key || u.path.split('/').pop() === key || keyOf(`section ${u.shortName}`) === key));
    const subjectByKey = new Map<string, (typeof subjects)[number]>();
    for (const s of subjects) for (const k of [s.shortName, s.code, s.name]) subjectByKey.set(k.trim().toLowerCase(), s);
    const enrollmentOwner = new Map(roster.map((r) => [r.enrollmentId!, r.email]));
    const sectionOf = new Map(rosterSection.map((r) => [r.email, r.sectionId]));
    const pathOf = new Map(units.map((u) => [u.id, u.path]));
    const accountRole = new Map(accounts.map((a) => [a.email, a.role]));
    return { findCourse, children, subjectByKey, enrollmentOwner, sectionOf, pathOf, keyOf, accountRole };
  }

  private checkRow(
    raw: Record<string, string>,
    line: number,
    seen: Map<string, number>,
    seenIds: Map<string, number>,
    L: Awaited<ReturnType<RosterService['buildLookup']>>,
    policy: Awaited<ReturnType<PolicyService['get']>>,
  ): StoredRow {
    const get = (k: string) => (raw[k] ?? '').trim();
    const email = normalizeEmail(get('email'));
    const name = get('name');
    const role = get('role').toLowerCase();
    const base: StoredRow = { row: line, status: 'valid', email, name, role, unit: '', notes: 'Ready', enrollmentId: null, sectionId: null, courseId: null, assignments: [] };
    const bad = (notes: string, status: RosterRowStatus = 'invalid'): StoredRow => ({ ...base, status, notes });

    const parsedEmail = parseUniversityEmail(email, { domain: policy.auth.allowedDomain, studentPattern: policy.auth.studentEmailPattern, staffPattern: policy.auth.staffEmailPattern });
    if (!parsedEmail.domainOk) return bad('Not a @gehu.ac.in email.');
    const first = seen.get(email);
    if (first) return bad(`Same email as row ${first} — skipped.`, 'duplicate');
    seen.set(email, line);
    if (!name) return bad('Name is missing.');
    if (!['student', 'faculty', 'head'].includes(role)) return bad('Role must be student, faculty or head. Admins are added by hand.');
    // An existing account keeps its kind: a student never becomes staff, staff never become students.
    const account = L.accountRole.get(email);
    if (account && roleCategory(account) !== roleCategory(role.toUpperCase() as Role))
      return bad(account === 'STUDENT' ? 'This email is a student account. A student cannot become staff.' : `This email is a staff account (${account.toLowerCase()}). Staff cannot become students.`);

    if (!get('course')) return bad('Course is missing.');
    const found = L.findCourse(get('course'), role === 'head');
    if ('error' in found) return bad(found.error);
    const course = found.course;
    base.courseId = course.id;

    if (role === 'head') return { ...base, unit: course.path, notes: 'Head of course' };

    const year = get('year') ? L.children(course.id, L.keyOf(get('year'))) : undefined;
    if (!year) return bad(get('year') ? `Year ${get('year')} does not exist under ${course.shortName}. Create it first.` : 'Year is missing.');
    const letters = get('section')
      .split(/[,;/]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!letters.length) return bad('Section is missing.');
    const sections = [];
    for (const l of letters) {
      const sec = L.children(year.id, L.keyOf(l));
      if (!sec) return bad(`Section ${l} does not exist. Create it first.`);
      sections.push(sec);
    }

    if (role === 'faculty') {
      const subjName = get('subject');
      if (!subjName) return bad('Subject is required for faculty.');
      const subject = L.subjectByKey.get(subjName.toLowerCase());
      if (!subject) return bad(`Subject “${subjName}” does not exist. Add it under Org structure first.`);
      return {
        ...base,
        unit: `${year.path}/${sections.map((s) => s.shortName).join(', ')}`,
        notes: `Subject: ${subject.shortName}`,
        assignments: sections.map((s) => ({ sectionId: s.id, subjectId: subject.id })),
      };
    }

    // student
    if (sections.length > 1) return bad('A student belongs to exactly one section.');
    const section = sections[0]!;
    const rowId = get('enrollment_id') || null;
    const enrollmentId = rowId ?? parsedEmail.enrollmentId;
    if (!enrollmentId) return bad('Enrollment ID is missing.');
    if (!/^\d{6,12}$/.test(enrollmentId)) return bad('Enrollment ID must be 6–12 digits.');
    const owner = L.enrollmentOwner.get(enrollmentId);
    if (owner && owner !== email) return bad(`Enrollment ID ${enrollmentId} already belongs to ${owner}.`);
    // Two people in the same file with one ID: the second could never sign up (the ID is unique per account).
    const firstId = seenIds.get(enrollmentId);
    if (firstId) return bad(`Same enrollment ID as row ${firstId}.`);
    seenIds.set(enrollmentId, line);
    const row: StoredRow = { ...base, unit: section.path, enrollmentId, sectionId: section.id };
    if (rowId && parsedEmail.enrollmentId && rowId !== parsedEmail.enrollmentId) {
      return { ...row, status: 'mismatch', notes: `Email says ${parsedEmail.enrollmentId}, row says ${rowId}. Imported and flagged.` };
    }
    const prevSection = L.sectionOf.get(email);
    if (prevSection && prevSection !== section.id) return { ...row, notes: `Moves from ${L.pathOf.get(prevSection) ?? 'another section'}` };
    return row;
  }

  // ───────────── read side ─────────────

  async list() {
    const rows = await this.prisma.rosterImport.findMany({ orderBy: { createdAt: 'desc' }, take: 20 });
    return rows.map((r) => ({ id: r.id, fileName: r.fileName, status: r.status, totals: r.totals, createdAt: r.createdAt, committedAt: r.committedAt, undoneAt: r.undoneAt }));
  }

  async get(id: string, filter: 'all' | 'problems' = 'all') {
    const r = await this.prisma.rosterImport.findUnique({ where: { id } });
    if (!r) throw AppError.notFound('Import not found.');
    const rows = (r.rows as unknown as StoredRow[]).filter((x) => filter === 'all' || x.status !== 'valid');
    return { id: r.id, fileName: r.fileName, status: r.status, totals: r.totals, result: (r.undo as { result?: unknown } | null)?.result ?? null, rows: rows.map(preview) };
  }

  async skippedCsv(id: string): Promise<string> {
    const r = await this.prisma.rosterImport.findUnique({ where: { id } });
    if (!r) throw AppError.notFound('Import not found.');
    const rows = (r.rows as unknown as StoredRow[]).filter((x) => x.status === 'invalid' || x.status === 'duplicate');
    return toCsv(['row', 'status', 'email', 'name', 'role', 'reason'], rows.map((x) => [x.row, x.status, x.email, x.name, x.role, x.notes]));
  }

  // ───────────── phase 2: commit (job) ─────────────

  async commit(actor: AuthUser, id: string) {
    const r = await this.prisma.rosterImport.findUnique({ where: { id } });
    if (!r) throw AppError.notFound('Import not found.');
    if ((r.totals as unknown as RosterTotals).importable === 0) throw AppError.unprocessable(ErrorCode.VALIDATION, 'There are no valid rows to import.');
    // Conditional transition: a double click cannot start two imports.
    const ok = await this.prisma.rosterImport.updateMany({ where: { id, status: 'VALIDATED' }, data: { status: 'COMMITTING' } });
    if (ok.count !== 1) throw AppError.conflict(ErrorCode.CONFLICT, 'This import was already started.');
    try {
      await this.queue.add('commit', { importId: id, actorId: actor.id, orgId: actor.orgId }, { jobId: `roster-${id}`, attempts: 1 });
    } catch (err) {
      // The job never started: put the import back so the admin can press Import again.
      await this.prisma.rosterImport.updateMany({ where: { id, status: 'COMMITTING' }, data: { status: 'VALIDATED' } });
      throw err;
    }
    return { ok: true };
  }

  /** Runs in the worker. Applies rows in chunks; each chunk is one transaction. */
  async apply(importId: string, actorId: string, orgId: string) {
    const r = await this.prisma.rosterImport.findUniqueOrThrow({ where: { id: importId } });
    const rows = (r.rows as unknown as StoredRow[]).filter((x) => x.status === 'valid' || x.status === 'mismatch');
    const undo: UndoData = { roster: [], moves: [], assignments: [], heads: [], roles: [], activated: [] };
    const touchedUsers = new Set<string>();
    const socketMoves: { userId: string; from: string | null; to: string; convFrom: string | null; convTo: string | null }[] = [];
    let flagged = 0;
    let roleKept = 0;
    try {
      for (let i = 0; i < rows.length; i += CHUNK) {
        await this.prisma.$transaction(
          async (tx) => {
            for (const row of rows.slice(i, i + CHUNK)) {
              const res = await this.applyRow(tx, orgId, importId, row, undo, socketMoves);
              if (res.userId) touchedUsers.add(res.userId);
              if (res.flagged) flagged++;
              if (res.roleKept) roleKept++;
            }
          },
          { timeout: 60_000 },
        );
        // Saved after every chunk: if the worker dies mid-import, what was applied can still be undone.
        await this.prisma.rosterImport.update({ where: { id: importId }, data: { undo: undo as unknown as Prisma.InputJsonValue } });
        this.realtime.toUser(actorId, Ev.rosterProgress, { importId, done: Math.min(i + CHUNK, rows.length), total: rows.length });
      }
      const result = { imported: rows.length, moved: undo.moves.length, flagged, activated: undo.activated.length, roleKept };
      await this.prisma.rosterImport.update({
        where: { id: importId },
        data: { status: 'COMMITTED', committedAt: new Date(), undo: { ...undo, result } as unknown as Prisma.InputJsonValue },
      });
      await this.audit.log({
        actorId,
        action: 'roster.import',
        entityType: 'roster_import',
        entityId: importId,
        summary: `${r.fileName} · ${rows.length} imported, ${flagged} flagged${undo.moves.length ? `, ${undo.moves.length} moved` : ''}`,
        after: result,
      });
      // Role changes must reach live tokens; section moves must reach live sockets.
      for (const u of undo.roles) await this.tokens.revokeUser(u.userId);
      for (const m of socketMoves)
        await this.sectionChat.syncSockets(m.userId, { leaveSection: m.from ?? undefined, joinSection: m.to, leaveConv: m.convFrom, joinConv: m.convTo });
      await this.org.invalidateAll();
      this.realtime.toUser(actorId, Ev.rosterProgress, { importId, done: rows.length, total: rows.length, finished: true, result });
      return result;
    } catch (err) {
      this.logger.error(`roster import ${importId} failed: ${(err as Error).message}`);
      await this.prisma.rosterImport.update({ where: { id: importId }, data: { status: 'FAILED', undo: undo as unknown as Prisma.InputJsonValue } });
      this.realtime.toUser(actorId, Ev.rosterProgress, { importId, failed: true, message: 'The import stopped with an error. Rows applied before the error can be undone.' });
      throw err;
    }
  }

  private async applyRow(tx: Tx, orgId: string, importId: string, row: StoredRow, undo: UndoData, socketMoves: { userId: string; from: string | null; to: string; convFrom: string | null; convTo: string | null }[]) {
    const role = row.role.toUpperCase() as Role;
    const user = await tx.user.findUnique({ where: { email: row.email } });
    // Validation already refuses these rows; this covers an account created between preview and commit.
    if (user && roleCategory(user.role) !== roleCategory(role)) return { userId: null, flagged: false, roleKept: true };
    const before = await tx.rosterEntry.findUnique({ where: { orgId_email: { orgId, email: row.email } } });
    undo.roster.push({ email: row.email, before: before ? (JSON.parse(JSON.stringify(before)) as Prisma.JsonValue) : null });
    const extra = role === 'FACULTY' ? { assignments: row.assignments } : role === 'HEAD' ? { headOf: row.courseId } : {};
    await tx.rosterEntry.upsert({
      where: { orgId_email: { orgId, email: row.email } },
      create: { orgId, email: row.email, name: row.name, enrollmentId: row.enrollmentId, role, sectionId: row.sectionId, importId, extra, active: true },
      update: { name: row.name, enrollmentId: row.enrollmentId, role, sectionId: row.sectionId, importId, extra, active: true },
    });

    if (!user) return { userId: null, flagged: row.status === 'mismatch', roleKept: false };

    // The roster places people; it never changes an existing account's role (design 09). Before this
    // rule a "faculty" row for an admin demoted that admin, even the only one. Staff roles are
    // changed by hand under Users, where the change is checked and audited.
    const roleKept = user.role !== role;
    const data: Prisma.UserUpdateInput = { name: row.name };
    if (user.status === 'PENDING') {
      data.status = 'ACTIVE';
      undo.activated.push(user.id);
    }
    let flagged = false;
    if (role === 'STUDENT' && row.enrollmentId) {
      const clash = await tx.user.findFirst({ where: { enrollmentId: row.enrollmentId, id: { not: user.id } } });
      if (!clash) data.enrollmentId = row.enrollmentId;
      const mismatch = !!(user.emailEnrollmentId && user.emailEnrollmentId !== row.enrollmentId);
      data.idMismatch = mismatch;
      if (mismatch) {
        flagged = true;
        const open = await tx.adminFlag.findFirst({ where: { userId: user.id, type: 'ID_MISMATCH', status: 'OPEN' } });
        if (!open) await tx.adminFlag.create({ data: { type: 'ID_MISMATCH', userId: user.id, data: { fromEmail: user.emailEnrollmentId, fromRoster: row.enrollmentId } } });
      }
    }
    await tx.user.update({ where: { id: user.id }, data });

    if (role === 'STUDENT' && row.sectionId) {
      const current = await tx.unitMember.findFirst({ where: { userId: user.id, memberRole: 'STUDENT', unit: { type: 'SECTION' } } });
      if (current?.unitId !== row.sectionId) {
        let convFrom: string | null = null;
        if (current) {
          await tx.unitMember.delete({ where: { unitId_userId: { unitId: current.unitId, userId: user.id } } });
          convFrom = await this.sectionChat.removeMember(tx, current.unitId, user.id);
        }
        await tx.unitMember.create({ data: { unitId: row.sectionId, userId: user.id, memberRole: 'STUDENT' } });
        const convTo = await this.sectionChat.addMember(tx, row.sectionId, user.id);
        undo.moves.push({ userId: user.id, from: current?.unitId ?? null, to: row.sectionId });
        socketMoves.push({ userId: user.id, from: current?.unitId ?? null, to: row.sectionId, convFrom, convTo });
      }
    }
    if (role === 'FACULTY' && user.role !== 'ADMIN') {
      // The roster row is the admin's decision: it also grants the branch and the subject.
      // (Undo removes the classes; the qualifications stay, the admin can trim them on the profile.)
      await addQualificationsFor(tx, user.id, row.assignments);
      for (const a of row.assignments) {
        const exists = await tx.teachingAssignment.findUnique({ where: { teacherId_sectionId_subjectId: { teacherId: user.id, sectionId: a.sectionId, subjectId: a.subjectId } } });
        if (exists) continue;
        const created = await tx.teachingAssignment.create({ data: { teacherId: user.id, sectionId: a.sectionId, subjectId: a.subjectId } });
        undo.assignments.push(created.id);
        await tx.unitMember.upsert({
          where: { unitId_userId: { unitId: a.sectionId, userId: user.id } },
          create: { unitId: a.sectionId, userId: user.id, memberRole: 'TEACHER' },
          update: {},
        });
        await this.sectionChat.addMember(tx, a.sectionId, user.id, 'MOD');
      }
    }
    // Only someone who already is a head gets a course from the roster.
    if (role === 'HEAD' && user.role === 'HEAD' && row.courseId) {
      const has = await tx.unitMember.findUnique({ where: { unitId_userId: { unitId: row.courseId, userId: user.id } } });
      if (!has) {
        await tx.unitMember.create({ data: { unitId: row.courseId, userId: user.id, memberRole: 'HEAD' } });
        undo.heads.push({ userId: user.id, courseId: row.courseId });
      }
    }
    return { userId: user.id, flagged, roleKept };
  }

  // ───────────── undo ─────────────

  async undoImport(actor: AuthUser, id: string) {
    const r = await this.prisma.rosterImport.findUnique({ where: { id } });
    if (!r) throw AppError.notFound('Import not found.');
    // Still COMMITTING an hour after upload means the worker died: allow the undo of what it applied.
    const stalled = r.status === 'COMMITTING' && Date.now() - r.createdAt.getTime() > 60 * 60_000;
    if (r.status !== 'COMMITTED' && r.status !== 'FAILED' && !stalled) throw AppError.conflict(ErrorCode.CONFLICT, 'Only a finished import can be undone.');
    const newer = await this.prisma.rosterImport.count({ where: { status: 'COMMITTED', committedAt: { gt: r.committedAt ?? r.createdAt } } });
    if (newer) throw AppError.conflict(ErrorCode.CONFLICT, 'Undo the newer imports first (newest first).');
    const undo = (r.undo ?? {}) as unknown as UndoData;

    await this.prisma.$transaction(
      async (tx) => {
        for (const m of [...(undo.moves ?? [])].reverse()) {
          const cur = await tx.unitMember.findUnique({ where: { unitId_userId: { unitId: m.to, userId: m.userId } } });
          if (!cur) continue; // moved again since — leave it
          await tx.unitMember.delete({ where: { unitId_userId: { unitId: m.to, userId: m.userId } } });
          await this.sectionChat.removeMember(tx, m.to, m.userId);
          if (m.from) {
            await tx.unitMember.create({ data: { unitId: m.from, userId: m.userId, memberRole: 'STUDENT' } });
            await this.sectionChat.addMember(tx, m.from, m.userId);
          }
        }
        for (const aid of undo.assignments ?? []) {
          const a = await tx.teachingAssignment.findUnique({ where: { id: aid } });
          if (!a) continue;
          await tx.teachingAssignment.delete({ where: { id: aid } });
          if (!(await tx.teachingAssignment.count({ where: { teacherId: a.teacherId, sectionId: a.sectionId } }))) {
            await tx.unitMember.deleteMany({ where: { unitId: a.sectionId, userId: a.teacherId, memberRole: 'TEACHER' } });
            await this.sectionChat.removeMember(tx, a.sectionId, a.teacherId);
          }
        }
        for (const h of undo.heads ?? []) await tx.unitMember.deleteMany({ where: { unitId: h.courseId, userId: h.userId, memberRole: 'HEAD' } });
        for (const ro of undo.roles ?? []) await tx.user.update({ where: { id: ro.userId }, data: { role: ro.before } });
        for (const uid of undo.activated ?? []) await tx.user.updateMany({ where: { id: uid, status: 'ACTIVE' }, data: { status: 'PENDING' } });
        for (const e of [...(undo.roster ?? [])].reverse()) {
          if (!e.before) await tx.rosterEntry.deleteMany({ where: { orgId: actor.orgId, email: e.email, importId: id } });
          else {
            const b = e.before as Record<string, unknown>;
            await tx.rosterEntry.update({
              where: { orgId_email: { orgId: actor.orgId, email: e.email } },
              data: {
                name: b.name as string,
                enrollmentId: (b.enrollmentId as string | null) ?? null,
                role: b.role as Role,
                sectionId: (b.sectionId as string | null) ?? null,
                importId: (b.importId as string | null) ?? null,
                extra: (b.extra as Prisma.InputJsonValue) ?? {},
                active: b.active as boolean,
              },
            });
          }
        }
        await tx.rosterImport.update({ where: { id }, data: { status: 'UNDONE', undoneAt: new Date() } });
        await this.audit.log({ actorId: actor.id, action: 'roster.undo', entityType: 'roster_import', entityId: id, summary: `${r.fileName} undone` }, tx);
      },
      { timeout: 120_000 },
    );
    for (const ro of undo.roles ?? []) await this.tokens.revokeUser(ro.userId);
    // People moved back must also leave the live rooms of the section they were moved out of.
    for (const m of undo.moves ?? [])
      await this.sectionChat.syncSockets(m.userId, { leaveSection: m.to, joinSection: m.from ?? undefined }).catch(() => undefined);
    await this.org.invalidateAll();
    return { ok: true };
  }
}

function preview(r: StoredRow): RosterPreviewRow {
  return { row: r.row, status: r.status, email: r.email, name: r.name, role: r.role, unit: r.unit, notes: r.notes };
}
