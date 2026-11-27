/**
 * "System data" next to a student's appeal (Appeals design). Pure: built from what we already
 * store for the class — how the mark was recorded, the record's evidence and chat activity during
 * the class window — and phrased as plain facts, never as a verdict.
 */

export interface EvidenceInput {
  mode: 'ROLL_CALL' | 'CSV_IMPORT' | 'MEETING';
  session: {
    opensAt: Date;
    classMinutes: number | null;
    /** CSV imports: the uploaded file's name. */
    fileName: string | null;
  };
  record: {
    status: string;
    decidedBy: string;
    note: string | null;
    totalMinutes: number | null;
    presenceCheck: 'ANSWERED' | 'MISSED' | 'NOT_ASKED';
    joinAt: Date | null;
    leaveAt: Date | null;
  };
  chat: { count: number; firstAt: Date | null };
}

const hm = (d: Date) =>
  d.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Kolkata',
  });
const r = (n: number) => Math.round(n);
const word = (status: string) => (status === 'REVIEW' ? 'in review' : status.toLowerCase());

export function buildEvidence(e: EvidenceInput): string[] {
  const out: string[] = [];

  if (e.mode === 'MEETING') {
    const minutes = e.record.totalMinutes ?? 0;
    if (!minutes && !e.record.joinAt) out.push('Never joined the meeting');
    else {
      out.push(
        `In the call ${r(minutes)}${e.session.classMinutes ? ` of ${e.session.classMinutes}` : ''} min`,
      );
      if (e.record.joinAt)
        out.push(
          `Joined ${hm(e.record.joinAt)}${e.record.leaveAt ? ` · left ${hm(e.record.leaveAt)}` : ' · stayed to the end'}`,
        );
    }
    out.push(
      e.record.presenceCheck === 'ANSWERED'
        ? 'Answered “I’m here”'
        : e.record.presenceCheck === 'MISSED'
          ? 'In the call but did not answer “I’m here”'
          : 'Was not asked “I’m here”',
    );
  } else if (e.mode === 'CSV_IMPORT') {
    out.push(
      `Imported as ${word(e.record.status)} from ${e.session.fileName ?? 'a CSV file'} · class at ${hm(e.session.opensAt)}`,
    );
  } else {
    out.push(`Marked ${word(e.record.status)} in roll call · class at ${hm(e.session.opensAt)}`);
  }

  if (e.chat.count && e.chat.firstAt)
    out.push(
      `Sent ${e.chat.count} chat message${e.chat.count === 1 ? '' : 's'} during the class (first at ${hm(e.chat.firstAt)})`,
    );

  if (e.record.decidedBy === 'TEACHER' && e.record.note)
    out.push(
      e.mode === 'MEETING'
        ? `Changed by the teacher · “${e.record.note}”`
        : `Teacher’s note · “${e.record.note}”`,
    );
  return out;
}
