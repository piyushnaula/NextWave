import type {
  MeetingAttendanceView,
  MeetingRecap,
  PresenceCheckState,
  TakeAttendanceInput,
} from '@nextwave/shared';
import { Ev } from '@nextwave/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api';
import { getSocket } from '../../lib/socket';

export const attendanceKey = (meetingId: string) => ['meeting-attendance', meetingId] as const;

/** Review data; refreshes when a run finishes and every 10 s while the class is live. */
export function useMeetingAttendance(meetingId: string, enabled = true) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: attendanceKey(meetingId),
    queryFn: () => api<MeetingAttendanceView>(`/meetings/${meetingId}/attendance`),
    enabled,
    refetchInterval: (query) => (query.state.data?.meeting.status === 'LIVE' ? 10_000 : false),
  });
  useEffect(() => {
    if (!enabled) return;
    const s = getSocket();
    const on = (p: { meetingId: string }) =>
      p.meetingId === meetingId &&
      void qc.invalidateQueries({ queryKey: attendanceKey(meetingId) });
    s.on(Ev.meetingPresenceDone, on);
    return () => void s.off(Ev.meetingPresenceDone, on);
  }, [meetingId, enabled, qc]);
  return q;
}

export function useTakeAttendance(meetingId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: TakeAttendanceInput) =>
      api<PresenceCheckState>(`/meetings/${meetingId}/attendance`, { method: 'POST', body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: attendanceKey(meetingId) }),
  });
}

export function useStopCheck(meetingId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (checkId: string) =>
      api<PresenceCheckState>(`/meetings/${meetingId}/attendance/checks/${checkId}/stop`, {
        method: 'POST',
      }),
    onSettled: () => void qc.invalidateQueries({ queryKey: attendanceKey(meetingId) }),
  });
}

/** Shared attendance-session endpoints (same review / finalize flow as roll call). */
export function useEditMeetingRecord(meetingId: string, sessionId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      studentId,
      status,
      note,
    }: {
      studentId: string;
      status: 'PRESENT' | 'ABSENT' | 'EXCUSED';
      note: string;
    }) =>
      api(`/attendance/sessions/${sessionId}/records/${studentId}`, {
        method: 'PATCH',
        body: { status, note },
      }),
    onSettled: () => void qc.invalidateQueries({ queryKey: attendanceKey(meetingId) }),
  });
}

export function useFinalizeMeeting(meetingId: string, sessionId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api(`/attendance/sessions/${sessionId}/finalize`, { method: 'POST' }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: attendanceKey(meetingId) });
      void qc.invalidateQueries({ queryKey: ['meetings'] });
    },
  });
}

export const useRecap = (meetingId: string) =>
  useQuery({
    queryKey: ['recap', meetingId],
    queryFn: () => api<MeetingRecap>(`/meetings/${meetingId}/recap`),
    retry: false,
  });

/**
 * Seconds left until a server deadline, corrected for this device's clock (the server's `now`
 * is captured when the payload arrives).
 */
export function useCountdown(
  deadlineAt: string | null | undefined,
  serverNow: string | null | undefined,
) {
  // Re-measured whenever a new server time arrives (a new run, a refetch).
  const skew = useMemo(
    () => (serverNow ? new Date(serverNow).getTime() - Date.now() : 0),
    [serverNow],
  );
  const [, tick] = useState(0);
  useEffect(() => {
    if (!deadlineAt) return;
    const t = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(t);
  }, [deadlineAt]);
  if (!deadlineAt) return 0;
  return Math.max(0, Math.ceil((new Date(deadlineAt).getTime() - (Date.now() + skew)) / 1000));
}
