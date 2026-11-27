import { istDay, periodStart, previousMonth } from './period';

// Thursday 22 Oct 2026, 08:30 IST (03:00 UTC).
const now = new Date('2026-10-22T03:00:00Z');
const ist = (s: string) => new Date(`${s}+05:30`);

describe('reporting periods (IST)', () => {
  it('week starts Monday 00:00 IST, month on the 1st, semester in July', () => {
    expect(periodStart('week', now)).toEqual(ist('2026-10-19T00:00:00'));
    expect(periodStart('month', now)).toEqual(ist('2026-10-01T00:00:00'));
    expect(periodStart('semester', now)).toEqual(ist('2026-07-01T00:00:00'));
    expect(periodStart('semester', ist('2026-03-15T12:00:00'))).toEqual(ist('2026-01-01T00:00:00'));
  });

  it('uses the IST date, not UTC: 00:30 IST Monday is already the new week', () => {
    const mondayEarly = new Date('2026-10-25T19:00:00Z'); // Mon 26 Oct 00:30 IST
    expect(periodStart('week', mondayEarly)).toEqual(ist('2026-10-26T00:00:00'));
    const sundayLate = new Date('2026-10-25T18:00:00Z'); // Sun 25 Oct 23:30 IST
    expect(periodStart('week', sundayLate)).toEqual(ist('2026-10-19T00:00:00'));
  });

  it('previous month across the year boundary', () => {
    expect(previousMonth(ist('2027-01-10T10:00:00'))).toEqual({
      from: ist('2026-12-01T00:00:00'),
      to: ist('2027-01-01T00:00:00'),
    });
  });

  it('day start, ISO weekday and wall time', () => {
    expect(istDay(now)).toEqual({ start: ist('2026-10-22T00:00:00'), isoDow: 4, hhmm: '08:30' });
  });
});
