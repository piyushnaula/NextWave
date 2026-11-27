import { ChatMessage, MessageInfo, MOD_MUTE_LABEL, ModMuteDuration, REPORT_REASONS, ReportReasonValue } from '@nextwave/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ReactNode, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Dialog } from '../../components/overlay';
import { FieldError, initials, Spinner } from '../../components/ui';
import { api, ApiError } from '../../lib/api';
import { usePeopleSearch } from './chatApi';
import { chatEngine } from './chatEngine';

const seg = (on: boolean) => ({
  height: 30,
  border: 0,
  borderRadius: 8,
  padding: '0 12px',
  fontSize: 'var(--fs-xs)',
  fontWeight: 700,
  cursor: 'pointer',
  background: on ? 'var(--ink)' : 'transparent',
  color: on ? 'var(--lime)' : 'var(--ink)',
});

/** ChatActions.html — "New chat" (direct or group). */
export function NewChatDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [mode, setMode] = useState<'direct' | 'group'>('direct');
  const [term, setTerm] = useState('');
  const [title, setTitle] = useState('');
  const [picked, setPicked] = useState<Map<string, string>>(new Map());
  const people = usePeopleSearch(term);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const group = mode === 'group';

  useEffect(() => {
    if (!open) {
      setTerm('');
      setTitle('');
      setPicked(new Map());
    }
  }, [open]);

  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) => api<{ id: string }>('/conversations', { method: 'POST', body }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['chat', 'list'] });
      onClose();
      navigate(`/chat/${r.id}`);
    },
  });

  const toggle = (id: string, name: string) =>
    setPicked((p) => {
      const n = new Map(p);
      if (n.has(id)) n.delete(id);
      else n.set(id, name);
      return n;
    });
  const pickedOne = !group ? [...picked.keys()][0] : undefined;
  const canCreate = group ? title.trim().length >= 2 && picked.size > 0 : !!pickedOne;

  return (
    <Dialog open={open} onClose={onClose} width={480} labelledBy="nc">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <h2 id="nc" style={{ fontSize: 'var(--fs-dialog-title)', fontWeight: 600 }}>
          New chat
        </h2>
        <div role="radiogroup" aria-label="Chat type" style={{ display: 'inline-flex', border: '2px solid var(--ink)', borderRadius: 12, background: '#fff', padding: 2 }}>
          <button type="button" role="radio" aria-checked={!group} className="mono" style={seg(!group)} onClick={() => { setMode('direct'); setPicked(new Map()); }}>
            Direct
          </button>
          <button type="button" role="radio" aria-checked={group} className="mono" style={seg(group)} onClick={() => setMode('group')}>
            Group
          </button>
        </div>
      </div>
      <input className="input" style={{ marginTop: 16 }} placeholder="Search by name or enrollment ID" aria-label="Search people" value={term} onChange={(e) => setTerm(e.target.value)} maxLength={60} autoFocus />
      <p className="muted" style={{ fontSize: 'var(--fs-xs)', marginTop: 4 }}>
        Only GEHU members show here.
      </p>
      {group && (
        <div style={{ marginTop: 12 }}>
          <label>
            <span className="label" style={{ display: 'block', marginBottom: 6 }}>
              Group name
            </span>
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} placeholder="PBL Group · NextWave" />
          </label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
            {['You', ...picked.values()].map((c) => (
              <span key={c} className="mono" style={{ fontSize: 'var(--fs-xs)', fontWeight: 700, border: '2px solid var(--ink)', borderRadius: 8, padding: '3px 8px', background: 'var(--lime)' }}>
                {c}
              </span>
            ))}
          </div>
        </div>
      )}
      <ul style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 4, minHeight: 60 }}>
        {term.trim().length < 2 ? (
          <li className="muted" style={{ fontSize: 'var(--fs-sm)', padding: 8 }}>
            Type at least 2 letters or digits.
          </li>
        ) : people.isLoading ? (
          <Spinner />
        ) : people.data?.length === 0 ? (
          <li className="muted" style={{ fontSize: 'var(--fs-sm)', padding: 8 }}>
            Nobody matches “{term.trim()}”.
          </li>
        ) : (
          people.data?.map((p) => {
            const on = picked.has(p.id);
            return (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => (group ? toggle(p.id, p.name) : setPicked(new Map([[p.id, p.name]])))}
                  aria-pressed={on}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    cursor: 'pointer',
                    borderRadius: 12,
                    padding: '8px 10px',
                    fontFamily: 'inherit',
                    color: 'var(--ink)',
                    border: `2px solid ${on ? 'var(--ink)' : 'transparent'}`,
                    background: on ? '#f1fcc0' : 'transparent',
                  }}
                >
                  <span className="av" style={{ width: 32, height: 32, fontSize: 'var(--fs-2xs)' }}>
                    {initials(p.name)}
                  </span>
                  <span style={{ flex: 1, textAlign: 'left' }}>
                    <span style={{ display: 'block', fontWeight: 600 }}>{p.name}</span>
                    <span className="mono muted" style={{ display: 'block', fontSize: 'var(--fs-2xs)' }}>
                      {p.meta}
                    </span>
                  </span>
                  <span className="mono" style={{ fontSize: 'var(--fs-xs)', fontWeight: 700 }}>
                    {group ? (on ? '✓' : '+') : on ? '✓' : '→'}
                  </span>
                </button>
              </li>
            );
          })
        )}
      </ul>
      <FieldError>{(create.error as ApiError | null)?.message}</FieldError>
      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 16 }}>
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn-p"
          disabled={!canCreate || create.isPending}
          onClick={() => create.mutate(group ? { type: 'GROUP', title: title.trim(), memberIds: [...picked.keys()] } : { type: 'DIRECT', userId: pickedOne })}
        >
          {group ? 'Create group' : 'Start chat'}
        </button>
      </div>
    </Dialog>
  );
}

