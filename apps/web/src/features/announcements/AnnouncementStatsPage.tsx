import { AnnouncementStats, Priority, updateAnnouncementSchema } from '@nextwave/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { Dialog, useOverlay } from '../../components/overlay';
import { EmptyState, ErrorBox, FieldError, Segmented, ShowMoreBar, Spinner, StatTile } from '../../components/ui';
import { api, ApiError, downloadFile } from '../../lib/api';
import { fmtDayMonth, fmtHm, useMine, useStats } from './announcementsApi';
import { stackTable } from '../../lib/stackTable';

const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);
/** The pending list opens short; the server sends at most 50, the CSV has everyone. */
const PENDING_STEP = 10;
const istDate = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

/** "today 09:20" / "21 Oct 09:20" in campus time. */
function postedLabel(iso: string) {
  const sameDay = istDate(iso) === istDate(new Date().toISOString());
  return `${sameDay ? 'today' : fmtDayMonth(iso)} ${fmtHm(iso)}`;
}

/** Highlights the part after the last " — " (or nothing), as the design does for real titles. */
function TitleWithHighlight({ title }: { title: string }) {
  const i = title.lastIndexOf(' — ');
  if (i < 0) return <>{title}</>;
  return (
    <>
      {title.slice(0, i + 3)}
      <span className="hl">{title.slice(i + 3)}</span>
    </>
  );
}

