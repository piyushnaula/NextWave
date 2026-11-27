import { allowedChildTypes, courseChainLabel, OrgTreeNode, placementError } from './org-tree';

const n = (id: string, parentId: string | null, type: OrgTreeNode['type'], name: string): OrgTreeNode => ({ id, parentId, type, name, shortName: name });

// GEHU → B.Tech (→ ECE → 2023 → A) · CSE (→ 2023) · Empty
const base: OrgTreeNode[] = [
  n('u', null, 'UNIVERSITY', 'GEHU'),
  n('bt', 'u', 'COURSE', 'B.Tech'),
  n('ece', 'bt', 'COURSE', 'B.Tech ECE'),
  n('ece23', 'ece', 'YEAR', '2023'),
  n('a', 'ece23', 'SECTION', 'A'),
  n('cse', 'u', 'COURSE', 'CSE'),
  n('cse23', 'cse', 'YEAR', '2023'),
  n('empty', 'u', 'COURSE', 'Empty'),
];
const get = (nodes: OrgTreeNode[], id: string) => nodes.find((x) => x.id === id)!;

describe('placementError', () => {
  it('a course may go under the university or a course that holds no years', () => {
    expect(placementError('COURSE', 'cse', get(base, 'bt'), base)).toBeNull();
    expect(placementError('COURSE', 'ece', get(base, 'u'), base)).toBeNull();
    expect(placementError('COURSE', 'ece', get(base, 'empty'), base)).toBeNull();
  });

  it('refuses mixing years and sub-courses in one course', () => {
    expect(placementError('COURSE', 'empty', get(base, 'cse'), base)).toBe('CSE holds years, so it cannot also hold courses.');
    expect(placementError('YEAR', 'cse23', get(base, 'bt'), base)).toBe('B.Tech holds courses, so its years go inside one of them.');
    // A course with only the moving course as child counts as empty.
    const one = [...base.filter((x) => x.id !== 'ece23' && x.id !== 'a')];
    expect(placementError('YEAR', 'cse23', get(one, 'ece'), one)).toBeNull();
  });

  it('refuses cycles', () => {
    expect(placementError('COURSE', 'bt', get(base, 'ece'), base)).toBe('B.Tech cannot go inside itself.');
    expect(placementError('COURSE', 'bt', get(base, 'bt'), base)).toBe('B.Tech cannot go inside itself.');
  });

  it('keeps types in their level', () => {
    expect(placementError('YEAR', 'cse23', get(base, 'u'), base)).toBe('A year goes under a course.');
    expect(placementError('SECTION', 'a', get(base, 'ece'), base)).toBe('A section goes under a year.');
    expect(placementError('COURSE', 'ece', get(base, 'ece23'), base)).toBe('A course goes under the university or another course.');
  });

  it('limits nesting to three course levels, counting the moved subtree', () => {
    const deep = [...base, n('vlsi', 'ece', 'COURSE', 'VLSI')].filter((x) => x.id !== 'ece23' && x.id !== 'a');
    // bt(1) → ece(2) → vlsi(3) is fine; a fourth level is not.
    expect(placementError('COURSE', null, get(deep, 'vlsi'), deep)).toBe('Courses nest at most 3 levels deep.');
    // Moving bt (height 3) under empty (level 1) would make 4.
    expect(placementError('COURSE', 'bt', get(deep, 'empty'), deep)).toBe('Courses nest at most 3 levels deep.');
  });
});

describe('allowedChildTypes', () => {
  it('offers both on an empty course, one on a used course', () => {
    expect(allowedChildTypes(get(base, 'empty'), base)).toEqual(['COURSE', 'YEAR']);
    expect(allowedChildTypes(get(base, 'bt'), base)).toEqual(['COURSE']);
    expect(allowedChildTypes(get(base, 'cse'), base)).toEqual(['YEAR']);
    expect(allowedChildTypes(get(base, 'u'), base)).toEqual(['COURSE']);
    expect(allowedChildTypes(get(base, 'ece23'), base)).toEqual(['SECTION']);
  });
});

describe('courseChainLabel', () => {
  it('joins nested courses and drops a repeated parent prefix', () => {
    expect(courseChainLabel('ece', base)).toBe('B.Tech ECE');
    expect(courseChainLabel('cse', base)).toBe('CSE');
    const other = [...base, n('vlsi', 'ece', 'COURSE', 'VLSI')];
    expect(courseChainLabel('vlsi', other)).toBe('B.Tech ECE › VLSI');
    const plain = [n('u', null, 'UNIVERSITY', 'GEHU'), n('m', 'u', 'COURSE', 'M.Tech'), n('e', 'm', 'COURSE', 'ECE')];
    expect(courseChainLabel('e', plain)).toBe('M.Tech › ECE');
  });
});
