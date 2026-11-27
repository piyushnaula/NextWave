import type { NotificationFilter, NotificationItem, Page } from '@nextwave/shared';
import { Ev } from '@nextwave/shared';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ReactNode, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMe } from '../../app/auth';
import { EmptyState, ErrorBox, PageHeader, Segmented, Spinner } from '../../components/ui';
import { api } from '../../lib/api';
import { getSocket } from '../../lib/socket';
import { useSettings } from '../settings/SettingsPage';

type Filter = 'all' | NotificationFilter;
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'attendance', label: 'Attendance' },
  { value: 'announcements', label: 'Announcements' },
  { value: 'meetings', label: 'Meetings' },
  { value: 'chat', label: 'Chat' },
];

const svg = (stroke: string, children: ReactNode, width = 2) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth={width} strokeLinecap="round" aria-hidden="true">
    {children}
  </svg>
);

/** Icon + tile tone per notification type (Notifications.html). */
function iconFor(n: NotificationItem): { icon: ReactNode; bg?: string } {
  const ink = 'var(--ink)';
  switch (n.kind) {
    case 'attendance':
      return { bg: 'var(--lime)', icon: svg(ink, <><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4h6v3H9zM9 13l2 2 4-4" /></>) };
    case 'attendance_absent':
      return { bg: '#fff0ec', icon: svg('#c63b20', <><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4h6v3H9zM10 11l4 4M14 11l-4 4" /></>) };
    case 'attendance_review':
    case 'session_unlocked':
      return { bg: '#fff5dc', icon: svg('#8a5a00', <><circle cx="12" cy="12" r="9" /><path d="M12 7v6M12 16.5v.5" /></>) };
    case 'appeal_decision':
      return { bg: 'var(--lime)', icon: svg(ink, <path d="M5 12.5l4.5 4.5L19 7" />, 2.4) };
    case 'low_attendance':
      return { bg: '#fff0ec', icon: svg('#c63b20', <><path d="M12 3l9 16H3z" /><path d="M12 10v4M12 17v.5" /></>) };
    case 'security':
      return { icon: svg(ink, <><rect x="7" y="3" width="10" height="18" rx="2" /><path d="M11 18h2" /></>) };
  }
  switch (n.category) {
    case 'ANNOUNCEMENT':
      return { icon: svg(ink, <><path d="M4 10v4h3l6 4V6L7 10H4z" /><path d="M17 9a4 4 0 0 1 0 6" /></>) };
    case 'MEETING':
      return { icon: svg(ink, <><rect x="3" y="6" width="13" height="12" rx="2" /><path d="M16 10l5-3v10l-5-3" /></>) };
    case 'CHAT':
      return { icon: svg(ink, <path d="M4 5h16v11H9l-5 4z" />) };
    default:
      return { icon: svg(ink, <><circle cx="12" cy="12" r="9" /><path d="M12 8v5M12 16v.5" /></>) };
  }
}

const IST = 'Asia/Kolkata';
const istDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: IST });

/** Today / Earlier this week (last 7 days) / Earlier. */
function groupOf(iso: string, now = new Date()): 'Today' | 'Earlier this week' | 'Earlier' {
  const d = new Date(iso);
  if (istDay(d) === istDay(now)) return 'Today';
  return now.getTime() - d.getTime() < 7 * 86_400_000 ? 'Earlier this week' : 'Earlier';
}
const timeLabel = (iso: string) =>
  groupOf(iso) === 'Today'
    ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: IST })
    : new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: IST });

