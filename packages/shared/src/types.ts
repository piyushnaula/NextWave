import type { AccountState, Role, UserStatus } from './enums';

/** Roster placement shown in sidebars: "student · B.Tech · 2023 · B". */
export interface SectionInfo {
  id: string;
  /** "Section B" */
  name: string;
  /** "B" */
  letter: string;
  /** "2023" */
  year: string;
  /** "B.Tech" */
  course: string;
  courseId: string;
  yearId: string;
  /** "B.Tech · 2023 · B" */
  label: string;
}

export interface MeResponse {
  id: string;
  email: string;
  name: string;
  firstName: string;
  role: Role;
  status: UserStatus;
  accountState: AccountState;
  enrollmentId: string | null;
  emailEnrollmentId: string | null;
  department: string | null;
  section: SectionInfo | null;
  /** courses this user heads (HEAD role) */
  headOf: { id: string; name: string }[];
  capabilities: { chat: boolean; post: boolean };
  onboarded: boolean;
  /** when a not-in-roster account asked for approval (pending page) */
  requestedAt: string | null;
}

export interface LoginResponse {
  accessToken: string;
  user: MeResponse;
}

export interface Badges {
  chatUnread: number;
  chatsWithUnread: number;
  announcementsToAct: number;
  notificationsUnread: number;
  review: number;
  appeals: number;
  pendingApprovals: number;
  openReports: number;
  belowLimit: number;
}