/** ChatActions.html — "Report a message" with the success view. */
export function ReportDialog({ message, context, onClose }: { message: ChatMessage | null; context: string; onClose: () => void }) {
  const [reason, setReason] = useState<ReportReasonValue>('SPAM');
  const [details, setDetails] = useState('');
  const [hide, setHide] = useState(false);
  const report = useMutation({
    mutationFn: () => api(`/messages/${message!.id}/report`, { method: 'POST', body: { reason, details: details.trim() || undefined, hideSender: hide } }),
    onSuccess: async () => {
      if (hide) await chatEngine.afterBlock();
    },
  });
  useEffect(() => {
    if (message) {
      setReason('SPAM');
      setDetails('');
      setHide(false);
      report.reset();
    }
  }, [message]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Dialog open={!!message} onClose={onClose} width={480} labelledBy="rp">
      {report.isSuccess ? (
        <div className="pop" style={{ textAlign: 'center', padding: '20px 0' }}>
          <div style={{ width: 72, height: 72, margin: '0 auto', borderRadius: 20, border: '3px solid var(--ink)', background: 'var(--lime)', boxShadow: '4px 4px 0 var(--ink)', display: 'grid', placeItems: 'center' }}>
            <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="var(--ink)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 12.5l4.5 4.5L19 7" />
            </svg>
          </div>
          <h2 style={{ fontSize: 'var(--fs-dialog-title)', fontWeight: 600, marginTop: 14 }}>Report sent.</h2>
          <p className="muted" style={{ marginTop: 6 }}>
            The section teachers and the admin will check it. The sender is not told who reported.
          </p>
          <button type="button" className="btn" style={{ marginTop: 16 }} onClick={onClose}>
            Close
          </button>
        </div>
      ) : (
        <div>
          <h2 id="rp" style={{ fontSize: 'var(--fs-dialog-title)', fontWeight: 600 }}>
            Report a message
          </h2>
          <div style={{ marginTop: 14, borderRadius: 12, border: '2px solid var(--ink)', background: '#fff', padding: '12px 14px' }}>
            <div style={{ fontWeight: 700, fontSize: 'var(--fs-sm)' }}>
              {message?.sender?.name} · {context}
            </div>
            <div style={{ fontSize: '0.875rem', marginTop: 4, overflowWrap: 'anywhere' }}>{message?.body ?? message?.media?.fileName}</div>
          </div>
          <div className="label" style={{ margin: '16px 0 8px' }} id="why">
            What is wrong?
          </div>
          <div role="radiogroup" aria-labelledby="why" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {REPORT_REASONS.map((r) => (
              <button
                key={r.value}
                type="button"
                role="radio"
                aria-checked={reason === r.value}
                onClick={() => setReason(r.value)}
                style={{
                  textAlign: 'left',
                  cursor: 'pointer',
                  borderRadius: 10,
                  padding: '9px 12px',
                  font: '600 0.875rem var(--font-body)',
                  color: 'var(--ink)',
                  border: '2px solid var(--ink)',
                  background: reason === r.value ? 'var(--lime)' : '#fff',
                  boxShadow: reason === r.value ? '3px 3px 0 var(--ink)' : 'none',
                }}
              >
                {r.label}
              </button>
            ))}
          </div>
          <label style={{ display: 'block', marginTop: 12 }}>
            <span className="label" style={{ display: 'block', marginBottom: 6 }}>
              More details (optional)
            </span>
            <textarea className="input" rows={2} value={details} maxLength={500} onChange={(e) => setDetails(e.target.value)} />
          </label>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 10, fontSize: '0.875rem', fontWeight: 600 }}>
            <input type="checkbox" checked={hide} onChange={(e) => setHide(e.target.checked)} style={{ width: 17, height: 17, accentColor: 'var(--ink)' }} />
            Also hide this person’s messages for me
          </label>
          <FieldError>{(report.error as ApiError | null)?.message}</FieldError>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 16 }}>
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="btn btn-d" disabled={report.isPending} onClick={() => report.mutate()}>
              {report.isPending ? 'Sending…' : 'Send report'}
            </button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

