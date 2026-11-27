import { isClassHours, uptimeKey, uptimePct } from './uptime.logic';

const ist = (s: string) => new Date(`${s}+05:30`);

describe('class-hours uptime', () => {
  it('Mon–Sat 08:00–17:59 campus time only', () => {
    expect(isClassHours(ist('2026-10-22T08:00:00'))).toBe(true); // Thursday
    expect(isClassHours(ist('2026-10-22T17:59:00'))).toBe(true);
    expect(isClassHours(ist('2026-10-22T18:00:00'))).toBe(false);
    expect(isClassHours(ist('2026-10-22T07:59:00'))).toBe(false);
    expect(isClassHours(ist('2026-10-24T10:00:00'))).toBe(true); // Saturday
    expect(isClassHours(ist('2026-10-25T10:00:00'))).toBe(false); // Sunday
  });

  it('months are IST months', () => {
    expect(uptimeKey(new Date('2026-10-31T19:00:00Z'))).toBe('uptime:2026-11'); // 1 Nov 00:30 IST
    expect(uptimeKey(ist('2026-10-31T23:59:00'))).toBe('uptime:2026-10');
  });

  it('percent rounds down and is null before any sample', () => {
    expect(uptimePct(9996, 10000)).toBe(99.9);
    expect(uptimePct(10, 10)).toBe(100);
    expect(uptimePct(0, 0)).toBeNull();
  });
});
