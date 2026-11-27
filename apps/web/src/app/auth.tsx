import type { LoginResponse, MeResponse, Role } from '@nextwave/shared';
import { useQueryClient } from '@tanstack/react-query';
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, refreshAccessToken, setSessionExpiredHandler, tokenStore } from '../lib/api';
import { outbox } from '../lib/outbox';
import { connectSocket, disconnectSocket } from '../lib/socket';

type Status = 'loading' | 'anon' | 'authed';

interface AuthCtx {
  status: Status;
  me: MeResponse | null;
  login: (email: string, password: string, remember: boolean) => Promise<MeResponse>;
  logout: () => Promise<void>;
  refreshMe: () => Promise<MeResponse | null>;
  /** Used after sign-up verify / password flows that return a session directly. */
  adoptSession: (res: LoginResponse) => void;
}

const Ctx = createContext<AuthCtx | null>(null);

export function homeFor(me: Pick<MeResponse, 'role' | 'accountState'>): string {
  switch (me.accountState) {
    case 'PENDING':
      return '/access/pending';
    case 'ONBOARDING':
      return '/onboarding';
    case 'ID_MISMATCH':
      return '/access/mismatch';
    default:
      break;
  }
  return roleHome(me.role);
}

export function roleHome(role: Role): string {
  return { STUDENT: '/home', FACULTY: '/faculty', HEAD: '/reports', ADMIN: '/admin' }[role];
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [me, setMe] = useState<MeResponse | null>(null);
  const qc = useQueryClient();

  const reset = useCallback(() => {
    tokenStore.set(null);
    setMe(null);
    setStatus('anon');
    disconnectSocket();
    qc.clear();
  }, [qc]);

  const refreshMe = useCallback(async () => {
    try {
      const m = await api<MeResponse>('/me');
      setMe(m);
      setStatus('authed');
      return m;
    } catch {
      reset();
      return null;
    }
  }, [reset]);

  // Bootstrap: the refresh cookie (if any) gives us an access token without asking for a password.
  useEffect(() => {
    setSessionExpiredHandler(reset);
    void (async () => {
      if (await refreshAccessToken()) await refreshMe();
      else setStatus('anon');
    })();
  }, [refreshMe, reset]);

  useEffect(() => {
    if (status === 'authed' && me?.status === 'ACTIVE') connectSocket();
  }, [status, me?.status]);

  const adoptSession = useCallback((res: LoginResponse) => {
    tokenStore.set(res.accessToken);
    setMe(res.user);
    setStatus('authed');
  }, []);

  const login = useCallback(
    async (email: string, password: string, remember: boolean) => {
      const res = await api<LoginResponse>('/auth/login', {
        body: { email, password, remember },
        noRefresh: true,
      });
      adoptSession(res);
      return res.user;
    },
    [adoptSession],
  );

  const logout = useCallback(async () => {
    try {
      await api('/auth/logout', { method: 'POST', noRefresh: true });
    } finally {
      await outbox.clear().catch(() => undefined);
      reset();
    }
  }, [reset]);

  const value = useMemo(() => ({ status, me, login, logout, refreshMe, adoptSession }), [status, me, login, logout, refreshMe, adoptSession]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth outside AuthProvider');
  return c;
}

/** Non-null `me` for pages rendered behind RequireAuth. */
export function useMe(): MeResponse {
  const { me } = useAuth();
  if (!me) throw new Error('useMe used outside an authenticated route');
  return me;
}
