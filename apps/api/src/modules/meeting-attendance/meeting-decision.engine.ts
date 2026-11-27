/**
 * Meeting attendance decisions (docs/design/06-ui-decisions.md #13). Pure: no I/O, so every rule
 * and its precedence is unit-tested. "Who is here" always comes from authenticated presence
 * (LiveKit identity = user id), never from a display name.
 *
 * Precedence:
 *   1. never joined                         → ABSENT  [NO_SHOW]
 *   2. in the call at the snapshot           → check ? (answered ? PRESENT : REVIEW [NO_CHECK_RESPONSE]) : PRESENT
 *   3. reconnecting at the snapshot (grace)  → check ? (answered ? PRESENT : REVIEW [RECONNECTING])     : PRESENT
 *   4. not in the call at the snapshot       → joined after it ? REVIEW [LATE_JOIN]
 *                                              : here ≥ X % ? REVIEW [LEFT_EARLY] : REVIEW [SHORT_STAY]
 *   5. PRESENT but stayed less than the short-stay bar → REVIEW [SHORT_STAY]
 */

export type PresenceEventType = 'JOIN' | 'LEAVE' | 'CHECK_OK';

export interface PresenceEvent {
  event: PresenceEventType;
  at: Date;
}

export interface Interval {
  from: Date;
  to: Date;
}

export interface MeetingRulePolicy {
  /** Was the "I'm here" pop-up part of this run? */
  withCheck: boolean;
  /** "Left early" is still worth a review (not a short stay) when here at least this share. */
  leftEarlyPct: number;
  /** Stays shorter than this many minutes are reviewed. */
  shortStayMin: number;
}

export interface MeetingDecisionContext {
  classStart: Date;
  /** Evaluation time: the check's decision, or the meeting's end for the final recompute. */
  evalAt: Date;
  snapshotAt: Date;
  connected: ReadonlySet<string>;
  reconnecting: ReadonlySet<string>;
  /** Users who tapped "I'm here" before the deadline. */
  answered: ReadonlySet<string>;
  policy: MeetingRulePolicy;
}

export type MeetingStatus = 'PRESENT' | 'REVIEW' | 'ABSENT';
export type PresenceCheckOutcome = 'ANSWERED' | 'MISSED' | 'NOT_ASKED';

export interface MeetingDecision {
  status: MeetingStatus;
  reasonCodes: string[];
  presenceCheck: PresenceCheckOutcome;
  /** Minutes in the call between class start and evalAt (one decimal). */
  totalMinutes: number;
  joinAt: Date | null;
  /** End of the last stay when the person is no longer in the call at evalAt. */
  leaveAt: Date | null;
}

const MS_PER_MIN = 60_000;

/** Class time between the start and the evaluation, in minutes. */
export function classMinutes(ctx: Pick<MeetingDecisionContext, 'classStart' | 'evalAt'>): number {
  return Math.max(0, (ctx.evalAt.getTime() - ctx.classStart.getTime()) / MS_PER_MIN);
}

/**
 * The short-stay bar actually used. While the class is still running it cannot exceed X % of the
 * class so far, or everybody would look like a short stay half an hour in.
 */
export function shortStayBar(policy: MeetingRulePolicy, classMin: number): number {
  return Math.min(policy.shortStayMin, (classMin * policy.leftEarlyPct) / 100);
}

/** JOIN/LEAVE events → connected intervals clipped to [lo, hi]. A JOIN without a LEAVE lasts until hi. */
export function intervalsOf(events: readonly PresenceEvent[], lo: Date, hi: Date): Interval[] {
  const sorted = events
    .filter((e) => e.event !== 'CHECK_OK')
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  const out: Interval[] = [];
  let open: number | null = null;
  const push = (a: number, b: number) => {
    const s = Math.max(a, lo.getTime());
    const e = Math.min(b, hi.getTime());
    if (e > s) out.push({ from: new Date(s), to: new Date(e) });
  };
  for (const e of sorted) {
    const t = e.at.getTime();
    if (e.event === 'JOIN') open ??= t;
    else if (open !== null) {
      push(open, t);
      open = null;
    }
  }
  if (open !== null) push(open, hi.getTime());
  return out;
}

