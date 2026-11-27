/**
 * Reporting periods in campus time (IST, UTC+05:30, no DST). Pure so the boundaries are tested.
 * - week: Monday 00:00 → now
 * - month: the 1st 00:00 → now
 * - semester: Jan–Jun or Jul–Dec (GEHU's two terms; there is no term table yet)
 */
export type Period = 'week' | 'month' | 'semester';
export const PERIODS: readonly Period[] = ['week', 'month', 'semester'];

const IST_OFFSET_MS = 330 * 60_000;

/** Wall-clock parts in IST for an instant. */
function istParts(d: Date) {
  const t = new Date(d.getTime() + IST_OFFSET_MS);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth(), day: t.getUTCDate(), dow: t.getUTCDay() };
}

/** The instant of IST midnight on y-m-d (month 0-based; overflow is normalised by Date.UTC). */
const istMidnight = (y: number, m: number, day: number) =>
  new Date(Date.UTC(y, m, day) - IST_OFFSET_MS);

export function periodStart(period: Period, now: Date): Date {
  const { y, m, day, dow } = istParts(now);
  switch (period) {
    case 'week':
      return istMidnight(y, m, day - ((dow + 6) % 7));
    case 'month':
      return istMidnight(y, m, 1);
    case 'semester':
      return istMidnight(y, m < 6 ? 0 : 6, 1);
  }
}

/** The calendar month before the one `now` is in: [start, end). */
export function previousMonth(now: Date): { from: Date; to: Date } {
  const { y, m } = istParts(now);
  return { from: istMidnight(y, m - 1, 1), to: istMidnight(y, m, 1) };
}

/** Start of the IST day `now` is in, and the ISO weekday 1 (Mon) … 7 (Sun). */
export function istDay(now: Date): { start: Date; isoDow: number; hhmm: string } {
  const { y, m, day, dow } = istParts(now);
  const t = new Date(now.getTime() + IST_OFFSET_MS);
  return {
    start: istMidnight(y, m, day),
    isoDow: ((dow + 6) % 7) + 1,
    hhmm: `${String(t.getUTCHours()).padStart(2, '0')}:${String(t.getUTCMinutes()).padStart(2, '0')}`,
  };
}
