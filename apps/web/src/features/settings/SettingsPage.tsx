import type { SettingsResponse } from '@nextwave/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth, useMe } from '../../app/auth';
import { useOverlay } from '../../components/overlay';
import { Badge, ErrorBox, OtpInput, PageHeader, Spinner, timeAgo } from '../../components/ui';
import { api, ApiError } from '../../lib/api';

/** GET /me/sessions: `device` is a "Chrome · Windows" style label built from the user agent. */
interface SessionRow {
  id: string;
  device: string;
  lastUsedAt: string;
  createdAt: string;
  isCurrent: boolean;
}

const tg = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '12px 0', fontSize: '0.875rem', fontWeight: 600 } as const;

/** Settings.html (student) — account, password, signed-in sessions, alerts. */
export function SettingsPage() {
  const me = useMe();
  return (
    <>
      <PageHeader before="Settings" subtitle="Your account, password, signed-in sessions and alerts." />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(380px, 100%), 1fr))', gap: 24 }}>
        <section className="card" style={{ padding: 24 }}>
          <div className="label" style={{ marginBottom: 12 }}>
            Account · from the roster
          </div>
          <dl style={{ display: 'grid', gridTemplateColumns: '130px 1fr', gap: '10px 12px', fontSize: '0.875rem' }}>
            <dt className="muted">Name</dt>
            <dd style={{ fontWeight: 600 }}>{me.name}</dd>
            <dt className="muted">Email</dt>
            <dd className="mono" style={{ wordBreak: 'break-all' }}>
              {me.email}
            </dd>
            {me.enrollmentId && (
              <>
                <dt className="muted">Enrollment ID</dt>
                <dd className="mono">
                  {me.enrollmentId}{' '}
                  {me.emailEnrollmentId === me.enrollmentId ? (
                    <Badge tone="ok" style={{ marginLeft: 6 }}>
                      matches roster
                    </Badge>
                  ) : (
                    <Badge tone="warn" style={{ marginLeft: 6 }}>
                      check needed
                    </Badge>
                  )}
                </dd>
              </>
            )}
            <dt className="muted">Role</dt>
            <dd className="mono">{me.role.charAt(0) + me.role.slice(1).toLowerCase()}</dd>
            {me.section && (
              <>
                <dt className="muted">Section</dt>
                <dd className="mono">{me.section.label}</dd>
              </>
            )}
          </dl>
          <p className="muted" style={{ fontSize: 'var(--fs-xs)', marginTop: 14 }}>
            Something wrong here? Only the admin can change roster details.
          </p>
        </section>

        <ChangePasswordCard />
        <SessionsCard />
        <NotificationsCard />
      </div>

    </>
  );
}

