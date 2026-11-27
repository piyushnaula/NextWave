import type {
  BackupRunDto,
  FailedJob,
  LatencyKpi,
  ServiceTile,
  SystemJobRow,
  SystemOverview,
} from '@nextwave/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ReactNode, useState } from 'react';
import { useOverlay } from '../../components/overlay';
import { ErrorBox, fmtTime, PageHeader, Spinner, timeAgo } from '../../components/ui';
import { api } from '../../lib/api';
import { FeatureSwitches } from './AdminAuditPage';
import { stackTable } from '../../lib/stackTable';

const POLL_MS = 10_000;
const DAY_MS = 86_400_000;
const fmt = (n: number) => n.toLocaleString('en-IN');

const DOT: Record<ServiceTile['status'], string> = {
  ok: 'var(--live)',
  slow: '#e39b0b',
  down: 'var(--coral)',
  off: 'var(--muted)',
};

function sizeOf(bytes: number | null): string {
  if (bytes === null) return '—';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** "today 03:00", "yesterday 03:00", or "3d ago". */
function when(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const days = Math.round(
    (new Date(today.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / DAY_MS,
  );
  if (days === 0) return `today ${fmtTime(d)}`;
  if (days === 1) return `yesterday ${fmtTime(d)}`;
  return timeAgo(iso);
}

/** AdminSystem.html — is everything up during class hours? */
export function AdminSystemPage() {
  const q = useQuery({
    queryKey: ['admin', 'system'],
    queryFn: () => api<SystemOverview>('/admin/system'),
    refetchInterval: POLL_MS,
  });
  const [seeing, setSeeing] = useState<SystemJobRow | null>(null);
  const d = q.data;

  return (
    <>
      <PageHeader
        before="System "
        highlight="health"
        subtitle="Is everything up during class hours? You cannot fix what you cannot see."
        actions={
          d?.grafanaUrl ? (
            <a href={d.grafanaUrl} target="_blank" rel="noopener noreferrer" className="btn btn-g">
              Open Grafana
            </a>
          ) : undefined
        }
      />
      {q.isLoading ? (
        <Spinner />
      ) : !d ? (
        <ErrorBox error={q.error} onRetry={() => void q.refetch()} />
      ) : (
        <>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(170px, 100%), 1fr))',
              gap: 16,
            }}
          >
            <Kpi
              label="Online now"
              value={fmt(d.kpis.online)}
              sub="socket connections"
              tone="muted"
            />
            <LatencyTile label="Chat · p95" k={d.kpis.chat} />
            <LatencyTile label="Canvas · p95" k={d.kpis.canvas} />
            <Kpi
              label="Uptime · class hours"
              value={d.kpis.uptime.pct === null ? '—' : `${d.kpis.uptime.pct}%`}
              sub={
                d.kpis.uptime.pct === null
                  ? 'no class-hours samples yet'
                  : `this month · goal ${d.kpis.uptime.goalPct}%`
              }
              tone={
                d.kpis.uptime.pct === null
                  ? 'muted'
                  : d.kpis.uptime.pct >= d.kpis.uptime.goalPct
                    ? 'ok'
                    : 'bad'
              }
            />
          </div>

          <div className="label" style={{ margin: '26px 0 12px' }}>
            Services
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(min(200px, 100%), 1fr))',
              gap: 12,
            }}
          >
            {d.services.map((s) => (
              <Service key={s.key} s={s} />
            ))}
          </div>
          {d.videoDegraded && (
            <div
              role="status"
              style={{
                marginTop: 12,
                borderRadius: 12,
                border: '1px solid var(--warn-line)',
                background: 'var(--warn-bg)',
                color: 'var(--warn)',
                padding: '10px 14px',
                fontSize: '0.875rem',
                fontWeight: 500,
              }}
            >
              Video is slow. Chat and canvas keep working — they do not depend on LiveKit.
            </div>
          )}

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 24,
              marginTop: 24,
              alignItems: 'flex-start',
            }}
          >
            <div
              style={{
                flex: '2 1 460px',
                minWidth: 0,
                display: 'flex',
                flexDirection: 'column',
                gap: 20,
              }}
            >
              <JobsCard jobs={d.jobs} onSee={setSeeing} />
              {seeing && <FailedCard job={seeing} onClose={() => setSeeing(null)} />}
            </div>
            <div
              style={{
                flex: '1 1 300px',
                minWidth: 0,
                display: 'flex',
                flexDirection: 'column',
                gap: 20,
              }}
            >
              <BackupsCard b={d.backups} />
              <FeatureSwitches variant="buttons" />
            </div>
          </div>
          <p className="mono muted" style={{ fontSize: 'var(--fs-2xs)', marginTop: 18 }}>
            Updated {fmtTime(d.at)} · refreshes every 10 s · latency is the slowest API copy over
            the last 15 minutes
          </p>
        </>
      )}
    </>
  );
}

