import { normalizeEmail, readEnrollmentHint } from '@nextwave/shared';
import { FormEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { FieldError, OtpInput, Stepper } from '../../components/ui';
import { api, ApiError } from '../../lib/api';
import { AuthLayout } from '../../shells/AuthLayout';

type Mode = 'create' | 'reset';
interface VerifyResult {
  rosterMatch: boolean;
  role: string;
  sectionLabel: string | null;
  firstName: string;
  idMismatch: boolean;
}

const tabStyle = (on: boolean) => ({
  height: 32,
  border: 0,
  borderRadius: 8,
  padding: '0 12px',
  fontSize: 'var(--fs-xs)',
  fontWeight: 700,
  cursor: 'pointer',
  background: on ? 'var(--ink)' : 'transparent',
  color: on ? 'var(--lime)' : 'var(--ink)',
});

/** Signup.html — create account / reset password, both verified with a 6-digit email code. */
export function SignupPage({ initialMode = 'create' }: { initialMode?: Mode }) {
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>(initialMode);
  const [step, setStep] = useState(1);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [tried, setTried] = useState(false);
  const [code, setCode] = useState('');
  const [resent, setResent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VerifyResult | null>(null);
  // Ties the emailed code to this browser (see otpVerifySchema). Memory only; a reload starts again.
  const [flowId, setFlowId] = useState('');

  const create = mode === 'create';
  const e = normalizeEmail(email);
  const okDomain = e.endsWith('@gehu.ac.in');
  const badDomain = tried && e.length > 0 && !okDomain;
  const enroll = readEnrollmentHint(e);
  const pwMismatch = tried && confirm.length > 0 && password !== confirm;

  const switchMode = (m: Mode) => {
    setMode(m);
    setStep(1);
    setError(null);
    setCode('');
    navigate(m === 'create' ? '/signup' : '/reset-password', { replace: true });
  };

  async function sendOtp(ev: FormEvent) {
    ev.preventDefault();
    setTried(true);
    setError(null);
    if (e && !okDomain) return;
    if (password !== confirm) return;
    setBusy(true);
    try {
      const started = create
        ? await api<{ flowId: string }>('/auth/signup/start', { body: { name, email: e, password }, noRefresh: true })
        : await api<{ flowId: string }>('/auth/password-reset/start', { body: { email: e, newPassword: password }, noRefresh: true });
      setFlowId(started.flowId);
      setStep(2);
      setResent(false);
      setCode('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not send the code. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function verify(ev: FormEvent) {
    ev.preventDefault();
    setError(null);
    if (code.length !== 6) return setError('Enter the 6-digit code.');
    setBusy(true);
    try {
      if (create) setResult(await api<VerifyResult>('/auth/signup/verify', { body: { email: e, code, flowId }, noRefresh: true }));
      else await api('/auth/password-reset/verify', { body: { email: e, code, flowId }, noRefresh: true });
      setStep(3);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not verify the code.');
      setCode('');
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setError(null);
    try {
      await api('/auth/otp/resend', { body: { email: e, purpose: create ? 'SIGNUP' : 'RESET' }, noRefresh: true });
      setResent(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not resend the code.');
    }
  }

  return (
    <AuthLayout maxWidth={480}>
      <div role="tablist" aria-label="Mode" style={{ display: 'inline-flex', border: '2px solid var(--ink)', borderRadius: 12, background: '#fff', padding: 2, marginBottom: 16 }}>
        <button type="button" className="mono" role="tab" aria-selected={create} onClick={() => switchMode('create')} style={tabStyle(create)}>
          Create account
        </button>
        <button type="button" className="mono" role="tab" aria-selected={!create} onClick={() => switchMode('reset')} style={tabStyle(!create)}>
          Reset password
        </button>
      </div>

      <Stepper steps={['Details', 'Email OTP', 'Done']} current={step} />

      <div key={`${mode}-${step}`} className="card pop" style={{ padding: 28 }}>
        {step === 1 && (
          <div>
            <h1 style={{ fontSize: '2rem', fontWeight: 600 }}>
              {create ? 'Join' : 'Reset your'} <span className="hl">{create ? 'NextWave.' : 'password.'}</span>
            </h1>
            <p style={{ marginTop: 6, color: 'var(--muted)' }}>
              {create
                ? 'For students. Use your university email; we will send a code to prove it is yours. Faculty and staff get their account from the Admin Office.'
                : 'Enter your university email and a new password. We will send a code to confirm.'}
            </p>
            <form onSubmit={sendOtp} style={{ display: 'flex', flexDirection: 'column', gap: 16, marginTop: 22 }}>
              {create && (
                <label style={{ display: 'block' }}>
                  <span className="label" style={{ display: 'block', marginBottom: 6 }}>
                    Full name
                  </span>
                  <input className="input" required autoComplete="name" placeholder="Piyush Naula" value={name} onChange={(ev) => setName(ev.target.value)} minLength={2} maxLength={100} />
                </label>
              )}
              <label style={{ display: 'block' }}>
                <span className="label" style={{ display: 'block', marginBottom: 6 }}>
                  University email
                </span>
                <input
                  className="input"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="piyushnaula.230111547@gehu.ac.in"
                  value={email}
                  aria-invalid={badDomain}
                  onChange={(ev) => {
                    setEmail(ev.target.value);
                    setTried(false);
                  }}
                />
                {badDomain && <FieldError>This is not a @gehu.ac.in email.</FieldError>}
                {!badDomain && enroll && (
                  <span className="mono" style={{ display: 'block', marginTop: 4, fontSize: 'var(--fs-xs)', fontWeight: 700, color: 'var(--ok)' }}>
                    ✓ enrollment ID read: {enroll}
                  </span>
                )}
              </label>
              <label style={{ display: 'block' }}>
                <span className="label" style={{ display: 'block', marginBottom: 6 }}>
                  {create ? 'Password' : 'New password'}
                </span>
                <input
                  className="input"
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  placeholder="At least 8 characters"
                  value={password}
                  onChange={(ev) => setPassword(ev.target.value)}
                />
                <span style={{ display: 'block', marginTop: 4, fontSize: 'var(--fs-xs)', color: 'var(--muted)' }}>Use 8+ characters with a number. Never share it with anyone.</span>
              </label>
              <label style={{ display: 'block' }}>
                <span className="label" style={{ display: 'block', marginBottom: 6 }}>
                  Confirm password
                </span>
                <input className="input" type="password" required autoComplete="new-password" value={confirm} aria-invalid={pwMismatch} onChange={(ev) => setConfirm(ev.target.value)} />
                {pwMismatch && <FieldError>The two passwords do not match.</FieldError>}
              </label>
              {error && (
                <div className="callout bad" role="alert">
                  {error}
                </div>
              )}
              <button type="submit" className="btn btn-p" style={{ width: '100%' }} disabled={busy}>
                {busy ? 'Sending…' : 'Send OTP to my email'}
              </button>
            </form>
          </div>
        )}

        {step === 2 && (
          <div>
            <h1 style={{ fontSize: '2rem', fontWeight: 600 }}>
              Check your <span className="hl">inbox.</span>
            </h1>
            <p style={{ marginTop: 6, color: 'var(--muted)' }}>We sent a 6-digit code to</p>
            <div className="mono" style={{ marginTop: 8, padding: '10px 12px', borderRadius: 12, background: 'var(--paper)', border: '1.5px solid rgba(21,22,28,.14)', fontSize: 'var(--fs-sm)', wordBreak: 'break-all' }}>
              {e}
            </div>
            <form onSubmit={verify} style={{ marginTop: 20 }}>
              <span className="label" style={{ display: 'block', marginBottom: 8 }}>
                One-time code
              </span>
              <OtpInput value={code} onChange={setCode} />
              <div className="mono" style={{ display: 'flex', justifyContent: 'space-between', marginTop: 10, fontSize: 'var(--fs-xs)' }}>
                <span style={{ color: 'var(--muted)' }}>Code expires in 10 min</span>
                <button
                  type="button"
                  onClick={resend}
                  className="mono"
                  style={{ border: 0, background: 'none', padding: 0, fontSize: 'var(--fs-xs)', fontWeight: 700, textDecoration: 'underline', textUnderlineOffset: 4, cursor: 'pointer', color: 'var(--ink)' }}
                >
                  {resent ? 'Sent again ✓' : 'Resend code'}
                </button>
              </div>
              {error && (
                <div className="callout bad" role="alert" style={{ marginTop: 14 }}>
                  {error}
                </div>
              )}
              <button type="submit" className="btn btn-p" style={{ width: '100%', marginTop: 20 }} disabled={busy}>
                {busy ? 'Checking…' : create ? 'Verify & create account' : 'Verify & save password'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setStep(1);
                  setError(null);
                }}
                className="btn btn-g"
                style={{ width: '100%', marginTop: 10 }}
              >
                Change email
              </button>
            </form>
            <p style={{ marginTop: 14, fontSize: 'var(--fs-xs)', color: 'var(--muted)' }}>No email? Check spam. After 5 wrong codes, wait 15 minutes.</p>
          </div>
        )}

        {step === 3 && (
          <div>
            <span
              className="mono"
              style={{ display: 'inline-block', fontSize: 'var(--fs-xs)', fontWeight: 700, letterSpacing: '.14em', textTransform: 'uppercase', padding: '4px 10px', borderRadius: 8, border: '1.5px solid var(--ink)', background: 'var(--lime)' }}
            >
              {create ? (result?.rosterMatch ? 'Account created' : 'Waiting for approval') : 'Password changed'}
            </span>
            <h1 style={{ fontSize: '2rem', fontWeight: 600, marginTop: 14 }}>
              {create ? (result?.rosterMatch ? `You are in, ${result.firstName}.` : 'Almost there.') : 'All set.'}
            </h1>
            <p style={{ marginTop: 8, color: 'var(--ink-2)' }}>
              {create
                ? result?.rosterMatch
                  ? 'Your email is verified and your account is ready. Sign in with your email and password.'
                  : 'Your email is verified, but it is not in the university roster yet. An admin must approve it. You can sign in to check the status.'
                : 'Your new password works now. We signed you out on your other devices.'}
            </p>
            {create && result && (
              <div style={{ marginTop: 16, display: 'grid', gridTemplateColumns: '130px 1fr', gap: '6px 12px', fontSize: '0.875rem' }}>
                <span className="muted">Roster match</span>
                <span className="mono" style={{ fontWeight: 700, color: result.rosterMatch ? 'var(--ok)' : 'var(--danger)' }}>
                  {result.rosterMatch ? '✓ found' : '✕ not found'}
                </span>
                {result.rosterMatch && (
                  <>
                    <span className="muted">Role</span>
                    <span className="mono" style={{ fontWeight: 700 }}>
                      {result.role.charAt(0) + result.role.slice(1).toLowerCase()}
                    </span>
                    {result.sectionLabel && (
                      <>
                        <span className="muted">Section</span>
                        <span className="mono" style={{ fontWeight: 700 }}>
                          {result.sectionLabel}
                        </span>
                      </>
                    )}
                  </>
                )}
              </div>
            )}
            <Link to="/login" className="btn btn-p" style={{ width: '100%', marginTop: 22 }}>
              Go to sign in
            </Link>
          </div>
        )}
      </div>

      <p style={{ marginTop: 20, textAlign: 'center', fontSize: '0.875rem', color: 'var(--muted)' }}>
        Already have an account?{' '}
        <Link to="/login" style={{ fontWeight: 600, color: 'var(--ink)', textUnderlineOffset: 4 }}>
          Sign in
        </Link>
      </p>
      <p style={{ marginTop: 8, textAlign: 'center', fontSize: 'var(--fs-xs)', color: 'var(--muted)' }}>
        Not in the roster? Your account waits for{' '}
        <Link to="/access" style={{ fontWeight: 600, color: 'var(--ink)' }}>
          admin approval
        </Link>
        .
      </p>
    </AuthLayout>
  );
}
