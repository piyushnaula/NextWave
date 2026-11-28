import { type InfiniteData, useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useOverlay } from '../../components/overlay';
import { Badge, EmptyState, ErrorBox, PageHeader, Segmented, ShowMoreBar, Spinner } from '../../components/ui';
import { api, ApiError, downloadFile } from '../../lib/api';
import { hhmm } from '../../lib/time';
import { type AttendanceMode, modeLabel } from './sessionApi';
import { stackTable } from '../../lib/stackTable';

interface Row {
  id: string;
  opensAt: string;
  mode: AttendanceMode;
  status: 'REVIEW' | 'FINAL' | 'UNLOCKED';
  section: string;
  sectionId: string;
  subject: string;
  present: number;
  review: number;
  absent: number;
  excused: number;
  waiting: number;
  edits: number;
}

/** Small pages keep the list short; older sessions come in on demand. */
const PAGE_SIZE = 10;
type Page = { items: Row[]; nextCursor: string | null; total: number };

function when(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const days = Math.floor((today.setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return `Today ${hhmm(iso)}`;
  if (days < 7) return `${d.toLocaleDateString('en-GB', { weekday: 'short' })} ${hhmm(iso)}`;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/** Sessions.html — every attendance the teacher took, with bulk export / finalize. */
export function SessionsPage() {
  const qc = useQueryClient();
  const { confirm, toast } = useOverlay();
  const [tab, setTab] = useState<'ALL' | 'REVIEW' | 'FINAL'>('ALL');
  const [mode, setMode] = useState<'' | AttendanceMode>('');
  const [sel, setSel] = useState<Record<string, boolean>>({});
  const listKey = ['att', 'sessions', tab, mode] as const;
  const list = useInfiniteQuery({
    queryKey: listKey,
    queryFn: ({ pageParam }) =>
      api<Page>('/attendance/sessions', {
        query: { status: tab === 'ALL' ? undefined : tab, mode: mode || undefined, cursor: pageParam, limit: PAGE_SIZE },
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (l) => l.nextCursor ?? undefined,
  });
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const total = list.data?.pages[0]?.total ?? 0;
  const morePages = (list.data?.pages.length ?? 0) > 1;
  // Back to the first page only; the cache keeps it, so nothing is refetched.
  const showLess = () => {
    qc.setQueryData<InfiniteData<Page, string | undefined>>(listKey, (d) => (d ? { pages: d.pages.slice(0, 1), pageParams: d.pageParams.slice(0, 1) } : d));
    setSel({});
  };
  const ids = Object.keys(sel).filter((k) => sel[k]);

  const exportCsv = () =>
    downloadFile('/attendance/sessions/export', 'attendance.csv', undefined, { sessionIds: ids }).catch((e: Error) => toast(e.message, 'bad'));
  const finalizeAll = useMutation({
    mutationFn: () => api<{ finalized: number; results: { ok: boolean }[] }>('/attendance/sessions/finalize-bulk', { body: { sessionIds: ids } }),
    onSuccess: (r) => {
      toast(`${r.finalized} session${r.finalized === 1 ? '' : 's'} finalized. Others were skipped (not in review).`);
      setSel({});
      void qc.invalidateQueries({ queryKey: ['att'] });
      void qc.invalidateQueries({ queryKey: ['badges'] });
      // The home page's "to review" list is built from the same sessions.
      void qc.invalidateQueries({ queryKey: ['faculty-dashboard'] });
    },
    onError: (e) => toast(e instanceof ApiError ? e.message : 'Could not finalize.', 'bad'),
  });

  return (
    <>
      <PageHeader
        before="All "
        highlight="sessions"
        subtitle="Every attendance you took — roll calls, CSV imports and meetings — in one list. Open from any device."
        actions={
          <Link to="/faculty/attendance/new" className="btn btn-p">
            Take attendance
          </Link>
        }
      />
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, marginBottom: 16 }}>
        <div>
          <Segmented
            label="Status"
            value={tab}
            onChange={(t) => (setTab(t), setSel({}))}
            options={[
              { value: 'ALL', label: 'All' },
              { value: 'REVIEW', label: 'Needs review' },
              { value: 'FINAL', label: 'Final' },
            ]}
          />
        </div>
        <select className="input" aria-label="Mode" value={mode} onChange={(e) => (setMode(e.target.value as typeof mode), setSel({}))} style={{ width: 'auto', minWidth: 160 }}>
          <option value="">All modes</option>
          <option value="ROLL_CALL">Roll call</option>
          <option value="CSV_IMPORT">CSV import</option>
          <option value="MEETING">Meeting</option>
        </select>
      </div>
      {ids.length > 0 && (
        <div className="card" style={{ background: 'var(--lime)', padding: '12px 16px', marginBottom: 16, display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
          <span className="mono" style={{ fontWeight: 700 }}>
            {ids.length} selected
          </span>
          <button type="button" className="btn btn-g btn-sm" onClick={() => void exportCsv()}>
            Export as one CSV
          </button>
          <button
            type="button"
            className="btn btn-g btn-sm"
            disabled={finalizeAll.isPending}
            onClick={async () => {
              if (await confirm({ title: `Finalize the selected sessions in review?`, body: 'Sessions not in review are skipped. Students still in “Review” count as absent until changed.', confirmLabel: 'Finalize all' }))
                finalizeAll.mutate();
            }}
          >
            Finalize all in review
          </button>
          <button type="button" onClick={() => setSel({})} style={{ marginLeft: 'auto', background: 'none', border: 0, textDecoration: 'underline', cursor: 'pointer', fontWeight: 600 }}>
            Clear
          </button>
        </div>
      )}
      <section className="card" style={{ overflow: 'hidden' }}>
        {list.isLoading ? (
          <Spinner />
        ) : list.error ? (
          <div style={{ padding: 16 }}>
            <ErrorBox error={list.error} onRetry={() => void list.refetch()} />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState title="No sessions match">Take attendance and it will show up here.</EmptyState>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="tbl-compact tbl-stack" ref={stackTable} style={{ width: '100%', minWidth: 680, borderCollapse: 'collapse', fontSize: 'var(--fs-sm)' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--line)', textAlign: 'left' }}>
                  <th style={{ paddingLeft: 16, width: 36 }}>
                    <input
                      type="checkbox"
                      aria-label="Select all"
                      checked={rows.length > 0 && rows.every((r) => sel[r.id])}
                      onChange={(e) => setSel(Object.fromEntries(rows.map((r) => [r.id, e.target.checked])))}
                      style={{ accentColor: 'var(--ink)' }}
                    />
                  </th>
                  {['When', 'Section · subject', 'Mode', 'P / R / A', 'Edits', 'Status', ''].map((h) => (
                    <th key={h} className="label" data-nolabel={h === 'Section · subject' || !h ? '' : undefined}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const action =
                    r.status === 'REVIEW'
                      ? { label: 'Review', to: `/faculty/attendance/${r.id}/review` }
                      : r.status === 'UNLOCKED'
                        ? { label: 'Finalize again', to: `/faculty/attendance/${r.id}/review` }
                        : { label: 'Open', to: `/faculty/attendance/${r.id}` };
                  return (
                    <tr key={r.id} className="row" style={{ background: sel[r.id] ? 'var(--lime-soft)' : undefined }}>
                      <td className="stack-inline" style={{ paddingLeft: 16 }}>
                        <input type="checkbox" aria-label={`Select ${r.subject} ${r.section}`} checked={!!sel[r.id]} onChange={(e) => setSel((s) => ({ ...s, [r.id]: e.target.checked }))} style={{ accentColor: 'var(--ink)' }} />
                      </td>
                      <td className="mono" style={{ fontSize: 'var(--fs-xs)', whiteSpace: 'nowrap' }}>
                        {when(r.opensAt)}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <span style={{ fontWeight: 700 }}>{r.section}</span>
                        <span className="muted"> · {r.subject}</span>
                      </td>
                      <td>{modeLabel(r)}</td>
                      <td className="mono" style={{ fontSize: 'var(--fs-xs)' }}>
                        {r.present} / {r.review} / {r.absent}
                      </td>
                      <td className="mono" style={{ fontSize: 'var(--fs-xs)' }}>
                        {r.edits}
                      </td>
                      <td>
                        {r.status === 'REVIEW' ? (
                          <Badge tone="warn">review</Badge>
                        ) : r.status === 'FINAL' ? (
                          <Badge tone="ink">final</Badge>
                        ) : (
                          <Badge tone="bad">unlocked</Badge>
                        )}
                      </td>
                      <td className="stack-end" style={{ paddingRight: 16, textAlign: 'right' }}>
                        <Link to={action.to} className="btn btn-g btn-xs">
                          {action.label}
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <ShowMoreBar
          shown={rows.length}
          total={total}
          noun={total === 1 ? 'session' : 'sessions'}
          step={PAGE_SIZE}
          onLess={morePages ? showLess : undefined}
          onMore={list.hasNextPage ? () => void list.fetchNextPage() : undefined}
          busy={list.isFetchingNextPage}
        />
      </section>
    </>
  );
}
