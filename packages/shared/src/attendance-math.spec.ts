import { canMiss, classesNeeded, isBelow, percent, tally } from './attendance-math';
import { RecordStatus as S } from './enums';

describe('attendance maths', () => {
  it('tallies: excused and not-marked leave the denominator, review counts as not present', () => {
    const t = tally([S.PRESENT, S.PRESENT, S.REVIEW, S.ABSENT, S.EXCUSED, S.NOT_MARKED]);
    expect(t).toEqual({ present: 2, total: 4 });
    expect(percent(t)).toBe(50);
  });

  it('percent is 0 with no classes', () => {
    expect(percent({ present: 0, total: 0 })).toBe(0);
  });

  // UI mock said "attend the next 3" for 17/24 — the correct answer is 4.
  it('Computer Networks 17/24 needs 4 classes to reach 75%', () => {
    const t = { present: 17, total: 24 };
    expect(isBelow(t, 75)).toBe(true);
    expect(classesNeeded(t, 75)).toBe(4);
    // verify: 21/28 = 75 %, 20/27 = 74.07 %
    expect(isBelow({ present: 21, total: 28 }, 75)).toBe(false);
    expect(isBelow({ present: 20, total: 27 }, 75)).toBe(true);
  });

  // UI mock said "can miss 0" for 19/24 — the correct answer is 1.
  it('Software Engineering 19/24 can miss 1', () => {
    expect(canMiss({ present: 19, total: 24 }, 75)).toBe(1);
  });

  it('exact boundary is not below and can miss 0', () => {
    const t = { present: 3, total: 4 };
    expect(isBelow(t, 75)).toBe(false);
    expect(classesNeeded(t, 75)).toBe(0);
    expect(canMiss(t, 75)).toBe(0);
  });

  it('74.6% is below 75% even though it rounds to 75', () => {
    const t = { present: 47, total: 63 }; // 74.603 %
    expect(percent(t)).toBe(75);
    expect(isBelow(t, 75)).toBe(true);
    expect(classesNeeded(t, 75)).toBe(1);
  });

  it('works for other limits', () => {
    expect(classesNeeded({ present: 0, total: 1 }, 80)).toBe(4);
    expect(canMiss({ present: 10, total: 10 }, 80)).toBe(2);
  });
});
