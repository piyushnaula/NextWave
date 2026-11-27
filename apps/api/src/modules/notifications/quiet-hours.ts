/**
 * Quiet hours are wall-clock times in the campus time zone. India has no daylight saving, so a
 * fixed +05:30 offset is exact; a multi-timezone deployment would store a tz per user instead.
 */
export const CAMPUS_UTC_OFFSET_MIN = 330;

const DAY_MS = 86_400_000;

export interface QuietHours {
  enabled: boolean;
  start: string; // "HH:MM"
  end: string; // "HH:MM"
}

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

/**
 * Milliseconds to wait before a non-urgent push may be shown (0 = send now).
 * The window is [start, end): 22:00–07:00 is quiet at 22:00 and 06:59, not at 07:00.
 * start === end means "no quiet window".
 */
export function quietDelayMs(now: Date, q: QuietHours, offsetMin = CAMPUS_UTC_OFFSET_MIN): number {
  if (!q.enabled) return 0;
  const start = toMin(q.start) * 60_000;
  const end = toMin(q.end) * 60_000;
  if (start === end) return 0;
  const local = (((now.getTime() + offsetMin * 60_000) % DAY_MS) + DAY_MS) % DAY_MS;
  const inQuiet = start < end ? local >= start && local < end : local >= start || local < end;
  if (!inQuiet) return 0;
  return (end - local + DAY_MS) % DAY_MS;
}

/** Parses the policy default ("22:00-07:00" | "off") into quiet hours. */
export function policyQuietHours(value: string): QuietHours {
  if (value === 'off') return { enabled: false, start: '22:00', end: '07:00' };
  const [start = '22:00', end = '07:00'] = value.split('-');
  return { enabled: true, start, end };
}
