import { belowList, meanPercent, summarize, TallyRow } from './report.logic';

const row = (
  studentId: string,
  subjectId: string,
  present: number,
  total: number,
  sectionId = 'B',
): TallyRow => ({ studentId, subjectId, sectionId, present, total });

describe('summarize', () => {
  it('overall below, or a single subject below while overall is fine (06 #17)', () => {
    const s = summarize(
      [
        row('priya', 'CN', 14, 24),
        row('priya', 'DBMS', 18, 29), // overall 32/53 = 60 %
        row('piyush', 'CN', 17, 24), // CN 70.8 % below
        row('piyush', 'DBMS', 26, 29), // overall 43/53 = 81 % fine
        row('kriti', 'DBMS', 29, 29),
      ],
      75,
    );
    expect(s.get('priya')).toMatchObject({
      below: true,
      overall: { below: true, percent: 60 },
      lowest: { subjectId: 'CN', percent: 58 },
    });
    expect(s.get('piyush')).toMatchObject({
      below: true,
      overall: { below: false, percent: 81 },
      lowest: { subjectId: 'CN', percent: 71, classesNeeded: 4 },
    });
    expect(s.get('kriti')!.below).toBe(false);
  });

  it('exact ratios decide the lowest subject and the boundary, not rounded percentages', () => {
    // 2/3 = 66.67 % vs 7/10 = 70 %; and 3/4 = exactly 75 % is not below.
    const s = summarize([row('a', 'X', 2, 3), row('a', 'Y', 7, 10), row('b', 'Z', 3, 4)], 75);
    expect(s.get('a')!.lowest!.subjectId).toBe('X');
    expect(s.get('b')).toMatchObject({ below: false, overall: { percent: 75, below: false } });
  });

  it('several rows for the same subject add up; a subject with no classes is ignored', () => {
    const s = summarize([row('a', 'X', 1, 2), row('a', 'X', 2, 2), row('a', 'Y', 0, 0)], 75);
    expect(s.get('a')!.subjects.get('X')).toMatchObject({ present: 3, total: 4, percent: 75 });
    expect(s.get('a')!.lowest!.subjectId).toBe('X');
  });
});

describe('meanPercent and belowList', () => {
  it('mean of student percentages; list lowest first, then by name', () => {
    const s = summarize(
      [row('a', 'X', 1, 2), row('b', 'X', 3, 4), row('c', 'X', 1, 2), row('d', 'X', 0, 0)],
      75,
    );
    expect(meanPercent(s.values())).toBe(58); // (50 + 75 + 50) / 3
    const names: Record<string, string> = { a: 'Varun', b: 'Isha', c: 'Aman', d: 'Zed' };
    expect(belowList(s.values(), (id) => ({ name: names[id]! })).map((x) => x.name)).toEqual([
      'Aman',
      'Varun',
    ]);
  });
});
