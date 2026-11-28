import type {
  AppealCard,
  CourseReport,
  CreateAppealInput,
  DecideAppealInput,
  FacultyDashboard,
  MyAttendance,
  Period,
  SectionReport,
  StudentDashboard,
  TeachingAssignmentOption,
  WarnInput,
} from '@nextwave/shared';
import { Ev } from '@nextwave/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../lib/api';
import { getSocket } from '../../lib/socket';
import { nextBelowOffset } from './belowPaging';

/** Refetch a query when the server says counts changed (appeal decided, record edited, …). */
function useLiveRefresh(keys: readonly (readonly unknown[])[]) {
  const qc = useQueryClient();
  useEffect(() => {
    const s = getSocket();
    const on = () => keys.forEach((k) => void qc.invalidateQueries({ queryKey: k }));
    s.on(Ev.badgesUpdate, on);
    s.on(Ev.notificationNew, on);
    return () => {
      s.off(Ev.badgesUpdate, on);
      s.off(Ev.notificationNew, on);
    };
  }, [qc]); // eslint-disable-line react-hooks/exhaustive-deps
}

// ── student ──

export function useMyAttendance() {
  useLiveRefresh([['my-attendance']]);
  return useQuery({
    queryKey: ['my-attendance'],
    queryFn: () => api<MyAttendance>('/attendance/me'),
  });
}

export function useStudentDashboard(period: Period) {
  useLiveRefresh([['student-dashboard']]);
  return useQuery({
    queryKey: ['student-dashboard', period],
    queryFn: () => api<StudentDashboard>('/me/dashboard', { query: { period } }),
    placeholderData: (p) => p,
  });
}

export function useCreateAppeal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateAppealInput) => api('/attendance/appeals', { method: 'POST', body }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['my-attendance'] });
      void qc.invalidateQueries({ queryKey: ['student-dashboard'] });
    },
  });
}

// ── faculty ──

export function useFacultyDashboard() {
  useLiveRefresh([['faculty-dashboard']]);
  return useQuery({
    queryKey: ['faculty-dashboard'],
    queryFn: () => api<FacultyDashboard>('/faculty/dashboard'),
  });
}

export function useAppeals(view: 'open' | 'decided') {
  useLiveRefresh([['appeals']]);
  return useQuery({
    queryKey: ['appeals', view],
    queryFn: () =>
      api<{ items: AppealCard[]; open: number; decided: number }>('/attendance/appeals', {
        query: { view },
      }),
  });
}

export function useDecideAppeal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: DecideAppealInput & { id: string }) =>
      api<{ status: string }>(`/attendance/appeals/${id}/decide`, { method: 'POST', body }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['appeals'] });
      void qc.invalidateQueries({ queryKey: ['badges'] });
    },
  });
}

export const useAssignments = () =>
  useQuery({
    queryKey: ['assignments'],
    queryFn: () => api<TeachingAssignmentOption[]>('/reports/assignments'),
    staleTime: 60_000,
  });

/** `offset` = newest classes to skip in the 12-class grid (0 = the latest classes). */
export const useSectionReport = (a: { sectionId: string; subjectId: string } | null, offset = 0) =>
  useQuery({
    queryKey: ['section-report', a?.sectionId, a?.subjectId, offset],
    queryFn: () =>
      api<SectionReport>(`/reports/sections/${a!.sectionId}`, {
        query: { subjectId: a!.subjectId, offset },
      }),
    enabled: !!a,
    placeholderData: (p) => p,
  });

export type CourseFilters = {
  yearId?: string;
  sectionId?: string;
  subjectId?: string;
  limit?: number;
  offset?: number;
};
/**
 * The course report with its below-limit list paged: page 0 is the whole report, later pages
 * only add `belowList` rows. An infinite query fetches each offset once and keeps the pages in
 * order — two plain queries (offset 0 + "current page") re-appended page 0 as placeholder data.
 */
export const useCourseReportPages = (f: Omit<CourseFilters, 'offset'>) =>
  useInfiniteQuery({
    queryKey: ['course-report', 'pages', f],
    queryFn: ({ pageParam }) =>
      api<CourseReport>('/reports/course', {
        query: Object.fromEntries(
          Object.entries({ ...f, offset: pageParam }).filter(([, v]) => v !== undefined && v !== ''),
        ) as Record<string, string | number>,
      }),
    initialPageParam: 0,
    getNextPageParam: (_last, pages) => nextBelowOffset(pages),
    // Keep the previous selection on screen while a new filter loads (no spinner flash).
    placeholderData: (p) => p,
  });

export function useWarn() {
  return useMutation({
    mutationFn: (body: WarnInput) =>
      api<{ warned: number; skipped: number }>('/reports/warn', { method: 'POST', body }),
  });
}

/** "Message": open (or create) a 1:1 chat with that student. */
export function useMessageStudent() {
  const navigate = useNavigate();
  return useMutation({
    mutationFn: (userId: string) =>
      api<{ id: string }>('/conversations', { method: 'POST', body: { type: 'DIRECT', userId } }),
    onSuccess: (c) => navigate(`/chat/${c.id}`),
  });
}
