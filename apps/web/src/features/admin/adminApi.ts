import { courseChainLabel } from '@nextwave/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';

/** Shapes returned by /admin/* (kept next to the pages that use them). */
export interface TreeNode {
  id: string;
  parentId: string | null;
  type: 'UNIVERSITY' | 'COURSE' | 'YEAR' | 'SECTION';
  name: string;
  shortName: string;
  path: string;
  students: number;
  teachers: number;
  archived: boolean;
}

export interface SectionOption {
  id: string;
  label: string;
  courseId: string;
}

export function useTree() {
  return useQuery({ queryKey: ['admin', 'units'], queryFn: () => api<TreeNode[]>('/admin/units') });
}

/** "B.Tech · 2023 · B" options built from the tree. */
export function sectionOptions(tree: TreeNode[] | undefined): SectionOption[] {
  if (!tree) return [];
  const byId = new Map(tree.map((n) => [n.id, n]));
  return tree
    .filter((n) => n.type === 'SECTION')
    .map((s) => {
      const year = s.parentId ? byId.get(s.parentId) : undefined;
      const course = year?.parentId ? byId.get(year.parentId) : undefined;
      return { id: s.id, label: `${course?.shortName ?? ''} · ${year?.shortName ?? ''} · ${s.shortName}`, courseId: course?.id ?? '' };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** Courses for pickers (HOD, teacher branches): nested ones read "B.Tech › ECE". */
export function courseOptions(tree: TreeNode[] | undefined) {
  const nodes = tree ?? [];
  return nodes
    .filter((n) => n.type === 'COURSE')
    .map((c) => ({ id: c.id, label: courseChainLabel(c.id, nodes) || c.name }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export interface AdminUserRow {
  id: string;
  name: string;
  email: string;
  role: 'STUDENT' | 'FACULTY' | 'HEAD' | 'ADMIN';
  status: 'PENDING' | 'ACTIVE' | 'BLOCKED';
  blockedReason: string | null;
  enrollmentId: string | null;
  idMismatch: boolean;
  updatedAt: string;
  context: string;
  /** Staff only: still on the admin-issued temporary password. */
  mustChangePassword: boolean;
}

/** Students and staff are separate kinds of account; a role never crosses between them. */
export const isStaff = (role: AdminUserRow['role']) => role !== 'STUDENT';

export const ROLE_BADGE: Record<AdminUserRow['role'], 'mute' | 'blue' | 'ink' | 'ok'> = {
  STUDENT: 'mute',
  FACULTY: 'blue',
  HEAD: 'ink',
  ADMIN: 'ok',
};

export const nf = (n: number) => n.toLocaleString('en-IN');
