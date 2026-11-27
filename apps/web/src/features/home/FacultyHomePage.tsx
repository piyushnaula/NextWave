import type { FacultyDashboard } from '@nextwave/shared';
import { Link } from 'react-router-dom';
import { Badge, ErrorBox, PageHeader, Spinner, StatTile } from '../../components/ui';
import { modeLabel } from '../faculty/sessionApi';
import { useFacultyDashboard } from '../reports/reportsApi';
import { stackTable } from '../../lib/stackTable';

const IST = 'Asia/Kolkata';
const greeting = () => {
  const h = Number(
    new Date().toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: IST }),
  );
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};
const age = (h: number | null) =>
  h == null
    ? 'none waiting'
    : h < 1
      ? 'oldest under an hour'
      : h < 24
        ? `oldest ${h} h`
        : `oldest ${Math.floor(h / 24)} day${h < 48 ? '' : 's'}`;
const KIND: Record<FacultyDashboard['today'][number]['kind'], string> = {
  IN_PERSON: 'in person',
  ONLINE: 'online',
  LAB: 'lab',
};

function when(iso: string) {
  const d = new Date(iso);
  const key = (x: Date) => x.toLocaleDateString('en-CA', { timeZone: IST });
  const t = d.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: IST,
  });
  return key(d) === key(new Date())
    ? `Today ${t}`
    : `${d.toLocaleDateString('en-GB', { weekday: 'short', timeZone: IST })} ${t}`;
}
/** Sessions open by status: review → the review screen, otherwise the summary; meetings → their page. */
const sessionLink = (s: FacultyDashboard['recent'][number]) =>
  s.mode === 'MEETING' && s.meetingId
    ? `/meetings/${s.meetingId}/attendance`
    : s.status === 'REVIEW' || s.status === 'UNLOCKED'
      ? `/faculty/attendance/${s.id}/review`
      : `/faculty/attendance/${s.id}`;

