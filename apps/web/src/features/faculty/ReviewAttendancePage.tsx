import { Ev, TEACHER_NOTE_PRESETS } from '@nextwave/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { useOverlay } from '../../components/overlay';
import { Badge, BadgeTone, EmptyState, ErrorBox, ShowMoreBar, Spinner, TabPills } from '../../components/ui';
import { api, ApiError, downloadFile } from '../../lib/api';
import { emitAck, getSocket } from '../../lib/socket';
import { fmtShortDay, hhmm } from '../../lib/time';
import { useSettings } from '../settings/SettingsPage';
import { modeLabel, SessionRecord, SessionView, useSessionView } from './sessionApi';

type Tab = 'PRESENT' | 'REVIEW' | 'ABSENT' | 'EXCUSED';
const TONE: Record<SessionRecord['status'], BadgeTone> = { PRESENT: 'ok', REVIEW: 'warn', ABSENT: 'bad', EXCUSED: 'mute', NOT_MARKED: 'mute' };
/** Students per "Show more" step (keeps the phone layout short; desktop scrolls inside the card). */
const PAGE = 15;

/** /faculty/review — the "Review" nav item opens the oldest session that still needs decisions. */
export function ReviewQueueRedirect() {
  // The answer changes with every finalize, so a cached one is never trusted: this asks again
  // on each visit and waits for that answer. Navigating on cached data reopened the session
  // that had just been finalized (review M30).
  const q = useQuery({
    queryKey: ['att', 'next-review'],
    queryFn: () => api<{ sessionId: string | null }>('/attendance/review/next'),
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: 'always',
  });
  if (q.isFetching || (!q.isFetchedAfterMount && !q.error)) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} onRetry={() => void q.refetch()} />;
  if (q.data?.sessionId) return <Navigate to={`/faculty/attendance/${q.data.sessionId}/review`} replace />;
  return (
    <>
      <h1 style={{ fontSize: 'var(--fs-title)' }}>
        Nothing to <span className="hl">review.</span>
      </h1>
      <p className="disp" style={{ marginTop: 8, fontSize: '1.125rem', fontStyle: 'italic', color: 'var(--ink-2)' }}>
        Every session is final. A roll call, CSV import or meeting check you save shows up here until you finalize it.
      </p>
      <Link to="/faculty/sessions" className="btn btn-g" style={{ marginTop: 18 }}>
        All sessions
      </Link>
    </>
  );
}

