import type { ApiErrorBody } from '@nextwave/shared';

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
let refreshing: Promise<boolean> | null = null;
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

/** Called when refresh fails (session over) so the app can route to /login. */
let onSessionExpired: () => void = () => undefined;
export function setSessionExpiredHandler(fn: () => void) {
  onSessionExpired = fn;
}

export async function refreshAccessToken(): Promise<boolean> {
  refreshing ??= (async () => {
    try {
      const res = await fetch(`${BASE}/auth/refresh`, { method: 'POST', credentials: 'include' });
      if (!res.ok) {
        tokenStore.set(null);
        return false;
      }
      const body = (await res.json()) as { accessToken: string };
      tokenStore.set(body.accessToken);
      return true;
    } catch {
      return false;
    } finally {
      setTimeout(() => (refreshing = null), 0);
    }
  })();
  return refreshing;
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

  let res: Response;
  try {
    res = await doFetch();
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new ApiError(0, 'NETWORK', 'No connection. Check your internet and try again.');
  }
  if (res.status === 401 && !opts.noRefresh) {
    if (await refreshAccessToken()) res = await doFetch();
    else {
      onSessionExpired();
    }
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
  if (res.status === 401 && (await refreshAccessToken())) res = await go();
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ApiErrorBody | null;
    throw new ApiError(res.status, body?.error.code ?? 'HTTP_ERROR', body?.error.message ?? 'Download failed.');
  }
  const blob = await res.blob();
  const name = /filename="?([^";]+)"?/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? fallbackName;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
