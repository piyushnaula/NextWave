import { ComponentType, lazy, LazyExoticComponent, Suspense } from 'react';
import { createBrowserRouter, Navigate, Outlet } from 'react-router-dom';
import { Spinner } from '../components/ui';
import {
  AccessOverviewPage,
  MismatchPage,
  NotFoundPage,
  NotGehuPage,
  PendingPage,
  SectionRestrictedPage,
} from '../features/access/AccessPages';
import { LoginPage } from '../features/auth/LoginPage';
import { OnboardingPage } from '../features/auth/OnboardingPage';
import { SetPasswordPage } from '../features/auth/SetPasswordPage';
import { SignupPage } from '../features/auth/SignupPage';
import { AppShell } from '../shells/AppShell';
import { onNotificationNavigate } from '../lib/push';
import { homeFor, useAuth } from './auth';
import { PublicOnly, RequireAuth } from './guards';

const RELOADED = 'nw:chunk-reload';

/**
 * Route-level code splitting: each feature page is its own chunk, so the first load only carries
 * sign-in and the shell (the canvas, video and chart libraries load with the pages that use them).
 * After a deploy an open tab may ask for a chunk that no longer exists; reload once to get the
 * new build instead of showing a broken page.
 */
function page<K extends string>(
  load: () => Promise<Record<K, ComponentType>>,
  name: K,
): LazyExoticComponent<ComponentType> {
  return lazy(() =>
    load().then(
      (m) => {
        sessionStorage.removeItem(RELOADED);
        return { default: m[name] };
      },
      (err: unknown) => {
        if (!sessionStorage.getItem(RELOADED)) {
          sessionStorage.setItem(RELOADED, '1');
          window.location.reload();
        }
        throw err;
      },
    ),
  );
}

const AdminAuditPage = page(() => import('../features/admin/AdminAuditPage'), 'AdminAuditPage');
const AdminModerationPage = page(
  () => import('../features/admin/AdminModerationPage'),
  'AdminModerationPage',
);
const AdminConsolePage = page(
  () => import('../features/admin/AdminConsolePage'),
  'AdminConsolePage',
);
const AdminOrgPage = page(() => import('../features/admin/AdminOrgPage'), 'AdminOrgPage');
const AdminPoliciesPage = page(
  () => import('../features/admin/AdminPoliciesPage'),
  'AdminPoliciesPage',
);
const AdminRosterPage = page(() => import('../features/admin/AdminRosterPage'), 'AdminRosterPage');
const AdminSystemPage = page(() => import('../features/admin/AdminSystemPage'), 'AdminSystemPage');
const AdminUserDetailPage = page(
  () => import('../features/admin/AdminUserDetailPage'),
  'AdminUserDetailPage',
);
const AdminUsersPage = page(() => import('../features/admin/AdminUsersPage'), 'AdminUsersPage');
const AnnouncementsPage = page(
  () => import('../features/announcements/AnnouncementsPage'),
  'AnnouncementsPage',
);
const AnnouncementStatsPage = page(
  () => import('../features/announcements/AnnouncementStatsPage'),
  'AnnouncementStatsPage',
);
const MyNoticesPage = page(
  () => import('../features/announcements/AnnouncementStatsPage'),
  'MyNoticesPage',
);
const ComposeAnnouncementPage = page(
  () => import('../features/announcements/ComposeAnnouncementPage'),
  'ComposeAnnouncementPage',
);
const FacultySettingsPage = page(
  () => import('../features/faculty/FacultySettingsPage'),
  'FacultySettingsPage',
);
const ReviewAttendancePage = page(
  () => import('../features/faculty/ReviewAttendancePage'),
  'ReviewAttendancePage',
);
const ReviewQueueRedirect = page(
  () => import('../features/faculty/ReviewAttendancePage'),
  'ReviewQueueRedirect',
);
const SessionSummaryPage = page(
  () => import('../features/faculty/SessionSummaryPage'),
  'SessionSummaryPage',
);
const SessionsPage = page(() => import('../features/faculty/SessionsPage'), 'SessionsPage');
const TakeAttendancePage = page(
  () => import('../features/faculty/TakeAttendancePage'),
  'TakeAttendancePage',
);
const FacultyHomePage = page(() => import('../features/home/FacultyHomePage'), 'FacultyHomePage');
const MyAttendancePage = page(
  () => import('../features/home/MyAttendancePage'),
  'MyAttendancePage',
);
const StudentHomePage = page(() => import('../features/home/StudentHomePage'), 'StudentHomePage');
const AppealsPage = page(() => import('../features/reports/AppealsPage'), 'AppealsPage');
const ReportsPage = page(() => import('../features/reports/ReportsPage'), 'ReportsPage');
const SectionReportPage = page(
  () => import('../features/reports/SectionReportPage'),
  'SectionReportPage',
);
const ChatPage = page(() => import('../features/chat/ChatPage'), 'ChatPage');
const MeetingRecapPage = page(
  () => import('../features/meetings/MeetingRecapPage'),
  'MeetingRecapPage',
);
const MeetingRoomPage = page(
  () => import('../features/meetings/MeetingRoomPage'),
  'MeetingRoomPage',
);
const FacultyMeetingsPage = page(
  () => import('../features/meetings/MeetingsPages'),
  'FacultyMeetingsPage',
);
const StudentMeetingsPage = page(
  () => import('../features/meetings/MeetingsPages'),
  'StudentMeetingsPage',
);
const NotificationsPage = page(
  () => import('../features/notifications/NotificationsPage'),
  'NotificationsPage',
);
const SettingsPage = page(() => import('../features/settings/SettingsPage'), 'SettingsPage');

