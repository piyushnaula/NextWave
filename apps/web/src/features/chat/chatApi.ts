import type { ConversationDetail, ConversationSummary, ConversationTab, PersonResult } from '@nextwave/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api } from '../../lib/api';
import { chatEngine } from './chatEngine';

export const useEngine = () => useSyncExternalStore(chatEngine.subscribe, chatEngine.getState);

/** Starts the engine for the signed-in user and wires list refreshes (mounted once in the shell). */
export function useChatEngineLifecycle(userId: string) {
  const qc = useQueryClient();
  useEffect(() => {
    void chatEngine.start(userId);
    let t: ReturnType<typeof setTimeout> | null = null;
    chatEngine.onListChange = () => {
      // Bursts of messages → one refetch.
      t ??= setTimeout(() => {
        t = null;
        void qc.invalidateQueries({ queryKey: ['chat', 'list'] });
        void qc.invalidateQueries({ queryKey: ['badges'] });
      }, 250);
    };
    chatEngine.onConversationChange = (conversationId) => {
      void qc.invalidateQueries({ queryKey: ['chat', 'list'] });
      void qc.invalidateQueries({ queryKey: ['chat', 'detail', conversationId] });
    };
    chatEngine.onPresence = (uid, online) =>
      qc.setQueriesData<ConversationSummary[]>({ queryKey: ['chat', 'list'] }, (rows) =>
        rows?.map((c) => (c.peer?.id === uid ? { ...c, peer: { ...c.peer, online } } : c)),
      );
    return () => {
      if (t) clearTimeout(t);
    };
  }, [userId, qc]);
}

export const useConversations = (tab: ConversationTab, q: string) =>
  useQuery({
    queryKey: ['chat', 'list', tab, q],
    queryFn: () => api<ConversationSummary[]>('/conversations', { query: { type: tab, q } }),
    placeholderData: (prev) => prev,
  });

export function useConversation(id: string | undefined) {
  const q = useQuery({
    queryKey: ['chat', 'detail', id],
    queryFn: () => api<ConversationDetail>(`/conversations/${id}`),
    enabled: !!id,
    refetchInterval: 60_000,
  });
  useEffect(() => {
    if (id && q.data?.members) chatEngine.setCursors(id, q.data.members);
  }, [id, q.data]);
  return q;
}

export function usePeopleSearch(term: string) {
  const [debounced, setDebounced] = useState(term);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(term.trim()), 250);
    return () => clearTimeout(t);
  }, [term]);
  return useQuery({
    queryKey: ['people', debounced],
    queryFn: () => api<PersonResult[]>('/users/search', { query: { q: debounced } }),
    enabled: debounced.length >= 2,
    placeholderData: (prev) => prev,
  });
}

/** Signed, short-lived URL for an image/video preview (refetched before it expires). */
export function useMediaUrl(id: string | null | undefined) {
  return useQuery({
    queryKey: ['media-url', id],
    queryFn: () => api<{ url: string }>(`/media/${id}/url`).then((r) => r.url),
    enabled: !!id,
    staleTime: 4 * 60_000,
    gcTime: 4 * 60_000,
  });
}

/** Long-press (touch) or right-click opens the message menu. */
export function useLongPress(onOpen: (x: number, y: number) => void, ms = 500) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  return {
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      onOpen(e.clientX, e.clientY);
    },
    onTouchStart: (e: React.TouchEvent) => {
      const t = e.touches[0];
      if (!t) return;
      timer.current = setTimeout(() => onOpen(t.clientX, t.clientY), ms);
    },
    onTouchEnd: clear,
    onTouchMove: clear,
  };
}

export const fmtBytes = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / (1024 * 1024)).toFixed(1)} MB`);
export const hm = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' });
export const dayLabel = (iso: string) => {
  const ist = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const d = new Date(iso);
  if (ist(d) === ist(new Date())) return 'Today';
  if (ist(d) === ist(new Date(Date.now() - 86_400_000))) return 'Yesterday';
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
};
