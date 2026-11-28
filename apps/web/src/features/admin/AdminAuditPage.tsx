import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ReactNode, RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useOverlay } from '../../components/overlay';
import { EmptyState, ErrorBox, PageHeader, Spinner, timeAgo } from '../../components/ui';
import { api, downloadFile } from '../../lib/api';
import { UnlockCard } from './UnlockCard';

interface AuditItem {
  id: string;
  at: string;
  action: string;
  summary: string;
  note: string | null;
  actor: string;
}
interface Flag {
  key: string;
  enabled: boolean;
}

const FLAG_LABEL: Record<string, string> = {
  chat: 'Chat',
  meeting_attendance: 'Meeting attendance',
  canvas: 'Shared canvas',
  push: 'Push notifications',
};
const RETENTION: Record<string, string> = { '2y': '2 years', '1y': '1 year', semester: '1 semester' };

/**
 * Height of the side column while it sits beside `main` (null once it wraps below), so the log
 * card ends where the side cards end and scrolls inside instead of growing the page.
 */
function useSideHeight(main: RefObject<HTMLElement>, side: RefObject<HTMLElement>): number | null {
  const [height, setHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    const m = main.current;
    const s = side.current;
    if (!m || !s) return;
    const fit = () => setHeight(Math.abs(m.offsetTop - s.offsetTop) < 4 ? s.offsetHeight : null);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(s);
    if (m.parentElement) ro.observe(m.parentElement);
    return () => ro.disconnect();
  }, [main, side]);
  return height;
}

/** AdminAudit.html — who changed what, when, and why. Nothing here can be edited. */
export function AdminAuditPage() {
  const [q, setQ] = useState('');
  const [dq, setDq] = useState('');
  const [action, setAction] = useState('all');
  const [range, setRange] = useState('7d');
  const { toast } = useOverlay();
  useEffect(() => {
    const t = setTimeout(() => setDq(q), 300);
    return () => clearTimeout(t);
  }, [q]);

  const log = useInfiniteQuery({
    queryKey: ['admin', 'audit', dq, action, range],
    queryFn: ({ pageParam }) => api<{ items: AuditItem[]; nextCursor: string | null }>('/admin/audit', { query: { q: dq, action, range, cursor: pageParam } }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (l) => l.nextCursor ?? undefined,
  });
  const items = log.data?.pages.flatMap((p) => p.items) ?? [];
  const logRef = useRef<HTMLElement>(null);
  const sideRef = useRef<HTMLElement>(null);
  const sideHeight = useSideHeight(logRef, sideRef);

  return (
    <>
      <PageHeader
        before="Audit "
        highlight="log"
        subtitle="Who changed what, when, and why. Nothing here can be edited."
        actions={
          <button type="button" className="btn btn-g" onClick={() => void downloadFile('/admin/audit/export.csv', 'audit.csv', { q: dq, action, range }).catch((e: Error) => toast(e.message, 'bad'))}>
            Export CSV
          </button>
        }
      />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(200px, 100%), 1fr))', gap: 12, marginBottom: 18 }}>
        <input className="input" placeholder="Search person, student ID or session" aria-label="Search audit log" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input" aria-label="Action" value={action} onChange={(e) => setAction(e.target.value)}>
          <option value="all">All actions</option>
          <option value="attendance">Attendance change</option>
          <option value="finalize">Finalize / unlock</option>
          <option value="role">Role change</option>
          <option value="roster">Roster import</option>
          <option value="canvas">Canvas clear / restore</option>
        </select>
        <select className="input" aria-label="Time" value={range} onChange={(e) => setRange(e.target.value)}>
          <option value="7d">Last 7 days</option>
          <option value="today">Today</option>
          <option value="30d">Last 30 days</option>
          <option value="all">All time</option>
        </select>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' }}>
        <section
          ref={logRef}
          className="card"
          aria-label="Audit entries"
          style={{
            overflow: 'hidden',
            flex: '2 1 560px',
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            // Same height as the side cards; on narrow screens (stacked) a capped, scrolling list.
            height: sideHeight ?? undefined,
            maxHeight: sideHeight ? undefined : '70vh',
          }}
        >
          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
          {log.isLoading ? (
            <Spinner />
          ) : log.error ? (
            <div style={{ padding: 16 }}>
              <ErrorBox error={log.error} onRetry={() => void log.refetch()} />
            </div>
          ) : items.length === 0 ? (
            <EmptyState title="Nothing logged">No entries match these filters.</EmptyState>
          ) : (
            <ul>
              {items.map((e) => (
                <li key={e.id} className="row" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'baseline', padding: '12px 20px', fontSize: '0.875rem' }}>
                  <span className="mono muted" style={{ width: 64, flex: 'none', fontSize: 'var(--fs-2xs)' }}>
                    {timeAgo(e.at)}
                  </span>
                  <span className="chip mono" style={{ fontSize: 'var(--fs-2xs)' }}>
                    {e.action}
                  </span>
                  <span style={{ flex: '1 1 240px', minWidth: 0 }}>
                    {e.summary}
                    {e.note ? ` — “${e.note}”` : ''}
                  </span>
                  <span className="mono muted" style={{ fontSize: 'var(--fs-xs)' }}>
                    {e.actor}
                  </span>
                </li>
              ))}
            </ul>
          )}
          </div>
          {log.hasNextPage && (
            <div style={{ flex: 'none', padding: 14, textAlign: 'center', borderTop: '1px solid var(--line)' }}>
              <button type="button" className="btn btn-g btn-sm" onClick={() => void log.fetchNextPage()} disabled={log.isFetchingNextPage}>
                {log.isFetchingNextPage ? 'Loading…' : 'Load older'}
              </button>
            </div>
          )}
        </section>
        <aside ref={sideRef} style={{ flex: '1 1 320px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 20 }}>
          <UnlockCard />
          <FeatureSwitches />
          <DataKeeping />
        </aside>
      </div>
    </>
  );
}

