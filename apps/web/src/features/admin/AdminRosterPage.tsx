import { Ev, RosterPreviewRow, RosterTotals } from '@nextwave/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useOverlay } from '../../components/overlay';
import { Badge, EmptyState, fmtDate, fmtTime, PageHeader, Segmented } from '../../components/ui';
import { api, ApiError, downloadFile } from '../../lib/api';
import { getSocket } from '../../lib/socket';
import { stackTable } from '../../lib/stackTable';

interface ImportDetail {
  id: string;
  fileName: string;
  status: 'VALIDATED' | 'COMMITTING' | 'COMMITTED' | 'UNDONE' | 'FAILED';
  totals: RosterTotals;
  result: { imported: number; moved: number; flagged: number; activated: number; roleKept: number } | null;
  rows: RosterPreviewRow[];
}
interface ImportListItem {
  id: string;
  fileName: string;
  status: ImportDetail['status'];
  totals: RosterTotals;
  createdAt: string;
  committedAt: string | null;
}

const STATUS_TONE = { valid: 'ok', invalid: 'bad', duplicate: 'warn', mismatch: 'warn' } as const;

/** AdminRoster.html — upload → check every row → import valid rows → undo if needed. */
export function AdminRosterPage() {
  const qc = useQueryClient();
  const { toast, confirm } = useOverlay();
  const fileRef = useRef<HTMLInputElement>(null);
  const [current, setCurrent] = useState<ImportDetail | null>(null);
  const [filter, setFilter] = useState<'all' | 'problems'>('all');
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const history = useQuery({ queryKey: ['admin', 'imports'], queryFn: () => api<ImportListItem[]>('/admin/roster/imports') });

  const upload = useMutation({
    mutationFn: (file: File) => {
      const fd = new FormData();
      fd.append('file', file);
      return api<ImportDetail>('/admin/roster/validate', { body: fd });
    },
    onSuccess: (d) => {
      setCurrent({ ...d, result: null });
      setProgress(null);
      setFilter(d.totals.invalid + d.totals.duplicates + d.totals.mismatch > 0 ? 'problems' : 'all');
    },
    onError: (e) => toast(e instanceof ApiError ? e.message : 'Upload failed.', 'bad'),
  });
  const commit = useMutation({
    mutationFn: (id: string) => api(`/admin/roster/imports/${id}/commit`, { method: 'POST' }),
    onSuccess: () => {
      setProgress({ done: 0, total: current!.totals.importable });
      setCurrent((c) => (c ? { ...c, status: 'COMMITTING' } : c));
    },
    onError: (e) => toast(e.message, 'bad'),
  });
  const undo = useMutation({
    mutationFn: (id: string) => api(`/admin/roster/imports/${id}/undo`, { method: 'POST' }),
    onSuccess: () => {
      toast('Import undone. People are back where they were.');
      void qc.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: (e) => toast(e.message, 'bad'),
  });

  // Live progress from the worker, with a polling fallback (the socket may reconnect mid-import).
  useEffect(() => {
    if (current?.status !== 'COMMITTING') return;
    const s = getSocket();
    const onProgress = (p: { importId: string; done?: number; total?: number; finished?: boolean; failed?: boolean; message?: string }) => {
      if (p.importId !== current.id) return;
      if (p.failed) toast(p.message ?? 'The import failed.', 'bad');
      if (p.done != null && p.total != null) setProgress({ done: p.done, total: p.total });
      if (p.finished || p.failed) void refreshCurrent(current.id);
    };
    s.on(Ev.rosterProgress, onProgress);
    const t = setInterval(() => void refreshCurrent(current.id), 3000);
    return () => {
      s.off(Ev.rosterProgress, onProgress);
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.status, current?.id]);

  async function refreshCurrent(id: string) {
    const d = await api<ImportDetail>(`/admin/roster/imports/${id}`);
    if (d.status !== 'COMMITTING') {
      setCurrent(d);
      setProgress({ done: d.totals.importable, total: d.totals.importable });
      void qc.invalidateQueries({ queryKey: ['admin'] });
    }
  }

  const t = current?.totals;
  const rows = current ? current.rows.filter((r) => filter === 'all' || r.status !== 'valid') : [];
  const started = current && current.status !== 'VALIDATED';
  const finished = current && (current.status === 'COMMITTED' || current.status === 'FAILED');

  return (
    <>
      <PageHeader
        before="Roster "
        highlight="import"
        subtitle="Upload a CSV. Every row is checked before anyone is added, moved or given a role."
        actions={
          <button type="button" className="btn btn-g" onClick={() => void downloadFile('/admin/roster/template.csv', 'nextwave-roster-template.csv').catch((e: Error) => toast(e.message, 'bad'))}>
            Download template
          </button>
        }
      />
      <section className="card" style={{ padding: 24 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
          <div>
            <div className="label">Columns</div>
            <p className="mono" style={{ marginTop: 4, fontSize: '0.875rem' }}>
              email, name, enrollment_id, role, course, year, section, subject
            </p>
            <p className="muted" style={{ marginTop: 4, fontSize: 'var(--fs-xs)' }}>
              role = student / faculty / head. Teachers need subject. Only @gehu.ac.in emails are accepted. Staff rows set classes only: create the staff account under Users › Add staff.
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {current && (
              <span className="mono" style={{ fontSize: '0.875rem' }}>
                {current.fileName}
              </span>
            )}
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) upload.mutate(f);
                e.target.value = '';
              }}
            />
            <button type="button" className="btn btn-p" onClick={() => fileRef.current?.click()} disabled={upload.isPending || current?.status === 'COMMITTING'}>
              {upload.isPending ? 'Checking…' : current ? 'Choose another file' : 'Choose a CSV file'}
            </button>
          </div>
        </div>
      </section>

      {t && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(150px, 100%), 1fr))', gap: 16, marginTop: 22 }}>
          {(
            [
              ['Rows', t.rows, undefined],
              ['Valid', t.valid, 'var(--ok)'],
              ['Invalid', t.invalid, 'var(--danger)'],
              ['Duplicates', t.duplicates, 'var(--warn)'],
              ['ID mismatch', t.mismatch, 'var(--warn)'],
            ] as const
          ).map(([label, value, color]) => (
            <div key={label} className="soft" style={{ padding: 16 }}>
              <div className="label">{label}</div>
              <div className="disp" style={{ fontSize: 'var(--fs-stat)', fontWeight: 600, color }}>
                {value}
              </div>
            </div>
          ))}
        </div>
      )}

      {current && !started && (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: 22 }}>
          <Segmented label="Rows to show" value={filter} onChange={setFilter} options={[{ value: 'all', label: 'All rows' }, { value: 'problems', label: 'Only problems' }]} />
          <button type="button" className="btn btn-p" disabled={!t!.importable || commit.isPending} onClick={() => commit.mutate(current.id)}>
            Import {t!.importable} valid rows
          </button>
        </div>
      )}

      {started && (
        <section className="card" style={{ padding: 20, marginTop: 22 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.875rem', fontWeight: 600, marginBottom: 8 }}>
            <span style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              {!finished && (
                <span aria-label="Importing" style={{ width: 20, height: 20, borderRadius: '50%', border: '2px solid var(--ink)', borderTopColor: 'transparent', animation: 'nw-spin 1s linear infinite' }} />
              )}
              {current.status === 'FAILED' ? 'Import stopped' : finished ? 'Import finished' : current.status === 'UNDONE' ? 'Import undone' : 'Importing…'}
            </span>
            <span className="mono">
              {progress?.done ?? 0} / {progress?.total ?? t!.importable}
            </span>
          </div>
          <div style={{ height: 14, borderRadius: 999, border: '2px solid var(--ink)', background: '#fff', overflow: 'hidden' }}>
            <div style={{ width: `${progress && progress.total ? (progress.done / progress.total) * 100 : 0}%`, height: '100%', background: 'var(--lime)', transition: 'width .25s' }} />
          </div>
          {finished && (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
                <Link to="/admin/org" className="btn btn-p">
                  See sections
                </Link>
                <button type="button" className="btn btn-g" onClick={() => void downloadFile(`/admin/roster/imports/${current.id}/skipped.csv`, 'skipped-rows.csv').catch((e: Error) => toast(e.message, 'bad'))}>
                  Download skipped rows
                </button>
              </div>
              {current.result && (
                <p className="muted" style={{ fontSize: 'var(--fs-xs)', marginTop: 8 }}>
                  {current.result.imported} rows imported. {current.result.moved} students were moved between sections. {current.result.flagged} flagged for an ID check.
                  {current.result.activated ? ` ${current.result.activated} waiting accounts were activated.` : ''}
                  {current.result.roleKept ? ` ${current.result.roleKept} roles set by an admin were kept.` : ''}
                </p>
              )}
            </>
          )}
        </section>
      )}

      {current && (
        <section className="card" style={{ overflow: 'hidden', marginTop: 16 }}>
          {rows.length === 0 ? (
            <EmptyState title="No problems">Every row is ready to import.</EmptyState>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="tbl-stack" ref={stackTable} style={{ width: '100%', minWidth: 860, borderCollapse: 'collapse', fontSize: '0.875rem' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--line)', textAlign: 'left' }}>
                    <th className="label" data-nolabel style={{ padding: '10px 16px' }}>
                      Row
                    </th>
                    <th className="label">Status</th>
                    <th className="label">Email</th>
                    <th className="label">Role</th>
                    <th className="label">Unit</th>
                    <th className="label" style={{ paddingRight: 16 }}>
                      Notes
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, 500).map((r) => (
                    <tr key={r.row} className="row">
                      <td className="mono" style={{ padding: '9px 16px', fontSize: 'var(--fs-xs)' }}>
                        {r.row}
                      </td>
                      <td>
                        <Badge tone={STATUS_TONE[r.status]}>{r.status}</Badge>
                      </td>
                      <td className="mono" style={{ fontSize: 'var(--fs-xs)' }}>
                        {r.email}
                      </td>
                      <td>{r.role}</td>
                      <td className="mono" style={{ fontSize: 'var(--fs-xs)' }}>
                        {r.unit}
                      </td>
                      <td style={{ paddingRight: 16 }} className={r.status === 'valid' ? 'muted' : undefined}>
                        {r.notes}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {rows.length > 500 && (
                <p className="muted" style={{ padding: '10px 16px', fontSize: 'var(--fs-xs)' }}>
                  Showing the first 500 rows. Download skipped rows after import for the full list of problems.
                </p>
              )}
            </div>
          )}
        </section>
      )}

      <div className="label" style={{ margin: '34px 0 12px' }}>
        Recent imports
      </div>
      <section className="card" style={{ overflow: 'hidden' }}>
        {!history.data?.length ? (
          <EmptyState title="No imports yet">Upload your first roster CSV above.</EmptyState>
        ) : (
          <ul>
            {history.data.map((h) => (
              <li key={h.id} className="row" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', padding: '12px 20px', fontSize: '0.875rem' }}>
                <span className="mono" style={{ fontWeight: 700 }}>
                  {h.fileName}
                </span>
                <span className="muted">
                  {fmtDate(h.createdAt)}, {fmtTime(h.createdAt)}
                </span>
                <span className="mono" style={{ marginLeft: 'auto', fontSize: 'var(--fs-xs)' }}>
                  {h.totals.importable} {h.status === 'VALIDATED' ? 'ready' : 'imported'} · {h.totals.invalid} invalid · {h.totals.duplicates} duplicate
                </span>
                <Badge tone={h.status === 'COMMITTED' ? 'ok' : h.status === 'FAILED' ? 'bad' : 'mute'}>
                  {{ VALIDATED: 'checked', COMMITTING: 'running', COMMITTED: 'done', UNDONE: 'undone', FAILED: 'failed' }[h.status]}
                </Badge>
                {(h.status === 'COMMITTED' || h.status === 'FAILED') && (
                  <button
                    type="button"
                    className="mono"
                    style={{ fontSize: 'var(--fs-xs)', fontWeight: 700, background: 'none', border: 0, textDecoration: 'underline', cursor: 'pointer', padding: 0 }}
                    onClick={async () => {
                      if (await confirm({ title: `Undo ${h.fileName}?`, body: 'Section moves, teaching assignments and roster rows from this import are reversed. This is logged.', confirmLabel: 'Undo import', danger: true }))
                        undo.mutate(h.id);
                    }}
                  >
                    undo
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
