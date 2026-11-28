import { mergeBelowPages, nextBelowOffset } from '../belowPaging';

const page = (ids: string[], belowTotal: number) => ({ belowList: ids.map((studentId) => ({ studentId })), belowTotal });
const ids = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `s${from + i}`);

describe('below-limit list paging', () => {
  it('asks for each page once, by rows already sent, and stops at the total', () => {
    const p0 = page(ids(20), 45);
    expect(nextBelowOffset([p0])).toBe(20);
    const p1 = page(ids(20, 20), 45);
    expect(nextBelowOffset([p0, p1])).toBe(40);
    const p2 = page(ids(5, 40), 45);
    expect(nextBelowOffset([p0, p1, p2])).toBeUndefined();
    expect(mergeBelowPages([p0, p1, p2]).map((b) => b.studentId)).toEqual(ids(45));
  });

  it('has no next page when the first page holds everyone, or nothing', () => {
    expect(nextBelowOffset([page(ids(7), 7)])).toBeUndefined();
    expect(nextBelowOffset([page([], 0)])).toBeUndefined();
    expect(nextBelowOffset([])).toBeUndefined();
  });

  it('stops on an empty page even if the total claims more (no endless "Show more")', () => {
    expect(nextBelowOffset([page(ids(20), 30), page([], 30)])).toBeUndefined();
  });

  it('never lists a student twice: a repeated page 0 (the old bug) adds nothing', () => {
    const p0 = page(ids(20), 25);
    expect(mergeBelowPages([p0, p0])).toHaveLength(20);
    // A student who shifted across the page boundary between requests keeps the first position.
    const merged = mergeBelowPages([p0, page(['s19', 's20', 's21'], 25)]);
    expect(merged.map((b) => b.studentId)).toEqual([...ids(20), 's20', 's21']);
  });

  it('uses the newest total when the list grew between requests', () => {
    expect(nextBelowOffset([page(ids(20), 20), page(ids(2, 20), 30)])).toBe(22);
  });
});