const covers = (iv: readonly Interval[], t: Date) =>
  iv.some((i) => i.from.getTime() <= t.getTime() && t.getTime() <= i.to.getTime());
const sumMinutes = (iv: readonly Interval[]) =>
  iv.reduce((n, i) => n + (i.to.getTime() - i.from.getTime()), 0) / MS_PER_MIN;
const round1 = (n: number) => Math.round(n * 10) / 10;

/** One roster student's decision. */
export function decideMeetingStudent(
  userId: string,
  events: readonly PresenceEvent[],
  ctx: MeetingDecisionContext,
): MeetingDecision {
  const intervals = intervalsOf(events, ctx.classStart, ctx.evalAt);
  const connected = ctx.connected.has(userId);
  const reconnecting = !connected && ctx.reconnecting.has(userId);
  // The media server saw them at the snapshot even if the join webhook has not landed yet:
  // count them as in the call from the snapshot on (never less than what we observed).
  if (connected && !covers(intervals, ctx.snapshotAt))
    intervals.push({ from: ctx.snapshotAt, to: ctx.evalAt });
  intervals.sort((a, b) => a.from.getTime() - b.from.getTime());

  const minutes = sumMinutes(intervals);
  const classMin = classMinutes(ctx);
  const last = intervals.at(-1);
  const stillIn = !!last && last.to.getTime() >= ctx.evalAt.getTime();
  const base = {
    totalMinutes: round1(minutes),
    joinAt: intervals[0]?.from ?? null,
    leaveAt: last && !stillIn ? last.to : null,
  };
  const asked = ctx.policy.withCheck && (connected || reconnecting);
  const presenceCheck: PresenceCheckOutcome = asked
    ? ctx.answered.has(userId)
      ? 'ANSWERED'
      : 'MISSED'
    : 'NOT_ASKED';
  const answeredOrNoCheck = !ctx.policy.withCheck || ctx.answered.has(userId);

  // 1. never joined
  if (!intervals.length && !connected && !reconnecting)
    return { ...base, status: 'ABSENT', reasonCodes: ['NO_SHOW'], presenceCheck };

  let status: MeetingStatus;
  let reasonCodes: string[];
  if (connected) {
    // 2.
    [status, reasonCodes] = answeredOrNoCheck ? ['PRESENT', []] : ['REVIEW', ['NO_CHECK_RESPONSE']];
  } else if (reconnecting) {
    // 3.
    [status, reasonCodes] = answeredOrNoCheck ? ['PRESENT', []] : ['REVIEW', ['RECONNECTING']];
  } else {
    // 4.
    const joinedAfter = !!base.joinAt && base.joinAt.getTime() > ctx.snapshotAt.getTime();
    const pct = classMin > 0 ? (minutes / classMin) * 100 : 0;
    status = 'REVIEW';
    reasonCodes = joinedAfter
      ? ['LATE_JOIN']
      : pct >= ctx.policy.leftEarlyPct
        ? ['LEFT_EARLY']
        : ['SHORT_STAY'];
  }

  // 5.
  if (status === 'PRESENT' && minutes < shortStayBar(ctx.policy, classMin))
    [status, reasonCodes] = ['REVIEW', ['SHORT_STAY']];
  return { ...base, status, reasonCodes, presenceCheck };
}

/**
 * "Reconnecting at the snapshot": not in the call at the snapshot, but their last stay ended
 * within the grace window before it (a dropped connection, not a departure).
 */
export function reconnectingAt(
  events: readonly PresenceEvent[],
  snapshotAt: Date,
  graceS: number,
): boolean {
  const before = events
    .filter((e) => e.event !== 'CHECK_OK' && e.at.getTime() <= snapshotAt.getTime())
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  const lastEvent = before.at(-1);
  return (
    !!lastEvent &&
    lastEvent.event === 'LEAVE' &&
    snapshotAt.getTime() - lastEvent.at.getTime() <= graceS * 1000
  );
}

/** Records the teacher (or an appeal / admin) already decided are never overwritten by a recompute. */
export const isSystemDecided = (decidedBy: string) => decidedBy === 'SYSTEM';
