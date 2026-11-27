import {
  decideMeetingStudent,
  intervalsOf,
  MeetingDecisionContext,
  PresenceEvent,
  reconnectingAt,
  shortStayBar,
} from './meeting-decision.engine';

// A 55-minute class 11:00 → 11:55, snapshot at 11:32, decided at the end.
const at = (hhmm: string, s = 0) =>
  new Date(`2026-10-20T${hhmm}:${String(s).padStart(2, '0')}+05:30`);
const J = (t: string, s = 0): PresenceEvent => ({ event: 'JOIN', at: at(t, s) });
const L = (t: string, s = 0): PresenceEvent => ({ event: 'LEAVE', at: at(t, s) });
const policy = { withCheck: true, leftEarlyPct: 70, shortStayMin: 40 };
const ctx = (over: Partial<MeetingDecisionContext> = {}): MeetingDecisionContext => ({
  classStart: at('11:00'),
  evalAt: at('11:55'),
  snapshotAt: at('11:32'),
  connected: new Set(['in', 'in-silent', 'late-webhook', 'short']),
  reconnecting: new Set(['flaky']),
  answered: new Set(['in', 'flaky', 'short']),
  policy,
  ...over,
});

describe('meeting decision engine (rule order 06 #13)', () => {
  it('never joined → absent (no show)', () => {
    expect(decideMeetingStudent('ghost', [], ctx())).toMatchObject({
      status: 'ABSENT',
      reasonCodes: ['NO_SHOW'],
      totalMinutes: 0,
      presenceCheck: 'NOT_ASKED',
    });
  });

  it('in the call at the snapshot and answered → present, with minutes and latency-free outcome', () => {
    const d = decideMeetingStudent('in', [J('11:00')], ctx());
    expect(d).toMatchObject({
      status: 'PRESENT',
      reasonCodes: [],
      presenceCheck: 'ANSWERED',
      totalMinutes: 55,
      leaveAt: null,
    });
  });

  it('in the call but did not answer → review (no check response)', () => {
    expect(decideMeetingStudent('in-silent', [J('11:00')], ctx())).toMatchObject({
      status: 'REVIEW',
      reasonCodes: ['NO_CHECK_RESPONSE'],
      presenceCheck: 'MISSED',
    });
  });

  it('with the check off, being in the call is enough', () => {
    const d = decideMeetingStudent(
      'in-silent',
      [J('11:00')],
      ctx({ policy: { ...policy, withCheck: false } }),
    );
    expect(d).toMatchObject({ status: 'PRESENT', presenceCheck: 'NOT_ASKED' });
  });

  it('reconnecting at the snapshot: answered → present; silent → review (reconnecting)', () => {
    const ev = [J('11:00'), L('11:31', 45), J('11:32', 20)];
    expect(decideMeetingStudent('flaky', ev, ctx())).toMatchObject({
      status: 'PRESENT',
      presenceCheck: 'ANSWERED',
    });
    expect(decideMeetingStudent('flaky', ev, ctx({ answered: new Set() }))).toMatchObject({
      status: 'REVIEW',
      reasonCodes: ['RECONNECTING'],
      presenceCheck: 'MISSED',
    });
  });

  it('left before the snapshot: here ≥ 70 % → review (left early); less → review (short stay); never absent', () => {
    // 11:00 → 11:31 is 31 of 55 min (56 %): short stay. Evaluated at 11:40 instead: 31 of 40 (77 %): left early.
    expect(decideMeetingStudent('gone', [J('11:00'), L('11:31')], ctx())).toMatchObject({
      status: 'REVIEW',
      reasonCodes: ['SHORT_STAY'],
      totalMinutes: 31,
      leaveAt: at('11:31'),
    });
    expect(
      decideMeetingStudent('gone', [J('11:00'), L('11:31')], ctx({ evalAt: at('11:40') })),
    ).toMatchObject({ status: 'REVIEW', reasonCodes: ['LEFT_EARLY'] });
  });

  it('joined only after the snapshot → review (late join), not "left early"', () => {
    expect(decideMeetingStudent('latecomer', [J('11:40')], ctx())).toMatchObject({
      status: 'REVIEW',
      reasonCodes: ['LATE_JOIN'],
      totalMinutes: 15,
    });
  });

  it('present but stayed less than the short-stay bar → review (short stay)', () => {
    // In the call and answered, but only since 11:20 → 35 min < 38.5 (min(40, 70 % of 55)).
    expect(decideMeetingStudent('short', [J('11:20')], ctx())).toMatchObject({
      status: 'REVIEW',
      reasonCodes: ['SHORT_STAY'],
      presenceCheck: 'ANSWERED',
    });
  });

  it('while the class is live the short-stay bar scales with the class so far', () => {
    // Decided at 11:33: 33 min of class, bar = min(40, 23.1). Joined 11:05 → 28 min → present.
    const live = ctx({ evalAt: at('11:33') });
    expect(shortStayBar(policy, 33)).toBeCloseTo(23.1);
    expect(decideMeetingStudent('in', [J('11:05')], live)).toMatchObject({
      status: 'PRESENT',
      totalMinutes: 28,
    });
  });

  it('seen by the media server at the snapshot but the join webhook is late: counted from the snapshot', () => {
    const d = decideMeetingStudent(
      'late-webhook',
      [],
      ctx({ answered: new Set(['late-webhook']), policy: { ...policy, shortStayMin: 10 } }),
    );
    expect(d).toMatchObject({ status: 'PRESENT', totalMinutes: 23, joinAt: at('11:32') });
  });

  it('several stays add up; joins before the class are clipped to the class start', () => {
    const ev = [J('10:55'), L('11:20'), J('11:25'), L('11:50')];
    expect(intervalsOf(ev, at('11:00'), at('11:55')).map((i) => [i.from, i.to])).toEqual([
      [at('11:00'), at('11:20')],
      [at('11:25'), at('11:50')],
    ]);
    expect(decideMeetingStudent('in', ev, ctx({ connected: new Set(['in']) })).totalMinutes).toBe(
      45,
    );
  });
});

describe('reconnectingAt', () => {
  it('a stay that ended within the grace window before the snapshot', () => {
    expect(reconnectingAt([J('11:00'), L('11:31', 45)], at('11:32'), 30)).toBe(true);
    expect(reconnectingAt([J('11:00'), L('11:31', 20)], at('11:32'), 30)).toBe(false);
    expect(reconnectingAt([J('11:00')], at('11:32'), 30)).toBe(false);
    expect(reconnectingAt([], at('11:32'), 30)).toBe(false);
  });
});
