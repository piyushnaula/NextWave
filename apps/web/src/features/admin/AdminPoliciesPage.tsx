import { ERP_COLUMN_ORDER, ErpColumn, parseUniversityEmail, Policy } from '@nextwave/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ReactNode, useEffect, useState } from 'react';
import { useOverlay } from '../../components/overlay';
import { ErrorBox, PageHeader, Spinner } from '../../components/ui';
import { api, ApiError } from '../../lib/api';

const card = { padding: 22, display: 'flex', flexDirection: 'column', gap: 14 } as const;
const grid2 = { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 } as const;

function F({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label style={{ display: 'block' }}>
      <span className="label" style={{ display: 'block', marginBottom: 6 }}>
        {label}
      </span>
      {children}
    </label>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="row" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '10px 0', fontSize: '0.875rem', fontWeight: 600 }}>
      <span>{label}</span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-label={label} style={{ width: 18, height: 18, accentColor: 'var(--ink)' }} />
    </label>
  );
}

/** AdminSettings.html — "Policies": versioned rules; changes apply to new sessions and are logged. */
export function AdminPoliciesPage() {
  const qc = useQueryClient();
  const { toast, confirm } = useOverlay();
  const q = useQuery({ queryKey: ['admin', 'policy'], queryFn: () => api<{ policy: Policy; version: number; savedAt: string | null }>('/admin/policies') });
  const [draft, setDraft] = useState<Policy | null>(null);
  const [testEmail, setTestEmail] = useState('piyushnaula.230111547@gehu.ac.in');
  useEffect(() => {
    if (q.data) setDraft(q.data.policy);
  }, [q.data]);
  const save = useMutation({
    mutationFn: (p: Policy) => api<{ policy: Policy; version: number }>('/admin/policies', { method: 'PUT', body: p as unknown as Record<string, unknown> }),
    onSuccess: (d) => {
      qc.setQueryData(['admin', 'policy'], d);
      toast(`Policies saved (version ${d.version}). New sessions use them.`);
    },
    onError: (e) => toast(e instanceof ApiError ? e.message : 'Could not save.', 'bad'),
  });

  if (q.isLoading || !draft) return q.error ? <ErrorBox error={q.error} /> : <Spinner />;
  const dirty = JSON.stringify(draft) !== JSON.stringify(q.data!.policy);
  const set = <K extends keyof Policy>(k: K, patch: Partial<Policy[K]>) => setDraft((d) => (d ? { ...d, [k]: { ...d[k], ...patch } } : d));
  const parsed = parseUniversityEmail(testEmail, { domain: draft.auth.allowedDomain, studentPattern: draft.auth.studentEmailPattern, staffPattern: draft.auth.staffEmailPattern });
  const parseText =
    parsed.kind === 'STUDENT' ? `✓ enrollment ID: ${parsed.enrollmentId}` : parsed.kind === 'STAFF' ? '• staff pattern — no ID, role from roster' : '✕ does not match — sign-in refused';
  const parseColor = parsed.kind === 'STUDENT' ? 'var(--ok)' : parsed.kind === 'STAFF' ? 'var(--blue-ink)' : 'var(--danger)';
  const cols = new Set(draft.erp.columns);
  const toggleCol = (c: ErpColumn) => set('erp', { columns: ERP_COLUMN_ORDER.filter((x) => (x === c ? !cols.has(c) : cols.has(x))) });

  return (
    <>
      <PageHeader
        highlight="Policies"
        subtitle="The rules the whole university runs on. Changes apply to new sessions and are logged."
        actions={
          <>
            <button
              type="button"
              className="btn btn-g"
              disabled={!dirty}
              onClick={async () => {
                if (await confirm({ title: 'Discard your changes?', confirmLabel: 'Discard', danger: true })) setDraft(q.data!.policy);
              }}
            >
              Discard
            </button>
            <button type="button" className="btn btn-p" disabled={!dirty || save.isPending} onClick={() => save.mutate(draft)}>
              {save.isPending ? 'Saving…' : 'Save policies'}
            </button>
          </>
        }
      />
      {dirty && (
        <div className="callout warn" style={{ marginBottom: 16 }}>
          You have unsaved changes.
        </div>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(380px, 100%), 1fr))', gap: 24 }}>
        <section className="card" style={card}>
          <div className="label">Sign-in &amp; accounts</div>
          <div style={grid2}>
            <F label="Allowed domain">
              <input className="input" value={draft.auth.allowedDomain} disabled />
            </F>
            <F label="Min password">
              <select className="input" value={draft.auth.passwordMinLength} onChange={(e) => set('auth', { passwordMinLength: Number(e.target.value) as 8 })}>
                <option value={8}>8 characters</option>
                <option value={10}>10 characters</option>
                <option value={12}>12 characters</option>
              </select>
            </F>
            <F label="OTP valid for">
              <select className="input" value={draft.auth.otpTtlMinutes} onChange={(e) => set('auth', { otpTtlMinutes: Number(e.target.value) as 10 })}>
                <option value={10}>10 minutes</option>
                <option value={5}>5 minutes</option>
              </select>
            </F>
            <F label="Wrong OTP / password tries">
              <select
                className="input"
                value={`${draft.auth.lockout.maxAttempts}/${draft.auth.lockout.lockoutMinutes}`}
                onChange={(e) => {
                  const [a, m] = e.target.value.split('/').map(Number);
                  set('auth', { lockout: { maxAttempts: a as 5, lockoutMinutes: m as 15 } });
                }}
              >
                <option value="5/15">5 then wait 15 min</option>
                <option value="3/30">3 then wait 30 min</option>
              </select>
            </F>
            <F label="Stay signed in">
              <select className="input" value={draft.auth.sessionTtlDays} onChange={(e) => set('auth', { sessionTtlDays: Number(e.target.value) as 30 })}>
                <option value={30}>30 days</option>
                <option value={7}>7 days</option>
              </select>
            </F>
          </div>
          <div style={{ borderRadius: 14, border: '2px solid var(--ink)', background: '#fff', padding: 14 }}>
            <div className="label" style={{ marginBottom: 6 }}>
              Student email pattern
            </div>
            <div className="mono" style={{ fontSize: 'var(--fs-sm)' }}>
              firstnamelastname<strong>.ENROLLMENT_ID</strong>@gehu.ac.in
            </div>
            <input className="input" style={{ marginTop: 10 }} value={testEmail} onChange={(e) => setTestEmail(e.target.value)} aria-label="Test an email" />
            <div className="mono" style={{ fontSize: 'var(--fs-xs)', fontWeight: 700, marginTop: 6, color: parseColor }}>
              {parseText}
            </div>
            <p className="muted" style={{ fontSize: 'var(--fs-xs)', marginTop: 6 }}>
              The role always comes from the roster. The email only gives us the ID.
            </p>
          </div>
        </section>

        <section className="card" style={{ ...card, gap: 12 }}>
          <div className="label">Meeting attendance</div>
          <Toggle label="Presence check on by default" checked={draft.meeting.presenceCheckDefault} onChange={(v) => set('meeting', { presenceCheckDefault: v })} />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12 }}>
            <F label="Answer time">
              <select className="input" value={draft.meeting.presenceAnswerS} onChange={(e) => set('meeting', { presenceAnswerS: Number(e.target.value) as 60 })}>
                <option value={60}>60 s</option>
                <option value={30}>30 s</option>
                <option value={90}>90 s</option>
              </select>
            </F>
            <F label="Left early ok if">
              <select className="input" value={draft.meeting.leftEarlyPct} onChange={(e) => set('meeting', { leftEarlyPct: Number(e.target.value) })}>
                <option value={70}>≥ 70%</option>
                <option value={80}>≥ 80%</option>
              </select>
            </F>
            <F label="Short stay under">
              <select className="input" value={draft.meeting.shortStayMin} onChange={(e) => set('meeting', { shortStayMin: Number(e.target.value) })}>
                <option value={40}>40 min</option>
                <option value={30}>30 min</option>
              </select>
            </F>
          </div>
          <p className="muted" style={{ fontSize: 'var(--fs-xs)' }}>
            Students who left but stayed at least this long go to “review” for the teacher, not straight to absent.
          </p>
          <Toggle label="Student cameras off at join" checked={draft.meeting.camerasOffAtJoin} onChange={(v) => set('meeting', { camerasOffAtJoin: v })} />
          <F label="Default canvas mode">
            <select className="input" value={draft.canvas.defaultMode} onChange={(e) => set('canvas', { defaultMode: e.target.value as Policy['canvas']['defaultMode'] })}>
              <option value="DRAW_ALL_EDIT_OWN">Everyone draws, edit own only</option>
              <option value="HOST_ONLY">Host only</option>
              <option value="ALL_FULL">Everyone full</option>
            </select>
          </F>
          <F label="Low attendance warning below">
            <select className="input" value={draft.attendance.lowWarningPct} onChange={(e) => set('attendance', { lowWarningPct: Number(e.target.value) })}>
              <option value={75}>75%</option>
              <option value={80}>80%</option>
              <option value={70}>70%</option>
            </select>
          </F>
        </section>

        <section className="card" style={{ ...card, gap: 12 }}>
          <div className="label">ERP export (CSV)</div>
          <p className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
            Pick the columns your ERP accepts. Order is left to right.
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {ERP_COLUMN_ORDER.map((c) => {
              const on = cols.has(c);
              return (
                <button
                  key={c}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggleCol(c)}
                  className="mono"
                  style={{
                    cursor: 'pointer',
                    borderRadius: 8,
                    padding: '6px 10px',
                    fontSize: 'var(--fs-xs)',
                    fontWeight: 700,
                    border: '2px solid var(--ink)',
                    background: on ? 'var(--lime)' : '#fff',
                    opacity: on ? 1 : 0.55,
                  }}
                >
                  {c}
                </button>
              );
            })}
          </div>
          <div className="mono" style={{ fontSize: 'var(--fs-xs)', borderRadius: 12, background: 'var(--ink)', color: 'var(--lime)', padding: 12, wordBreak: 'break-all' }}>
            {draft.erp.columns.join(',')}
          </div>
          <div style={grid2}>
            <F label="Date format">
              <select className="input" value={draft.erp.dateFormat} onChange={(e) => set('erp', { dateFormat: e.target.value as 'YYYY-MM-DD' })}>
                <option value="YYYY-MM-DD">YYYY-MM-DD</option>
                <option value="DD/MM/YYYY">DD/MM/YYYY</option>
              </select>
            </F>
            <F label="Status words">
              <select className="input" value={draft.erp.statusWords} onChange={(e) => set('erp', { statusWords: e.target.value as 'FULL' })}>
                <option value="FULL">PRESENT / ABSENT / EXCUSED</option>
                <option value="SHORT">P / A / E</option>
              </select>
            </F>
          </div>
          <p className="muted" style={{ fontSize: 'var(--fs-xs)' }}>
            Records still in “review” export as absent until the teacher or an appeal changes them.
          </p>
        </section>

        <section className="card" style={{ ...card, gap: 12 }}>
          <div className="label">Data keeping &amp; privacy</div>
          <div style={grid2}>
            <F label="Appeal window">
              <select className="input" value={draft.retention.appealWindowDays} onChange={(e) => set('retention', { appealWindowDays: Number(e.target.value) })}>
                <option value={7}>7 days</option>
                <option value={14}>14 days</option>
                <option value={30}>30 days</option>
              </select>
            </F>
            <F label="Chat messages">
              <select className="input" value={draft.retention.chatMessages} onChange={(e) => set('retention', { chatMessages: e.target.value as '2y' })}>
                <option value="2y">Keep 2 years</option>
                <option value="1y">Keep 1 year</option>
              </select>
            </F>
            <F label="Canvas boards">
              <select className="input" value={draft.retention.canvasBoards} onChange={(e) => set('retention', { canvasBoards: e.target.value as 'semester' })}>
                <option value="semester">Keep 1 semester</option>
                <option value="1y">Keep 1 year</option>
              </select>
            </F>
            <F label="Meeting video">
              <select className="input" disabled>
                <option>Not recorded</option>
              </select>
            </F>
          </div>
          <p className="muted" style={{ fontSize: 'var(--fs-xs)' }}>
            Check with the university about the Digital Personal Data Protection Act, 2023 before launch.
          </p>
        </section>

        <section className="card" style={{ ...card, gap: 12 }}>
          <div className="label">Chat &amp; files</div>
          <div style={grid2}>
            <F label="Max file size">
              <select className="input" value={draft.files.maxSizeMb} onChange={(e) => set('files', { maxSizeMb: Number(e.target.value) as 25 })}>
                <option value={25}>25 MB</option>
                <option value={50}>50 MB</option>
                <option value={10}>10 MB</option>
              </select>
            </F>
            <F label="Messages per minute">
              <select className="input" value={draft.chat.rateLimitPerMin} onChange={(e) => set('chat', { rateLimitPerMin: Number(e.target.value) as 30 })}>
                <option value={30}>30</option>
                <option value={60}>60</option>
              </select>
            </F>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {draft.files.allowedTypes.map((t) => (
              <span key={t} className="chip">
                {t}
              </span>
            ))}
            <span className="chip" style={{ textDecoration: 'line-through', color: 'var(--danger)' }}>
              exe
            </span>
          </div>
          <F label="Default quiet hours">
            <select className="input" value={draft.notify.defaultQuietHours} onChange={(e) => set('notify', { defaultQuietHours: e.target.value as '22:00-07:00' })}>
              <option value="22:00-07:00">22:00 – 07:00</option>
              <option value="23:00-06:00">23:00 – 06:00</option>
              <option value="off">Off</option>
            </select>
          </F>
        </section>
      </div>
      <p className="mono muted" style={{ fontSize: 'var(--fs-xs)', marginTop: 16 }}>
        Version {q.data!.version}
        {q.data!.savedAt ? ` · saved ${new Date(q.data!.savedAt).toLocaleString('en-GB')}` : ''}
      </p>
    </>
  );
}