export function ChangePasswordCard() {
  const { toast } = useOverlay();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const r = await api<{ sentTo: string }>('/auth/password/change/start', { body: { currentPassword: current, newPassword: next } });
      setSentTo(r.sentTo);
      setCode('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not start the change.');
    } finally {
      setBusy(false);
    }
  }
  async function verify(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const r = await api<{ otherSessionsSignedOut: number }>('/auth/password/change/verify', { body: { code } });
      toast(r.otherSessionsSignedOut ? `Password changed. Signed out ${r.otherSessionsSignedOut} other session(s).` : 'Password changed.');
      setSentTo(null);
      setCurrent('');
      setNext('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not verify the code.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" style={{ padding: 24 }}>
      <div className="label" style={{ marginBottom: 12 }}>
        Change password
      </div>
      {!sentTo ? (
        <form onSubmit={start} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <label>
            <span className="label" style={{ display: 'block', marginBottom: 6 }}>
              Current password
            </span>
            <input className="input" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
          </label>
          <label>
            <span className="label" style={{ display: 'block', marginBottom: 6 }}>
              New password
            </span>
            <input className="input" type="password" autoComplete="new-password" placeholder="At least 8 characters" value={next} onChange={(e) => setNext(e.target.value)} required minLength={8} />
          </label>
          {error && (
            <div className="callout bad" role="alert">
              {error}
            </div>
          )}
          <button type="submit" className="btn btn-p" style={{ alignSelf: 'flex-start' }} disabled={busy || !current || !next}>
            {busy ? 'Sending…' : 'Send OTP & update'}
          </button>
        </form>
      ) : (
        <form onSubmit={verify} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <p style={{ fontSize: '0.875rem', color: 'var(--ink-2)' }}>
            Enter the 6-digit code we sent to <span className="mono">{sentTo}</span>.
          </p>
          <OtpInput value={code} onChange={setCode} />
          {error && (
            <div className="callout bad" role="alert">
              {error}
            </div>
          )}
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="submit" className="btn btn-p" disabled={busy || code.length !== 6}>
              {busy ? 'Saving…' : 'Verify & save'}
            </button>
            <button type="button" className="btn btn-g" onClick={() => setSentTo(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}
      <p className="muted" style={{ fontSize: 'var(--fs-xs)', marginTop: 10 }}>
        We email you a code before the change is saved.
      </p>
    </section>
  );
}

function SessionsCard() {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { confirm, toast } = useOverlay();
  const q = useQuery({ queryKey: ['me', 'sessions'], queryFn: () => api<SessionRow[]>('/me/sessions') });
  const revoke = useMutation({
    mutationFn: (id: string) => api(`/me/sessions/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['me', 'sessions'] });
      toast('Signed out on that device.');
    },
    onError: (e) => toast(e.message, 'bad'),
  });

  return (
    <section className="card" style={{ padding: 24 }} id="sessions">
      <div className="label" style={{ marginBottom: 8 }}>
        Signed-in sessions
      </div>
      {q.isLoading ? (
        <Spinner />
      ) : q.error ? (
        <ErrorBox error={q.error} onRetry={() => void q.refetch()} />
      ) : (
        <ul>
          {q.data!.map((x) => (
            <li key={x.id} className="row" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '12px 0', fontSize: '0.875rem' }}>
              <span style={{ fontWeight: 600 }}>{x.device}</span>
              {x.isCurrent && <Badge tone="ok">this device</Badge>}
              <span className="muted" style={{ fontSize: 'var(--fs-xs)' }}>
                last used {timeAgo(x.lastUsedAt)}
              </span>
              {!x.isCurrent && (
                <button type="button" className="btn btn-g btn-sm" style={{ marginLeft: 'auto' }} disabled={revoke.isPending} onClick={() => revoke.mutate(x.id)}>
                  Sign out
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        className="btn btn-d"
        style={{ marginTop: 14 }}
        onClick={async () => {
          const ok = await confirm({
            title: 'Sign out everywhere?',
            body: 'Every browser and phone signed in to your account will be signed out, including this one.',
            confirmLabel: 'Sign out everywhere',
            danger: true,
          });
          if (!ok) return;
          await api('/auth/logout-all', { method: 'POST' }).catch(() => undefined);
          await logout();
          navigate('/login');
        }}
      >
        Sign out everywhere
      </button>
    </section>
  );
}

export function useSettings() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['settings'], queryFn: () => api<SettingsResponse>('/me/settings') });
  const save = useMutation({
    mutationFn: (patch: Partial<SettingsResponse>) => api<SettingsResponse>('/me/settings', { method: 'PUT', body: patch as Record<string, unknown> }),
    onSuccess: (data) => qc.setQueryData(['settings'], data),
  });
  return { q, save };
}

function NotificationsCard() {
  const { q, save } = useSettings();
  const { toast } = useOverlay();
  if (q.isLoading) return <section className="card" style={{ padding: 24 }}><Spinner /></section>;
  if (q.error || !q.data) return <section className="card" style={{ padding: 24 }}><ErrorBox error={q.error} onRetry={() => void q.refetch()} /></section>;
  const s = q.data;
  const toggle = (key: keyof SettingsResponse['notifyPrefs'], value: boolean) =>
    save.mutate({ notifyPrefs: { ...s.notifyPrefs, [key]: value } }, { onError: (e) => toast(e.message, 'bad') });
  const rows: [keyof SettingsResponse['notifyPrefs'], string, string][] = [
    ['attendanceOpen', 'Marked absent in a class', 'Attendance alerts'],
    ['announcements', 'New announcements', 'Announcement alerts'],
    ['meetingPresence', 'Meeting starts / presence check', 'Meeting alerts'],
    ['chat', 'Chat messages', 'Chat alerts'],
    ['lowAttendance', 'Low attendance warning (below 75%)', 'Low attendance alerts'],
  ];
  return (
    <section className="card" style={{ padding: 24 }} id="notifications">
      <div className="label" style={{ marginBottom: 4 }}>
        Notifications
      </div>
      {rows.map(([key, label, aria]) => (
        <label key={key} className="row" style={tg}>
          <span>{label}</span>
          <input type="checkbox" checked={s.notifyPrefs[key]} aria-label={aria} onChange={(e) => toggle(key, e.target.checked)} style={{ width: 18, height: 18, accentColor: 'var(--ink)' }} />
        </label>
      ))}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12, marginTop: 12 }}>
        <label>
          <span className="label" style={{ display: 'block', marginBottom: 6 }}>
            Quiet from
          </span>
          <input className="input" type="time" defaultValue={s.quietStart} onBlur={(e) => e.target.value && e.target.value !== s.quietStart && save.mutate({ quietStart: e.target.value })} />
        </label>
        <label>
          <span className="label" style={{ display: 'block', marginBottom: 6 }}>
            Quiet until
          </span>
          <input className="input" type="time" defaultValue={s.quietEnd} onBlur={(e) => e.target.value && e.target.value !== s.quietEnd && save.mutate({ quietEnd: e.target.value })} />
        </label>
      </div>
      <p className="muted" style={{ fontSize: 'var(--fs-xs)', marginTop: 8 }}>
        Alerts that arrive in quiet hours wait until they end. Important announcements still come through.
      </p>
    </section>
  );
}