/** "22:00" → "10 PM", "07:30" → "7:30 AM". */
function ampm(hhmm: string) {
  const [h = 0, m = 0] = hhmm.split(':').map(Number);
  const hr = h % 12 || 12;
  return `${hr}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
}

/** Notifications.html — every role's inbox. */
export function NotificationsPage() {
  const me = useMe();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [filter, setFilter] = useState<Filter>('all');
  const category = filter === 'all' ? undefined : filter;
  const { q: settings } = useSettings();
  const list = useInfiniteQuery({
    queryKey: ['notifications', filter],
    queryFn: ({ pageParam }) => api<Page<NotificationItem>>('/notifications', { query: { category, cursor: pageParam, limit: 30 } }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (p) => p.nextCursor ?? undefined,
  });
  useEffect(() => {
    const s = getSocket();
    const on = () => void qc.invalidateQueries({ queryKey: ['notifications'] });
    s.on(Ev.notificationNew, on);
    return () => void s.off(Ev.notificationNew, on);
  }, [qc]);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['notifications'] });
    void qc.invalidateQueries({ queryKey: ['badges'] });
  };
  const readAll = useMutation({ mutationFn: () => api('/notifications/read-all', { method: 'POST', body: category ? { category } : {} }), onSuccess: refresh });
  const open = async (n: NotificationItem) => {
    if (!n.readAt) await api(`/notifications/${n.id}/read`, { method: 'POST' }).then(refresh, () => undefined);
    if (n.link) navigate(n.link);
  };

  const settingsLink = me.role === 'STUDENT' ? '/settings#notifications' : me.role === 'ADMIN' ? '/admin/policies' : '/faculty/settings';
  const s = settings.data;
  const quiet = s ? (s.quietEnabled ? `Quiet hours: ${ampm(s.quietStart)} – ${ampm(s.quietEnd)}.` : 'Quiet hours are off.') : '';
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const groups = (['Today', 'Earlier this week', 'Earlier'] as const).map((g) => ({ g, rows: items.filter((n) => groupOf(n.createdAt) === g) })).filter((x) => x.rows.length);
  const anyUnread = items.some((n) => !n.readAt);

  return (
    <div style={{ maxWidth: 960, margin: '0 auto' }}>
      <PageHeader
        before="Notifi"
        highlight="cations"
        subtitle={`Push and in-app alerts. ${quiet}`}
        actions={
          <>
            <Link to={settingsLink} className="btn btn-g">
              Settings
            </Link>
            <button type="button" className="btn btn-p" disabled={!anyUnread || readAll.isPending} onClick={() => readAll.mutate()}>
              Mark all read
            </button>
          </>
        }
      />
      <div style={{ marginBottom: 18 }}>
        <Segmented label="Filter" value={filter} onChange={setFilter} options={FILTERS} />
      </div>

      {list.isLoading ? (
        <Spinner />
      ) : list.error ? (
        <ErrorBox error={list.error} onRetry={() => void list.refetch()} />
      ) : items.length === 0 ? (
        <div className="card">
          <EmptyState title="No notifications here.">Attendance, notices, meetings and chat alerts will show up here.</EmptyState>
        </div>
      ) : (
        groups.map(({ g, rows }, gi) => (
          <div key={g}>
            <div className="label" style={{ margin: `${gi ? 26 : 6}px 0 10px` }}>
              {g}
            </div>
            <section className="card" style={{ overflow: 'hidden' }}>
              <ul>
                {rows.map((n) => {
                  const ic = iconFor(n);
                  return (
                    <li key={n.id} className="row">
                      <a
                        className="note"
                        href={n.link ?? '#'}
                        onClick={(e) => {
                          e.preventDefault();
                          void open(n);
                        }}
                        style={n.highlight && !n.readAt ? { background: '#f1fcc0' } : undefined}
                      >
                        <span className="ic" style={ic.bg ? { background: ic.bg } : undefined}>
                          {ic.icon}
                        </span>
                        <span style={{ flex: 1, minWidth: 0 }}>
                          <span style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                            <span style={{ fontWeight: 700 }}>{n.title}</span>
                            {n.badge && <span className={`badge b-${n.badge.tone}`}>{n.badge.label}</span>}
                          </span>
                          <span className="muted" style={{ display: 'block', fontSize: '0.875rem', marginTop: 2, overflowWrap: 'anywhere' }}>
                            {n.body}
                          </span>
                        </span>
                        <span className="mono muted" style={{ fontSize: 'var(--fs-xs)' }}>
                          {timeLabel(n.createdAt)}
                        </span>
                        {!n.readAt && <span className="unread" aria-label="unread" />}
                      </a>
                    </li>
                  );
                })}
              </ul>
            </section>
          </div>
        ))
      )}
      {list.hasNextPage && (
        <div style={{ textAlign: 'center', marginTop: 18 }}>
          <button type="button" className="btn btn-g" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
            {list.isFetchingNextPage ? 'Loading…' : 'Show older'}
          </button>
        </div>
      )}
    </div>
  );
}
