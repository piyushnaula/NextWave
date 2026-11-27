import type {
  JoinTokenResponse,
  MeetingFormOptions,
  MeetingLists,
  MeetingPerson,
  MeetingSummary,
} from '@nextwave/shared';
import { Ev } from '@nextwave/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api } from '../../lib/api';
import { getSocket } from '../../lib/socket';

/** My meetings (live / coming up / ended); refreshes when a meeting I can join goes live. */
export function useMeetings() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['meetings'],
    queryFn: () => api<MeetingLists>('/meetings'),
    refetchInterval: 30_000,
  });
  useEffect(() => {
    const s = getSocket();
    const on = () => void qc.invalidateQueries({ queryKey: ['meetings'] });
    s.on(Ev.meetingState, on);
    return () => void s.off(Ev.meetingState, on);
  }, [qc]);
  return q;
}

export const useMeetingOptions = () =>
  useQuery({
    queryKey: ['meetings', 'options'],
    queryFn: () => api<MeetingFormOptions>('/meetings/options'),
    staleTime: 60_000,
  });

export function useReminder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, on }: { id: string; on: boolean }) =>
      api(`/meetings/${id}/reminder`, { method: on ? 'POST' : 'DELETE' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['meetings'] }),
  });
}

export const fetchJoinToken = (id: string) =>
  api<JoinTokenResponse>(`/meetings/${id}/join-token`, { method: 'POST' });

export const usePeople = (id: string, enabled: boolean) =>
  useQuery({
    queryKey: ['meeting-people', id],
    queryFn: () => api<MeetingPerson[]>(`/meetings/${id}/people`),
    enabled,
    refetchInterval: 15_000,
  });

const IST = 'Asia/Kolkata';
/** "Thu 10:00" (or "Today 10:00"). */
export function slotLabel(iso: string) {
  const d = new Date(iso);
  const day = (x: Date) => x.toLocaleDateString('en-CA', { timeZone: IST });
  const time = d.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: IST,
  });
  if (day(d) === day(new Date())) return `Today ${time}`;
  return `${d.toLocaleDateString('en-GB', { weekday: 'short', timeZone: IST })} ${time}`;
}
export const hhmm = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: IST,
  });
export const weekday = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', timeZone: IST });

export const CANVAS_MODE_LABEL: Record<MeetingSummary['canvasMode'], string> = {
  HOST_ONLY: 'host only',
  DRAW_ALL_EDIT_OWN: 'edit own',
  ALL_FULL: 'everyone full',
};

/** "48 of 64 in" / "12 in". */
export const inCount = (m: MeetingSummary) =>
  m.rosterCount != null ? `${m.liveCount} of ${m.rosterCount} in` : `${m.liveCount} in`;
