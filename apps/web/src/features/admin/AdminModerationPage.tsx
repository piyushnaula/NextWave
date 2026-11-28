import { HandledItem, MOD_MUTE_LABEL, ModerationReport, ModerationStats, ModMuteDuration, MutedMember, REPORT_REASONS } from '@nextwave/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useOverlay } from '../../components/overlay';
import { ErrorBox, PageHeader, Spinner, StatTile, TabPills, timeAgo } from '../../components/ui';
import { api } from '../../lib/api';
import { openAttachment } from '../announcements/announcementsApi';

type Tab = 'reports' | 'muted' | 'done';

const ACTION_STYLE: Record<string, { label: string; style: React.CSSProperties }> = {
  remove: { label: 'removed', style: { background: '#fff0ec', borderColor: 'rgba(255,91,58,.5)', color: '#c63b20' } },
  mute: { label: 'muted', style: { background: '#fff5dc', borderColor: '#f3d48a', color: '#8a5a00' } },
  kick: { label: 'removed from group', style: { background: 'var(--ink)', borderColor: 'var(--ink)', color: 'var(--lime)' } },
  dismiss: { label: 'dismissed', style: { background: '#fff', borderColor: 'var(--line)', color: 'var(--muted)' } },
  unmute: { label: 'unmuted', style: { background: '#fff', borderColor: 'var(--line)', color: 'var(--muted)' } },
};
const actionOf = (a: string) => ACTION_STYLE[a.replace(/^(moderation|chat)\./, '')] ?? ACTION_STYLE.dismiss!;
const reasonShort = (r: string) => REPORT_REASONS.find((x) => x.value === r)?.short ?? r.toLowerCase();

/** "ends in 42 min" / "ends in 5 days" / "ends tomorrow". */
function endsIn(iso: string) {
  const ms = new Date(iso).getTime() - Date.now();
  const min = Math.max(1, Math.round(ms / 60_000));
  if (min < 60) return `ends in ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `ends in ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? 'ends tomorrow' : `ends in ${d} days`;
}

