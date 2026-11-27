import { buildPosterTree, disallowedTargets, sentToLabel, unitChipLabel, unitFeedLabel, unitShortLabel, UnitRow } from './targeting';

const U = (id: string, parentId: string | null, type: UnitRow['type'], name: string, shortName = name): UnitRow => ({ id, parentId, type, name, shortName });

// GEHU → B.Tech (2023: A, B, C · 2024: C) and BCA (2023: A)
const units: UnitRow[] = [
  U('gehu', null, 'UNIVERSITY', 'Graphic Era Hill University', 'GEHU'),
  U('btech', 'gehu', 'COURSE', 'B.Tech CSE', 'B.Tech'),
  U('y23', 'btech', 'YEAR', '2023'),
  U('a23', 'y23', 'SECTION', 'Section A', 'A'),
  U('b23', 'y23', 'SECTION', 'Section B', 'B'),
  U('c23', 'y23', 'SECTION', 'Section C', 'C'),
  U('y24', 'btech', 'YEAR', '2024'),
  U('c24', 'y24', 'SECTION', 'Section C', 'C'),
  U('bca', 'gehu', 'COURSE', 'BCA'),
  U('bca23', 'bca', 'YEAR', '2023'),
  U('bcaA', 'bca23', 'SECTION', 'Section A', 'A'),
];
const byId = new Map(units.map((u) => [u.id, u]));
const sectionStudents = new Map([
  ['a23', 61],
  ['b23', 64],
  ['c23', 60],
  ['c24', 58],
  ['bcaA', 40],
]);
const none = new Set<string>();

describe('buildPosterTree', () => {
  it('faculty: only taught sections are postable; year is a select-all helper; course and university locked', () => {
    const tree = buildPosterTree(units, { role: 'FACULTY', taughtSectionIds: new Set(['a23', 'b23', 'c24']), headedCourseIds: none, sectionStudents });
    const get = (id: string) => tree.find((n) => n.id === id)!;
    expect(tree.map((n) => n.id)).toEqual(['gehu', 'btech', 'y23', 'a23', 'b23', 'c23', 'y24', 'c24']); // BCA pruned
    expect(get('gehu')).toMatchObject({ canPost: false, note: 'whole university · admin only', depth: 0 });
    expect(get('btech')).toMatchObject({ canPost: false, note: 'course · head only', depth: 1 });
    expect(get('y23')).toMatchObject({ canPost: false, selectAll: true, note: 'all sections you teach' });
    expect(get('a23')).toMatchObject({ canPost: true, note: '61 · you teach', depth: 3, label: '2023 · Section A' });
    expect(get('c23')).toMatchObject({ canPost: false, note: 'not your section' });
    expect(get('c24')).toMatchObject({ canPost: true, note: '58 · you teach' });
  });

  it('head: whole headed course subtree postable, other courses hidden unless they teach there', () => {
    const tree = buildPosterTree(units, { role: 'HEAD', taughtSectionIds: new Set(['bcaA']), headedCourseIds: new Set(['btech']), sectionStudents });
    const get = (id: string) => tree.find((n) => n.id === id);
    expect(get('btech')).toMatchObject({ canPost: true, note: 'course · 243 students' });
    expect(get('y24')?.canPost).toBe(true);
    expect(get('c23')?.canPost).toBe(true);
    expect(get('gehu')?.canPost).toBe(false);
    expect(get('bca')).toMatchObject({ canPost: false, note: 'not your course' });
    expect(get('bcaA')).toMatchObject({ canPost: true, note: '40 · you teach' });
  });

  it('admin: everything postable including the university', () => {
    const tree = buildPosterTree(units, { role: 'ADMIN', taughtSectionIds: none, headedCourseIds: none, sectionStudents });
    expect(tree).toHaveLength(units.length);
    expect(tree.every((n) => n.canPost)).toBe(true);
    expect(tree[0]).toMatchObject({ id: 'gehu', note: 'whole university', students: 283 });
  });

  it('faculty with no teaching sees only the locked university', () => {
    const tree = buildPosterTree(units, { role: 'FACULTY', taughtSectionIds: none, headedCourseIds: none, sectionStudents });
    expect(tree.map((n) => n.id)).toEqual(['gehu']);
    expect(tree[0]!.canPost).toBe(false);
  });
});

describe('disallowedTargets', () => {
  const tree = buildPosterTree(units, { role: 'FACULTY', taughtSectionIds: new Set(['a23', 'b23']), headedCourseIds: none, sectionStudents });
  it('accepts taught sections', () => expect(disallowedTargets(['a23', 'b23'], tree)).toEqual([]));
  it('rejects a year (helper only), a sibling section, the course, the university and unknown ids', () => {
    expect(disallowedTargets(['a23', 'y23', 'c23', 'btech', 'gehu', 'nope'], tree)).toEqual(['y23', 'c23', 'btech', 'gehu', 'nope']);
  });
  it('dedupes', () => expect(disallowedTargets(['c23', 'c23'], tree)).toEqual(['c23']));
});

describe('labels', () => {
  it('chip / feed / short labels', () => {
    expect(unitChipLabel(byId.get('y23')!, byId)).toBe('B.Tech · 2023');
    expect(unitChipLabel(byId.get('b23')!, byId)).toBe('2023 · Section B');
    expect(unitFeedLabel(byId.get('b23')!, byId)).toBe('Section B');
    expect(unitShortLabel(byId.get('b23')!, byId)).toBe('2023 · B');
    expect(unitFeedLabel(byId.get('gehu')!, byId)).toBe('GEHU');
  });
  it('sentTo groups sections by year', () => {
    expect(sentToLabel(['b23', 'a23', 'c24'].map((i) => byId.get(i)!), byId)).toBe('2023 A, B · 2024 C');
    expect(sentToLabel([byId.get('btech')!], byId)).toBe('B.Tech');
  });
});
