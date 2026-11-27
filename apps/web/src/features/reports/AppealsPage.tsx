import type { AppealCard } from '@nextwave/shared';
import { useState } from 'react';
import { useOverlay } from '../../components/overlay';
import { Badge, ErrorBox, PageHeader, Segmented, Spinner, timeAgo } from '../../components/ui';
import { useAppeals, useDecideAppeal } from './reportsApi';

const IST = 'Asia/Kolkata';
const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: IST });
/** "2 days ago", or a date once it is older than a week. */
const ago = (iso: string) =>
  Date.now() - new Date(iso).getTime() > 7 * 86_400_000 ? day(iso) : timeAgo(iso);

function Card({ a }: { a: AppealCard }) {
  const decide = useDecideAppeal();
  const { toast, confirm } = useOverlay();
  const [reply, setReply] = useState('');
  const [error, setError] = useState<string | null>(null);
  const run = async (decision: 'ACCEPT' | 'REJECT') => {
    if (reply.trim().length < 3) return setError('Write a reply first — the student will see it.');
    if (
      decision === 'REJECT' &&
      !(await confirm({
        title: `Reject ${a.student.name}’s appeal?`,
        body: 'The student is notified with your reply. The record stays as it is.',
        confirmLabel: 'Reject',
        danger: true,
      }))
    )
      return;
    setError(null);
    decide.mutate(
      { id: a.id, decision, reply: reply.trim() },
      {
        onSuccess: () =>
          toast(
            decision === 'ACCEPT'
              ? `${a.student.name} is marked present.`
              : 'Appeal rejected. The student was notified.',
          ),
        onError: (e) => setError((e as Error).message),
      },
    );
  };
  return (
    <article className="card" style={{ padding: 20 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <span style={{ fontWeight: 700, fontSize: '1.0625rem' }}>{a.student.name}</span>
        <span className="mono muted" style={{ fontSize: 'var(--fs-xs)' }}>
          {a.student.enrollmentId}
        </span>
        <span className="chip">
          {a.session.subject} · {day(a.session.date)} · {a.session.recordStatus.toLowerCase()}
        </span>
        <Badge tone={a.status === 'OPEN' ? 'blue' : a.status === 'ACCEPTED' ? 'ok' : 'bad'}>
          {a.status.toLowerCase()}
        </Badge>
        <span className="muted" style={{ marginLeft: 'auto', fontSize: 'var(--fs-sm)' }}>
          {ago(a.createdAt)}
        </span>
      </div>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))',
          gap: 16,
          marginTop: 14,
        }}
      >
        <div>
          <div className="label">Student says</div>
          <p className="disp" style={{ fontSize: '1.125rem', fontStyle: 'italic', marginTop: 6 }}>
            “{a.details}”
          </p>
          <div className="mono muted" style={{ fontSize: 'var(--fs-xs)', marginTop: 6 }}>
            Reason picked: {a.reason}
          </div>
        </div>
        <div
          style={{
            background: '#fff',
            border: '1px solid var(--line)',
            borderRadius: 12,
            padding: '12px 14px',
          }}
        >
          <div className="label">System data</div>
          <div style={{ fontSize: '0.875rem', marginTop: 6, whiteSpace: 'pre-line' }}>
            {a.evidence.join('\n')}
          </div>
        </div>
      </div>
      {a.status === 'OPEN' ? (
        <div style={{ borderTop: '1px solid var(--line)', marginTop: 14, paddingTop: 14 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <input
              className="input"
              style={{ flex: '1 1 260px' }}
              aria-label="Reply"
              placeholder="Reply to the student (required)"
              maxLength={500}
              value={reply}
              onChange={(e) => setReply(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-m btn-sm"
              disabled={decide.isPending || reply.trim().length < 3}
              onClick={() => void run('ACCEPT')}
            >
              Accept · mark present
            </button>
            <button
              type="button"
              className="btn btn-d btn-sm"
              disabled={decide.isPending || reply.trim().length < 3}
              onClick={() => void run('REJECT')}
            >
              Reject
            </button>
          </div>
          {error && (
            <p className="callout bad" role="alert" style={{ marginTop: 8 }}>
              {error}
            </p>
          )}
        </div>
      ) : (
        <p className="mono muted" style={{ fontSize: 'var(--fs-xs)', marginTop: 12 }}>
          {a.status === 'ACCEPTED'
            ? `✓ Accepted by ${a.decidedBy ?? 'the teacher'} · record changed to present · student notified`
            : `✕ Rejected by ${a.decidedBy ?? 'the teacher'} · student notified with the reply`}
          {a.reply ? ` · “${a.reply}”` : ''}
        </p>
      )}
    </article>
  );
}

/** Appeals — `/faculty/appeals`. */
export function AppealsPage() {
  const [view, setView] = useState<'open' | 'decided'>('open');
  const q = useAppeals(view);
  return (
    <>
      {/* The design highlights only "peals" — kept as designed. */}
      <PageHeader
        before="Ap"
        highlight="peals"
        subtitle="Students say “I was there”. You see the system data next to their words, then decide."
      />
      <Segmented
        label="Appeals"
        value={view}
        onChange={setView}
        options={[
          { value: 'open', label: `Open · ${q.data?.open ?? '…'}` },
          { value: 'decided', label: `Decided · ${q.data?.decided ?? '…'}` },
        ]}
      />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 18, marginTop: 18 }}>
        {q.isLoading ? (
          <Spinner />
        ) : q.error || !q.data ? (
          <ErrorBox error={q.error} onRetry={() => void q.refetch()} />
        ) : q.data.items.length === 0 ? (
          <div className="card" style={{ padding: 28, textAlign: 'center' }}>
            <div className="disp" style={{ fontSize: 'var(--fs-card-title)' }}>
              {view === 'open' ? 'No open appeals' : 'Nothing decided yet'}
            </div>
            <p className="muted" style={{ marginTop: 6 }}>
              {view === 'open'
                ? 'When a student says “I was there”, it shows up here.'
                : 'Decided appeals stay here with your reply.'}
            </p>
          </div>
        ) : (
          q.data.items.map((a) => <Card key={a.id} a={a} />)
        )}
      </div>
      <p className="muted" style={{ fontSize: 'var(--fs-xs)', marginTop: 16 }}>
        Accepting changes a finalized record. The change and your reply go to the audit log.
      </p>
    </>
  );
}
