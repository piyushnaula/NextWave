import { courseChainLabel, type PosterTreeNode } from '@nextwave/shared';

/**
 * Pure announcement targeting rules (no I/O, unit-tested):
 *   admin   → any unit, including the whole university
 *   head    → their course(s) and everything below
 *   faculty → only the sections they teach; a year row is a "select every section I teach" helper
 * The server re-checks every target against this tree, so a hand-crafted request cannot
 * reach a group the UI would have locked.
 */

export interface UnitRow {
  id: string;
  parentId: string | null;
  type: PosterTreeNode['type'];
  name: string;
  shortName: string;
}

export interface PosterContext {
  role: 'FACULTY' | 'HEAD' | 'ADMIN';
  taughtSectionIds: ReadonlySet<string>;
  headedCourseIds: ReadonlySet<string>;
  /** Active students per section unit id. */
  sectionStudents: ReadonlyMap<string, number>;
}

const TYPE_ORDER: Record<UnitRow['type'], number> = { UNIVERSITY: 0, COURSE: 1, YEAR: 2, SECTION: 3 };

/** Chip label as used in compose and stats: "GEHU", "B.Tech", "B.Tech · 2023", "2023 · Section A". */
export function unitChipLabel(u: UnitRow, byId: ReadonlyMap<string, UnitRow>): string {
  const parent = u.parentId ? byId.get(u.parentId) : undefined;
  if (u.type === 'YEAR') return `${parent?.shortName ?? ''} · ${u.shortName}`;
  if (u.type === 'SECTION') return `${parent?.shortName ?? ''} · ${u.name}`;
  // A nested course reads as its chain ("B.Tech › ECE"); top-level ones keep the short name.
  if (u.type === 'COURSE' && parent?.type === 'COURSE') return courseChainLabel(u.id, byId);
  return u.shortName;
}

/** Feed chip: sections read "Section B", years "B.Tech · 2023", the rest their short name. */
export function unitFeedLabel(u: UnitRow, byId: ReadonlyMap<string, UnitRow>): string {
  if (u.type === 'SECTION') return u.name;
  return unitChipLabel(u, byId);
}

/** Compact stats label: "2023 · A". */
export function unitShortLabel(u: UnitRow, byId: ReadonlyMap<string, UnitRow>): string {
  const parent = u.parentId ? byId.get(u.parentId) : undefined;
  if (u.type === 'SECTION') return `${parent?.shortName ?? ''} · ${u.shortName}`;
  return unitChipLabel(u, byId);
}

/** "2023 A, B · 2024 C" — sections grouped by year; other targets by their label. */
export function sentToLabel(targets: UnitRow[], byId: ReadonlyMap<string, UnitRow>): string {
  const byYear = new Map<string, string[]>();
  const others: string[] = [];
  for (const t of targets) {
    if (t.type === 'SECTION' && t.parentId) {
      const year = byId.get(t.parentId)?.shortName ?? '';
      byYear.set(year, [...(byYear.get(year) ?? []), t.shortName]);
    } else others.push(unitChipLabel(t, byId));
  }
  const years = [...byYear.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([y, s]) => `${y} ${s.sort().join(', ')}`);
  return [...others, ...years].join(' · ');
}

function childrenMap(units: UnitRow[]) {
  const m = new Map<string | null, UnitRow[]>();
  for (const u of units) m.set(u.parentId, [...(m.get(u.parentId) ?? []), u]);
  for (const list of m.values()) list.sort((a, b) => TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || a.name.localeCompare(b.name, 'en', { numeric: true }));
  return m;
}

/**
 * The poster's tree in display order (depth-first). Branches that hold nothing the poster can
 * post to are pruned, except that a faculty member sees every section of a year they teach in
 * (others locked "not your section"), as in the designed screen.
 */