function Kpi({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: ReactNode;
  sub: ReactNode;
  tone: 'ok' | 'bad' | 'muted';
}) {
  const color = { ok: 'var(--ok)', bad: 'var(--danger)', muted: 'var(--muted)' }[tone];
  return (
    <div className="svc">
      <div className="label">{label}</div>
      <div
        className="disp"
        style={{ fontSize: '2rem', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}
      >
        {value}
      </div>
      <div
        className="mono"
        style={{ fontSize: 'var(--fs-2xs)', fontWeight: tone === 'muted' ? 400 : 700, color }}
      >
        {sub}
      </div>
    </div>
  );
}

function LatencyTile({ label, k }: { label: string; k: LatencyKpi }) {
  if (k.p95Ms === null)
    return (
      <Kpi
        label={label}
        value="—"
        sub={`no traffic in 15 min · target ${k.targetMs} ms`}
        tone="muted"
      />
    );
  const ok = k.p95Ms <= k.targetMs;
  return (
    <Kpi
      label={label}
      value={`${fmt(k.p95Ms)} ms`}
      sub={ok ? `target under ${k.targetMs} ms` : `over the ${k.targetMs} ms target`}
      tone={ok ? 'ok' : 'bad'}
    />
  );
}

function Service({ s }: { s: ServiceTile }) {
  const tint =
    s.status === 'slow'
      ? { background: 'var(--warn-bg)', borderColor: 'var(--warn-line)' }
      : s.status === 'down'
        ? { background: 'var(--danger-bg)', borderColor: 'var(--danger-line)' }
        : undefined;
  const detailColor =
    s.status === 'slow' ? 'var(--warn)' : s.status === 'down' ? 'var(--danger)' : undefined;
  return (
    <div className="svc" style={tint} aria-label={`${s.name}: ${s.status}`}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 700 }}>
        <span
          className="dot"
          style={{ background: DOT[s.status], animation: s.status === 'off' ? 'none' : undefined }}
          aria-hidden="true"
        />
        {s.name}
      </div>
      <div
        className={`mono${detailColor ? '' : ' muted'}`}
        style={{ fontSize: 'var(--fs-2xs)', color: detailColor }}
      >
        {s.detail}
      </div>
    </div>
  );
}