export function FeatureSwitches({ variant = 'checkbox' }: { variant?: 'checkbox' | 'buttons' }) {
  const qc = useQueryClient();
  const { toast, confirm } = useOverlay();
  const q = useQuery({ queryKey: ['admin', 'flags-switch'], queryFn: () => api<Flag[]>('/admin/feature-flags') });
  const set = useMutation({
    mutationFn: (patch: Record<string, boolean>) => api<Flag[]>('/admin/feature-flags', { method: 'PUT', body: patch }),
    onSuccess: (d) => {
      qc.setQueryData(['admin', 'flags-switch'], d);
      toast('Switch saved and logged.');
    },
    onError: (e) => toast(e.message, 'bad'),
  });
  const flip = async (f: Flag) => {
    if (f.enabled && !(await confirm({ title: `Turn off ${FLAG_LABEL[f.key]}?`, body: 'People see a short “switched off by the admin” message until you turn it back on.', confirmLabel: 'Turn off', danger: true })))
      return;
    set.mutate({ [f.key]: !f.enabled });
  };
  return (
    <section className="card" style={{ padding: 20 }}>
      <div className="label" style={{ marginBottom: 6 }}>
        Feature switches
      </div>
      {q.data?.map((f) =>
        variant === 'checkbox' ? (
          <label key={f.key} className="row" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '10px 0', fontSize: '0.875rem', fontWeight: 600 }}>
            <span>{FLAG_LABEL[f.key] ?? f.key}</span>
            <input type="checkbox" checked={f.enabled} disabled={set.isPending} onChange={() => void flip(f)} style={{ width: 18, height: 18, accentColor: 'var(--ink)' }} />
          </label>
        ) : (
          <div key={f.key} className="row" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '10px 0', fontSize: '0.875rem', fontWeight: 600 }}>
            <span>{FLAG_LABEL[f.key] ?? f.key}</span>
            <button
              type="button"
              className={`btn btn-sm ${f.enabled ? 'btn-m' : 'btn-g'}`}
              style={f.enabled ? undefined : { background: 'var(--danger-bg)', color: 'var(--danger)' }}
              disabled={set.isPending}
              onClick={() => void flip(f)}
              aria-pressed={f.enabled}
              aria-label={`${FLAG_LABEL[f.key] ?? f.key}: ${f.enabled ? 'on' : 'off'}`}
            >
              {f.enabled ? 'ON' : 'OFF'}
            </button>
          </div>
        ),
      )}
      <p className="muted" style={{ fontSize: 'var(--fs-xs)', marginTop: 8 }}>
        Turn one part off without stopping the whole app.
      </p>
    </section>
  );
}

function KV({ k, v, warn }: { k: string; v: ReactNode; warn?: boolean }) {
  return (
    <>
      <span>{k}</span>
      <span className="mono" style={{ fontWeight: 700, color: warn ? 'var(--warn)' : undefined }}>
        {v}
      </span>
    </>
  );
}

function DataKeeping() {
  const q = useQuery({
    queryKey: ['admin', 'data-keeping'],
    queryFn: () =>
      api<{ chatMessages: string; canvasBoards: string; lastBackupAt: string | null; lastRestoreTestAt: string | null }>('/admin/data-keeping'),
  });
  const d = q.data;
  const restoreOld = d?.lastRestoreTestAt ? Date.now() - new Date(d.lastRestoreTestAt).getTime() > 30 * 86_400_000 : true;
  return (
    <section className="card" style={{ padding: 20 }}>
      <div className="label" style={{ marginBottom: 10 }}>
        Data keeping
      </div>
      {d && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 6, fontSize: '0.875rem' }}>
          <KV k="Chat messages" v={RETENTION[d.chatMessages] ?? d.chatMessages} />
          <KV k="Audit log" v="forever" />
          <KV k="Last backup" v={d.lastBackupAt ? timeAgo(d.lastBackupAt) : 'never'} warn={!d.lastBackupAt} />
          <KV k="Last restore test" v={d.lastRestoreTestAt ? timeAgo(d.lastRestoreTestAt) : 'never'} warn={restoreOld} />
        </div>
      )}
    </section>
  );
}
