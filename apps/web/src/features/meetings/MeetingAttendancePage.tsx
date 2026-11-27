import type { MeetingAttendanceRow } from '@nextwave/shared';
import { TEACHER_NOTE_PRESETS } from '@nextwave/shared';
import { useQuery } from '@tanstack/react-query';
import { ReactNode, useState } from 'react';
import { Link } from 'react-router-dom';
import { Dialog, useOverlay } from '../../components/overlay';
import { ErrorBox, Segmented, ShowMoreBar, Spinner } from '../../components/ui';
import { api, downloadFile } from '../../lib/api';
import { useEditMeetingRecord, useFinalizeMeeting, useMeetingAttendance } from './attendanceApi';
import { stackTable } from '../../lib/stackTable';

type Filter = 'PRESENT' | 'REVIEW' | 'ABSENT' | 'GUEST';
/** Students per Show more step (58-student sections on phones). */
const ROWS_STEP = 15;
type NewStatus = 'PRESENT' | 'ABSENT' | 'EXCUSED';

const hms = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZone: 'Asia/Kolkata',
  });
const hm = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Kolkata',
  });

const BADGE: Record<string, string> = {
  PRESENT: 'b-ok',
  REVIEW: 'b-warn',
  ABSENT: 'b-bad',
  EXCUSED: 'b-mute',
  GUEST: 'b-mute',
  NOT_MARKED: 'b-mute',
};
const WORD: Record<string, string> = {
  PRESENT: 'present',
  REVIEW: 'review',
  ABSENT: 'absent',
  EXCUSED: 'excused',
  GUEST: 'guest',
  NOT_MARKED: 'waiting',
};

/** Which overrides a row offers (design: review → Present/Absent, absent → Present/Excused). */
function choices(r: MeetingAttendanceRow): NewStatus[] {
  switch (r.status) {
    case 'REVIEW':
      return ['PRESENT', 'ABSENT'];
    case 'ABSENT':
      return ['PRESENT', 'EXCUSED'];
    case 'EXCUSED':
      return ['PRESENT', 'ABSENT'];
    case 'PRESENT':
      // A system "present" is not overridden from here; a teacher's own call can be changed back.
      return r.decidedBy === 'SYSTEM' ? [] : ['ABSENT'];
    default:
      return [];
  }
}

function Timeline({
  segments,
  snapshotPct,
  guest,
}: {
  segments: [number, number][];
  snapshotPct: number | null;
  guest: boolean;
}) {
  return (
    <div
      style={{
        position: 'relative',
        height: 14,
        borderRadius: 4,
        background: 'rgba(21,22,28,.08)',
        minWidth: 180,
      }}
      aria-hidden="true"
    >
      {segments.map(([a, b]) => (
        <span
          key={`${a}-${b}`}
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: `${a}%`,
            width: `${Math.max(0.8, b - a)}%`,
            background: guest ? '#a19d90' : 'var(--ink)',
            borderRadius: 3,
          }}
        />
      ))}
      {snapshotPct != null && (
        <span
          style={{
            position: 'absolute',
            top: -3,
            bottom: -3,
            left: `${snapshotPct}%`,
            width: 2,
            background: 'var(--danger)',
          }}
        />
      )}
    </div>
  );
}

function Chip({ children }: { children: ReactNode }) {
  return (
    <span className="chip mono" style={{ fontSize: 'var(--fs-2xs)' }}>
      {children}
    </span>
  );
}

/**
 * MeetingAttendance — `/meetings/:id/attendance`. Host edits, head of the course edits, admin reads.
 * Same review / finalize / CSV / audit flow as roll call (shared session records).
 */