export function buildPosterTree(units: UnitRow[], ctx: PosterContext): PosterTreeNode[] {
  const byId = new Map(units.map((u) => [u.id, u]));
  const kids = childrenMap(units);

  const students = new Map<string, number>();
  const countStudents = (u: UnitRow): number => {
    const n = u.type === 'SECTION' ? (ctx.sectionStudents.get(u.id) ?? 0) : (kids.get(u.id) ?? []).reduce((s, c) => s + countStudents(c), 0);
    students.set(u.id, n);
    return n;
  };
  for (const root of kids.get(null) ?? []) countStudents(root);

  const isUnderHeaded = (u: UnitRow): boolean => {
    for (let x: UnitRow | undefined = u; x; x = x.parentId ? byId.get(x.parentId) : undefined) if (ctx.headedCourseIds.has(x.id)) return true;
    return false;
  };
  const taughtBelow = (u: UnitRow): boolean =>
    u.type === 'SECTION' ? ctx.taughtSectionIds.has(u.id) : (kids.get(u.id) ?? []).some(taughtBelow);
  const headedBelow = (u: UnitRow): boolean => ctx.headedCourseIds.has(u.id) || (kids.get(u.id) ?? []).some(headedBelow);

  const visible = (u: UnitRow, parentVisibleAsYearOfTeacher: boolean): boolean => {
    if (ctx.role === 'ADMIN') return true;
    if (u.type === 'UNIVERSITY') return true;
    if (ctx.role === 'HEAD' && (isUnderHeaded(u) || headedBelow(u))) return true;
    if (u.type === 'SECTION') return parentVisibleAsYearOfTeacher || ctx.taughtSectionIds.has(u.id);
    return taughtBelow(u);
  };

  const describe = (u: UnitRow): Omit<PosterTreeNode, 'depth' | 'id' | 'name' | 'type' | 'parentId' | 'label' | 'students'> => {
    const n = students.get(u.id) ?? 0;
    const teaches = u.type === 'SECTION' && ctx.taughtSectionIds.has(u.id);
    if (ctx.role === 'ADMIN') {
      const note = u.type === 'UNIVERSITY' ? 'whole university' : u.type === 'SECTION' ? `${n}${teaches ? ' · you teach' : ''}` : `${u.type.toLowerCase()} · ${n} students`;
      return { canPost: true, selectAll: false, note };
    }
    if (u.type === 'UNIVERSITY') return { canPost: false, selectAll: false, note: 'whole university · admin only' };
    if (ctx.role === 'HEAD' && isUnderHeaded(u)) {
      const note = u.type === 'SECTION' ? `${n}${teaches ? ' · you teach' : ''}` : `${u.type.toLowerCase()} · ${n} students`;
      return { canPost: true, selectAll: false, note };
    }
    // Nested courses (design 08): the HOD of a branch (B.Tech CSE) may also post to every course above
    // it (B.Tech), which reaches all branches under it. Other branches stay closed to them.
    if (ctx.role === 'HEAD' && u.type === 'COURSE' && headedBelow(u)) {
      return { canPost: true, selectAll: false, note: `course · all branches · ${n} students` };
    }
    if (u.type === 'COURSE') return { canPost: false, selectAll: false, note: ctx.role === 'HEAD' ? 'not your course' : 'course · head only' };
    if (u.type === 'YEAR') {
      const any = taughtBelow(u);
      return { canPost: false, selectAll: any, note: any ? 'all sections you teach' : '' };
    }
    return teaches ? { canPost: true, selectAll: false, note: `${n} · you teach` } : { canPost: false, selectAll: false, note: 'not your section' };
  };

  const out: PosterTreeNode[] = [];
  const walk = (u: UnitRow, depth: number, parentIsTeacherYear: boolean) => {
    if (!visible(u, parentIsTeacherYear)) return;
    const d = describe(u);
    out.push({ id: u.id, name: u.name, type: u.type, depth, parentId: u.parentId, label: unitChipLabel(u, byId), students: students.get(u.id) ?? 0, ...d });
    const teacherYear = u.type === 'YEAR' && ctx.role !== 'ADMIN' && taughtBelow(u);
    for (const c of kids.get(u.id) ?? []) walk(c, depth + 1, teacherYear);
  };
  for (const root of kids.get(null) ?? []) walk(root, 0, false);
  return out;
}

/** Target ids the poster is not allowed to use (empty = all fine). Unknown ids count as not allowed. */
export function disallowedTargets(targetIds: string[], tree: PosterTreeNode[]): string[] {
  const allowed = new Set(tree.filter((n) => n.canPost).map((n) => n.id));
  return [...new Set(targetIds)].filter((id) => !allowed.has(id));
}
