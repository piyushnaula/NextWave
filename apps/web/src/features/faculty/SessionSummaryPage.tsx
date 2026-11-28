import { useMutation } from '@tanstack/react-query';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { useMe } from '../../app/auth';
import { useOverlay } from '../../components/overlay';
import { ErrorBox, Spinner, StatTile } from '../../components/ui';
import { api, downloadFile } from '../../lib/api';
import { fmtShortDay, hhmm, hhmmss } from '../../lib/time';
import { modeLabel, useSessionView } from './sessionApi';


/** SessionSummary.html — finalized session, decision split, CSV preview, audit trail. */
export function SessionSummaryPage() {
  const { id } = useParams<{ id: string }>();
  const me = useMe();
  const { toast } = useOverlay();
  const view = useSessionView(id);
  const navigate = useNavigate();
  // Posts the result line into the section chat (server-built text; one post per session).
  const share = useMutation({
    mutationFn: () => api<{ conversationId: string; duplicate: boolean }>(`/attendance/sessions/${id}/share`, { method: 'POST' }),
    onSuccess: (r) =>
      toast(
        <span>
          {r.duplicate ? 'Already in the section chat.' : 'Summary posted to the section chat.'}{' '}
          <button type="button" onClick={() => navigate(`/chat/${r.conversationId}`)} style={{ border: 0, background: 'none', textDecoration: 'underline', cursor: 'pointer', font: 'inherit', color: 'inherit', padding: 0 }}>
            Open chat
          </button>
        </span>,
      ),
    onError: (e) => toast((e as Error).message, 'bad'),
  });
  if (view.isLoading) return <Spinner />;
  if (view.error || !view.data) return <ErrorBox error={view.error} onRetry={() => void view.refetch()} />;
  const v = view.data;
  // Whoever can still change it reviews it: the session's teacher, or the course head (the API lets
  // a head see only sessions of sections they manage, and lets them edit those). Admins only read.
  const canEdit = me.id === v.teacher.id || me.role === 'HEAD';
  if ((v.status === 'REVIEW' || v.status === 'UNLOCKED') && canEdit) return <Navigate to={`/faculty/attendance/${v.id}/review`} replace />;

  const roster = v.counts.roster || 1;
  const absent = v.counts.absent + v.counts.review;
  const segs = [
    { k: 'Present by system', n: v.stats.presentBySystem, bg: 'var(--lime)' },
    { k: 'Present by you', n: v.stats.presentByTeacher, bg: 'var(--ink)' },
    { k: 'Absent', n: absent, bg: 'var(--coral)' },
    { k: 'Excused', n: v.counts.excused, bg: '#fff' },
  ];
  const systemDecided = v.records.filter((r) => r.decidedBy === 'SYSTEM').length;
  const csvRows = [...v.records].sort((a, b) => (a.enrollmentId ?? '').localeCompare(b.enrollmentId ?? '')).slice(0, 6);
  const filename = `${v.subject.shortName.toLowerCase().replace(/[^a-z0-9]+/g, '')}_${v.section.year}${v.section.letter}_${new Date(v.opensAt).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })}.csv`;
  const isFinal = v.status === 'FINAL';
  const timeline = v.audit.map((a) => ({
    time: a.time,
    text: a.summary + (a.note ? ` · “${a.note}”` : ''),
    kind: a.action === 'attendance.finalize' ? 'final' : a.action === 'attendance.roll_call' || a.action === 'attendance.csv_import' ? 'start' : 'normal',
  }));

  return (
    <>
      <Link to="/faculty/sessions" className="mono" style={{ fontSize: 'var(--fs-xs)', fontWeight: 700, color: 'var(--muted)', textDecoration: 'none' }}>
        ← All sessions
      </Link>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16, margin: '8px 0 24px' }}>
        <div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {isFinal ? (
              <span className="badge b-ink" style={{ gap: 4 }}>
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true">
                  <rect x="5" y="11" width="14" height="10" rx="2" />
                  <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                </svg>
                final · locked
              </span>
            ) : (
              <span className="badge b-warn">{v.status.toLowerCase()}</span>
            )}
            <span className="chip">{modeLabel(v)}</span>
            {v.finalizedAt && (
              <span className="mono muted" style={{ fontSize: 'var(--fs-xs)' }}>
                finalized {hhmm(v.finalizedAt)} by {v.finalizedBy}
              </span>
            )}
          </div>
          <h1 style={{ fontSize: 'var(--fs-title)', fontWeight: 600, marginTop: 10 }}>
            {v.subject.shortName} · {v.section.name} is {isFinal ? <span className="hl">final.</span> : <span className="hl">in review.</span>}
          </h1>
          <p className="disp" style={{ marginTop: 6, fontSize: '1.125rem', fontStyle: 'italic', color: 'var(--ink-2)' }}>
            {isFinal ? 'Now only an appeal or an admin can change it — and both are logged.' : 'The teacher has not finalized this session yet.'}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-g"
            disabled={share.isPending}
            onClick={() => share.mutate()}
          >
            {share.isPending ? 'Posting…' : 'Copy summary to chat'}
          </button>
          <button type="button" className="btn btn-p" onClick={() => void downloadFile(`/attendance/sessions/${v.id}/export.csv`, filename).catch((e: Error) => toast(e.message, 'bad'))}>
            Download CSV
          </button>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(150px, 100%), 1fr))', gap: 16 }}>
        <StatTile label="Present" value={v.counts.present} />
        <StatTile label="Absent" value={absent} valueColor="var(--danger)" sub={v.counts.review ? `${v.counts.review} still review` : undefined} subTone="warn" />
        <StatTile label="Excused" value={v.counts.excused} />
        <StatTile label="Your edits" value={v.stats.edits} sub="all with notes" subTone="muted" />
        <StatTile label="Class at" value={hhmm(v.opensAt)} sub={v.fileName ?? fmtShortDay(v.opensAt)} subTone="muted" />
      </div>

      <section className="card" style={{ padding: 20, marginTop: 24 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
          <span className="label">How the {v.counts.roster} were decided</span>
          <span className="mono muted" style={{ fontSize: 'var(--fs-xs)' }}>
            system {systemDecided} · you {v.counts.roster - systemDecided}
          </span>
        </div>
        <div style={{ display: 'flex', height: 28, borderRadius: 10, border: '2px solid var(--ink)', overflow: 'hidden' }} role="img" aria-label={segs.map((s) => `${s.k} ${s.n}`).join(', ')}>
          {segs.map((s) => (s.n ? <div key={s.k} style={{ width: `${(s.n / roster) * 100}%`, background: s.bg, borderRight: '1px solid var(--ink)' }} /> : null))}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, marginTop: 10, fontSize: 'var(--fs-sm)' }}>
          {segs.map((s) => (
            <span key={s.k} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span style={{ width: 12, height: 12, borderRadius: 3, border: '1.5px solid var(--ink)', background: s.bg }} />
              {s.k} {s.n}
            </span>
          ))}
        </div>
      </section>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, marginTop: 24, alignItems: 'flex-start' }}>
        <section className="card" style={{ overflow: 'hidden', flex: '2 1 560px', minWidth: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '18px 20px 8px', flexWrap: 'wrap', gap: 8 }}>
            <span className="label">CSV preview · for the ERP</span>
            <span className="mono muted" style={{ fontSize: 'var(--fs-xs)' }}>
              {filename}
            </span>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table className="mono" style={{ width: '100%', minWidth: 820, borderCollapse: 'collapse', fontSize: 'var(--fs-xs)' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--line)', textAlign: 'left' }}>
                  {['enrollment_id', 'name', 'section', 'status', 'decided_by', 'reason', 'note'].map((h) => (
                    <th key={h} className="label" style={{ padding: '8px 12px' }}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {csvRows.map((r) => (
                  <tr key={r.studentId} className="row">
                    <td style={{ padding: '8px 12px' }}>{r.enrollmentId}</td>
                    <td style={{ padding: '8px 12px' }}>{r.name}</td>
                    <td style={{ padding: '8px 12px' }}>
                      {v.section.year}-{v.section.letter}
                    </td>
                    <td style={{ padding: '8px 12px', fontWeight: 700 }}>{r.status === 'PRESENT' ? 'PRESENT' : r.status === 'EXCUSED' ? 'EXCUSED' : 'ABSENT'}</td>
                    <td style={{ padding: '8px 12px' }}>{r.decidedBy}</td>
                    <td style={{ padding: '8px 12px' }}>{r.reasonCodes.join(';') || '—'}</td>
                    <td style={{ padding: '8px 12px' }}>{r.decidedBy === 'SYSTEM' ? '—' : (r.note ?? '—')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted" style={{ padding: '10px 20px', fontSize: 'var(--fs-xs)', borderTop: '1px solid var(--line)' }}>
            {v.counts.roster} rows · columns can match the ERP format in Admin settings
          </p>
        </section>
        <section className="card" style={{ padding: 20, flex: '1 1 320px', minWidth: 0 }}>
          <div className="label" style={{ marginBottom: 12 }}>
            Audit trail
          </div>
          <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
            {timeline.map((t, i) => (
              <li key={i} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 'var(--fs-sm)' }}>
                <span
                  aria-hidden="true"
                  style={{
                    marginTop: 4,
                    width: 10,
                    height: 10,
                    flex: 'none',
                    borderRadius: '50%',
                    border: '2px solid var(--ink)',
                    background: t.kind === 'start' ? 'var(--lime)' : t.kind === 'final' ? 'var(--ink)' : '#fff',
                  }}
                />
                <span className="mono muted" style={{ fontSize: 'var(--fs-2xs)', width: 62, flex: 'none' }}>
                  {t.time}
                </span>
                <span style={{ fontWeight: t.kind === 'final' ? 700 : 400 }}>{t.text}</span>
              </li>
            ))}
          </ol>
        </section>
      </div>
      <p className="mono muted" style={{ fontSize: 'var(--fs-2xs)', marginTop: 14 }}>
        Started {hhmmss(v.opensAt)} · closed {v.closedAt ? hhmmss(v.closedAt) : '—'}
      </p>
    </>
  );
}