function RootRedirect() {
  const { status, me } = useAuth();
  if (status === 'loading') return <Spinner label="Opening NextWave…" />;
  return <Navigate to={me ? homeFor(me) : '/login'} replace />;
}

const ALL_STATES = ['PENDING', 'ONBOARDING', 'ID_MISMATCH', 'ACTIVE'];
const STAFF = ['FACULTY', 'HEAD'] as const;

/** Authenticated area with the role's sidebar. */
function Shell({
  roles,
  padding,
  maxWidth,
}: {
  roles?: ('STUDENT' | 'FACULTY' | 'HEAD' | 'ADMIN')[];
  padding?: string;
  maxWidth?: number | 'none';
}) {
  return (
    <RequireAuth roles={roles}>
      <AppShell padding={padding} maxWidth={maxWidth}>
        <Suspense fallback={<Spinner />}>
          <Outlet />
        </Suspense>
      </AppShell>
    </RequireAuth>
  );
}

export const router = createBrowserRouter([
  {
    // Full-screen pages (meeting room, phone flow, projector) suspend here; shell pages inside the shell.
    element: (
      <Suspense fallback={<Spinner />}>
        <Outlet />
      </Suspense>
    ),
    children: [
      { path: '/', element: <RootRedirect /> },
      {
        path: '/login',
        element: (
          <PublicOnly>
            <LoginPage />
          </PublicOnly>
        ),
      },
      {
        path: '/signup',
        element: (
          <PublicOnly>
            <SignupPage initialMode="create" />
          </PublicOnly>
        ),
      },
      { path: '/reset-password', element: <SignupPage initialMode="reset" /> },
      {
        path: '/set-password',
        element: (
          <RequireAuth allowStates={['PASSWORD_CHANGE']}>
            <SetPasswordPage />
          </RequireAuth>
        ),
      },
      {
        path: '/onboarding',
        element: (
          <RequireAuth allowStates={['ONBOARDING']}>
            <OnboardingPage />
          </RequireAuth>
        ),
      },

      // access states
      { path: '/access', element: <AccessOverviewPage /> },
      { path: '/access/not-gehu', element: <NotGehuPage /> },
      {
        path: '/access/pending',
        element: (
          <RequireAuth allowStates={ALL_STATES}>
            <PendingPage />
          </RequireAuth>
        ),
      },
      {
        path: '/access/mismatch',
        element: (
          <RequireAuth allowStates={ALL_STATES}>
            <MismatchPage />
          </RequireAuth>
        ),
      },
      { path: '/access/restricted', element: <SectionRestrictedPage /> },

      // meeting room (full screen, every role; the server decides host vs participant)
      // `room` (video), `canvas` and `canvas/activity` share one element so the call survives view changes
      // after-class pack: its own page (no call); the static segment wins over the splat below
      {
        path: '/meetings/:id/recap',
        element: (
          <RequireAuth>
            <MeetingRecapPage />
          </RequireAuth>
        ),
      },
      {
        path: '/meetings/:id/*',
        element: (
          <RequireAuth>
            <MeetingRoomPage />
          </RequireAuth>
        ),
      },
      // student
      {
        element: <Shell roles={['STUDENT']} />,
        children: [
          { path: '/home', element: <StudentHomePage /> },
          { path: '/attendance/me', element: <MyAttendancePage /> },
          { path: '/settings', element: <SettingsPage /> },
          { path: '/meetings', element: <StudentMeetingsPage /> },
        ],
      },
      // faculty + head
      {
        element: <Shell roles={[...STAFF]} />,
        children: [
          { path: '/faculty', element: <FacultyHomePage /> },
          { path: '/faculty/appeals', element: <AppealsPage /> },
          { path: '/faculty/sections', element: <SectionReportPage /> },
          { path: '/faculty/attendance/new', element: <TakeAttendancePage /> },
          { path: '/faculty/attendance/:id/review', element: <ReviewAttendancePage /> },
          { path: '/faculty/review', element: <ReviewQueueRedirect /> },
          { path: '/faculty/sessions', element: <SessionsPage /> },
          { path: '/faculty/settings', element: <FacultySettingsPage /> },
        ],
      },
      // chat: same page frame as the other screens (header + cards that fill the screen height)
      {
        element: <Shell />,
        children: [
          { path: '/chat', element: <ChatPage /> },
          { path: '/chat/:id', element: <ChatPage /> },
        ],
      },
      // every signed-in role
      {
        element: <Shell />,
        children: [
          { path: '/announcements', element: <AnnouncementsPage /> },
          { path: '/announcements/:id', element: <AnnouncementsPage /> },
          { path: '/notifications', element: <NotificationsPage /> },
        ],
      },
      // shared staff pages
      {
        element: <Shell roles={['FACULTY', 'HEAD', 'ADMIN']} />,
        children: [
          { path: '/reports', element: <ReportsPage /> },
          { path: '/announcements/new', element: <ComposeAnnouncementPage /> },
          { path: '/announcements/mine', element: <MyNoticesPage /> },
          { path: '/announcements/:id/stats', element: <AnnouncementStatsPage /> },
          { path: '/faculty/meetings', element: <FacultyMeetingsPage /> },
          { path: '/faculty/attendance/:id', element: <SessionSummaryPage /> },
        ],
      },
      // admin
      {
        element: <Shell roles={['ADMIN']} />,
        children: [
          { path: '/admin', element: <AdminConsolePage /> },
          { path: '/admin/users', element: <AdminUsersPage /> },
          { path: '/admin/users/:id', element: <AdminUserDetailPage /> },
          { path: '/admin/org', element: <AdminOrgPage /> },
          { path: '/admin/roster', element: <AdminRosterPage /> },
          { path: '/admin/policies', element: <AdminPoliciesPage /> },
          { path: '/admin/audit', element: <AdminAuditPage /> },
          { path: '/admin/moderation', element: <AdminModerationPage /> },
          { path: '/admin/system', element: <AdminSystemPage /> },
        ],
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);

// The service worker asks an open tab to go to the notification's link; route it in-app.
onNotificationNavigate((link) => void router.navigate(link));
