import type { SettingsResponse } from '@nextwave/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth, useMe } from '../../app/auth';
import { useOverlay } from '../../components/overlay';
import { Badge, ErrorBox, OtpInput, PageHeader, Spinner, timeAgo } from '../../components/ui';
import { api, ApiError } from '../../lib/api';
import { enablePush } from '../../lib/push';
import { applySettingsPatch, revertSettingsPatch, type SettingsPatch } from './settingsPatch';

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

/**
 * "Sign out everywhere": revoke every session on the server, then sign this browser out.
 * Neither failure is hidden. If the first call fails the other devices are still signed in, so
 * the user stays here and is told; `logout()` throws when this browser could not be signed
 * out, and then we must not show the sign-in page as if it had worked.
 */
export async function signOutEverywhere(logout: () => Promise<void>): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    await api('/auth/logout-all', { method: 'POST' });
  } catch (e) {
    const why = e instanceof Error && e.message ? ` (${e.message})` : '';
    return { ok: false, message: `Could not sign out your other devices${why}. Nothing was changed — try again.` };
  }
  try {
    await logout();
  } catch (e) {
    return { ok: false, message: e instanceof Error && e.message ? e.message : 'Could not sign out on this device. Try again.' };
  }
  return { ok: true };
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
          const done = await signOutEverywhere(logout);
          if (done.ok) navigate('/login');
          else toast(done.message, 'bad');
        }}
      >
        Sign out everywhere
      </button>
    </section>
  );
}

const SETTINGS_KEY = ['settings'] as const;
const SETTINGS_SAVE = ['settings', 'save'] as const;

/**
 * The user's settings and a `save` that takes only the keys that changed, e.g.
 * `save.mutate({ notifyPrefs: { chat: false } })` — the API merges partial objects.
 *
 * - The cache is updated at once (optimistic) and the failed keys are put back on error.
 * - Saves run one after another (`scope`): the server reads, merges and writes without a lock,
 *   so two overlapping requests could still lose one change.
 * - The server's answer replaces the cache only when no other save is waiting; an earlier
 *   answer does not know about a later toggle and would flip it back for a moment.
 */
export function useSettings() {
  const qc = useQueryClient();
  const { toast } = useOverlay();
  const q = useQuery({ queryKey: SETTINGS_KEY, queryFn: () => api<SettingsResponse>('/me/settings') });
  const save = useMutation({
    mutationKey: SETTINGS_SAVE,
    scope: { id: 'settings-save' },
    mutationFn: (patch: SettingsPatch) => api<SettingsResponse>('/me/settings', { method: 'PUT', body: patch as Record<string, unknown> }),
    onMutate: async (patch) => {
      // A refetch landing now would overwrite the optimistic value with the old one.
      await qc.cancelQueries({ queryKey: SETTINGS_KEY });
      const before = qc.getQueryData<SettingsResponse>(SETTINGS_KEY);
      if (before) qc.setQueryData<SettingsResponse>(SETTINGS_KEY, applySettingsPatch(before, patch));
      return { before };
    },
    // Reported here, not at each `mutate` call: per-call callbacks run only for the newest
    // call, so the first of two quick toggles would fail without a word.
    onError: (e, patch, ctx) => {
      toast(e.message ? `Setting not saved: ${e.message}` : 'Setting not saved. Try again.', 'bad');
      const before = ctx?.before;
      if (before) qc.setQueryData<SettingsResponse>(SETTINGS_KEY, (cur) => (cur ? revertSettingsPatch(cur, before, patch) : before));
    },
    onSuccess: (data) => {
      if (qc.isMutating({ mutationKey: SETTINGS_SAVE }) <= 1) qc.setQueryData(SETTINGS_KEY, data);
    },
  });
  return { q, save };
}

const PUSH_RESULT: Record<Awaited<ReturnType<typeof enablePush>>, { text: string; tone: 'ok' | 'warn' | 'bad' }> = {
  enabled: { text: 'Notifications are on for this device.', tone: 'ok' },
  denied: { text: 'This browser is blocking notifications for NextWave. Allow them in the browser’s site settings, then try again.', tone: 'bad' },
  unsupported: { text: 'This browser cannot show push notifications. Your in-app inbox still gets everything.', tone: 'warn' },
  unavailable: { text: 'Push notifications are not set up on this server yet. Your in-app inbox still gets everything.', tone: 'warn' },
};

/**
 * Turns on browser push for this device. Push used to be offered only during onboarding, so a
 * new phone or a "not now" could never be changed later. The toggles above choose what is
 * sent; this decides whether this browser receives it at all.
 */
export function EnablePushControl() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ text: string; tone: 'ok' | 'warn' | 'bad' } | null>(null);
  const enable = async () => {
    setBusy(true);
    setResult(null);
    try {
      setResult(PUSH_RESULT[await enablePush()]);
    } catch (e) {
      // enablePush throws on a network error or when the browser refuses to subscribe.
      setResult({ text: `Could not turn on notifications${e instanceof Error && e.message ? `: ${e.message}` : '.'}`, tone: 'bad' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-start', padding: '12px 0' }}>
      <button type="button" className="btn btn-g btn-sm" disabled={busy} onClick={() => void enable()}>
        {busy ? 'Turning on…' : 'Enable notifications on this device'}
      </button>
      <span role="status" aria-live="polite" style={{ fontSize: 'var(--fs-xs)', color: result?.tone === 'bad' ? 'var(--danger)' : result?.tone === 'ok' ? 'var(--ok)' : 'var(--muted)' }}>
        {result?.text ?? 'Shows alerts from this browser even when NextWave is closed. Your browser will ask for permission.'}
      </span>
    </div>
  );
}

function NotificationsCard() {
  const { q, save } = useSettings();
  if (q.isLoading) return <section className="card" style={{ padding: 24 }}><Spinner /></section>;
  if (q.error || !q.data) return <section className="card" style={{ padding: 24 }}><ErrorBox error={q.error} onRetry={() => void q.refetch()} /></section>;
  const s = q.data;
  // Only the changed key is sent; the whole object would carry stale values of the other keys.
  // (A failed save is reported and rolled back inside useSettings.)
  const toggle = (key: keyof SettingsResponse['notifyPrefs'], value: boolean) => save.mutate({ notifyPrefs: { [key]: value } });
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
      <EnablePushControl />
      {/* The time inputs are uncontrolled (saved on blur). `key` re-creates them when the saved
          value changes, so a failed save visibly snaps back instead of showing an unsaved time. */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12, marginTop: 12 }}>
        <label>
          <span className="label" style={{ display: 'block', marginBottom: 6 }}>
            Quiet from
          </span>
          <input key={s.quietStart} className="input" type="time" defaultValue={s.quietStart} onBlur={(e) => e.target.value && e.target.value !== s.quietStart && save.mutate({ quietStart: e.target.value })} />
        </label>
        <label>
          <span className="label" style={{ display: 'block', marginBottom: 6 }}>
            Quiet until
          </span>
          <input key={s.quietEnd} className="input" type="time" defaultValue={s.quietEnd} onBlur={(e) => e.target.value && e.target.value !== s.quietEnd && save.mutate({ quietEnd: e.target.value })} />
        </label>
      </div>
      <p className="muted" style={{ fontSize: 'var(--fs-xs)', marginTop: 8 }}>
        Alerts that arrive in quiet hours wait until they end. Important announcements still come through.
      </p>
    </section>
  );
}