export function MessageInfoDialog({ messageId, onClose }: { messageId: string | null; onClose: () => void }) {
  const info = useQuery({ queryKey: ['msg-info', messageId], queryFn: () => api<MessageInfo>(`/messages/${messageId}/info`), enabled: !!messageId });
  const section = (label: string, people: { id: string; name: string }[]) =>
    people.length > 0 && (
      <div style={{ marginTop: 12 }}>
        <div className="label" style={{ marginBottom: 6 }}>
          {label} · {people.length}
        </div>
        <ul style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.875rem', maxHeight: 220, overflowY: 'auto' }}>
          {people.map((p) => (
            <li key={p.id}>{p.name}</li>
          ))}
        </ul>
      </div>
    );
  return (
    <Dialog open={!!messageId} onClose={onClose} title="Message info" width={420}>
      {info.isLoading ? (
        <Spinner />
      ) : info.data ? (
        <>
          {section('✓✓ Read by', info.data.readBy)}
          {section('✓✓ Delivered to', info.data.deliveredTo)}
          {info.data.pending > 0 && (
            <p className="muted" style={{ marginTop: 12, fontSize: 'var(--fs-sm)' }}>
              {info.data.pending} not delivered yet (offline).
            </p>
          )}
        </>
      ) : null}
      <div style={{ textAlign: 'right', marginTop: 16 }}>
        <button type="button" className="btn" onClick={onClose}>
          Close
        </button>
      </div>
    </Dialog>
  );
}

/** Teacher action from the message menu: mute the sender in this group. */
export function ModMuteDialog({ target, conversationId, onClose }: { target: { id: string; name: string } | null; conversationId: string; onClose: () => void }) {
  const [duration, setDuration] = useState<ModMuteDuration>('1h');
  const [reason, setReason] = useState('spam in group');
  const qc = useQueryClient();
  const mute = useMutation({
    mutationFn: () => api(`/conversations/${conversationId}/moderation/mute`, { method: 'POST', body: { userId: target!.id, duration, reason: reason.trim() } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['chat', 'detail', conversationId] });
      onClose();
    },
  });
  return (
    <Dialog open={!!target} onClose={onClose} title={`Mute ${target?.name ?? ''}`} width={420}>
      <p className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
        They can still read the group but cannot post. Everyone sees a short note in the chat.
      </p>
      <div className="label" style={{ margin: '14px 0 8px' }}>
        For how long
      </div>
      <div role="radiogroup" aria-label="Mute length" style={{ display: 'inline-flex', border: '2px solid var(--ink)', borderRadius: 12, background: '#fff', padding: 2 }}>
        {(Object.keys(MOD_MUTE_LABEL) as ModMuteDuration[]).map((d) => (
          <button key={d} type="button" role="radio" aria-checked={duration === d} className="mono" style={seg(duration === d)} onClick={() => setDuration(d)}>
            {MOD_MUTE_LABEL[d]}
          </button>
        ))}
      </div>
      <label style={{ display: 'block', marginTop: 14 }}>
        <span className="label" style={{ display: 'block', marginBottom: 6 }}>
          Reason (shown in the chat)
        </span>
        <input className="input" value={reason} maxLength={120} onChange={(e) => setReason(e.target.value)} />
      </label>
      <FieldError>{(mute.error as ApiError | null)?.message}</FieldError>
      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 16 }}>
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn btn-d" disabled={reason.trim().length < 2 || mute.isPending} onClick={() => mute.mutate()}>
          Mute
        </button>
      </div>
    </Dialog>
  );
}

/** Floating menu at the pointer (closes on outside click / Escape). */
export function MessageMenu({ at, onClose, items }: { at: { x: number; y: number } | null; onClose: () => void; items: { label: ReactNode; onClick: () => void; danger?: boolean }[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!at) return;
    ref.current?.querySelector('button')?.focus();
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [at, onClose]);
  if (!at) return null;
  const left = Math.min(at.x, window.innerWidth - 260);
  const top = Math.min(at.y, window.innerHeight - 50 * items.length - 20);
  return (
    <div ref={ref} role="menu" className="menu pop" style={{ position: 'fixed', left, top, zIndex: 60, width: 250, border: '2px solid var(--ink)', borderRadius: 14, background: 'var(--surface)', boxShadow: '4px 4px 0 var(--ink)', overflow: 'hidden' }}>
      {items.map((it, i) => (
        <button
          key={i}
          type="button"
          role="menuitem"
          style={it.danger ? { color: 'var(--danger)' } : undefined}
          onClick={() => {
            onClose();
            it.onClick();
          }}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}
