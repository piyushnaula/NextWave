import { countMarks, type Mark, markOf, missingNotes, patchMark, rosterPayload } from '../rollMarks';

const marks = (entries: [string, Mark][]) => new Map(entries);

describe('roll-call marks against a changing roster', () => {
  it('a student who joined after the marks were seeded is Present, not a crash', () => {
    const m = marks([['a', { status: 'ABSENT', note: '' }]]);
    expect(markOf(m, 'new')).toEqual({ status: 'PRESENT', note: '' });
    expect(countMarks(['a', 'new'], m)).toEqual({ PRESENT: 1, ABSENT: 1, EXCUSED: 0 });
  });

  it('marking the new student keeps everyone else as they were', () => {
    const before = marks([
      ['a', { status: 'ABSENT', note: '' }],
      ['b', { status: 'EXCUSED', note: 'Medical leave' }],
    ]);
    const after = patchMark(before, 'new', { status: 'ABSENT' });
    expect(after.get('new')).toEqual({ status: 'ABSENT', note: '' });
    expect(after.get('a')).toEqual({ status: 'ABSENT', note: '' });
    expect(after.get('b')).toEqual({ status: 'EXCUSED', note: 'Medical leave' });
    expect(before.has('new')).toBe(false); // not mutated
  });

  it('the payload is the current roster exactly once: joiners added, leavers dropped', () => {
    const m = marks([
      ['a', { status: 'ABSENT', note: '' }],
      ['left', { status: 'EXCUSED', note: 'On duty' }],
      ['b', { status: 'EXCUSED', note: '  Medical leave ' }],
    ]);
    expect(rosterPayload(['a', 'b', 'new'], m)).toEqual([
      { studentId: 'a', status: 'ABSENT' },
      { studentId: 'b', status: 'EXCUSED', note: 'Medical leave' },
      { studentId: 'new', status: 'PRESENT' },
    ]);
  });

  it('a roster that lists a student twice still yields one mark', () => {
    expect(rosterPayload(['a', 'a'], marks([]))).toEqual([{ studentId: 'a', status: 'PRESENT' }]);
  });

  it('counts and missing reasons ignore a student who left the section', () => {
    const m = marks([
      ['left', { status: 'EXCUSED', note: '' }],
      ['a', { status: 'EXCUSED', note: ' ' }],
      ['b', { status: 'EXCUSED', note: 'On duty' }],
    ]);
    expect(missingNotes(['a', 'b'], m)).toBe(1);
    expect(countMarks(['a', 'b'], m)).toEqual({ PRESENT: 0, ABSENT: 0, EXCUSED: 2 });
  });

  it('CSV import: a student in neither the file nor its "missing" list takes the chosen default', () => {
    const m = marks([['a', { status: 'PRESENT', note: '' }]]);
    expect(rosterPayload(['a', 'new'], m, 'ABSENT')).toEqual([
      { studentId: 'a', status: 'PRESENT' },
      { studentId: 'new', status: 'ABSENT' },
    ]);
  });
});
