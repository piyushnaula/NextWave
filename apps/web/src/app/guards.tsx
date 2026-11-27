import type { Role } from '@nextwave/shared';
import { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { Spinner } from '../components/ui';
import { homeFor, useAuth } from './auth';

/**
 * Route guard. UX only — the API enforces every rule again.
 * - not signed in → /login (remembering where to come back to)
 * - account not usable yet (pending / onboarding) → its access page
 * - wrong role → that role's home
 */
export function RequireAuth({ roles, children, allowStates }: { roles?: Role[]; children: ReactNode; allowStates?: string[] }) {
  const { status, me } = useAuth();
  const loc = useLocation();
  if (status === 'loading') return <Spinner label="Opening NextWave…" />;
  if (status === 'anon' || !me) return <Navigate to="/login" replace state={{ from: loc.pathname + loc.search }} />;

  const okStates = allowStates ?? ['ACTIVE', 'ID_MISMATCH'];
  if (!okStates.includes(me.accountState)) return <Navigate to={homeFor(me)} replace />;
  if (roles && !roles.includes(me.role)) return <Navigate to={homeFor({ ...me, accountState: 'ACTIVE' })} replace />;
  return <>{children}</>;
}

/** Public-only pages (login, sign-up): a signed-in user goes straight home. */
export function PublicOnly({ children }: { children: ReactNode }) {
  const { status, me } = useAuth();
  if (status === 'loading') return <Spinner label="Opening NextWave…" />;
  if (status === 'authed' && me) return <Navigate to={homeFor(me)} replace />;
  return <>{children}</>;
}