/** ReviewAttendance.html — Human-in-the-Loop. */
export function ReviewAttendancePage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { confirm, toast } = useOverlay();
  const view = useSessionView(id);
  const { q: settings } = useSettings();
  // Default tab: "Needs review" when the system left unsure cases (meetings), else Absent.
  const [picked, setPicked] = useState<Tab | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [errs, setErrs] = useState<Record<string, boolean>>({});
  const [limit, setLimit] = useState(PAGE);
  const [find, setFind] = useState('');
  // Every edit needs a note picked from this list. A teacher can delete all presets in
  // Settings, and an empty list would block every edit, so it falls back to the built-in ones.
  const saved = settings.data?.facultyDefaults.notePresets;
  const presets = saved?.length ? saved : [...TEACHER_NOTE_PRESETS];

  // Live updates while a meeting check is deciding / when another device edits.
  useEffect(() => {
    if (!id) return;
    const s = getSocket();
    const sub = () => void emitAck(Ev.attendanceSubscribe, { sessionId: id }).catch(() => undefined);
    sub();
    const refresh = (p: { sessionId: string }) => p.sessionId === id && void qc.invalidateQueries({ queryKey: ['att', 'session', id] });
    s.on(Ev.attendanceUpdate, refresh);
    s.on('connect', sub);
    return () => {
      s.off(Ev.attendanceUpdate, refresh);
      s.off('connect', sub);
    };
  }, [id, qc]);

  const setData = (v: SessionView) => qc.setQueryData(['att', 'session', id], v);
  /**
   * After any change here, everything else built from attendance is out of date: the sessions
   * list, the "next to review" pointer, the summary page, the faculty home ("to review" count).
   * This session's own query is skipped because the mutation just returned its fresh state.
   */
  const applied = (v: SessionView) => {
    setData(v);
    void qc.invalidateQueries({
      queryKey: ['att'],
      predicate: (query) => !(query.queryKey[1] === 'session' && query.queryKey[2] === id),
    });
    void qc.invalidateQueries({ queryKey: ['faculty-dashboard'] });
    void qc.invalidateQueries({ queryKey: ['badges'] });
  };
  const edit = useMutation({
    mutationFn: ({ studentId, status, note }: { studentId: string; status: Tab; note: string }) =>
      api<SessionView>(`/attendance/sessions/${id}/records/${studentId}`, { method: 'PATCH', body: { status, note } }),
    onSuccess: (v, vars) => {
      applied(v);
      setNotes((n) => ({ ...n, [vars.studentId]: '' }));
    },
    onError: (e) => toast(e instanceof ApiError ? e.message : 'Could not save.', 'bad'),
  });
  const finalize = useMutation({
    mutationFn: () => api<SessionView>(`/attendance/sessions/${id}/finalize`, { method: 'POST' }),
    onSuccess: (v) => {
      applied(v);
      navigate(`/faculty/attendance/${id}`);
    },
    onError: (e) => toast(e.message, 'bad'),
  });

  if (view.isLoading) return <Spinner />;
  if (view.error || !view.data) return <ErrorBox error={view.error} onRetry={() => void view.refetch()} />;
  const v = view.data;
  if (v.status === 'FINAL') return <Navigate to={`/faculty/attendance/${v.id}`} replace />;

  const count = (st: Tab) => v.records.filter((r) => r.status === st).length;
  const tab: Tab = picked ?? (count('REVIEW') ? 'REVIEW' : 'ABSENT');
  const setTab = setPicked;
  const needle = find.trim().toLowerCase();
  const rows = v.records.filter(
    (r) => r.status === tab && (!needle || r.name.toLowerCase().includes(needle) || (r.enrollmentId ?? '').toLowerCase().includes(needle)),
  );
  const nReview = count('REVIEW');
  const myLog = v.audit.filter((a) => a.action.startsWith('attendance.record'));

  const change = (r: SessionRecord, status: Tab) => {
    const note = notes[r.studentId];
    if (!note) return setErrs((e) => ({ ...e, [r.studentId]: true }));
    edit.mutate({ studentId: r.studentId, status, note });
  };

  return (
    <>
      <Link to="/faculty/sessions" className="mono" style={{ fontSize: 'var(--fs-xs)', fontWeight: 700, color: 'var(--muted)', textDecoration: 'none' }}>
        ← All sessions
      </Link>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16, margin: '8px 0 22px' }}>
        <div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Badge tone={v.status === 'UNLOCKED' ? 'bad' : 'warn'}>{v.status === 'UNLOCKED' ? 'unlocked' : 'review'}</Badge>
            <span className="chip">{modeLabel(v)}</span>
            {v.fileName && <span className="chip">{v.fileName}</span>}
            <span className="chip">class at {hhmm(v.opensAt)}</span>
          </div>
          <h1 style={{ fontSize: 'var(--fs-title)', fontWeight: 600, marginTop: 10 }}>
            {v.subject.shortName} · {v.section.name} · <span className="hl">{fmtShortDay(v.opensAt, false)}</span>
          </h1>
          <p className="disp" style={{ marginTop: 6, fontSize: '1.125rem', fontStyle: 'italic', color: 'var(--ink-2)' }}>
            {v.mode === 'MEETING' ? 'The system sorted everyone. You spend time only on the unsure ones.' : 'Check the marks, fix anyone with a note, then finalize.'}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-g" onClick={() => void downloadFile(`/attendance/sessions/${v.id}/export.csv`, 'attendance.csv').catch((e: Error) => toast(e.message, 'bad'))}>
            Export CSV
          </button>
          <button
            type="button"
            className="btn btn-p"
            disabled={finalize.isPending}
            onClick={async () => {
              const ok = await confirm({
                title: 'Finalize and lock this session?',
                body: nReview
                  ? `${nReview} student${nReview === 1 ? ' is' : 's are'} still in “Review” and will count as absent until an appeal or an admin changes it.`
                  : 'After this, only an appeal or an admin can change it — and both are logged.',
                confirmLabel: 'Finalize & lock',
              });
              if (ok) finalize.mutate();
            }}
          >
            Finalize &amp; lock
          </button>
        </div>
      </div>
      {v.status === 'UNLOCKED' && v.unlockReason && (
        <div className="callout bad" style={{ marginBottom: 12 }}>
          The admin unlocked this session: “{v.unlockReason}”. Make your changes and finalize again.
        </div>
      )}
      {nReview > 0 ? (
        <div className="callout warn" style={{ marginBottom: 18 }}>
          {nReview} student{nReview === 1 ? '' : 's'} still need{nReview === 1 ? 's' : ''} your decision. If you finalize now, they stay “Review” and count as absent until changed.
        </div>
      ) : (
        <div className="callout ok" style={{ marginBottom: 18, fontWeight: 600 }}>
          All clear — nothing needs your decision. You can finalize.
        </div>
      )}
      <TabPills
        label="Status"
        value={tab}
        onChange={(t) => (setTab(t), setLimit(PAGE))}
        style={{ marginBottom: 16 }}
        options={[
          { value: 'PRESENT', label: 'Present', count: count('PRESENT') },
          { value: 'REVIEW', label: 'Needs review', count: nReview },
          { value: 'ABSENT', label: 'Absent', count: count('ABSENT') },
          { value: 'EXCUSED', label: 'Excused', count: count('EXCUSED') },
        ]}
      />
      {/* Both columns share one height on wide screens: the student list and the audit log
          scroll inside their cards instead of making one side longer than the other. */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'stretch' }}>
        <section className="card panel" style={{ flex: '2 1 560px', minWidth: 0, ['--panel-h' as string]: 'clamp(460px, calc(100vh - 300px), 720px)' }}>
          <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)' }}>
            <input
              className="input input-sm"
              type="search"
              placeholder="Find a student by name or enrollment ID"
              aria-label="Find a student in this list"
              value={find}
              onChange={(e) => (setFind(e.target.value), setLimit(PAGE))}
            />
          </div>
          <div className="panel-body">
            {rows.length === 0 ? (
              <EmptyState title={needle ? 'No match' : 'Nobody here'}>
                {needle ? `Nobody in this list matches “${find.trim()}”.` : tab === 'REVIEW' ? 'No unsure cases left.' : 'No students with this status.'}
              </EmptyState>
            ) : (
              <ul>
                {rows.slice(0, limit).map((r) => (
                  <li key={r.studentId} className="row" style={{ padding: '10px 18px', display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
                    <div style={{ flex: '1 1 260px', minWidth: 0 }}>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 700 }}>{r.name}</span>
                        <span className="mono muted" style={{ fontSize: 'var(--fs-xs)' }}>
                          {r.enrollmentId}
                        </span>
                        <Badge tone={TONE[r.status]}>{r.status.toLowerCase()}</Badge>
                        <span className="mono muted" style={{ fontSize: 'var(--fs-2xs)' }}>
                          {r.decidedBy === 'SYSTEM' ? 'system' : r.decidedBy === 'TEACHER' ? 'by you' : r.decidedBy.toLowerCase()}
                        </span>
                      </div>
                      <div style={{ fontSize: 'var(--fs-sm)', marginTop: 2, color: 'var(--ink-2)' }}>{r.reason}</div>
                      {r.note && r.decidedBy !== 'SYSTEM' && (
                        <div className="mono" style={{ fontSize: 'var(--fs-xs)', marginTop: 4, color: 'var(--blue-ink)' }}>
                          note: {r.note}
                        </div>
                      )}
                      {errs[r.studentId] && <div style={{ fontSize: 'var(--fs-xs)', marginTop: 4, color: 'var(--danger)', fontWeight: 600 }}>Pick a note first — every change needs a reason.</div>}
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                      <select
                        className="sel"
                        aria-label={`Note for ${r.name}`}
                        value={notes[r.studentId] ?? ''}
                        onChange={(e) => {
                          setNotes((n) => ({ ...n, [r.studentId]: e.target.value }));
                          setErrs((x) => ({ ...x, [r.studentId]: false }));
                        }}
                      >
                        <option value="">Note…</option>
                        {presets.map((p) => (
                          <option key={p}>{p}</option>
                        ))}
                      </select>
                      {r.status !== 'PRESENT' && (
                        <button type="button" className="btn btn-m btn-sm" disabled={edit.isPending} onClick={() => change(r, 'PRESENT')}>
                          Present
                        </button>
                      )}
                      {r.status !== 'ABSENT' && (
                        <button type="button" className="btn btn-g btn-sm" disabled={edit.isPending} onClick={() => change(r, 'ABSENT')}>
                          Absent
                        </button>
                      )}
                      {r.status !== 'EXCUSED' && (
                        <button type="button" className="btn btn-g btn-sm" disabled={edit.isPending} onClick={() => change(r, 'EXCUSED')}>
                          Excused
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {rows.length > PAGE && (
            <ShowMoreBar
              shown={Math.min(limit, rows.length)}
              total={rows.length}
              noun="students"
              step={PAGE}
              onLess={() => setLimit(PAGE)}
              onAll={() => setLimit(rows.length)}
              onMore={() => setLimit((l) => l + PAGE)}
            />
          )}
        </section>
        <aside style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 18 }}>
          <AddByHand sessionId={v.id} presets={presets} onDone={applied} />
          <section className="card" style={{ padding: 18 }}>
            <div className="label" style={{ marginBottom: 10 }}>
              Session numbers
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 6, fontSize: '0.875rem' }}>
              <span>On roster</span>
              <span className="mono" style={{ fontWeight: 700 }}>
                {v.stats.roster}
              </span>
              <span>Present</span>
              <span className="mono" style={{ fontWeight: 700 }}>
                {v.counts.present}
              </span>
              <span>Absent</span>
              <span className="mono" style={{ fontWeight: 700 }}>
                {v.counts.absent}
              </span>
              <span>Changes after saving</span>
              <span className="mono" style={{ fontWeight: 700 }}>
                {v.stats.edits}
              </span>
            </div>
          </section>
          {/* Takes the rest of the column's height; the log scrolls when it gets long. */}
          <section className="card" style={{ overflow: 'hidden', flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            <div className="label" style={{ padding: '18px 18px 6px' }}>
              Your changes · audit log
            </div>
            {myLog.length === 0 ? (
              <p className="muted" style={{ padding: '8px 18px 16px', fontSize: 'var(--fs-sm)' }}>
                No changes yet. Every change is saved with your note.
              </p>
            ) : (
              <ul className="fill-scroll">
                {[...myLog].reverse().map((l, i) => (
                  <li key={i} className="row pop" style={{ padding: '10px 18px', fontSize: 'var(--fs-sm)' }}>
                    <span className="mono muted" style={{ fontSize: 'var(--fs-2xs)' }}>
                      {l.time.slice(0, 5)}
                    </span>{' '}
                    · {l.summary}
                    {l.note ? ` (“${l.note}”)` : ''}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </>
  );
}

function AddByHand({ sessionId, presets, onDone }: { sessionId: string; presets: string[]; onDone: (v: SessionView) => void }) {
  const { toast } = useOverlay();
  const [q, setQ] = useState('');
  const [pick, setPick] = useState<{ id: string; name: string } | null>(null);
  // The presets arrive after the first render (settings load) and can change later, so the
  // default is derived from the current list instead of being frozen in state: a choice the
  // teacher made is kept while it is still in the list, otherwise the list's default applies.
  const [chosen, setChosen] = useState<string | null>(null);
  const note = chosen != null && presets.includes(chosen) ? chosen : (presets[1] ?? presets[0] ?? '');
  const setNote = setChosen;
  const results = useQuery({
    queryKey: ['att', 'roster-search', sessionId, q],
    queryFn: () => api<{ id: string; name: string; enrollmentId: string | null; status: string | null }[]>(`/attendance/sessions/${sessionId}/roster-search`, { query: { q } }),
    enabled: q.trim().length >= 2 && !pick,
  });
  const add = useMutation({
    mutationFn: (status: string) => api<SessionView>(`/attendance/sessions/${sessionId}/records`, { body: { studentId: pick!.id, status, note } }),
    onSuccess: (v) => {
      onDone(v);
      toast(`${pick!.name} saved.`);
      setPick(null);
      setQ('');
    },
    onError: (e) => toast(e.message, 'bad'),
  });
  return (
    <section className="card" style={{ padding: 18 }}>
      <div className="label" style={{ marginBottom: 10 }}>
        Add a student by hand
      </div>
      {!pick ? (
        <>
          <input className="input" placeholder="Name or enrollment ID" aria-label="Find student" value={q} onChange={(e) => setQ(e.target.value)} />
          {results.data && (
            <ul style={{ marginTop: 8 }}>
              {results.data.length === 0 && <li className="muted" style={{ fontSize: 'var(--fs-sm)', padding: '6px 0' }}>No student in this section matches.</li>}
              {results.data.map((r) => (
                <li key={r.id}>
                  <button type="button" className="row" onClick={() => setPick(r)} style={{ width: '100%', textAlign: 'left', background: 'none', border: 0, borderBottom: '1px solid var(--line)', padding: '8px 0', cursor: 'pointer', fontSize: '0.875rem' }}>
                    <b>{r.name}</b> <span className="mono muted" style={{ fontSize: 'var(--fs-xs)' }}>{r.enrollmentId}</span>{' '}
                    <span className="muted" style={{ fontSize: 'var(--fs-xs)' }}>
                      · {r.status ? r.status.toLowerCase().replace('not_marked', 'waiting') : 'no record'}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="muted" style={{ fontSize: 'var(--fs-xs)', marginTop: 6 }}>
            For a student who joined the section after this class was saved.
          </p>
        </>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontWeight: 700 }}>{pick.name}</div>
          <select className="sel" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Note">
            {presets.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-m btn-sm" disabled={add.isPending} onClick={() => add.mutate('PRESENT')}>
              Present
            </button>
            <button type="button" className="btn btn-g btn-sm" disabled={add.isPending} onClick={() => add.mutate('EXCUSED')}>
              Excused
            </button>
            <button type="button" className="btn btn-g btn-sm" onClick={() => setPick(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