function ReportCard({ r }: { r: ModerationReport }) {
  const qc = useQueryClient();
  const { toast, confirm } = useOverlay();
  const [duration, setDuration] = useState<ModMuteDuration>('1h');
  const [reveal, setReveal] = useState(false);
  const act = useMutation({
    mutationFn: (body: Record<string, unknown>) => api(`/moderation/messages/${r.messageId}/actions`, { method: 'POST', body }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['moderation'] });
      void qc.invalidateQueries({ queryKey: ['badges'] });
    },
    onError: (e) => {
      toast((e as Error).message, 'bad');
      void qc.invalidateQueries({ queryKey: ['moderation'] });
    },
  });
  // Abusive text is hidden in the preview until the moderator chooses to read it.
  const masked = r.reason === 'ABUSE' && !reveal && !!r.body;
  return (
    <article className="card pop" style={{ padding: 20 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <span className="chip">{r.conversation.title}</span>
        <span className="badge b-bad">
          {r.count} report{r.count === 1 ? '' : 's'}
        </span>
        <span className="chip">{reasonShort(r.reason)}</span>
        <span className="mono muted" style={{ marginLeft: 'auto', fontSize: 'var(--fs-xs)' }}>
          {timeAgo(r.latestAt)}
        </span>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, marginTop: 14 }}>
        <div style={{ flex: '2 1 340px', minWidth: 0 }}>
          <div className="label" style={{ marginBottom: 6 }}>
            Context
          </div>
          <div className="ctx">{r.before ?? '—'}</div>
          <div className="quote">
            <div style={{ fontWeight: 700, fontSize: 'var(--fs-sm)', marginBottom: 4 }}>
              {r.sender ? `${r.sender.name}${r.sender.enrollmentId ? ` · ${r.sender.enrollmentId}` : ''}` : 'Unknown sender'}
            </div>
            {r.removed ? (
              <span className="muted">[already removed]</span>
            ) : masked ? (
              <span className="muted">
                [message hidden for preview — contains abuse]{' '}
                <button type="button" className="mono" onClick={() => setReveal(true)} style={{ border: 0, background: 'none', textDecoration: 'underline', cursor: 'pointer', fontSize: 'var(--fs-xs)', padding: 0 }}>
                  show
                </button>
              </span>
            ) : (
              <span style={{ overflowWrap: 'anywhere' }}>{r.body}</span>
            )}
            {r.media && !r.removed && (
              <button type="button" className="file" style={{ marginTop: 8 }} onClick={() => void openAttachment(r.media!.id).catch((e: Error) => toast(e.message, 'bad'))}>
                <span className="badge b-ink">{r.media.kind}</span>
                {r.media.fileName}
              </button>
            )}
          </div>
          <div className="ctx">{r.after ?? '—'}</div>
        </div>
        <div style={{ flex: '1 1 220px', minWidth: 0, borderRadius: 14, border: '1px solid var(--line)', background: '#fff', padding: 14, fontSize: 'var(--fs-sm)' }}>
          <div className="label" style={{ marginBottom: 8 }}>
            Sender history
          </div>
          <div style={{ whiteSpace: 'pre-line', lineHeight: 1.6 }}>{r.history.join('\n')}</div>
        </div>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--line)' }}>
        <button type="button" className="btn btn-d btn-sm" disabled={act.isPending || r.removed} onClick={() => act.mutate({ action: 'remove' })}>
          Remove message
        </button>
        <select className="sel" aria-label="Mute length" value={duration} onChange={(e) => setDuration(e.target.value as ModMuteDuration)}>
          {(Object.keys(MOD_MUTE_LABEL) as ModMuteDuration[]).map((d) => (
            <option key={d} value={d}>
              Mute {MOD_MUTE_LABEL[d]}
            </option>
          ))}
        </select>
        <button type="button" className="btn btn-g btn-sm" disabled={act.isPending || !r.sender} onClick={() => act.mutate({ action: 'mute', duration })}>
          Mute in this group
        </button>
        <button
          type="button"
          className="btn btn-g btn-sm"
          disabled={act.isPending || !r.canKick || !r.sender}
          title={r.canKick ? undefined : 'Section chats follow the roster. Mute instead.'}
          onClick={async () => {
            if (await confirm({ title: `Remove ${r.sender?.name} from ${r.conversation.title}?`, body: 'They stop getting this group’s messages. This is logged.', confirmLabel: 'Remove from group', danger: true }))
              act.mutate({ action: 'kick' });
          }}
        >
          Remove from group
        </button>
        <button type="button" className="btn btn-g btn-sm" style={{ marginLeft: 'auto' }} disabled={act.isPending} onClick={() => act.mutate({ action: 'dismiss' })}>
          Dismiss
        </button>
      </div>
    </article>
  );
}

