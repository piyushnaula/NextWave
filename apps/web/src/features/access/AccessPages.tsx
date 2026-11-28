import { CSSProperties, ReactNode } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { homeFor, roleHome, useAuth } from '../../app/auth';
import { WaveMark } from '../../components/Logo';
import { fmtTime } from '../../components/ui';
import { useOverlay } from '../../components/overlay';

/** AccessStates "big" card: brand row + tag + H2 + body + actions (AccessStates.html). */
const TAG: Record<'ok' | 'bad' | 'warn', CSSProperties> = {
  ok: { background: 'var(--lime)', borderColor: 'var(--ink)', color: 'var(--ink)' },
  bad: { background: '#ffe4dc', borderColor: 'var(--danger)', color: 'var(--danger)' },
  warn: { background: 'var(--warn-bg)', borderColor: '#d9a63a', color: 'var(--warn)' },
};

export function StateCard({ tag, tone = 'ok', title, children }: { tag: string; tone?: 'ok' | 'bad' | 'warn'; title: string; children: ReactNode }) {
  return (
    <section
      style={{ background: 'var(--surface)', border: '2px solid var(--ink)', borderRadius: 22, boxShadow: '6px 6px 0 var(--ink)', padding: 28, display: 'flex', flexDirection: 'column', gap: 12 }}
    >
      <div className="mono" style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 'var(--fs-xs)', fontWeight: 700, letterSpacing: '.16em', textTransform: 'uppercase', marginBottom: 6 }}>
        <WaveMark size={26} />
        NextWave
      </div>
      <div>
        <span
          className="mono"
          style={{ display: 'inline-block', fontSize: 'var(--fs-xs)', fontWeight: 700, letterSpacing: '.14em', textTransform: 'uppercase', padding: '4px 10px', borderRadius: 8, border: '1.5px solid', ...TAG[tone] }}
        >
          {tag}
        </span>
      </div>
      <h2 style={{ fontSize: '1.75rem', fontWeight: 600, lineHeight: 1.15 }}>{title}</h2>
      {children}
    </section>
  );
}

export function Dest({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return (
    <div
      className="mono"
      style={{ padding: '12px 14px', borderRadius: 12, background: 'var(--paper)', border: '1.5px solid rgba(21,22,28,.14)', fontSize: 'var(--fs-sm)', wordBreak: 'break-all', ...style }}
    >
      {children}
    </div>
  );
}

const P = ({ children, small }: { children: ReactNode; small?: boolean }) => (
  <p style={{ color: small ? 'var(--muted)' : 'var(--ink-2)', fontSize: small ? '0.875rem' : undefined }}>{children}</p>
);

/** One state card centred on the page (how each state renders in the real app). */
function Single({ children }: { children: ReactNode }) {
  return (
    <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: '40px 16px' }}>
      <div style={{ width: '100%', maxWidth: 480 }}>{children}</div>
    </main>
  );
}

export function NotGehuCard({ email }: { email: string }) {
  return (
    <StateCard tag="Not a GEHU account" tone="bad" title="Only university accounts can sign in.">
      <P>You tried to sign in with:</P>
      <Dest>{email || '—'}</Dest>
      <P small>
        Use your <span className="mono">@gehu.ac.in</span> university email. People outside the university cannot join, even with a link.
      </P>
      <div>
        <Link to="/login" className="btn btn-p">
          Try another account
        </Link>
      </div>
    </StateCard>
  );
}

export function NotGehuPage() {
  const [params] = useSearchParams();
  return (
    <Single>
      <NotGehuCard email={params.get('email') ?? ''} />
    </Single>
  );
}

export function PendingPage() {
  const { me, refreshMe, logout } = useAuth();
  const navigate = useNavigate();
  const { toast } = useOverlay();
  return (
    <Single>
      <StateCard tag="Pending approval" title="You are almost in.">
        <P>Your email is real, but it is not in the admin roster yet. An admin must approve it first.</P>
        <Dest>{me?.email ?? '—'}</Dest>
        <ul style={{ margin: 0, paddingLeft: 18, listStyle: 'disc', fontSize: '0.875rem', color: 'var(--ink-2)', display: 'flex', flexDirection: 'column', gap: 6 }}>
          <li>
            Request sent to the Admin Office
            {me?.requestedAt
              ? ` · ${new Date(me.requestedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${fmtTime(me.requestedAt)}`
              : ''}
          </li>
          <li>You will get an email when it is approved</li>
        </ul>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-g"
            onClick={async () => {
              const m = await refreshMe();
              if (m && m.accountState !== 'PENDING') navigate(homeFor(m));
              else toast('Still waiting for the admin.', 'info');
            }}
          >
            Check again
          </button>
          <button
            type="button"
            className="btn btn-g"
            onClick={async () => {
              try {
                await logout();
                navigate('/login');
              } catch (err) {
                toast((err as Error).message, 'bad');
              }
            }}
          >
            Sign out
          </button>
        </div>
      </StateCard>
    </Single>
  );
}

