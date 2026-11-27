import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FormEvent, useState } from 'react';
import { useOverlay } from '../../components/overlay';
import { api, ApiError } from '../../lib/api';

interface FinalSession {
  id: string;
  label: string;
}

/** AdminAudit "Unlock a final session" — reason required; the teacher is told and must finalize again. */
export function UnlockCard() {
  const qc = useQueryClient();
  const { confirm } = useOverlay();
  const sessions = useQuery({ queryKey: ['admin', 'final-sessions'], queryFn: () => api<FinalSession[]>('/admin/attendance/final-sessions') });
  const [sessionId, setSessionId] = useState('');
  const [reason, setReason] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const unlock = useMutation({
    mutationFn: () => api(`/admin/attendance/sessions/${sessionId}/unlock`, { body: { reason } }),
    onSuccess: () => {
      setDone(true);
      setReason('');
      setSessionId('');
      void qc.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'Could not unlock.'),
  });
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setDone(false);
    if (!sessionId) return setError('Choose a session.');
    if (reason.trim().length < 5) return setError('Add a reason to unlock.');
    const label = sessions.data?.find((s) => s.id === sessionId)?.label ?? 'this session';
    if (await confirm({ title: `Unlock ${label}?`, body: 'It goes back to review. The teacher is told and must finalize again.', confirmLabel: 'Unlock & log it', danger: true }))
      unlock.mutate();
  }
  return (
    <section className="card" style={{ padding: 20 }}>
      <div className="label">Unlock a final session</div>
      <h2 style={{ fontSize: 'var(--fs-card-title)', margin: '6px 0 12px' }}>Use only with a reason.</h2>
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <select className="input" aria-label="Session" value={sessionId} onChange={(e) => setSessionId(e.target.value)}>
          <option value="">{sessions.data?.length ? 'Choose a final session…' : 'No final sessions yet'}</option>
          {sessions.data?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
        <textarea className="input" rows={3} placeholder="Why? (required) e.g. accepted appeal, wrong roster" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
        {error && (
          <div className="callout bad" role="alert" style={{ fontSize: 'var(--fs-sm)' }}>
            {error}
          </div>
        )}
        {done && (
          <div className="callout ok" role="status" style={{ fontSize: 'var(--fs-sm)', fontWeight: 600 }}>
            Unlocked. The teacher was told and must finalize again.
          </div>
        )}
        <button type="submit" className="btn btn-d" disabled={unlock.isPending}>
          Unlock &amp; log it
        </button>
      </form>
    </section>
  );
}