function JobsCard({ jobs, onSee }: { jobs: SystemJobRow[]; onSee: (j: SystemJobRow) => void }) {
  const qc = useQueryClient();
  const { toast } = useOverlay();
  const retry = useMutation({
    mutationFn: (j: SystemJobRow) =>
      api<{ retried: number }>(`/admin/system/jobs/${j.queue}/retry-failed`, {
        method: 'POST',
        body: { name: j.name },
      }),
    onSuccess: (r, j) => {
      toast(
        r.retried
          ? `${fmt(r.retried)} “${j.label}” job${r.retried === 1 ? '' : 's'} sent again.`
          : 'Nothing left to retry.',
      );
      void qc.invalidateQueries({ queryKey: ['admin', 'system'] });
    },
    onError: (e) => toast(e.message, 'bad'),
  });
  return (
    <section className="card" style={{ overflow: 'hidden' }}>
      <div className="label" style={{ padding: '18px 20px 6px' }}>
        Background jobs
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table className="tbl-stack" ref={stackTable} style={{ width: '100%', minWidth: 520, borderCollapse: 'collapse', fontSize: '0.875rem' }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--line)', textAlign: 'left' }}>
              <th className="label" data-nolabel style={{ padding: '8px 20px' }}>
                Job
              </th>
              <th className="label">Waiting</th>
              <th className="label">Done · 1 h</th>
              <th className="label">Failed</th>
              <th className="label" style={{ paddingRight: 20 }}>
                <span className="sr-only">Action</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {jobs.map((j) => (
              <tr key={`${j.queue}:${j.name}`} className="row">
                <td style={{ padding: '10px 20px', fontWeight: 600 }}>{j.label}</td>
                <td className="mono">{fmt(j.waiting)}</td>
                <td className="mono">{fmt(j.done1h)}</td>
                <td
                  className="mono"
                  style={j.failed ? { color: 'var(--danger)', fontWeight: 700 } : undefined}
                >
                  {fmt(j.failed)}
                </td>
                <td style={{ paddingRight: 20, whiteSpace: 'nowrap' }}>
                  {j.failed > 0 && (
                    <span style={{ display: 'inline-flex', gap: 6 }}>
                      {j.action === 'retry' && (
                        <button
                          type="button"
                          className="btn btn-g btn-sm"
                          disabled={retry.isPending}
                          onClick={() => retry.mutate(j)}
                        >
                          Retry
                        </button>
                      )}
                      <button type="button" className="btn btn-g btn-sm" onClick={() => onSee(j)}>
                        See
                      </button>
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function FailedCard({ job, onClose }: { job: SystemJobRow; onClose: () => void }) {
  const q = useQuery({
    queryKey: ['admin', 'system', 'failed', job.queue, job.name],
    queryFn: () =>
      api<FailedJob[]>(`/admin/system/jobs/${job.queue}/failed`, { query: { name: job.name } }),
  });
  return (
    <section className="card" style={{ padding: 20 }} aria-label={`Failed ${job.label} jobs`}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 10,
          marginBottom: 8,
        }}
      >
        <div className="label">Failed · {job.label}</div>
        <button type="button" className="btn btn-g btn-sm" onClick={onClose}>
          Close
        </button>
      </div>
      {q.isLoading ? (
        <Spinner />
      ) : q.error ? (
        <ErrorBox error={q.error} onRetry={() => void q.refetch()} />
      ) : !q.data?.length ? (
        <p className="muted" style={{ fontSize: '0.875rem' }}>
          No failures left — they were retried or cleaned up.
        </p>
      ) : (
        <ul>
          {q.data.map((f) => (
            <li key={f.id} className="row" style={{ padding: '10px 0', fontSize: '0.875rem' }}>
              <div className="mono muted" style={{ fontSize: 'var(--fs-2xs)' }}>
                {f.failedAt ? timeAgo(f.failedAt) : '—'} · tried {f.attempts}× · job {f.id}
              </div>
              <div style={{ marginTop: 2, wordBreak: 'break-word' }}>{f.reason}</div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function BackupsCard({ b }: { b: SystemOverview['backups'] }) {
  const qc = useQueryClient();
  const { toast } = useOverlay();
  const [asked, setAsked] = useState<{ kind: 'backup' | 'restore-test'; at: number } | null>(null);
  const run = useMutation({
    mutationFn: (kind: 'backup' | 'restore-test') =>
      api(`/admin/system/backups/${kind === 'backup' ? 'run' : 'restore-test'}`, {
        method: 'POST',
      }),
    onSuccess: (_r, kind) => {
      setAsked({ kind, at: Date.now() });
      void qc.invalidateQueries({ queryKey: ['admin', 'system'] });
    },
    onError: (e) => toast(e.message, 'bad'),
  });
  const latestBackupRun = b.recent.find((r) => r.kind === 'BACKUP');
  const backupFailed = latestBackupRun?.status === 'failed' ? latestBackupRun : null;
  const test = b.lastRestoreTest;
  const testStale =
    !test ||
    test.status !== 'ok' ||
    Date.now() - new Date(test.startedAt).getTime() > b.restoreStaleDays * DAY_MS;
  // "Queued" until the worker picks it up and the run appears as running.
  const pending = (kind: 'backup' | 'restore-test') =>
    asked?.kind === kind && Date.now() - asked.at < 60_000;
  const testing =
    b.running.restoreTest || (pending('restore-test') && !finishedSince(test, asked?.at));
  const backingUp =
    b.running.backup ||
    (pending('backup') &&
      !finishedSince(b.recent.find((r) => r.kind === 'BACKUP') ?? null, asked?.at));
  const justTested = test && asked?.kind === 'restore-test' && finishedSince(test, asked.at);

  return (
    <section className="card" style={{ padding: 20 }}>
      <div className="label" style={{ marginBottom: 10 }}>
        Backups
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8, fontSize: '0.875rem' }}>
        <span>Last backup</span>
        <span
          className="mono"
          style={{ fontWeight: 700, color: b.lastBackup ? undefined : 'var(--danger)' }}
        >
          {b.lastBackup ? when(b.lastBackup.startedAt) : 'never'}
        </span>
        <span>Size</span>
        <span className="mono" style={{ fontWeight: 700 }}>
          {sizeOf(b.lastBackup?.sizeBytes ?? null)}
        </span>
        <span>Last restore test</span>
        <span
          className="mono"
          style={{
            fontWeight: 700,
            color:
              test?.status === 'failed' ? 'var(--danger)' : testStale ? 'var(--warn)' : undefined,
          }}
        >
          {test
            ? `${test.status === 'failed' ? 'failed · ' : ''}${timeAgo(test.startedAt)}`
            : 'never'}
        </span>
      </div>
      {backupFailed && (
        <p role="alert" style={{ marginTop: 10, fontSize: 'var(--fs-sm)', color: 'var(--danger)' }}>
          Last night's backup failed: {backupFailed.note ?? 'see the worker logs'}.
        </p>
      )}
      <button
        type="button"
        className="btn btn-p"
        style={{ width: '100%', marginTop: 14 }}
        disabled={testing || run.isPending || !b.lastBackup}
        onClick={() => run.mutate('restore-test')}
      >
        {testing
          ? 'Restoring to test server…'
          : justTested
            ? test.status === 'ok'
              ? '✓ Restore test passed'
              : '✕ Restore test failed — see note'
            : 'Run restore test'}
      </button>
      {justTested && test.note && (
        <p className="mono muted" style={{ fontSize: 'var(--fs-2xs)', marginTop: 8 }}>
          {test.note}
        </p>
      )}
      <button
        type="button"
        className="btn btn-g btn-sm"
        style={{ width: '100%', marginTop: 8 }}
        disabled={backingUp || run.isPending}
        onClick={() => run.mutate('backup')}
      >
        {backingUp ? 'Backing up…' : 'Back up now'}
      </button>
    </section>
  );
}

function finishedSince(r: BackupRunDto | null, since: number | undefined): r is BackupRunDto {
  return (
    !!r &&
    !!r.finishedAt &&
    since !== undefined &&
    new Date(r.finishedAt).getTime() >= since - 5_000
  );
}
