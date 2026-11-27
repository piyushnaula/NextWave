import type { PosterTreeNode } from '@nextwave/shared';
import { describe, expect, it } from 'vitest';
import { effectiveTargets, impliedIds, isAllSelected, toggleNode } from '../composeTree';

const node = (id: string, depth: number, o: Partial<PosterTreeNode> = {}): PosterTreeNode => ({
  id, depth, name: id, type: 'SECTION', parentId: null, canPost: false, selectAll: false, note: '', students: 0, label: id, ...o,
});

// Faculty view: GEHU (locked) › B.Tech (locked) › 2023 (select-all) › A, B (taught), C (locked)
const faculty = [
  node('gehu', 0, { type: 'UNIVERSITY' }),
  node('btech', 1, { type: 'COURSE' }),
  node('y23', 2, { type: 'YEAR', selectAll: true }),
  node('a', 3, { canPost: true }),
  node('b', 3, { canPost: true }),
  node('c', 3),
];
// Head view: course and everything below postable
const head = [node('gehu', 0, { type: 'UNIVERSITY' }), node('btech', 1, { type: 'COURSE', canPost: true }), node('y23', 2, { type: 'YEAR', canPost: true }), node('a', 3, { canPost: true })];
const at = (nodes: PosterTreeNode[], id: string) => nodes.find((n) => n.id === id)!;

describe('compose tree selection', () => {
  it('year row selects only permitted sections, and toggles them all off again', () => {
    const on = toggleNode(faculty, new Set(), at(faculty, 'y23'));
    expect([...on].sort()).toEqual(['a', 'b']);
    expect(isAllSelected(faculty, on, at(faculty, 'y23'))).toBe(true);
    expect([...toggleNode(faculty, on, at(faculty, 'y23'))]).toEqual([]);
  });

  it('a partial year selection is completed, not cleared', () => {
    const one = new Set(['a']);
    expect(isAllSelected(faculty, one, at(faculty, 'y23'))).toBe(false);
    expect([...toggleNode(faculty, one, at(faculty, 'y23'))].sort()).toEqual(['a', 'b']);
  });

  it('locked rows never toggle', () => {
    expect([...toggleNode(faculty, new Set(), at(faculty, 'c'))]).toEqual([]);
    expect([...toggleNode(faculty, new Set(), at(faculty, 'gehu'))]).toEqual([]);
  });

  it('selecting an ancestor replaces explicit descendants; implied rows are not sent twice', () => {
    const withA = toggleNode(head, new Set(), at(head, 'a'));
    const course = toggleNode(head, withA, at(head, 'btech'));
    expect([...course]).toEqual(['btech']);
    expect([...impliedIds(head, course)].sort()).toEqual(['a', 'y23']);
    expect(effectiveTargets(head, new Set(['btech', 'a']))).toEqual(['btech']);
  });
});
