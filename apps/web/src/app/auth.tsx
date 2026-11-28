import type { LoginResponse, MeResponse, Role } from '@nextwave/shared';
import { useQueryClient } from '@tanstack/react-query';
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { chatEngine } from '../features/chat/chatEngine';
import { api, ApiError, refreshSession, setSessionExpiredHandler, setSessionUserHandler, tokenStore } from '../lib/api';
import { outbox } from '../lib/outbox';
import { disablePush, enablePush } from '../lib/push';
import { connectSocket, disconnectSocket } from '../lib/socket';

type Status = 'loading' | 'anon' | 'authed';

/** Page load while the server is unreachable: retry after 1, 2, 4, 8 s, then show sign-in. */
const BOOT_RETRIES = 4;
/** Sign-out never waits longer than this for the push subscription to be removed. */
const PUSH_REMOVE_TIMEOUT_MS = 4000;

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
    case 'PASSWORD_CHANGE':
      // Staff account on its temporary password: nothing else opens until a new one is set.
      return '/set-password';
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
    // Before the socket is discarded: the engine's listeners sit on it, and its threads, outbox
    // view and read markers belong to the user who is leaving. Without this the next sign-in in
    // this tab finds the engine "already started" on a dead socket.
    chatEngine.stop();
    disconnectSocket();
    qc.clear();
  }, [qc]);

  const refreshMe = useCallback(async () => {
    try {
      const m = await api<MeResponse>('/me');
      setMe(m);
      setStatus('authed');
      return m;
    } catch (err) {
      // Only "the server refused the session" signs the user out. Offline or a 5xx during a deploy
      // keeps whoever is signed in (and their unsaved work); the caller simply gets no fresh data.
      if (err instanceof ApiError && err.status === 401) reset();
      else setStatus((s) => (s === 'loading' ? 'anon' : s));
      return null;
    }
  }, [reset]);

  // Bootstrap: the refresh cookie (if any) gives us an access token without asking for a password.
  useEffect(() => {
    setSessionExpiredHandler(reset);
    // Every token refresh also returns the user: keep `me` current (role, section) for whoever is
    // signed in. Not used to sign anyone in; that stays with the flows below.
    setSessionUserHandler((user) => setMe((cur) => (cur ? user : cur)));
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const boot = async (attempt: number) => {
      const r = await refreshSession();
      if (cancelled) return;
      if (r.ok) {
        if (!r.user) return void (await refreshMe());
        setMe(r.user);
        setStatus('authed');
      } else if (r.expired || attempt >= BOOT_RETRIES) {
        setStatus('anon');
      } else {
        // Server unreachable is not "signed out": wait and try again before showing sign-in.
        timer = setTimeout(() => void boot(attempt + 1), 1000 * 2 ** attempt);
      }
    };
    void boot(0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [refreshMe, reset]);

  useEffect(() => {
    // A temporary-password session is refused by the socket server; do not even try.
    if (status === 'authed' && me?.status === 'ACTIVE' && me.accountState !== 'PASSWORD_CHANGE') connectSocket();
  }, [status, me?.status, me?.accountState]);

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

  /**
   * Signs out on the server first. If that fails (after one retry) the refresh cookie is still
   * valid, so showing the sign-in screen would be a lie: a reload would sign the same person back
   * in. In that case nothing is cleared and an Error with a message for the user is thrown.
   */
  const logout = useCallback(async () => {
    // While the access token still works: stop this browser showing the user's notifications.
    // Best effort and time-boxed, it must never block signing out.
    const pushRemoved = await Promise.race([
      disablePush().catch(() => false),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), PUSH_REMOVE_TIMEOUT_MS)),
    ]);
    let done = false;
    for (let attempt = 0; attempt < 2 && !done; attempt++) {
      done = await api('/auth/logout', { method: 'POST', noRefresh: true }).then(
        () => true,
        () => false,
      );
    }
    if (!done) {
      // Still signed in: give the notifications back (permission is already granted, no prompt).
      if (pushRemoved) void enablePush().catch(() => undefined);
      throw new Error('Could not sign you out. You are still signed in on this device. Check your connection and try again.');
    }
    await outbox.clear().catch(() => undefined);
    reset();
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
