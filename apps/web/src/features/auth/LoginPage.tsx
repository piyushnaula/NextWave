import { ErrorCode, normalizeEmail } from '@nextwave/shared';
import { FormEvent, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { homeFor, useAuth } from '../../app/auth';
import { FieldError } from '../../components/ui';
import { ApiError } from '../../lib/api';
import { AuthLayout } from '../../shells/AuthLayout';

/** Demo shortcuts (VITE_DEMO=1 only): fill the email of a seeded account; the password is still typed. */
const PREVIEW = [
  { label: 'Student', email: 'piyushnaula.230111547@gehu.ac.in' },
  { label: 'Faculty', email: 'meera.joshi@gehu.ac.in' },
  { label: 'Head', email: 'rakesh.bisht@gehu.ac.in' },
  { label: 'Admin', email: 'admin.office@gehu.ac.in' },
  { label: 'ID mismatch', email: 'tusharkandari.230111599@gehu.ac.in' },
];

/** Main.html — "Welcome back." */
export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const loc = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const e = normalizeEmail(email);
  const badDomain = tried && e.length > 0 && !e.endsWith('@gehu.ac.in');

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setTried(true);
    setError(null);
    if (e.length > 0 && !e.endsWith('@gehu.ac.in')) return;
    setBusy(true);
    try {
      const me = await login(e, password, remember);
      const from = (loc.state as { from?: string } | null)?.from;
      navigate(me.accountState === 'ACTIVE' && from ? from : homeFor(me), { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === ErrorCode.NOT_UNIVERSITY_EMAIL) return navigate(`/access/not-gehu?email=${encodeURIComponent(e)}`);
        setError(err.message);
      } else setError('Could not sign in. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout>
      <div className="card" style={{ padding: 28 }}>
        <h1 style={{ fontSize: '2rem', fontWeight: 600 }}>
          Welcome <span className="hl">back.</span>
        </h1>
        <p style={{ marginTop: 6, color: 'var(--muted)' }}>Sign in with your university email and password.</p>
        <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 16, marginTop: 24 }} noValidate>
          <label style={{ display: 'block' }}>
            <span className="label" style={{ display: 'block', marginBottom: 6 }}>
              University email
            </span>
            <input
              className="input"
              type="email"
              name="email"
              required
              placeholder="piyushnaula.230111547@gehu.ac.in"
              autoComplete="email"
              value={email}
              aria-invalid={badDomain}
              onChange={(ev) => {
                setEmail(ev.target.value);
                setTried(false);
              }}
            />
            {badDomain ? (
              <FieldError>Only @gehu.ac.in emails can sign in.</FieldError>
            ) : (
              <span style={{ display: 'block', marginTop: 4, fontSize: 'var(--fs-xs)', color: 'var(--muted)' }}>
                Only <span className="mono">@gehu.ac.in</span> accounts can sign in.
              </span>
            )}
          </label>
          <label style={{ display: 'block' }}>
            <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 }}>
              <span className="label">Password</span>
              <Link to="/reset-password" className="mono" style={{ fontSize: 'var(--fs-xs)', fontWeight: 700, textUnderlineOffset: 4 }}>
                Forgot password?
              </Link>
            </span>
            <input
              className="input"
              type="password"
              name="password"
              required
              autoComplete="current-password"
              placeholder="••••••••"
              value={password}
              onChange={(ev) => setPassword(ev.target.value)}
            />
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.875rem', fontWeight: 600 }}>
            <input type="checkbox" checked={remember} onChange={(ev) => setRemember(ev.target.checked)} style={{ width: 16, height: 16, accentColor: 'var(--ink)' }} />
            Keep me signed in on this device
          </label>
          {error && (
            <div className="callout bad" role="alert">
              {error}
            </div>
          )}
          <button type="submit" className="btn btn-p" style={{ width: '100%' }} disabled={busy}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
        <div className="callout" style={{ marginTop: 20 }}>
          Students: create an account with your university email. Faculty and staff: sign in with the email and temporary password from the Admin Office.
        </div>
      </div>
      <p style={{ marginTop: 20, textAlign: 'center', fontSize: '0.875rem', color: 'var(--muted)' }}>
        New here?{' '}
        <Link to="/signup" style={{ fontWeight: 600, color: 'var(--ink)', textUnderlineOffset: 4 }}>
          Create an account
        </Link>{' '}
        ·{' '}
        <Link to="/access" style={{ fontWeight: 600, color: 'var(--ink)', textUnderlineOffset: 4 }}>
          Access problems
        </Link>
      </p>
      {__DEMO__ && (
        <div style={{ marginTop: 28, display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
          <span className="label">Preview as</span>
          {PREVIEW.map((p) => (
            <button key={p.label} type="button" className="chip lift" style={{ cursor: 'pointer' }} onClick={() => setEmail(p.email)} title={`Fill ${p.email}`}>
              {p.label}
            </button>
          ))}
        </div>
      )}
    </AuthLayout>
  );
}