/** AdminModeration.html — `/admin/moderation`. */
export function AdminModerationPage() {
  const [tab, setTab] = useState<Tab>('reports');
  const qc = useQueryClient();
  const { toast } = useOverlay();
  const stats = useQuery({ queryKey: ['moderation', 'stats'], queryFn: () => api<ModerationStats>('/moderation/stats'), refetchInterval: 30_000 });
  const reports = useQuery({ queryKey: ['moderation', 'reports'], queryFn: () => api<ModerationReport[]>('/moderation/reports'), refetchInterval: 30_000 });
  const muted = useQuery({ queryKey: ['moderation', 'muted'], queryFn: () => api<MutedMember[]>('/moderation/muted'), enabled: tab === 'muted' });
  const handled = useQuery({ queryKey: ['moderation', 'handled'], queryFn: () => api<HandledItem[]>('/moderation/handled'), enabled: tab === 'done' });
  const unmute = useMutation({
    mutationFn: (m: MutedMember) => api(`/conversations/${m.conversation.id}/moderation/unmute`, { method: 'POST', body: { userId: m.user.id } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['moderation'] }),
    onError: (e) => toast((e as Error).message, 'bad'),
  });
  const s = stats.data;

  return (
    <>
      <PageHeader before="Chat " highlight="moderation" subtitle="Reported messages from every group. Teachers handle their own sections; you see them all." />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(160px, 100%), 1fr))', gap: 16 }}>
        <StatTile label="Open reports" value={s?.openReports ?? '—'} valueColor="var(--danger)" />
        <StatTile label="Muted now" value={s?.mutedNow ?? '—'} sub={s ? `in ${s.mutedGroups} group${s.mutedGroups === 1 ? '' : 's'}` : undefined} subTone="muted" />
        <StatTile label="Removed · 30 d" value={s?.removed30d ?? '—'} sub="messages" subTone="muted" />
        <StatTile label="Bad uploads blocked" value={s?.blockedUploads30d ?? '—'} sub="wrong file type" subTone="muted" />
      </div>

      <TabPills
        label="Moderation"
        value={tab}
        onChange={setTab}
        style={{ margin: '26px 0 18px' }}
        options={[
          { value: 'reports', label: 'Open reports' },
          { value: 'muted', label: 'Muted users' },
          { value: 'done', label: 'Handled' },
        ]}
      />

      {tab === 'reports' &&
        (reports.isLoading ? (
          <Spinner />
        ) : reports.error ? (
          <ErrorBox error={reports.error} onRetry={() => void reports.refetch()} />
        ) : reports.data!.length === 0 ? (
          <div style={{ borderRadius: 18, border: '2px dashed rgba(21,22,28,.25)', padding: 40, textAlign: 'center' }}>
            <div className="disp" style={{ fontSize: 'var(--fs-card-title)', fontWeight: 600 }}>
              No open reports
            </div>
            <p className="muted" style={{ marginTop: 6 }}>
              Anyone can report a message from the chat menu.
            </p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            {reports.data!.map((r) => (
              <ReportCard key={r.messageId} r={r} />
            ))}
          </div>
        ))}

      {tab === 'muted' && (
        <section className="card" style={{ overflow: 'hidden' }}>
          {muted.isLoading ? (
            <Spinner />
          ) : muted.data?.length === 0 ? (
            <p className="muted" style={{ padding: 20 }}>
              Nobody is muted right now.
            </p>
          ) : (
            <ul>
              {muted.data?.map((m) => (
                <li key={`${m.conversation.id}-${m.user.id}`} className="row" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', padding: '14px 20px', fontSize: '0.875rem' }}>
                  <span style={{ fontWeight: 600 }}>{m.user.name}</span>
                  <span className="chip">{m.conversation.title}</span>
                  <span className="muted" style={{ fontSize: 'var(--fs-xs)' }}>
                    by {m.by ?? 'a moderator'}
                    {m.reason ? ` · ${m.reason}` : ''}
                  </span>
                  <span className="mono" style={{ marginLeft: 'auto', fontSize: 'var(--fs-xs)' }}>
                    {endsIn(m.until)}
                  </span>
                  <button type="button" className="btn btn-g btn-sm" disabled={unmute.isPending} onClick={() => unmute.mutate(m)}>
                    Unmute
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {tab === 'done' && (
        <section className="card" style={{ overflow: 'hidden' }}>
          {handled.isLoading ? (
            <Spinner />
          ) : handled.data?.length === 0 ? (
            <p className="muted" style={{ padding: 20 }}>
              Nothing handled in the last 30 days.
            </p>
          ) : (
            <ul>
              {handled.data?.map((h) => {
                const a = actionOf(h.action);
                return (
                  <li key={h.id} className="row" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', padding: '14px 20px', fontSize: '0.875rem' }}>
                    <span className="badge" style={a.style}>
                      {a.label}
                    </span>
                    <span style={{ flex: 1, minWidth: 0 }}>{h.summary.replace(/^(removed|muted|removed from group|dismissed) · /, '')}</span>
                    <span className="mono muted" style={{ fontSize: 'var(--fs-xs)' }}>
                      {timeAgo(h.at)} · logged
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </>
  );
}
