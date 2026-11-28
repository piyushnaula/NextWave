import type { AnnouncementFilter, AnnouncementItem } from '@nextwave/shared';
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMe } from '../../app/auth';
import { useOverlay } from '../../components/overlay';
import { EmptyState, ErrorBox, PageHeader, Segmented, Spinner } from '../../components/ui';
import { AnnouncementCard } from './AnnouncementCard';
import { dueLabel, useAck, useAnnouncement, useFeed, useSeenTracker, useSummary } from './announcementsApi';

const FILTERS: { value: AnnouncementFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'important', label: 'Important' },
  { value: 'ack', label: 'To acknowledge' },
  { value: 'expired', label: 'Expired' },
];

function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Card wrapper that reports "seen" once at least half of it has been on screen. */
function SeenCard({ a, onSeen, ...rest }: { a: AnnouncementItem; onSeen: (id: string) => void; onAck: (id: string) => void; acking: boolean; highlight: boolean }) {
  const ref = useRef<HTMLElement>(null);
  const track = !a.me.seenAt && !a.canManage && !a.expired;
  useEffect(() => {
    const el = ref.current;
    if (!el || !track) return;
    const io = new IntersectionObserver(([e]) => e?.isIntersecting && onSeen(a.id), { threshold: 0.5 });
    io.observe(el);
    return () => io.disconnect();
  }, [a.id, track, onSeen]);
  return <AnnouncementCard ref={ref} a={a} {...rest} />;
}

/** Announcements.html — the feed every role reads (`/announcements`, `/announcements/:id`). */
export function AnnouncementsPage() {
  const { id: focusId } = useParams<{ id: string }>();
  const me = useMe();
  const { toast } = useOverlay();
  const [filter, setFilter] = useState<AnnouncementFilter>('all');
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const feed = useFeed(filter, q);
  const recentExpired = useFeed('expired', '', 3);
  const showExpiredTail = filter === 'all' && !q;
  const summary = useSummary();
  const focused = useAnnouncement(focusId);
  const ack = useAck();
  const onSeen = useSeenTracker();
  const settingsLink = me.role === 'STUDENT' ? '/settings#notifications' : me.role === 'ADMIN' ? '/admin/policies' : '/faculty/settings';

  const items = feed.data?.pages.flatMap((p) => p.items) ?? [];
  // A deep link to a notice that is not on the first page (or is expired) is shown on top.
  const pinned = focusId && focused.data && !items.some((a) => a.id === focusId) ? focused.data : null;
  const expiredTail = showExpiredTail ? (recentExpired.data?.pages[0]?.items ?? []) : [];

  useEffect(() => {
    if (!focusId || !items.some((a) => a.id === focusId)) return;
    document.getElementById(`a-${focusId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [focusId, items.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const doAck = (id: string) =>
    ack.mutate(id, { onError: (e) => toast((e as Error).message, 'bad') });

  return (
    <div>
      <PageHeader before="Announce" highlight="ments" subtitle="One place for every notice — no more missed WhatsApp forwards." />

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginBottom: 20 }}>
        <Segmented label="Filter" value={filter} onChange={setFilter} options={FILTERS} />
        <input
          className="input"
          style={{ maxWidth: 320 }}
          placeholder="Search notices"
          aria-label="Search notices"
          value={search}
          maxLength={100}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18, flex: '2 1 520px', minWidth: 0 }}>
          {pinned && <SeenCard a={pinned} onSeen={onSeen} onAck={doAck} acking={ack.isPending && ack.variables === pinned.id} highlight />}
          {feed.isLoading ? (
            <Spinner />
          ) : feed.error ? (
            <ErrorBox error={feed.error} onRetry={() => void feed.refetch()} />
          ) : items.length === 0 && !pinned ? (
            <div className="card">
              <EmptyState title={q ? 'No notices match your search.' : filter === 'ack' ? 'Nothing to acknowledge.' : filter === 'expired' ? 'No expired notices.' : 'No notices yet.'}>
                {filter === 'all' && !q ? 'Notices for your section, year, course and the university will appear here.' : null}
              </EmptyState>
            </div>
          ) : (
            items.map((a) => <SeenCard key={a.id} a={a} onSeen={onSeen} onAck={doAck} acking={ack.isPending && ack.variables === a.id} highlight={a.id === focusId} />)
          )}
          {feed.hasNextPage && (
            <button type="button" className="btn btn-g" style={{ alignSelf: 'center' }} disabled={feed.isFetchingNextPage} onClick={() => void feed.fetchNextPage()}>
              {feed.isFetchingNextPage ? 'Loading…' : 'Show older notices'}
            </button>
          )}
          {expiredTail.map((a) => (
            <AnnouncementCard key={a.id} a={a} />
          ))}
        </div>

        <aside style={{ display: 'flex', flexDirection: 'column', gap: 18, flex: '1 1 280px', minWidth: 0 }}>
          <section className="card" style={{ padding: 20 }}>
            <div className="label" style={{ marginBottom: 12 }}>
              Needs your action
            </div>
            {summary.data && summary.data.needsAction.length === 0 ? (
              <p className="muted" style={{ fontSize: '0.875rem' }}>
                You are all caught up.
              </p>
            ) : (
              <ul>
                {summary.data?.needsAction.map((n) => (
                  <li key={n.id} className="row" style={{ padding: '10px 0', display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: '0.875rem' }}>
                    <Link to={`/announcements/${n.id}`} style={{ fontWeight: 600, textDecoration: 'none', color: 'var(--ink)' }}>
                      {n.title}
                    </Link>
                    {n.kind === 'ack' ? (
                      <span className="badge b-ink">ack</span>
                    ) : (
                      <span className="mono muted" style={{ fontSize: 'var(--fs-xs)', whiteSpace: 'nowrap' }}>
                        {n.dueAt ? dueLabel(n.dueAt) : ''}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
          {summary.data && summary.data.bySender.length > 0 && (
            <section className="card" style={{ padding: 20 }}>
              <div className="label" style={{ marginBottom: 12 }}>
                By sender
              </div>
              <ul style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: '0.875rem' }}>
                {summary.data.bySender.map((s) => (
                  <li key={s.sender} style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                    <span>{s.sender}</span>
                    <span className="mono" style={{ fontWeight: 700 }}>
                      {s.count}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <div style={{ borderRadius: 12, border: '1px solid var(--line)', background: '#fff', padding: '12px 16px', fontSize: 'var(--fs-sm)', color: 'var(--ink-2)' }}>
            You get a push notification for every new notice. Change this in{' '}
            <Link to={settingsLink} style={{ fontWeight: 600 }}>
              Settings
            </Link>
            .
          </div>
        </aside>
      </div>
    </div>
  );
}