export function MeetingAttendancePage({
  meetingId,
  onBack,
  backLabel,
}: {
  meetingId: string;
  onBack?: () => void;
  backLabel: string;
}) {
  const q = useMeetingAttendance(meetingId);
  const { toast, confirm } = useOverlay();
  const [picked, setPicked] = useState<Filter | null>(null);
  // Long lists (a whole section absent) open short; Show more reveals the rest.
  const [limit, setLimit] = useState(ROWS_STEP);
  const setFilter = (f: Filter) => {
    setPicked(f);
    setLimit(ROWS_STEP);
  };
  const [pending, setPending] = useState<{ row: MeetingAttendanceRow; status: NewStatus } | null>(
    null,
  );
  const [note, setNote] = useState('');
  const settings = useQuery({
    queryKey: ['settings'],
    queryFn: () => api<{ facultyDefaults: { notePresets: string[] } }>('/me/settings'),
    staleTime: 60_000,
  });
  const v = q.data;
  const edit = useEditMeetingRecord(meetingId, v?.session?.id);
  const finalize = useFinalizeMeeting(meetingId, v?.session?.id);

  if (q.isLoading) return <Spinner label="Loading attendance…" />;
  if (q.error || !v) return <ErrorBox error={q.error} onRetry={() => void q.refetch()} />;

  const presets = settings.data?.facultyDefaults.notePresets ?? [...TEACHER_NOTE_PRESETS];
  const live = v.meeting.status === 'LIVE';
  const isFinal = v.session?.status === 'FINAL';
  const running = !!v.check && !v.check.decidedAt;
  // Review first (unresolved rows); when nothing needs review, open the first list with people in it.
  const firstNonEmpty =
    (['REVIEW', 'ABSENT', 'PRESENT', 'GUEST'] as Filter[]).find((f) =>
      v.rows.some((r) =>
        f === 'ABSENT' ? r.status === 'ABSENT' || r.status === 'EXCUSED' : r.status === f,
      ),
    ) ?? 'REVIEW';
  const filter: Filter = picked ?? firstNonEmpty;
  const shown = v.rows.filter((r) =>
    filter === 'ABSENT' ? r.status === 'ABSENT' || r.status === 'EXCUSED' : r.status === filter,
  );
  const counts: Record<Filter, number> = {
    PRESENT: v.counts.present,
    REVIEW: v.counts.review,
    ABSENT: v.counts.absent + v.counts.excused,
    GUEST: v.counts.guests,
  };
  const filters: Filter[] =
    v.rules?.showGuests === false
      ? ['PRESENT', 'REVIEW', 'ABSENT']
      : ['PRESENT', 'REVIEW', 'ABSENT', 'GUEST'];
  const back = onBack ? (
    <button
      type="button"
      className="mono"
      onClick={onBack}
      style={{
        fontSize: 'var(--fs-xs)',
        fontWeight: 700,
        border: 0,
        background: 'none',
        cursor: 'pointer',
        color: 'var(--ink)',
      }}
    >
      ← {backLabel}
    </button>
  ) : (
    <Link
      to="/faculty/meetings"
      className="mono"
      style={{ fontSize: 'var(--fs-xs)', fontWeight: 700, textDecoration: 'none' }}
    >
      ← {backLabel}
    </Link>
  );

  const save = () => {
    if (!pending) return;
    edit.mutate(
      { studentId: pending.row.studentId, status: pending.status, note: note.trim() },
      {
        onSuccess: () => {
          toast(`${pending.row.name} → ${WORD[pending.status]}`);
          setPending(null);
          setNote('');
        },
        onError: (e) => toast((e as Error).message, 'bad'),
      },
    );
  };

  return (
    <div style={{ minHeight: '100vh', background: 'var(--paper)' }}>
      <header
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 12,
          padding: '12px 20px',
          background: 'var(--surface)',
          borderBottom: '2px solid var(--ink)',
        }}
      >
        {back}
        <span style={{ width: 2, height: 20, background: 'rgba(21,22,28,.2)' }} />
        <span style={{ fontWeight: 700 }}>
          {[
            v.session?.subject && !v.meeting.title.startsWith(v.session.subject)
              ? v.session.subject
              : null,
            v.meeting.title,
            v.session?.section,
          ]
            .filter(Boolean)
            .join(' · ') || v.meeting.title}
        </span>
        <span className={`badge ${live ? 'b-warn' : 'b-mute'}`} style={{ marginLeft: 'auto' }}>
          {live
            ? 'meeting still live'
            : `ended${v.meeting.endedAt ? ` ${hm(v.meeting.endedAt)}` : ''}`}
        </span>
      </header>
      <main style={{ padding: '32px 24px', maxWidth: 1280, margin: '0 auto' }}>
        {v.unavailable && !v.session ? (
          <div className="card" style={{ padding: 28, textAlign: 'center' }}>
            <h1 style={{ fontSize: '2rem', fontWeight: 600 }}>No attendance for this meeting</h1>
            <p className="muted" style={{ marginTop: 8 }}>
              {v.unavailable}
            </p>
          </div>
        ) : !v.session ? (
          <div className="card" style={{ padding: 28, textAlign: 'center' }}>
            <h1 style={{ fontSize: '2rem', fontWeight: 600 }}>Attendance was not taken</h1>
            <p className="muted" style={{ marginTop: 8 }}>
              {live
                ? 'Use “Take attendance” in the meeting room to take a snapshot.'
                : 'Nobody took a snapshot during this class.'}
            </p>
          </div>
        ) : (
          <>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                alignItems: 'flex-end',
                gap: 16,
              }}
            >
              <div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                  <span
                    className={`badge ${isFinal ? 'b-ok' : v.counts.review ? 'b-warn' : 'b-mute'}`}
                  >
                    {isFinal
                      ? 'final'
                      : running
                        ? 'checking'
                        : v.counts.review
                          ? 'review'
                          : 'ready'}
                  </span>
                  {v.check && <Chip>snapshot {hms(v.check.startedAt)}</Chip>}
                  {v.rules && (
                    <Chip>
                      {v.rules.withCheck ? `presence check ${v.rules.answerS} s` : 'no pop-up'}
                    </Chip>
                  )}
                  {v.rules && <Chip>min stay {v.rules.shortStayBarMin} min</Chip>}
                  {v.check && v.check.runNo > 1 && <Chip>run {v.check.runNo}</Chip>}
                </div>
                <h1 style={{ fontSize: 'var(--fs-title)', fontWeight: 600, marginTop: 10 }}>
                  Meeting <span className="hl">attendance</span>
                </h1>
                <p
                  className="disp"
                  style={{ fontSize: '1.125rem', fontStyle: 'italic', color: 'var(--ink-2)', marginTop: 4 }}
                >
                  Who is really here comes from their GEHU login — never from a display name.
                </p>
              </div>
              <div style={{ display: 'flex', gap: 10 }}>
                <button
                  type="button"
                  className="btn btn-g"
                  onClick={() =>
                    void downloadFile(
                      `/attendance/sessions/${v.session!.id}/export.csv`,
                      'meeting-attendance.csv',
                    ).catch((e: Error) => toast(e.message, 'bad'))
                  }
                >
                  Export CSV
                </button>
                {v.canEdit && (
                  <button
                    type="button"
                    className="btn btn-p"
                    disabled={finalize.isPending || running}
                    title={running ? 'Wait for the presence check to finish' : undefined}
                    onClick={async () => {
                      const n = v.counts.review;
                      const ok = await confirm({
                        title: 'Finalize and lock this attendance?',
                        body: n
                          ? `${n} student${n === 1 ? ' is' : 's are'} still in “Review” and will count as absent until an appeal or an admin changes it.${live ? ' People who join later do not change a final session.' : ''}`
                          : `After this, only an appeal or an admin can change it — and both are logged.${live ? ' People who join later do not change a final session.' : ''}`,
                        confirmLabel: 'Finalize & lock',
                      });
                      if (ok)
                        finalize.mutate(undefined, {
                          onSuccess: () => toast('Attendance is final.'),
                          onError: (e) => toast((e as Error).message, 'bad'),
                        });
                    }}
                  >
                    Finalize &amp; lock
                  </button>
                )}
              </div>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(min(150px, 100%), 1fr))',
                gap: 14,
                marginTop: 22,
              }}
            >
              {(
                [
                  ['On roster', v.counts.roster, null, undefined],
                  [
                    'Present',
                    v.counts.present,
                    v.rules?.withCheck ? 'in call + said “I’m here”' : 'in the call',
                    undefined,
                  ],
                  ['Needs review', v.counts.review, null, '#8a5a00'],
                  [
                    'Absent',
                    v.counts.absent,
                    v.counts.excused ? `${v.counts.excused} excused` : 'never joined',
                    'var(--danger)',
                  ],
                  ['Guests', v.counts.guests, 'not counted', undefined],
                ] as const
              ).map(([label, n, cap, color]) => (
                <div key={label} className="stat">
                  <div className="label">{label}</div>
                  <div className="num" style={color ? { color } : undefined}>
                    {n}
                  </div>
                  {cap && (
                    <div className="mono muted" style={{ fontSize: 'var(--fs-2xs)' }}>
                      {cap}
                    </div>
                  )}
                </div>
              ))}
            </div>

            {v.rules && (
              <div
                className="soft"
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '8px 18px',
                  alignItems: 'center',
                  marginTop: 18,
                  padding: '12px 16px',
                  border: '1px solid var(--line)',
                  borderRadius: 18,
                  fontSize: 'var(--fs-sm)',
                }}
              >
                <span className="label">Rules used</span>
                {v.rules.withCheck ? (
                  <>
                    <span>
                      In call at snapshot + answered → <strong>present</strong>
                    </span>
                    <span>
                      In call, no answer → <strong>review</strong>
                    </span>
                  </>
                ) : (
                  <span>
                    In call at snapshot → <strong>present</strong>
                  </span>
                )}
                <span>
                  Left, but here ≥ {v.rules.leftEarlyPct}% → <strong>review</strong>
                </span>
                <span>
                  Stayed &lt; {v.rules.shortStayBarMin} min → <strong>review</strong>
                </span>
                <span>
                  Never joined → <strong>absent</strong>
                </span>
              </div>
            )}

            <section className="card" style={{ marginTop: 20, overflow: 'hidden' }}>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 10,
                  padding: '16px 18px',
                }}
              >
                <Segmented
                  label="Filter by status"
                  value={filter}
                  onChange={setFilter}
                  options={filters.map((f) => ({ value: f, label: `${f === 'GUEST' ? 'Guests' : f[0] + f.slice(1).toLowerCase()} ${counts[f]}` }))}
                />
                <div
                  className="mono muted"
                  style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 'var(--fs-2xs)' }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <span
                      style={{ width: 18, height: 8, background: 'var(--ink)', borderRadius: 2 }}
                    />
                    in call
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ width: 2, height: 12, background: 'var(--danger)' }} />
                    snapshot
                  </span>
                  {v.window && (
                    <span>
                      {hm(v.window.start)} → {hm(v.window.end)}
                    </span>
                  )}
                </div>
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table className="tbl-stack" ref={stackTable}
                  style={{ width: '100%', minWidth: 760, borderCollapse: 'collapse', fontSize: '0.875rem' }}
                >
                  <thead>
                    <tr className="label" style={{ textAlign: 'left' }}>
                      {[
                        'Student',
                        'Time in call',
                        'Minutes',
                        '“I’m here”',
                        'Status · why',
                        'Change',
                      ].map((h) => (
                        <th
                          key={h} data-nolabel={h === 'Student' ? '' : undefined}
                          style={{
                            padding: '8px 18px',
                            borderBottom: '1px solid var(--line)',
                            fontWeight: 700,
                          }}
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {shown.length === 0 ? (
                      <tr>
                        <td
                          colSpan={6}
                          className="muted"
                          style={{ padding: '18px', textAlign: 'center' }}
                        >
                          No one in this list.
                        </td>
                      </tr>
                    ) : (
                      shown.slice(0, limit).map((r) => {
                        const opts = v.canEdit ? choices(r) : [];
                        return (
                          <tr
                            key={r.studentId}
                            style={{
                              borderBottom: '1px solid var(--line)',
                              background: r.status === 'GUEST' ? '#f4f2ea' : undefined,
                            }}
                          >
                            <td style={{ padding: '10px 18px' }}>
                              <div style={{ fontWeight: 600 }}>{r.name}</div>
                              <div className="mono muted" style={{ fontSize: 'var(--fs-2xs)' }}>
                                {[r.enrollmentId, r.meta].filter(Boolean).join(' · ')}
                              </div>
                            </td>
                            <td style={{ padding: '10px 18px', width: 200 }}>
                              <Timeline
                                segments={r.segments}
                                snapshotPct={v.window?.snapshotPct ?? null}
                                guest={r.status === 'GUEST'}
                              />
                            </td>
                            <td className="mono" style={{ padding: '10px 18px', fontWeight: 700 }}>
                              {r.totalMinutes}
                            </td>
                            <td
                              className="mono"
                              style={{
                                padding: '10px 18px',
                                fontSize: 'var(--fs-xs)',
                                fontWeight: 700,
                                color:
                                  r.presenceCheck === 'ANSWERED'
                                    ? 'var(--ok)'
                                    : r.presenceCheck === 'MISSED'
                                      ? 'var(--danger)'
                                      : 'var(--muted)',
                              }}
                            >
                              {r.presenceCheck === 'ANSWERED'
                                ? `✓ ${r.answeredInS ?? '?'} s`
                                : r.presenceCheck === 'MISSED'
                                  ? 'no answer'
                                  : '—'}
                            </td>
                            <td style={{ padding: '10px 18px' }}>
                              <span className={`badge ${BADGE[r.status]}`}>{WORD[r.status]}</span>
                              <div className="muted" style={{ fontSize: 'var(--fs-xs)', marginTop: 4 }}>
                                {r.reason}
                              </div>
                            </td>
                            <td style={{ padding: '10px 18px' }}>
                              {opts.length ? (
                                <div style={{ display: 'flex', gap: 6 }}>
                                  {opts.map((s) => (
                                    <button
                                      key={s}
                                      type="button"
                                      className="btn btn-g btn-sm"
                                      onClick={() => setPending({ row: r, status: s })}
                                      aria-label={`Mark ${r.name} ${WORD[s]}`}
                                    >
                                      {s[0] + s.slice(1).toLowerCase()}
                                    </button>
                                  ))}
                                </div>
                              ) : (
                                <span className="mono muted" style={{ fontSize: 'var(--fs-2xs)' }}>
                                  {r.status === 'GUEST'
                                    ? ''
                                    : r.decidedBy === 'SYSTEM'
                                      ? 'system'
                                      : r.decidedBy
                                        ? r.decidedBy.toLowerCase()
                                        : ''}
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
              {shown.length > ROWS_STEP && (
                <ShowMoreBar
                  shown={Math.min(limit, shown.length)}
                  total={shown.length}
                  noun="students"
                  step={ROWS_STEP}
                  onLess={() => setLimit(ROWS_STEP)}
                  onAll={() => setLimit(shown.length)}
                  onMore={() => setLimit((n) => n + ROWS_STEP)}
                />
              )}
            </section>
            <p className="muted" style={{ fontSize: 'var(--fs-xs)', marginTop: 12 }}>
              Same review, finalize, audit and appeal flow as roll call. Both are saved in one
              place, so reports treat them the same.
            </p>
          </>
        )}
      </main>

      <Dialog
        open={!!pending}
        onClose={() => setPending(null)}
        title={pending ? `${pending.row.name} → ${WORD[pending.status]}` : ''}
        labelledBy="edit-title"
        width={440}
      >
        <p className="muted" style={{ fontSize: '0.875rem' }}>
          Add a short reason. It is saved in the audit log and shown to the student.
        </p>
        <select
          className="input"
          style={{ marginTop: 10 }}
          value=""
          onChange={(e) => e.target.value && setNote(e.target.value)}
          aria-label="Pick a reason"
        >
          <option value="">Pick a reason…</option>
          {presets.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
        <input
          className="input"
          style={{ marginTop: 8 }}
          maxLength={200}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Or write one"
          aria-label="Reason"
        />
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 16 }}>
          <button type="button" className="btn btn-g" onClick={() => setPending(null)}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-p"
            disabled={!note.trim() || edit.isPending}
            onClick={save}
          >
            Save
          </button>
        </div>
      </Dialog>
    </div>
  );
}
