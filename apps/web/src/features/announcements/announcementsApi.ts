import type {
  AnnouncementFilter,
  AnnouncementItem,
  AnnouncementStats,
  AnnouncementSummary,
  MediaInfo,
  MyAnnouncementRow,
  Page,
  PosterScope,
  ReachEstimate,
  UploadUrlResponse,
} from '@nextwave/shared';
import { Ev } from '@nextwave/shared';
import { InfiniteData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';
import { api, ApiError } from '../../lib/api';
import { getSocket } from '../../lib/socket';

export function useFeed(filter: AnnouncementFilter, q: string, limit = 20) {
  const qc = useQueryClient();
  const query = useInfiniteQuery({
    queryKey: ['ann', 'feed', filter, q, limit],
    queryFn: ({ pageParam }) => api<Page<AnnouncementItem>>('/announcements/feed', { query: { filter, q, cursor: pageParam, limit } }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (p) => p.nextCursor ?? undefined,
  });
  // A new notice for me → refresh the feed (the inbox event carries the announcement link).
  useEffect(() => {
    const s = getSocket();
    const on = (p: { category?: string }) => p.category === 'ANNOUNCEMENT' && void qc.invalidateQueries({ queryKey: ['ann'] });
    s.on(Ev.notificationNew, on);
    return () => void s.off(Ev.notificationNew, on);
  }, [qc]);
  return query;
}

export const useSummary = () => useQuery({ queryKey: ['ann', 'summary'], queryFn: () => api<AnnouncementSummary>('/announcements/summary') });

export const useAnnouncement = (id: string | undefined) =>
  useQuery({ queryKey: ['ann', 'one', id], queryFn: () => api<AnnouncementItem>(`/announcements/${id}`), enabled: !!id });

/** Applies a change to one announcement in every cached feed page. */
function patchCached(qc: ReturnType<typeof useQueryClient>, id: string, fn: (a: AnnouncementItem) => AnnouncementItem) {
  qc.setQueriesData<InfiniteData<Page<AnnouncementItem>>>({ queryKey: ['ann', 'feed'] }, (d) =>
    d ? { ...d, pages: d.pages.map((p) => ({ ...p, items: p.items.map((a) => (a.id === id ? fn(a) : a)) })) } : d,
  );
  qc.setQueryData<AnnouncementItem>(['ann', 'one', id], (a) => (a ? fn(a) : a));
}

export function useAck() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<{ ackAt: string }>(`/announcements/${id}/ack`, { method: 'POST' }),
    onSuccess: ({ ackAt }, id) => {
      patchCached(qc, id, (a) => ({ ...a, me: { ackAt, seenAt: a.me.seenAt ?? ackAt } }));
      void qc.invalidateQueries({ queryKey: ['ann', 'summary'] });
      void qc.invalidateQueries({ queryKey: ['badges'] });
    },
  });
}

/**
 * Marks cards as seen when they scroll into view, batched (one request per ~1.5 s) so a fast
 * scroll through twenty notices is one call, not twenty.
 */
export function useSeenTracker() {
  const qc = useQueryClient();
  const pending = useRef(new Set<string>());
  const sent = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = useCallback(async () => {
    timer.current = null;
    const ids = [...pending.current];
    pending.current.clear();
    if (!ids.length) return;
    try {
      await api('/announcements/read', { method: 'POST', body: { ids } });
      const now = new Date().toISOString();
      for (const id of ids) patchCached(qc, id, (a) => ({ ...a, me: { ...a.me, seenAt: a.me.seenAt ?? now } }));
      void qc.invalidateQueries({ queryKey: ['badges'] });
    } catch {
      for (const id of ids) sent.current.delete(id); // retry on the next sighting
    }
  }, [qc]);

  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  return useCallback(
    (id: string) => {
      if (sent.current.has(id)) return;
      sent.current.add(id);
      pending.current.add(id);
      timer.current ??= setTimeout(() => void flush(), 1500);
    },
    [flush],
  );
}

/** Opens an attachment through a short-lived signed link (the bucket itself is private). */
export async function openAttachment(id: string) {
  const win = window.open('', '_blank');
  try {
    const { url } = await api<{ url: string }>(`/media/${id}/url`);
    if (win) {
      win.opener = null;
      win.location.href = url;
    } else window.location.href = url;
  } catch (err) {
    win?.close();
    throw err;
  }
}

// ── poster side ──

export const useScope = () => useQuery({ queryKey: ['ann', 'scope'], queryFn: () => api<PosterScope>('/announcements/scope'), staleTime: 60_000 });

export function useReach(targetIds: string[]) {
  const key = [...targetIds].sort();
  return useQuery({
    queryKey: ['ann', 'reach', key],
    queryFn: () => api<ReachEstimate>('/announcements/reach', { method: 'POST', body: { targetUnitIds: key } }),
    enabled: key.length > 0,
    placeholderData: (prev) => prev,
  });
}

export const useStats = (id: string | undefined) =>
  useQuery({ queryKey: ['ann', 'stats', id], queryFn: () => api<AnnouncementStats>(`/announcements/${id}/stats`), enabled: !!id, refetchInterval: 20_000 });

export const useMine = () => useQuery({ queryKey: ['ann', 'mine'], queryFn: () => api<Page<MyAnnouncementRow>>('/announcements/mine', { query: { limit: 50 } }) });

export interface UploadState {
  key: string;
  file: File;
  progress: number;
  media?: MediaInfo;
  error?: string;
}

/**
 * Direct-to-storage upload: ask the API for a presigned PUT (type/size checked there), send the
 * bytes with XHR for progress, then let the API verify the stored object.
 */
export async function uploadFile(file: File, purpose: 'ANNOUNCEMENT' | 'CHAT', onProgress: (pct: number) => void): Promise<MediaInfo> {
  const mimeType = file.type || 'application/octet-stream';
  const up = await api<UploadUrlResponse>('/media/upload-url', { method: 'POST', body: { fileName: file.name, mimeType, size: file.size, purpose } });
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', up.uploadUrl);
    for (const [k, v] of Object.entries(up.headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new ApiError(xhr.status, 'UPLOAD_FAILED', 'Upload failed. Try again.')));
    xhr.onerror = () => reject(new ApiError(0, 'NETWORK', 'Upload failed. Check your connection.'));
    xhr.send(file);
  });
  return api<MediaInfo>(`/media/${up.mediaId}/complete`, { method: 'POST' });
}

export const fmtSize = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`);

/** "Shows until 15 Nov" / "due Fri" style dates in campus time. */
export const fmtDayMonth = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
export const fmtWeekday = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'Asia/Kolkata' });
export const fmtHm = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' });

/** "due Fri" within a week, else "due 3 Nov". */
export function dueLabel(iso: string, now = Date.now()) {
  const days = (new Date(iso).getTime() - now) / 86_400_000;
  return `due ${days < 6.5 ? fmtWeekday(iso) : fmtDayMonth(iso)}`;
}
