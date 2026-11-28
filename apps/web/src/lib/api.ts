import type { ApiErrorBody, MeResponse } from '@nextwave/shared';

/**
 * Typed fetch wrapper.
 * - Access token lives only in memory (not localStorage) so XSS cannot steal a long-lived credential.
 * - The refresh token is an HttpOnly cookie; on a 401 we call /auth/refresh once (single-flight,
 *   so ten parallel requests trigger one refresh) and retry.
 */
const BASE = '/api/v1';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

let accessToken: string | null = null;
let refreshing: Promise<RefreshResult> | null = null;
const listeners = new Set<(token: string | null) => void>();

export const tokenStore = {
  get: () => accessToken,
  set(token: string | null) {
    accessToken = token;
    listeners.forEach((l) => l(token));
  },
  subscribe(fn: (token: string | null) => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

/** Called when the server says the session is over (401 from refresh) so the app can route to /login. */
let onSessionExpired: () => void = () => undefined;
export function setSessionExpiredHandler(fn: () => void) {
  onSessionExpired = fn;
}

/** Called with the user that /auth/refresh returns, so a role or section change shows without a reload. */
let onSessionUser: (user: MeResponse) => void = () => undefined;
export function setSessionUserHandler(fn: (user: MeResponse) => void) {
  onSessionUser = fn;
}

const NETWORK_MESSAGE = 'No connection. Check your internet and try again.';

/**
 * `expired` is true only for a 401: the server looked at the cookie and refused it. A network
 * error, 429 or 5xx (a deploy, a proxy hiccup, being offline) says nothing about the session, so
 * the token is kept and the caller gets an ordinary error it can retry.
 */
export type RefreshResult = { ok: true; user: MeResponse | null } | { ok: false; expired: boolean; error: ApiError };

export function refreshSession(): Promise<RefreshResult> {
  refreshing ??= (async (): Promise<RefreshResult> => {
    try {
      const res = await fetch(`${BASE}/auth/refresh`, { method: 'POST', credentials: 'include' });
      if (res.status === 401) {
        tokenStore.set(null);
        return { ok: false, expired: true, error: new ApiError(401, 'UNAUTHENTICATED', 'Please sign in again.') };
      }
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as ApiErrorBody | null;
        return {
          ok: false,
          expired: false,
          error: new ApiError(res.status, body?.error?.code ?? 'HTTP_ERROR', body?.error?.message ?? 'The server is busy. Try again in a moment.'),
        };
      }
      const body = (await res.json()) as { accessToken: string; user?: MeResponse };
      tokenStore.set(body.accessToken);
      if (body.user) onSessionUser(body.user);
      return { ok: true, user: body.user ?? null };
    } catch {
      // fetch rejected (offline, DNS, connection reset) or the body could not be read.
      return { ok: false, expired: false, error: new ApiError(0, 'NETWORK', NETWORK_MESSAGE) };
    } finally {
      setTimeout(() => (refreshing = null), 0);
    }
  })();
  return refreshing;
}

/** True when a new access token was obtained. Use refreshSession() to tell "expired" from "try later". */
export async function refreshAccessToken(): Promise<boolean> {
  return (await refreshSession()).ok;
}

type Json = Record<string, unknown> | unknown[];

interface RequestOpts {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: Json | FormData;
  query?: Record<string, string | number | boolean | undefined | null>;
  signal?: AbortSignal;
  /** Skip the refresh-and-retry dance (used by auth endpoints themselves). */
  noRefresh?: boolean;
  headers?: Record<string, string>;
}

function buildUrl(path: string, query?: RequestOpts['query']) {
  const url = new URL(`${BASE}${path}`, window.location.origin);
  if (query) for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  return url.pathname + url.search;
}

export async function api<T = unknown>(path: string, opts: RequestOpts = {}): Promise<T> {
  const doFetch = () => {
    const headers: Record<string, string> = { ...(opts.headers ?? {}) };
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    let body: BodyInit | undefined;
    if (opts.body instanceof FormData) body = opts.body;
    else if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(opts.body);
    }
    return fetch(buildUrl(path, opts.query), {
      method: opts.method ?? (opts.body ? 'POST' : 'GET'),
      headers,
      body,
      credentials: 'include',
      signal: opts.signal,
    });
  };

  const send = async () => {
    try {
      return await doFetch();
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
      throw new ApiError(0, 'NETWORK', NETWORK_MESSAGE);
    }
  };

  let res = await send();
  if (res.status === 401 && !opts.noRefresh) {
    const refreshed = await refreshSession();
    if (refreshed.ok) res = await send();
    else if (refreshed.expired) onSessionExpired();
    // Could not reach the server or it is failing: not a sign-out. Keep the session and report it.
    else throw refreshed.error;
  }
  if (res.status === 204) return undefined as T;
  const isJson = res.headers.get('content-type')?.includes('application/json');
  const data = isJson ? await res.json() : await res.text();
  if (!res.ok) {
    const err = (data as ApiErrorBody)?.error;
    throw new ApiError(res.status, err?.code ?? 'HTTP_ERROR', err?.message ?? 'Something went wrong.', err?.details);
  }
  return data as T;
}

/** Download a file from an authenticated endpoint (CSV exports). Pass `body` for POST exports. */
export async function downloadFile(path: string, fallbackName: string, query?: RequestOpts['query'], body?: Json) {
  const go = () =>
    fetch(buildUrl(path, query), {
      method: body ? 'POST' : 'GET',
      headers: { ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'include',
    });
  let res = await go();
  if (res.status === 401) {
    const refreshed = await refreshSession();
    if (refreshed.ok) res = await go();
    else if (!refreshed.expired) throw refreshed.error;
  }
  if (!res.ok) {
    // A proxy error page can be JSON without an `error` object: do not crash on it.
    const body = (await res.json().catch(() => null)) as ApiErrorBody | null;
    throw new ApiError(res.status, body?.error?.code ?? 'HTTP_ERROR', body?.error?.message ?? 'Download failed.');
  }
  const blob = await res.blob();
  const name = /filename="?([^";]+)"?/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? fallbackName;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