export function MismatchPage() {
  const { me } = useAuth();
  return (
    <Single>
      <StateCard tag="Check needed" tone="warn" title="Your enrollment ID does not match.">
        <div style={{ display: 'grid', gridTemplateColumns: '130px 1fr', gap: '6px 12px', fontSize: '0.875rem' }}>
          <span className="muted">From your email</span>
          <span className="mono" style={{ fontWeight: 700 }}>
            {me?.emailEnrollmentId ?? '—'}
          </span>
          <span className="muted">From the roster</span>
          <span className="mono" style={{ fontWeight: 700, color: 'var(--danger)' }}>
            {me?.enrollmentId ?? '—'}
          </span>
        </div>
        <P small={false}>
          <span style={{ fontSize: '0.875rem' }}>We flagged this for the admin. Chat and announcements work now, and teachers still mark your attendance by roll call.</span>
        </P>
        <div>
          <Link to={me ? roleHome(me.role) : '/login'} className="btn btn-p">
            Continue to NextWave
          </Link>
        </div>
      </StateCard>
    </Single>
  );
}

export interface RestrictedState {
  title: string;
  audience: string;
  mySection?: string | null;
}

export function SectionRestrictedCard({ state }: { state: RestrictedState }) {
  return (
    <StateCard tag="Not allowed in" tone="bad" title="This class is for another section.">
      <P>“{state.title}” is open only to:</P>
      <Dest>{state.audience}</Dest>
      <P small>
        {state.mySection ? `You are in ${state.mySection}. ` : ''}If you should be in this class, ask the host to invite you.
      </P>
      <div>
        <Link to="/meetings" className="btn btn-g">
          Back to my meetings
        </Link>
      </div>
    </StateCard>
  );
}

export function SectionRestrictedPage() {
  const loc = useLocation();
  const state = (loc.state as RestrictedState | null) ?? { title: 'This class', audience: 'another section' };
  return (
    <Single>
      <SectionRestrictedCard state={state} />
    </Single>
  );
}

export function NotFoundCard() {
  const { me } = useAuth();
  return (
    <StateCard tag="404" title="This page does not exist.">
      <P>The link may be old, or the meeting has ended.</P>
      <div>
        <Link to={me ? roleHome(me.role) : '/login'} className="mono" style={{ fontSize: '0.875rem', fontWeight: 700, textUnderlineOffset: 4 }}>
          Back to home
        </Link>
      </div>
    </StateCard>
  );
}

export function NotFoundPage() {
  return (
    <Single>
      <NotFoundCard />
    </Single>
  );
}

/** "Access problems" overview (Main → Access problems): explains every state in one place. */
export function AccessOverviewPage() {
  return (
    <main style={{ maxWidth: 1280, margin: '0 auto', padding: '40px 32px 56px' }}>
      <div style={{ marginBottom: 28 }}>
        <Link to="/login" className="mono" style={{ fontSize: 'var(--fs-xs)', fontWeight: 700, color: 'var(--muted)', textDecoration: 'none' }}>
          ← Back to sign in
        </Link>
        <h1 style={{ fontSize: '3rem', fontWeight: 600, marginTop: 8 }}>
          When access is <span className="hl">blocked.</span>
        </h1>
        <p className="disp" style={{ marginTop: 8, fontSize: '1.125rem', fontStyle: 'italic', color: 'var(--ink-2)', maxWidth: 720 }}>
          Only verified GEHU members get in. Each page says why, in plain words, and what to do next.
        </p>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(340px, 100%), 1fr))', gap: 28 }}>
        <NotGehuCard email="your.name@gmail.com" />
        <StateCard tag="Pending approval" title="You are almost in.">
          <P>Your email is real, but it is not in the admin roster yet. An admin must approve it first. You will get an email when it is approved.</P>
        </StateCard>
        <StateCard tag="Check needed" tone="warn" title="Your enrollment ID does not match.">
          <P>The ID in your email differs from the roster. Chat and announcements work; teachers still mark your attendance by roll call.</P>
        </StateCard>
        <StateCard tag="Faculty & staff" title="Your account comes from the Admin Office.">
          <P>Staff do not sign up. The Admin Office creates your account and gives you a temporary password; you choose your own at first sign-in. Lost or expired? Ask them for a new one.</P>
        </StateCard>
        <StateCard tag="Not allowed in" tone="bad" title="This class is for another section.">
          <P>Meetings are open only to their section, course or invited people. Ask the host to invite you.</P>
        </StateCard>
        <NotFoundCard />
      </div>
      <p className="mono muted" style={{ marginTop: 28, fontSize: 'var(--fs-xs)' }}>
        Still stuck? Email the Admin Office from your university account. Times shown in IST · {fmtTime(new Date())}
      </p>
    </main>
  );
}