function Sparkline({ timeline, total }: { timeline: AnnouncementStats['timeline']; total: number }) {
  const W = 320;
  const H = 90;
  const y = (n: number) => 88 - (total ? (n / total) * 78 : 0);
  const pts = (k: 'seen' | 'acked') => timeline.map((t, i) => `${i ? 'L' : 'M'}${((i / Math.max(1, timeline.length - 1)) * W).toFixed(1)} ${y(t[k]).toFixed(1)}`).join(' ');
  const seen = pts('seen');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none" role="img" aria-label={`Seen ${timeline.at(-1)?.seen ?? 0} and acknowledged ${timeline.at(-1)?.acked ?? 0} of ${total} over time`}>
      <line x1="0" y1="88" x2={W} y2="88" stroke="var(--ink)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      <path d={`${seen} L${W} 88 L0 88 Z`} fill="rgba(21,22,28,.12)" />
      <path d={seen} fill="none" stroke="var(--ink)" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
      <path d={pts('acked')} fill="none" stroke="#9db51a" strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function EditDialog({ s, onClose }: { s: AnnouncementStats; onClose: () => void }) {
  const a = s.announcement;
  const qc = useQueryClient();
  const [title, setTitle] = useState(a.title);
  const [body, setBody] = useState(a.body);
  const [priority, setPriority] = useState<Priority>(a.priority);
  const [until, setUntil] = useState(a.expiresAt ? istDate(a.expiresAt) : '');
  const patch = {
    ...(title !== a.title ? { title } : {}),
    ...(body !== a.body ? { body } : {}),
    ...(priority !== a.priority ? { priority } : {}),
    ...(until !== (a.expiresAt ? istDate(a.expiresAt) : '') ? { expiresAt: until ? new Date(`${until}T23:59:59+05:30`).toISOString() : null } : {}),
  };
  const parsed = updateAnnouncementSchema.safeParse(patch);
  const save = useMutation({
    mutationFn: () => api(`/announcements/${a.id}`, { method: 'PATCH', body: patch }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['ann'] });
      onClose();
    },
  });
  return (
    <Dialog open onClose={onClose} title="Edit notice" width={560}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <p className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
          Readers see an “edited” label. Who it was sent to and acknowledgements stay as they are; nobody is notified again.
        </p>
        <label>
          <span className="label" style={{ display: 'block', marginBottom: 6 }}>
            Title
          </span>
          <input className="input" value={title} maxLength={140} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label>
          <span className="label" style={{ display: 'block', marginBottom: 6 }}>
            Message
          </span>
          <textarea className="input" rows={5} value={body} maxLength={5000} onChange={(e) => setBody(e.target.value)} />
        </label>
        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div>
            <div className="label" style={{ marginBottom: 8 }}>
              Priority
            </div>
            <Segmented label="Priority" value={priority} onChange={setPriority} options={[{ value: 'NORMAL', label: 'Normal' }, { value: 'IMPORTANT', label: 'Important' }]} />
          </div>
          <label style={{ flex: 1, minWidth: 180 }}>
            <span className="label" style={{ display: 'block', marginBottom: 6 }}>
              Show until
            </span>
            <input className="input" type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
          </label>
        </div>
        <FieldError>{Object.keys(patch).length && !parsed.success ? parsed.error.issues[0]?.message : (save.error as ApiError | null)?.message}</FieldError>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-g" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-p" disabled={!Object.keys(patch).length || !parsed.success || save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

function PastNotices({ currentId }: { currentId?: string }) {
  const mine = useMine();
  const navigate = useNavigate();
  return (
    <section className="card" style={{ overflow: 'hidden', marginTop: 24 }}>
      <div className="label" style={{ padding: '20px 20px 6px' }}>
        My past notices
      </div>
      {mine.isLoading ? (
        <Spinner />
      ) : mine.error ? (
        <ErrorBox error={mine.error} onRetry={() => void mine.refetch()} />
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="tbl-stack" ref={stackTable} style={{ width: '100%', minWidth: 680, borderCollapse: 'collapse', fontSize: '0.875rem', marginTop: 8 }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--line)', textAlign: 'left' }}>
                <th className="label" data-nolabel style={{ padding: '8px 20px' }}>
                  Title
                </th>
                <th className="label">Sent to</th>
                <th className="label">Seen</th>
                <th className="label">Ack</th>
                <th className="label" style={{ paddingRight: 20 }}>
                  Status
                </th>
              </tr>
            </thead>
            <tbody>
              {mine.data?.items.map((r) => (
                <tr
                  key={r.id}
                  className="row"
                  tabIndex={0}
                  onClick={() => navigate(`/announcements/${r.id}/stats`)}
                  onKeyDown={(e) => e.key === 'Enter' && navigate(`/announcements/${r.id}/stats`)}
                  style={{ cursor: 'pointer', background: r.id === currentId ? 'var(--tint)' : undefined }}
                >
                  <td style={{ padding: '11px 20px', fontWeight: 600 }}>{r.title}</td>
                  <td className="mono" style={{ fontSize: 'var(--fs-xs)' }}>
                    {r.sentTo}
                  </td>
                  <td className="mono">
                    {r.seen} / {r.delivered}
                  </td>
                  <td className="mono">{r.acked ?? '—'}</td>
                  <td style={{ paddingRight: 20 }}>
                    <span className={`badge ${r.status === 'live' ? 'b-ok' : 'b-mute'}`}>{r.status}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {mine.data?.items.length === 0 && <EmptyState title="No notices yet." />}
        </div>
      )}
    </section>
  );
}

/** `/announcements/mine` → the latest notice's stats (or an empty state). */
export function MyNoticesPage() {
  const mine = useMine();
  if (mine.isLoading) return <Spinner />;
  if (mine.error) return <ErrorBox error={mine.error} onRetry={() => void mine.refetch()} />;
  const first = mine.data?.items[0];
  if (first) return <Navigate to={`/announcements/${first.id}/stats`} replace />;
  return (
    <div>
      <div className="card">
        <EmptyState title="You have not posted any notices yet.">
          <Link to="/announcements/new" className="btn btn-p" style={{ marginTop: 12 }}>
            New announcement
          </Link>
        </EmptyState>
      </div>
    </div>
  );
}

/** AnnouncementStats.html — poster (or admin) only. */
export function AnnouncementStatsPage() {
  const { id } = useParams<{ id: string }>();
  // The router keeps this component mounted when only `:id` changes (a click in "My past
  // notices"), so its state — "Reminder sent ✓", the open edit dialog, how many pending rows
  // are shown — carried over to the next notice. `key` gives every notice a fresh instance.
  return <NoticeStats key={id} id={id} />;
}

function NoticeStats({ id }: { id: string | undefined }) {
  const stats = useStats(id);
  const qc = useQueryClient();
  const { toast } = useOverlay();
  const [editing, setEditing] = useState(false);
  const [sent, setSent] = useState<number | null>(null);
  const [pendingShown, setPendingShown] = useState(PENDING_STEP);
  const remind = useMutation({
    mutationFn: () => api<{ reminded: number; at: string }>(`/announcements/${id}/remind`, { method: 'POST' }),
    onSuccess: (r) => {
      setSent(r.reminded);
      void qc.invalidateQueries({ queryKey: ['ann', 'stats', id] });
    },
    onError: (e) => toast((e as Error).message, 'bad'),
  });

  if (stats.isLoading) return <Spinner />;
  if (stats.error || !stats.data) return <ErrorBox error={stats.error} onRetry={() => void stats.refetch()} />;
  const s = stats.data;
  const a = s.announcement;
  const audience = s.bySection.every((x) => x.label !== 'Staff') ? 'students' : 'people';
  const pendingWord = a.requiresAck ? 'Not acknowledged yet' : 'Not seen yet';
  const cooling = !!a.remindAvailableAt;
  const remindLabel =
    sent != null ? 'Reminder sent ✓' : cooling && a.lastRemindedAt ? `Reminded at ${fmtHm(a.lastRemindedAt)}` : `Remind ${s.pendingTotal} ${s.pendingTotal === 1 ? audience.replace(/s$/, '') : audience}`;
  const csvName = `${a.requiresAck ? 'not-acknowledged' : 'not-seen'}.csv`;

  return (
    <div>
      <Link to="/announcements/new" className="mono" style={{ fontSize: 'var(--fs-xs)', fontWeight: 700, color: 'var(--muted)', textDecoration: 'none' }}>
        ← New announcement
      </Link>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16, margin: '8px 0 22px' }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <span className={`badge ${a.priority === 'IMPORTANT' ? 'b-bad' : 'b-mute'}`}>{a.priority === 'IMPORTANT' ? 'important' : 'normal'}</span>
            {a.requiresAck && <span className="badge b-ink">must acknowledge</span>}
            {a.expired && <span className="badge b-mute">expired</span>}
            {a.targets.map((t) => (
              <span key={t.id} className="chip">
                {t.short}
              </span>
            ))}
          </div>
          <h1 style={{ fontSize: 'var(--fs-title)', fontWeight: 600, marginTop: 10, overflowWrap: 'anywhere' }}>
            <TitleWithHighlight title={a.title} />
          </h1>
          <p className="disp" style={{ marginTop: 6, fontSize: '1.125rem', fontStyle: 'italic', color: 'var(--ink-2)' }}>
            Posted {postedLabel(a.createdAt)}
            {a.expiresAt ? ` · ${a.expired ? 'expired' : 'shows until'} ${fmtDayMonth(a.expiresAt)}` : ''}
            {a.editedAt ? ' · edited' : ''}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-g" onClick={() => setEditing(true)}>
            Edit
          </button>
          <button type="button" className="btn btn-p" disabled={sent != null || cooling || remind.isPending || s.pendingTotal === 0 || a.expired} onClick={() => remind.mutate()}>
            {remind.isPending ? 'Sending…' : remindLabel}
          </button>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(190px, 100%), 1fr))', gap: 16 }}>
        <StatTile label="Delivered" value={s.delivered} sub="push + in-app" subTone="muted" />
        <StatTile
          label="Seen"
          value={
            <>
              {s.seen}{' '}
              <span style={{ fontSize: '1.125rem' }} className="muted">
                of {s.delivered}
              </span>
            </>
          }
          sub={`${pct(s.seen, s.delivered)}%`}
        />
        {a.requiresAck ? (
          <>
            <StatTile
              label="Acknowledged"
              value={
                <>
                  {s.acked}{' '}
                  <span style={{ fontSize: '1.125rem' }} className="muted">
                    of {s.delivered}
                  </span>
                </>
              }
              sub={`${pct(s.acked, s.delivered)}%`}
            />
            <StatTile label="Not acknowledged" value={s.notAcked} valueColor={s.notAcked ? 'var(--danger)' : undefined} sub={`${s.notOpened} have not opened it`} subTone="muted" />
          </>
        ) : (
          <StatTile label="Not opened" value={s.notOpened} valueColor={s.notOpened ? 'var(--danger)' : undefined} sub="no acknowledgement asked" subTone="muted" />
        )}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, marginTop: 24, alignItems: 'flex-start' }}>
        <section className="card" style={{ padding: 20, flex: '1 1 360px', minWidth: 0 }}>
          <div className="label" style={{ marginBottom: 16 }}>
            By section
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {s.bySection.flatMap((b) =>
              [
                { k: 'seen', n: b.seen, color: undefined },
                ...(a.requiresAck ? [{ k: 'acknowledged', n: b.acked, color: 'var(--ink)' }] : []),
              ].map((row) => (
                <div key={`${b.label}-${row.k}`}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.875rem', marginBottom: 4 }}>
                    <span style={{ fontWeight: 600 }}>
                      {b.label} · {row.k}
                    </span>
                    <span className="mono muted" style={{ fontSize: 'var(--fs-xs)' }}>
                      {row.n} / {b.total}
                    </span>
                  </div>
                  <div className="bar">
                    <i style={{ width: `${pct(row.n, b.total)}%`, ...(row.color ? { background: row.color } : {}) }} />
                  </div>
                </div>
              )),
            )}
            {s.bySection.length === 0 && <p className="muted">Nobody was in the audience when this was posted.</p>}
          </div>
          <div style={{ marginTop: 20 }}>
            <div className="label" style={{ marginBottom: 10 }}>
              Seen over time
            </div>
            <Sparkline timeline={s.timeline} total={s.delivered} />
            <div className="mono muted" style={{ display: 'flex', gap: 14, fontSize: 'var(--fs-2xs)', marginTop: 4 }}>
              <span>■ seen</span>
              {a.requiresAck && <span style={{ color: '#6b7a12' }}>■ acknowledged</span>}
              <span style={{ marginLeft: 'auto' }}>{fmtHm(a.createdAt)} → {a.expired ? 'expiry' : 'now'}</span>
            </div>
          </div>
        </section>

        <section className="card" style={{ overflow: 'hidden', flex: '1 1 400px', minWidth: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '20px 20px 6px' }}>
            <span className="label">{pendingWord}</span>
            <span className="mono muted" style={{ fontSize: 'var(--fs-xs)' }}>
              {s.pendingTotal}
            </span>
          </div>
          {s.pending.length === 0 ? (
            <p style={{ padding: '10px 20px 18px', color: 'var(--ok)', fontWeight: 600, fontSize: '0.875rem' }}>{a.requiresAck ? 'Everyone has acknowledged. ✓' : 'Everyone has seen it. ✓'}</p>
          ) : (
            <ul>
              {s.pending.slice(0, pendingShown).map((p) => (
                <li key={p.userId} className="row" style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '7px 20px', fontSize: '0.875rem' }}>
                  <span style={{ fontWeight: 600, flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{p.name}</span>
                  <span className="mono muted" style={{ fontSize: 'var(--fs-xs)' }}>
                    {p.section ?? 'staff'}
                  </span>
                  <span className={`badge ${p.state === 'seen' ? 'b-ok' : 'b-mute'}`}>{p.state === 'seen' ? 'seen' : 'not opened'}</span>
                </li>
              ))}
            </ul>
          )}
          {s.pending.length > PENDING_STEP && (
            <ShowMoreBar
              shown={pendingShown}
              total={s.pending.length}
              noun="people"
              step={PENDING_STEP}
              onLess={() => setPendingShown(PENDING_STEP)}
              onAll={() => setPendingShown(s.pending.length)}
              onMore={() => setPendingShown((n) => n + PENDING_STEP)}
            />
          )}
          {s.pendingTotal > 0 && (
            <div className="mono muted" style={{ padding: '12px 20px', fontSize: 'var(--fs-xs)', borderTop: '1px solid var(--line)' }}>
              {s.pendingTotal > s.pending.length ? `+ ${s.pendingTotal - s.pending.length} more not listed · ` : ''}
              <button
                type="button"
                className="mono"
                onClick={() => void downloadFile(`/announcements/${a.id}/non-ack.csv`, csvName).catch((e: Error) => toast(e.message, 'bad'))}
                style={{ border: 0, background: 'none', padding: '4px 2px', margin: '-4px -2px', fontWeight: 700, textDecoration: 'underline', cursor: 'pointer', color: 'var(--ink)', fontSize: 'var(--fs-xs)' }}
              >
                download list (CSV)
              </button>
            </div>
          )}
          {sent != null && (
            <div style={{ margin: '0 20px 18px', borderRadius: 12, border: '1px solid var(--ok-line)', background: 'var(--ok-bg)', color: 'var(--ok)', padding: '10px 14px', fontSize: '0.875rem', fontWeight: 600 }}>
              Reminder pushed to {sent} {sent === 1 ? audience.replace(/s$/, '') : audience}.
            </div>
          )}
        </section>
      </div>

      <PastNotices currentId={a.id} />
      {editing && <EditDialog s={s} onClose={() => setEditing(false)} />}
    </div>
  );
}
