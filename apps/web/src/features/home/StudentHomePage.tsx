import type { Period } from '@nextwave/shared';
import { Ev } from '@nextwave/shared';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMe } from '../../app/auth';
import {
  Avatar,
  Badge,
  ErrorBox,
  PageHeader,
  ProgressBar,
  RecordBadge,
  Segmented,
  Spinner,
  StatTile,
  timeAgo,
} from '../../components/ui';
import { getSocket } from '../../lib/socket';
import { useFeed } from '../announcements/announcementsApi';
import { useConversations } from '../chat/chatApi';
import { modeLabel } from '../faculty/sessionApi';
import { useStudentDashboard } from '../reports/reportsApi';
import { stackTable } from '../../lib/stackTable';

const IST = 'Asia/Kolkata';
const greeting = () => {
  const h = Number(
    new Date().toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: IST }),
  );
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};
const dayLabel = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: IST });

/** StudentHome — `/home`. */
export function StudentHomePage() {
  const me = useMe();
  const [period, setPeriod] = useState<Period>('week');
  const q = useStudentDashboard(period);
  const feed = useFeed('all', '', 3);
  const chats = useConversations('all', '');
  const [live, setLive] = useState<string | null>(null);

  // LIVE pill: the latest realtime event in words.
  useEffect(() => {
    const s = getSocket();
    const onNote = (p: { title?: string; category?: string }) =>
      p.title && setLive(p.category === 'ANNOUNCEMENT' ? `new notice: ${p.title}` : p.title);
    s.on(Ev.notificationNew, onNote);
    return () => {
      s.off(Ev.notificationNew, onNote);
    };
  }, []);

  if (q.isLoading) return <Spinner />;
  if (q.error || !q.data) return <ErrorBox error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data;
  const firstBelow = d.subjects.find((s) => s.below);
  const notices = feed.data?.pages.flatMap((p) => p.items).slice(0, 3) ?? [];
  const recentChats = [...(chats.data ?? [])]
    .sort((a, b) => (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? ''))
    .slice(0, 3);
  const st = d.stats;

  return (
    <>
      <PageHeader
        before="Your campus, in one "
        highlight="wave."
        subtitle={`${greeting()}, ${me.firstName}.${me.section ? ` ${me.section.label} —` : ''} classes, messages and attendance.`}
        actions={
          <>
            <Link to="/meetings" className="btn btn-g">
              My meetings
            </Link>
            {d.liveMeetingId ? (
              <Link to={`/meetings/${d.liveMeetingId}/room`} className="btn btn-p">
                Join live class
              </Link>
            ) : (
              <button
                type="button"
                className="btn btn-p"
                disabled
                title="No online class is live right now"
              >
                Join live class
              </button>
            )}
          </>
        }
      />
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          marginBottom: 16,
        }}
      >
        <Segmented
          label="Period"
          value={period}
          onChange={setPeriod}
          options={[
            { value: 'week', label: 'This week' },
            { value: 'month', label: 'This month' },
            { value: 'semester', label: 'Semester' },
          ]}
        />
        <span
          aria-live="polite"
          className="mono"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 'var(--fs-xs)',
            fontWeight: 700,
            border: '1px solid var(--line)',
            borderRadius: 999,
            padding: '4px 10px',
            background: '#fff',
          }}
        >
          <span className="dot red" aria-hidden="true" /> LIVE{live ? ` · last: ${live}` : ''}
        </span>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(170px, 100%), 1fr))',
          gap: 16,
        }}
      >
        <StatTile
          label="Overall attendance"
          value={st.classes ? `${st.percent}%` : '—'}
          sub={
            st.trend == null
              ? 'no data last month'
              : `${st.trend >= 0 ? '▲' : '▼'} ${Math.abs(st.trend)}% this month`
          }
          subTone={st.trend == null ? 'muted' : st.trend >= 0 ? 'ok' : 'bad'}
        />
        <StatTile
          label={`Classes ${period === 'week' ? 'this week' : period === 'month' ? 'this month' : 'this semester'}`}
          value={st.classes}
          sub={`${st.present} present · ${st.review} review`}
          subTone="muted"
        />
        <StatTile
          label="Unread messages"
          value={st.unread}
          sub={`in ${st.chatsWithUnread} chat${st.chatsWithUnread === 1 ? '' : 's'}`}
          subTone="muted"
        />
        <StatTile
          label="Must acknowledge"
          value={st.mustAck}
          valueColor={st.mustAck ? 'var(--danger)' : undefined}
          sub={st.mustAckTitle ?? 'nothing waiting'}
          subTone="muted"
        />
        <StatTile
          label="Open appeals"
          value={st.openAppeals}
          sub={st.openAppeals ? 'waiting for teacher' : 'none'}
          subTone="muted"
        />
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))',
          gap: 24,
          marginTop: 24,
        }}
      >
        <section className="card" style={{ padding: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 12 }}>
            <span className="label">Attendance by subject</span>
            <span className="mono muted" style={{ fontSize: 'var(--fs-xs)' }}>
              {d.limit}% needed
            </span>
          </div>
          {d.subjects.length === 0 ? (
            <p className="muted">No classes counted yet this semester.</p>
          ) : (
            <ul style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {d.subjects.map((s) => (
                <li key={s.subjectId}>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      gap: 8,
                      fontSize: '0.875rem',
                    }}
                  >
                    <span style={{ fontWeight: 600, color: s.below ? 'var(--danger)' : undefined }}>
                      {s.name}
                    </span>
                    <span
                      className="mono"
                      style={{ fontWeight: 700, color: s.below ? 'var(--danger)' : undefined }}
                    >
                      {s.present}/{s.total} · {s.percent}%
                    </span>
                  </div>
                  <ProgressBar pct={s.percent} danger={s.below} />
                </li>
              ))}
            </ul>
          )}
          {firstBelow && (
            <p className="callout bad" style={{ marginTop: 14 }}>
              {firstBelow.name} is below {d.limit}%. Attend the next {firstBelow.classesNeeded}{' '}
              class{firstBelow.classesNeeded === 1 ? '' : 'es'} to get back above it.
            </p>
          )}
        </section>

        <section className="card" style={{ padding: 20 }}>
          <div className="label" style={{ marginBottom: 12 }}>
            Today ·{' '}
            {new Date(d.today.date).toLocaleDateString('en-GB', {
              weekday: 'short',
              day: 'numeric',
              month: 'short',
              timeZone: IST,
            })}
          </div>
          {d.today.slots.length === 0 ? (
            <p className="muted">No classes on your timetable today.</p>
          ) : (
            <ul>
              {d.today.slots.map((s) => (
                <li
                  key={`${s.start}-${s.subject}`}
                  className="row"
                  style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 0' }}
                >
                  <span className="mono" style={{ width: 52, fontWeight: 700, fontSize: 'var(--fs-sm)' }}>
                    {s.start}
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600 }}>{s.subject}</div>
                    <div className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
                      {s.place} · {s.teacher}
                    </div>
                  </div>
                  {s.status === 'JOIN' ? (
                    <Link to={`/meetings/${s.meetingId}/room`} className="btn btn-g btn-sm">
                      Join
                    </Link>
                  ) : s.mark ? (
                    <Link to="/attendance/me" aria-label={`${s.subject}: ${s.mark.toLowerCase()}`}>
                      <RecordBadge status={s.mark} />
                    </Link>
                  ) : (
                    <Badge tone="mute">{s.status === 'DONE' ? 'done' : 'later'}</Badge>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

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
            <span className="label">Latest announcements</span>
            <Link to="/announcements" className="mono" style={{ fontSize: 'var(--fs-xs)', fontWeight: 700 }}>
              All →
            </Link>
          </div>
          {notices.length === 0 ? (
            <p className="muted">Nothing new.</p>
          ) : (
            <ul>
              {notices.map((a) => (
                <li key={a.id} className="row" style={{ padding: '10px 0' }}>
                  <Link
                    to={`/announcements/${a.id}`}
                    style={{ textDecoration: 'none', color: 'inherit', display: 'block' }}
                  >
                    <div
                      style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}
                    >
                      <Badge tone={a.priority === 'IMPORTANT' ? 'bad' : 'mute'}>
                        {a.priority === 'IMPORTANT' ? 'important' : 'normal'}
                      </Badge>
                      {a.requiresAck && !a.me.ackAt && <Badge tone="ink">must acknowledge</Badge>}
                      <span className="mono muted" style={{ fontSize: 'var(--fs-2xs)' }}>
                        {a.audience[0]}
                      </span>
                    </div>
                    <div style={{ fontWeight: 600, marginTop: 4 }}>{a.title}</div>
                    <div className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
                      {a.sender} · {timeAgo(a.createdAt)}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="card" style={{ padding: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
            <span className="label">Recent chats</span>
            <Link to="/chat" className="mono" style={{ fontSize: 'var(--fs-xs)', fontWeight: 700 }}>
              Open chat →
            </Link>
          </div>
          {recentChats.length === 0 ? (
            <p className="muted">No conversations yet.</p>
          ) : (
            <ul>
              {recentChats.map((c) => (
                <li key={c.id} className="row" style={{ padding: '10px 0' }}>
                  <Link
                    to={`/chat/${c.id}`}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      textDecoration: 'none',
                      color: 'inherit',
                    }}
                  >
                    <Avatar name={c.title} highlight={c.type === 'SECTION'} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600 }}>{c.title}</div>
                      <div
                        className="muted"
                        style={{
                          fontSize: 'var(--fs-sm)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {c.last
                          ? `${c.last.mine ? 'You' : (c.last.senderName ?? '')}${c.last.senderName || c.last.mine ? ': ' : ''}${c.last.preview}`
                          : 'No messages yet'}
                      </div>
                    </div>
                    {c.unread > 0 ? (
                      <span
                        className="mono"
                        style={{
                          background: 'var(--ink)',
                          color: 'var(--lime)',
                          borderRadius: 999,
                          padding: '2px 8px',
                          fontSize: 'var(--fs-2xs)',
                          fontWeight: 700,
                        }}
                      >
                        {c.unread}
                      </span>
                    ) : c.peer?.readMyLast && c.last?.mine ? (
                      <span className="mono muted" style={{ fontSize: 'var(--fs-2xs)' }}>
                        read
                      </span>
                    ) : null}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="card" style={{ padding: 20, marginTop: 24 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
          <span className="label">Recent attendance decisions</span>
          <Link to="/attendance/me" className="mono" style={{ fontSize: 'var(--fs-xs)', fontWeight: 700 }}>
            Full record →
          </Link>
        </div>
        {d.recent.length === 0 ? (
          <p className="muted">No decisions yet.</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="tbl-stack" ref={stackTable}
              style={{ width: '100%', minWidth: 640, borderCollapse: 'collapse', fontSize: '0.875rem' }}
            >
              <thead>
                <tr className="label" style={{ textAlign: 'left' }}>
                  {['Date', 'Subject', 'Mode', 'Status', 'Why'].map((h) => (
                    <th
                      key={h} data-nolabel={h === 'Subject' ? '' : undefined}
                      style={{ padding: '8px 10px', borderBottom: '1px solid var(--line)' }}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {d.recent.map((r) => (
                  <tr key={r.sessionId} style={{ borderBottom: '1px solid var(--line)' }}>
                    <td className="mono" style={{ padding: '8px 10px', fontSize: 'var(--fs-xs)' }}>
                      {dayLabel(r.at)}
                    </td>
                    <td style={{ padding: '8px 10px', fontWeight: 600 }}>{r.subject}</td>
                    <td style={{ padding: '8px 10px' }}>{modeLabel(r)}</td>
                    <td style={{ padding: '8px 10px' }}>
                      <RecordBadge status={r.status} long />
                    </td>
                    <td style={{ padding: '8px 10px' }} className="muted">
                      {r.reason}
                      {r.appeal === 'OPEN' && (
                        <>
                          {' · '}
                          <Link to="/attendance/me" style={{ fontWeight: 700 }}>
                            appeal sent
                          </Link>
                        </>
                      )}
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
