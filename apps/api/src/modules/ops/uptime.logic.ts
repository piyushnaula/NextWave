/**
 * "Uptime · class hours" (AdminSystem): one probe per minute while classes run, counted per
 * campus-time month. There is no academic calendar table, so class hours are fixed here
 * (06-ui-decisions #45).
 */
export const CLASS_HOURS = {
  firstIsoDow: 1,
  lastIsoDow: 6,
  fromMin: 8 * 60,
  toMin: 18 * 60,
} as const;
export const UPTIME_GOAL_PCT = 99.5;

const IST_MS = 330 * 60_000;

function ist(now: Date) {
  const t = new Date(now.getTime() + IST_MS);
  return {
    y: t.getUTCFullYear(),
    m: t.getUTCMonth() + 1,
    isoDow: ((t.getUTCDay() + 6) % 7) + 1,
    min: t.getUTCHours() * 60 + t.getUTCMinutes(),
  };
}

/** Mon–Sat 08:00–17:59 IST. */
export function isClassHours(now: Date): boolean {
  const { isoDow, min } = ist(now);
  return (
    isoDow >= CLASS_HOURS.firstIsoDow &&
    isoDow <= CLASS_HOURS.lastIsoDow &&
    min >= CLASS_HOURS.fromMin &&
    min < CLASS_HOURS.toMin
  );
}

/** Redis hash for the IST month `now` is in: "uptime:2026-10". */
export function uptimeKey(now: Date): string {
  const { y, m } = ist(now);
  return `uptime:${y}-${String(m).padStart(2, '0')}`;
}

/** Percentage with one decimal, rounded down so 99.96 never shows as a perfect 100.0. */
export function uptimePct(ok: number, total: number): number | null {
  if (total <= 0) return null;
  return Math.floor((ok / total) * 1000) / 10;
}
