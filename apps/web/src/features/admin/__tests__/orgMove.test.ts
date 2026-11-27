import { moveTargets, MoveNode, placeLabel } from '../orgMove';

const n = (id: string, parentId: string | null, type: MoveNode['type'], name: string, shortName = name): MoveNode => ({ id, parentId, type, name, shortName });

// GEHU → B.Tech (→ B.Tech ECE → 2023 → A) · B.Tech CSE (2023 → A, B; 2024) · Empty
const tree: MoveNode[] = [
  n('u', null, 'UNIVERSITY', 'GEHU'),
  n('bt', 'u', 'COURSE', 'B.Tech'),
  n('ece', 'bt', 'COURSE', 'B.Tech ECE'),
  n('cse', 'u', 'COURSE', 'B.Tech CSE'),
  n('empty', 'u', 'COURSE', 'Empty'),
  n('ece23', 'ece', 'YEAR', '2023'),
  n('cse23', 'cse', 'YEAR', '2023'),
  n('cse24', 'cse', 'YEAR', '2024'),
  n('a', 'cse23', 'SECTION', 'Section A', 'A'),
  n('b', 'cse23', 'SECTION', 'Section B', 'B'),
  n('eceA', 'ece23', 'SECTION', 'Section A', 'A'),
];
const get = (id: string) => tree.find((x) => x.id === id)!;

describe('moveTargets', () => {
  it('a top-level course can go under a course that holds no years', () => {
    expect(moveTargets(get('cse'), tree)).toEqual([
      { id: 'bt', label: 'B.Tech', blocked: null },
      { id: 'empty', label: 'Empty', blocked: null },
    ]);
  });

  it('a nested course can go back to the university, never into itself or a year-holding course', () => {
    expect(moveTargets(get('ece'), tree)).toEqual([
      { id: 'empty', label: 'Empty', blocked: null },
      { id: 'u', label: 'GEHU', blocked: null },
    ]);
    expect(moveTargets(get('bt'), tree).map((t) => t.id)).toEqual(['empty']);
  });

  it('a year lists courses that hold years (or nothing), flagging a clash', () => {
    expect(moveTargets(get('cse23'), tree)).toEqual([
      { id: 'ece', label: 'B.Tech ECE', blocked: 'already has 2023' },
      { id: 'empty', label: 'Empty', blocked: null },
    ]);
  });

  it('a section lists other years with readable labels; same short name clashes', () => {
    expect(moveTargets(get('b'), tree)).toEqual([
      { id: 'cse24', label: 'B.Tech CSE · 2024', blocked: null },
      { id: 'ece23', label: 'B.Tech ECE · 2023', blocked: null },
    ]);
    expect(moveTargets(get('a'), tree).find((t) => t.id === 'ece23')?.blocked).toBe('already has Section A');
  });

  it('the university never moves', () => {
    expect(moveTargets(get('u'), tree)).toEqual([]);
  });
});

describe('placeLabel', () => {
  it('uses the course chain, never internal paths', () => {
    const byId = new Map(tree.map((x) => [x.id, x]));
    expect(placeLabel(get('eceA'), byId)).toBe('B.Tech ECE · 2023 · A');
    expect(placeLabel(get('a'), byId)).toBe('B.Tech CSE · 2023 · A');
    expect(placeLabel(get('u'), byId)).toBe('GEHU');
    const m = [n('u', null, 'UNIVERSITY', 'GEHU'), n('mt', 'u', 'COURSE', 'M.Tech'), n('e', 'mt', 'COURSE', 'ECE'), n('y', 'e', 'YEAR', '2025')];
    expect(placeLabel(m[3]!, new Map(m.map((x) => [x.id, x])))).toBe('M.Tech › ECE · 2025');
  });
});
