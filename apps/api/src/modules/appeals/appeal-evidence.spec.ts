import { buildEvidence, EvidenceInput } from './appeal-evidence';

const ist = (s: string) => new Date(`2026-10-17T${s}+05:30`);
const base: EvidenceInput = {
  mode: 'ROLL_CALL',
  session: { opensAt: ist('11:30:00'), classMinutes: null, fileName: null },
  record: {
    status: 'ABSENT',
    decidedBy: 'TEACHER',
    note: null,
    totalMinutes: null,
    presenceCheck: 'NOT_ASKED',
    joinAt: null,
    leaveAt: null,
  },
  chat: { count: 0, firstAt: null },
};

describe('appeal evidence', () => {
  it('roll call absent, chat during the class', () => {
    expect(buildEvidence({ ...base, chat: { count: 2, firstAt: ist('11:40:00') } })).toEqual([
      'Marked absent in roll call · class at 11:30',
      'Sent 2 chat messages during the class (first at 11:40)',
    ]);
  });

  it('CSV import names the file; the teacher note is shown', () => {
    expect(
      buildEvidence({
        ...base,
        mode: 'CSV_IMPORT',
        session: { ...base.session, fileName: 'dbms-17-oct.csv' },
        record: { ...base.record, note: 'Not in class' },
      }),
    ).toEqual([
      'Imported as absent from dbms-17-oct.csv · class at 11:30',
      'Teacher’s note · “Not in class”',
    ]);
  });

  it('meeting: minutes, join/leave and the presence answer; teacher note shown', () => {
    const e = buildEvidence({
      ...base,
      mode: 'MEETING',
      session: { ...base.session, classMinutes: 55 },
      record: {
        ...base.record,
        status: 'REVIEW',
        decidedBy: 'TEACHER',
        note: 'Asked to confirm',
        totalMinutes: 28,
        joinAt: ist('11:00:00'),
        leaveAt: ist('11:29:00'),
        presenceCheck: 'MISSED',
      },
    });
    expect(e).toEqual([
      'In the call 28 of 55 min',
      'Joined 11:00 · left 11:29',
      'In the call but did not answer “I’m here”',
      'Changed by the teacher · “Asked to confirm”',
    ]);
  });

  it('meeting no-show', () => {
    expect(
      buildEvidence({
        ...base,
        mode: 'MEETING',
        record: { ...base.record, decidedBy: 'SYSTEM' },
      })[0],
    ).toBe('Never joined the meeting');
  });
});
