import type { LoginResponse } from '@nextwave/shared';
import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { homeFor, useAuth, useMe } from '../../app/auth';
import { FieldError } from '../../components/ui';
import { api, ApiError } from '../../lib/api';
import { AuthLayout } from '../../shells/AuthLayout';

/**
 * First sign-in of a staff account created by the admin: the temporary password must be replaced
 * before anything else opens. The server enforces this too (every other route answers
 * PASSWORD_CHANGE_REQUIRED), so this page is the only place such a session can go.
 */
export function SetPasswordPage() {
  const me = useMe();
  const { adoptSession, logout } = useAuth();
  const navigate = useNavigate();
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mismatch = tried && confirm.length > 0 && password !== confirm;
  const same = tried && password.length > 0 && password === current;

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setTried(true);
    setError(null);
    if (password !== confirm || password === current) return;
    setBusy(true);
    try {
      const res = await api<LoginResponse>('/auth/password/initial', { body: { currentPassword: current, newPassword: password } });
      adoptSession(res);
      navigate(homeFor(res.user), { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save the password. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout maxWidth={480}>
      <div className="card" style={{ padding: 28 }}>
        <h1 style={{ fontSize: '2rem', fontWeight: 600 }}>
          Set your <span className="hl">password.</span>
        </h1>
        <p style={{ marginTop: 6, color: 'var(--muted)' }}>
          Welcome, {me.firstName}. You signed in with the temporary password from the Admin Office. Choose your own password to continue.
        </p>
        <div
          className="mono"
          style={{ marginTop: 14, padding: '10px 12px', borderRadius: 12, background: 'var(--paper)', border: '1.5px solid rgba(21,22,28,.14)', fontSize: 'var(--fs-sm)', wordBreak: 'break-all' }}
        >
          {me.email}
        </div>
        <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 16, marginTop: 20 }}>
          <label style={{ display: 'block' }}>
            <span className="label" style={{ display: 'block', marginBottom: 6 }}>
              Temporary password
            </span>
            <input className="input" type="password" name="current-password" required autoComplete="current-password" value={current} onChange={(ev) => setCurrent(ev.target.value)} />
          </label>
          <label style={{ display: 'block' }}>
            <span className="label" style={{ display: 'block', marginBottom: 6 }}>
              New password
            </span>
            <input
              className="input"
              type="password"
              name="new-password"
              required
              minLength={8}
              autoComplete="new-password"
              placeholder="At least 8 characters"
              value={password}
              aria-invalid={same}
              onChange={(ev) => setPassword(ev.target.value)}
            />
            {same ? (
              <FieldError>Choose a password different from the temporary one.</FieldError>
            ) : (
              <span style={{ display: 'block', marginTop: 4, fontSize: 'var(--fs-xs)', color: 'var(--muted)' }}>Use 8+ characters with a number. Never share it with anyone, not even the Admin Office.</span>
            )}
          </label>
          <label style={{ display: 'block' }}>
            <span className="label" style={{ display: 'block', marginBottom: 6 }}>
              Confirm new password
            </span>
            <input className="input" type="password" name="confirm-password" required autoComplete="new-password" value={confirm} aria-invalid={mismatch} onChange={(ev) => setConfirm(ev.target.value)} />
            {mismatch && <FieldError>The two passwords do not match.</FieldError>}
          </label>
          {error && (
            <div className="callout bad" role="alert">
              {error}
            </div>
          )}
          <button type="submit" className="btn btn-p" style={{ width: '100%' }} disabled={busy}>
            {busy ? 'Saving…' : 'Save password & continue'}
          </button>
          <button
            type="button"
            className="btn btn-g"
            style={{ width: '100%' }}
            onClick={async () => {
              try {
                await logout();
                navigate('/login');
              } catch (err) {
                setError((err as Error).message);
              }
            }}
          >
            Sign out
          </button>
        </form>
      </div>
      <p style={{ marginTop: 16, textAlign: 'center', fontSize: 'var(--fs-xs)', color: 'var(--muted)' }}>
        Temporary password lost or expired? Ask the Admin Office for a new one.
      </p>
    </AuthLayout>
  );
}
