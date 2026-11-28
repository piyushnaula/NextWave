import { DEFAULT_NOTIFY_PREFS, MeResponse } from '@nextwave/shared';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { homeFor, useAuth, useMe } from '../../app/auth';
import { useOverlay } from '../../components/overlay';
import { Stepper } from '../../components/ui';
import { api } from '../../lib/api';
import { enablePush } from '../../lib/push';
import { AuthLayout } from '../../shells/AuthLayout';

const tg = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '11px 0', fontSize: '0.875rem', fontWeight: 600, borderBottom: '1px solid var(--line)' } as const;

/** Onboarding.html — confirm roster details, choose alerts. */
export function OnboardingPage() {
  const me = useMe();
  const { refreshMe } = useAuth();
  const navigate = useNavigate();
  const { toast } = useOverlay();
  const [step, setStep] = useState(1);
  const [prefs, setPrefs] = useState({
    attendanceOpen: DEFAULT_NOTIFY_PREFS.attendanceOpen,
    announcements: DEFAULT_NOTIFY_PREFS.announcements,
    meetingPresence: DEFAULT_NOTIFY_PREFS.meetingPresence,
    chat: DEFAULT_NOTIFY_PREFS.chat,
  });
  const [busy, setBusy] = useState(false);
  const isStudent = me.role === 'STUDENT';
  const idMatches = me.enrollmentId && me.emailEnrollmentId === me.enrollmentId;

  async function finish() {
    setBusy(true);
    try {
      await api('/me/settings', { method: 'PUT', body: { notifyPrefs: prefs } });
      if (Object.values(prefs).some(Boolean)) await enablePush().catch(() => 'unsupported');
      const updated = await api<MeResponse>('/me/onboarding/complete', { method: 'POST' });
      await refreshMe();
      navigate(homeFor(updated), { replace: true });
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not finish setup.', 'bad');
    } finally {
      setBusy(false);
    }
  }

  const [disputing, setDisputing] = useState(false);
  async function dispute() {
    if (disputing) return;
    setDisputing(true);
    try {
      await api('/me/roster-dispute', { body: {} });
    } catch (err) {
      // The report did not reach the admin: say so and stay here so the student can retry,
      // instead of thanking them for a report nobody will see.
      toast(err instanceof Error && err.message ? `Could not send your report: ${err.message}` : 'Could not send your report. Try again.', 'bad');
      return;
    } finally {
      setDisputing(false);
    }
    toast('Thanks — the admin will check your roster details.', 'info');
    navigate('/access');
  }

  const roleLabel = me.role.charAt(0) + me.role.slice(1).toLowerCase();

  return (
    <AuthLayout maxWidth={520} chip="first login">
      <Stepper steps={['Your details', 'Alerts']} current={step} />
      <div key={step} className="card pop" style={{ padding: 28 }}>
        {step === 1 && (
          <div>
            <h1 style={{ fontSize: '2rem', fontWeight: 600 }}>
              Is this <span className="hl">you?</span>
            </h1>
            <p className="muted" style={{ marginTop: 6 }}>
              We found you in the university roster.
            </p>
            <dl style={{ display: 'grid', gridTemplateColumns: '120px 1fr', gap: '10px 12px', fontSize: '0.875rem', marginTop: 18, borderRadius: 14, border: '2px solid var(--ink)', background: '#fff', padding: 16 }}>
              <dt className="muted">Name</dt>
              <dd style={{ fontWeight: 700 }}>{me.name}</dd>
              {me.enrollmentId && (
                <>
                  <dt className="muted">Enrollment ID</dt>
                  <dd className="mono" style={{ fontWeight: 700 }}>
                    {me.enrollmentId}{' '}
                    {idMatches ? (
                      <span style={{ color: 'var(--ok)' }}>✓ matches email</span>
                    ) : (
                      <span style={{ color: 'var(--danger)' }}>✕ email says {me.emailEnrollmentId ?? '—'}</span>
                    )}
                  </dd>
                </>
              )}
              <dt className="muted">Role</dt>
              <dd className="mono">{roleLabel}</dd>
              {me.section ? (
                <>
                  <dt className="muted">Course</dt>
                  <dd className="mono">
                    {me.section.course}
                    {me.department ? ` ${me.department}` : ''} · {me.section.year}
                  </dd>
                  <dt className="muted">Section</dt>
                  <dd className="mono">{me.section.letter}</dd>
                </>
              ) : (
                <>
                  <dt className="muted">Department</dt>
                  <dd className="mono">{me.department ?? '—'}</dd>
                </>
              )}
            </dl>
            {me.section && (
              <p className="muted" style={{ fontSize: 'var(--fs-xs)', marginTop: 10 }}>
                You were added to the {me.section.name} chat automatically.
              </p>
            )}
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 20 }}>
              <button type="button" className="btn btn-p" onClick={() => setStep(2)} style={{ flex: 1 }}>
                Yes, this is me
              </button>
              <button type="button" className="btn btn-g" onClick={dispute} disabled={disputing}>
                {disputing ? 'Sending…' : 'Something is wrong'}
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div>
            <h1 style={{ fontSize: '2rem', fontWeight: 600 }}>
              Stay in the <span className="hl">loop.</span>
            </h1>
            <p className="muted" style={{ marginTop: 6 }}>
              {isStudent ? 'Teachers take attendance by roll call. Turn on alerts so you hear if you are marked absent.' : 'Turn on alerts so you know when classes are waiting for your review.'}
            </p>
            <div style={{ marginTop: 14 }}>
              {(
                [
                  ['attendanceOpen', isStudent ? 'Marked absent' : 'Classes waiting for review', 'Attendance alerts'],
                  ['announcements', 'New announcements', 'Announcement alerts'],
                  ['meetingPresence', 'Class starts / “Are you here?”', 'Meeting alerts'],
                  ['chat', 'Chat messages', 'Chat alerts'],
                ] as const
              ).map(([key, label, aria]) => (
                <label key={key} style={tg}>
                  <span>{label}</span>
                  <input
                    type="checkbox"
                    checked={prefs[key]}
                    aria-label={aria}
                    onChange={(e) => setPrefs((p) => ({ ...p, [key]: e.target.checked }))}
                    style={{ width: 18, height: 18, accentColor: 'var(--ink)' }}
                  />
                </label>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 10, marginTop: 20 }}>
              <button type="button" className="btn btn-g" onClick={() => setStep(1)}>
                Back
              </button>
              <button type="button" className="btn btn-p" style={{ flex: 1 }} onClick={finish} disabled={busy}>
                {busy ? 'Finishing…' : 'Allow alerts & finish'}
              </button>
            </div>
          </div>
        )}
      </div>
      <p className="muted" style={{ marginTop: 16, textAlign: 'center', fontSize: 'var(--fs-sm)' }}>
        Takes under a minute. You only do this once.
      </p>
    </AuthLayout>
  );
}
