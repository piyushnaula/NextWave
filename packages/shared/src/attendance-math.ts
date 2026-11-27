import { RecordStatus } from './enums';

/**
 * Attendance percentage rules (06-ui-decisions):
 * - only closed sessions count (status != OPEN) — the caller filters sessions;
 * - PRESENT counts as attended;
 * - EXCUSED is removed from the denominator;
 * - REVIEW and ABSENT count as not attended ("count as absent until changed").
 */
export interface Tally {
  present: number;
  /** Classes that count (excused removed). */
  total: number;
}

export function tally(statuses: readonly RecordStatus[]): Tally {
  let present = 0;
  let total = 0;
  for (const s of statuses) {
    if (s === RecordStatus.NOT_MARKED || s === RecordStatus.EXCUSED) continue;
    total += 1;
    if (s === RecordStatus.PRESENT) present += 1;
  }
  return { present, total };
}

/** Whole-number percentage (0 when there are no classes yet). */
export function percent(t: Tally): number {
  return t.total === 0 ? 0 : Math.round((t.present / t.total) * 100);
}

/** Exact ratio check — avoids rounding a 74.6 % up to "75 %" and calling it safe. */
export function isBelow(t: Tally, limitPct: number): boolean {
  return t.total > 0 && t.present * 100 < limitPct * t.total;
}

/**
 * Consecutive classes the student must attend to reach `limitPct`.
 * Solve (p + n) / (t + n) >= P  →  n >= (P·t − p) / (1 − P).
 * Integer arithmetic on percentages avoids float error at exact boundaries.
 */
export function classesNeeded(t: Tally, limitPct: number): number {
  if (!isBelow(t, limitPct)) return 0;
  if (limitPct >= 100) return Number.POSITIVE_INFINITY;
  const num = limitPct * t.total - 100 * t.present;
  const den = 100 - limitPct;
  return Math.ceil(num / den);
}

/**
 * Classes the student can still miss and stay at or above `limitPct`.
 * Solve p / (t + m) >= P  →  m <= p/P − t.
 */
export function canMiss(t: Tally, limitPct: number): number {
  if (limitPct <= 0) return Number.POSITIVE_INFINITY;
  if (isBelow(t, limitPct)) return 0;
  return Math.max(0, Math.floor((100 * t.present - limitPct * t.total) / limitPct));
}