/** FacultyHome — `/faculty`. */
export function FacultyHomePage() {
  const q = useFacultyDashboard();
  if (q.isLoading) return <Spinner />;
  if (q.error || !q.data) return <ErrorBox error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data;
  const st = d.stats;
  const last = d.recent[0];

  return (
    <>
      <PageHeader
        before="Attendance in under a "
        highlight="minute."
        subtitle={`${greeting()}, ${d.greetingName}. You teach ${d.today.length || 'no'} class${d.today.length === 1 ? '' : 'es'} today. You always have the final say.`}
        actions={
          <>
            <Link to="/announcements/new" className="btn btn-g">
              Post announcement
            </Link>
            <Link to="/faculty/attendance/new" className="btn btn-p">
              Take attendance
            </Link>
          </>
        }
      />
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(170px, 100%), 1fr))',
          gap: 16,
        }}
      >
        <StatTile
          label="Classes recorded this week"
          value={st.sessionsThisWeek}
          sub={`${st.rollCallThisWeek} roll call · ${st.csvThisWeek} CSV · ${st.meetingThisWeek} meeting`}
          subTone="muted"
        />
        <StatTile
          label="Needs review"
          value={st.review}
          valueColor={st.review ? 'var(--warn)' : undefined}
          sub={
            st.review
              ? `in ${st.reviewSessions} session${st.reviewSessions === 1 ? '' : 's'}`
              : 'all decided'
          }
          subTone="muted"
        />
        <StatTile
          label="Open appeals"
          value={st.openAppeals}
          sub={age(st.oldestAppealH)}
          subTone="muted"
        />
        <StatTile
          label={`Below ${d.limit}%`}
          value={st.belowLimit}
          valueColor={st.belowLimit ? 'var(--danger)' : undefined}
          sub="students · my sections"
          subTone="muted"
        />
      </div>

      <div className="label" style={{ margin: '24px 0 12px' }}>
        Today · from your timetable
      </div>
      {d.today.length === 0 ? (
        <p className="muted">No classes on your timetable today.</p>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))',
            gap: 16,
          }}
        >
          {d.today.map((t) => (
            <div
              key={`${t.start}-${t.sectionId}-${t.subjectId}`}
              className="card"
              style={{
                padding: 18,
                background: t.now ? '#f1fcc0' : undefined,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div
                style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
              >
                <span className="mono" style={{ fontWeight: 700, fontSize: 'var(--fs-sm)' }}>
                  {t.start} – {t.end}
                </span>
                {t.now ? <Badge tone="ok">now</Badge> : <Badge tone="mute">{KIND[t.kind]}</Badge>}
              </div>
              <div className="disp" style={{ fontSize: 'var(--fs-card-title)', fontWeight: 600 }}>
                {t.subject}
              </div>
              <div className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
                {t.sectionLabel} · {t.students} students
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {t.kind === 'ONLINE' ? (
                  <span className="chip">meeting</span>
                ) : (
                  <>
                    {t.room && <span className="chip">{t.room}</span>}
                    {t.takenSessionId && <span className="chip">attendance taken</span>}
                  </>
                )}
              </div>
              {t.kind === 'ONLINE' ? (
                <Link
                  to={t.meetingId ? `/meetings/${t.meetingId}/room` : '/faculty/meetings'}
                  className="btn btn-g"
                  style={{ marginTop: 6 }}
                >
                  Start meeting
                </Link>
              ) : t.takenSessionId ? (
                <Link
                  to={`/faculty/attendance/${t.takenSessionId}`}
                  className="btn btn-g"
                  style={{ marginTop: 6 }}
                >
                  Open attendance
                </Link>
              ) : (
                <Link
                  to={`/faculty/attendance/new?section=${t.sectionId}&subject=${t.subjectId}`}
                  className={`btn ${t.now ? 'btn-p' : 'btn-g'}`}
                  style={{ marginTop: 6 }}
                >
                  Take attendance
                </Link>
              )}
            </div>
          ))}
        </div>
      )}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))',
          gap: 24,
          marginTop: 24,
        }}
      >
        <section className="card" style={{ padding: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
            <span className="label">Waiting for your decision</span>
            <Link to="/faculty/review" className="mono" style={{ fontSize: 'var(--fs-xs)', fontWeight: 700 }}>
              Review all →
            </Link>
          </div>
          {d.reviewQueue.length === 0 ? (
            <p className="muted">Nothing to review. Every record has a decision.</p>
          ) : (
            <ul>
              {d.reviewQueue.map((r) => (
                <li key={`${r.sessionId}-${r.studentId}`} className="row">
                  <Link
                    to={`/faculty/attendance/${r.sessionId}/review`}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      padding: '10px 0',
                      textDecoration: 'none',
                      color: 'inherit',
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600 }}>
                        {r.name} · <span className="mono">{r.enrollmentId}</span>
                      </div>
                      <div className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
                        {r.reason}
                      </div>
                    </div>
                    <Badge tone="warn">review</Badge>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="card" style={{ padding: 20 }}>
          <div className="label" style={{ marginBottom: 8 }}>
            Things to notice · info only
          </div>
          {d.insights.length === 0 ? (
            <p className="muted">Nothing unusual this week.</p>
          ) : (
            <ul style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {d.insights.map((i) => (
                <li key={i.text} className={`callout ${i.tone === 'warn' ? 'warn' : ''}`}>
                  {i.text}
                </li>
              ))}
            </ul>
          )}
          <p className="muted" style={{ fontSize: 'var(--fs-xs)', marginTop: 10 }}>
            These are hints for you to judge — never automatic punishment.
          </p>
        </section>
      </div>

      <section className="card" style={{ marginTop: 24, overflow: 'hidden' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '16px 18px' }}>
          <span className="label">Recent sessions</span>
          {last && (
            <Link to={sessionLink(last)} className="mono" style={{ fontSize: 'var(--fs-xs)', fontWeight: 700 }}>
              Open last →
            </Link>
          )}
        </div>
        {d.recent.length === 0 ? (
          <p className="muted" style={{ padding: '0 18px 18px' }}>
            No sessions yet.
          </p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="tbl-stack" ref={stackTable}
              style={{ width: '100%', minWidth: 720, borderCollapse: 'collapse', fontSize: '0.875rem' }}
            >
              <thead>
                <tr className="label" style={{ textAlign: 'left' }}>
                  {[
                    'When',
                    'Section',
                    'Mode',
                    'Present',
                    'Review',
                    'Absent',
                    'Status',
                  ].map((h) => (
                    <th
                      key={h} data-nolabel={h === 'Section' ? '' : undefined}
                      style={{ padding: '8px 18px', borderBottom: '1px solid var(--line)' }}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {d.recent.map((s) => (
                  <tr key={s.id} style={{ borderBottom: '1px solid var(--line)' }}>
                    <td style={{ padding: '8px 18px' }}>
                      <Link
                        to={sessionLink(s)}
                        className="mono"
                        style={{ fontSize: 'var(--fs-xs)', fontWeight: 700 }}
                      >
                        {when(s.opensAt)}
                      </Link>
                    </td>
                    <td style={{ padding: '8px 18px' }}>{s.section}</td>
                    <td style={{ padding: '8px 18px' }}>
                      {modeLabel(s)}
                    </td>
                    <td className="mono" style={{ padding: '8px 18px' }}>
                      {s.present}
                    </td>
                    <td
                      className="mono"
                      style={{
                        padding: '8px 18px',
                        fontWeight: s.review ? 700 : 400,
                        color: s.review ? 'var(--warn)' : undefined,
                      }}
                    >
                      {s.review}
                    </td>
                    <td className="mono" style={{ padding: '8px 18px' }}>
                      {s.absent}
                    </td>
                    <td style={{ padding: '8px 18px' }}>
                      <Badge
                        tone={s.status === 'FINAL' ? 'ok' : 'warn'}
                      >
                        {s.status.toLowerCase()}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
