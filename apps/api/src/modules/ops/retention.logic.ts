import type { Policy } from '@nextwave/shared';


/** Upload sessions that never completed are removed after this long. */
export const ORPHAN_UPLOAD_HOURS = 24;
/** Expired sign-in codes and sessions are kept this long (for "why was I signed out?" support). */
export const AUTH_GRACE_DAYS = 7;

/** `now` minus whole calendar months (UTC), clamped to the month's last day (31 Aug − 6 months → 28/29 Feb). */
export function minusMonths(now: Date, months: number): Date {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth() - months;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(
    Date.UTC(
      y,
      m,
      Math.min(now.getUTCDate(), lastDay),
      now.getUTCHours(),
      now.getUTCMinutes(),
      now.getUTCSeconds(),
      now.getUTCMilliseconds(),
    ),
  );
}

export interface RetentionCutoffs {
  /** Chat messages created before this are deleted. */
  chat: Date;
  /** Canvas boards of meetings that ended before this are deleted (recaps then say so). */
  canvas: Date;
}

/**
 * Turns the org's retention policy into instants (06-ui-decisions #44).
 * "1 semester" for boards is a rolling six months, not "until the term ends": a board drawn on
 * 30 June must not vanish on 1 July.
 */
export function retentionCutoffs(r: Policy['retention'], now: Date): RetentionCutoffs {
  return {
    chat: minusMonths(now, r.chatMessages === '2y' ? 24 : 12),
    canvas: minusMonths(now, r.canvasBoards === '1y' ? 12 : 6),
  };
}
