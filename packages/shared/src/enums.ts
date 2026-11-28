// String-union enums shared by API (Prisma enums use the same values) and web.
// `as const` objects keep them usable both as values and as types.

export const Role = { STUDENT: 'STUDENT', FACULTY: 'FACULTY', HEAD: 'HEAD', ADMIN: 'ADMIN' } as const;
export type Role = (typeof Role)[keyof typeof Role];

/**
 * Accounts come in two categories that never mix (design 09):
 *  - STUDENT: signs up with the university email, placed by the roster.
 *  - STAFF (faculty, head, admin): created by an admin with a temporary password.
 * A role can change inside the staff category; it can never cross the line.
 */
export const STAFF_ROLES = ['FACULTY', 'HEAD', 'ADMIN'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];
export type RoleCategory = 'STUDENT' | 'STAFF';
export const isStaffRole = (role: string): role is StaffRole => (STAFF_ROLES as readonly string[]).includes(role);
export const roleCategory = (role: Role): RoleCategory => (role === 'STUDENT' ? 'STUDENT' : 'STAFF');

/** How long an admin-issued temporary password can be used for the first sign-in. */
export const TEMP_PASSWORD_TTL_DAYS = 7;

export const UserStatus = { PENDING: 'PENDING', ACTIVE: 'ACTIVE', BLOCKED: 'BLOCKED' } as const;
export type UserStatus = (typeof UserStatus)[keyof typeof UserStatus];

/** What the client should do right after sign-in (drives routing to access pages). */
export const AccountState = {
  PENDING: 'PENDING',
  BLOCKED: 'BLOCKED',
  /** Signed in with a temporary password: nothing works until a permanent one is set. */
  PASSWORD_CHANGE: 'PASSWORD_CHANGE',
  ONBOARDING: 'ONBOARDING',
  ID_MISMATCH: 'ID_MISMATCH',
  ACTIVE: 'ACTIVE',
} as const;
export type AccountState = (typeof AccountState)[keyof typeof AccountState];

export const UnitType = {
  UNIVERSITY: 'UNIVERSITY',
  COURSE: 'COURSE',
  YEAR: 'YEAR',
  SECTION: 'SECTION',
} as const;
export type UnitType = (typeof UnitType)[keyof typeof UnitType];

export const MemberRole = { STUDENT: 'STUDENT', TEACHER: 'TEACHER', HEAD: 'HEAD' } as const;
export type MemberRole = (typeof MemberRole)[keyof typeof MemberRole];

export const OtpPurpose = {
  SIGNUP: 'SIGNUP',
  RESET: 'RESET',
  CHANGE_PASSWORD: 'CHANGE_PASSWORD',
} as const;
export type OtpPurpose = (typeof OtpPurpose)[keyof typeof OtpPurpose];

// ---------- Attendance ----------
/** ROLL_CALL: teacher marked the roster · CSV_IMPORT: teacher imported a file · MEETING: online class. */
export const AttendanceMode = { ROLL_CALL: 'ROLL_CALL', CSV_IMPORT: 'CSV_IMPORT', MEETING: 'MEETING' } as const;
export type AttendanceMode = (typeof AttendanceMode)[keyof typeof AttendanceMode];

/** REVIEW: saved, still editable · FINAL: locked · UNLOCKED: reopened by the admin. */
export const SessionStatus = {
  REVIEW: 'REVIEW',
  FINAL: 'FINAL',
  UNLOCKED: 'UNLOCKED',
} as const;
export type SessionStatus = (typeof SessionStatus)[keyof typeof SessionStatus];

/** NOT_MARKED is internal: a meeting student not decided yet. */
export const RecordStatus = {
  NOT_MARKED: 'NOT_MARKED',
  PRESENT: 'PRESENT',
  REVIEW: 'REVIEW',
  ABSENT: 'ABSENT',
  EXCUSED: 'EXCUSED',
} as const;
export type RecordStatus = (typeof RecordStatus)[keyof typeof RecordStatus];

export const DecidedBy = { SYSTEM: 'SYSTEM', TEACHER: 'TEACHER', APPEAL: 'APPEAL', ADMIN: 'ADMIN' } as const;
export type DecidedBy = (typeof DecidedBy)[keyof typeof DecidedBy];

export const ReasonCode = {
  // Classroom: who decided the mark
  ROLL_CALL: 'ROLL_CALL',
  CSV_IMPORT: 'CSV_IMPORT',
  MANUAL_ADD: 'MANUAL_ADD',
  // Meeting
  NO_SHOW: 'NO_SHOW',
  NO_CHECK_RESPONSE: 'NO_CHECK_RESPONSE',
  LEFT_EARLY: 'LEFT_EARLY',
  RECONNECTING: 'RECONNECTING',
  SHORT_STAY: 'SHORT_STAY',
  LATE_JOIN: 'LATE_JOIN',
} as const;
export type ReasonCode = (typeof ReasonCode)[keyof typeof ReasonCode];

export const PresenceCheckResult = { ANSWERED: 'ANSWERED', MISSED: 'MISSED', NOT_ASKED: 'NOT_ASKED' } as const;
export type PresenceCheckResult = (typeof PresenceCheckResult)[keyof typeof PresenceCheckResult];

export const AppealStatus = { OPEN: 'OPEN', ACCEPTED: 'ACCEPTED', REJECTED: 'REJECTED' } as const;
export type AppealStatus = (typeof AppealStatus)[keyof typeof AppealStatus];

// ---------- Chat ----------
export const ConversationType = {
  DIRECT: 'DIRECT',
  GROUP: 'GROUP',
  SECTION: 'SECTION',
  BROADCAST: 'BROADCAST',
  MEETING: 'MEETING',
} as const;
export type ConversationType = (typeof ConversationType)[keyof typeof ConversationType];

export const MessageType = { TEXT: 'TEXT', IMAGE: 'IMAGE', VIDEO: 'VIDEO', FILE: 'FILE', SYSTEM: 'SYSTEM' } as const;
export type MessageType = (typeof MessageType)[keyof typeof MessageType];

export const ReportReason = {
  SPAM: 'SPAM',
  ABUSE: 'ABUSE',
  CHEATING: 'CHEATING',
  HARMFUL_FILE: 'HARMFUL_FILE',
  OTHER: 'OTHER',
} as const;
export type ReportReason = (typeof ReportReason)[keyof typeof ReportReason];

// ---------- Announcements / notifications ----------
export const MediaPurpose = { CHAT: 'CHAT', ANNOUNCEMENT: 'ANNOUNCEMENT' } as const;
export type MediaPurpose = (typeof MediaPurpose)[keyof typeof MediaPurpose];

export const Priority = { NORMAL: 'NORMAL', IMPORTANT: 'IMPORTANT' } as const;
export type Priority = (typeof Priority)[keyof typeof Priority];

export const NotificationCategory = {
  ATTENDANCE: 'ATTENDANCE',
  ANNOUNCEMENT: 'ANNOUNCEMENT',
  MEETING: 'MEETING',
  CHAT: 'CHAT',
  APPEAL: 'APPEAL',
  SECURITY: 'SECURITY',
  SYSTEM: 'SYSTEM',
} as const;
export type NotificationCategory = (typeof NotificationCategory)[keyof typeof NotificationCategory];

// ---------- Meetings / canvas ----------
export const MeetingAccess = { SECTION: 'SECTION', COURSE: 'COURSE', ORG: 'ORG', INVITE: 'INVITE' } as const;
export type MeetingAccess = (typeof MeetingAccess)[keyof typeof MeetingAccess];

export const MeetingStatus = { SCHEDULED: 'SCHEDULED', LIVE: 'LIVE', ENDED: 'ENDED' } as const;
export type MeetingStatus = (typeof MeetingStatus)[keyof typeof MeetingStatus];

export const CanvasMode = {
  HOST_ONLY: 'HOST_ONLY',
  DRAW_ALL_EDIT_OWN: 'DRAW_ALL_EDIT_OWN',
  ALL_FULL: 'ALL_FULL',
} as const;
export type CanvasMode = (typeof CanvasMode)[keyof typeof CanvasMode];

export const CanvasAction = {
  CREATE: 'CREATE',
  UPDATE: 'UPDATE',
  DELETE: 'DELETE',
  RESTORE: 'RESTORE',
  CLEAR: 'CLEAR',
  UNDO_CLEAR: 'UNDO_CLEAR',
  MODE_CHANGE: 'MODE_CHANGE',
  BLOCK_USER: 'BLOCK_USER',
  UNBLOCK_USER: 'UNBLOCK_USER',
  REJECTED: 'REJECTED',
} as const;
export type CanvasAction = (typeof CanvasAction)[keyof typeof CanvasAction];

export const CanvasRejectReason = {
  BLOCKED: 'BLOCKED',
  NO_DRAW_PERMISSION: 'NO_DRAW_PERMISSION',
  BAD_AUTHOR: 'BAD_AUTHOR',
  STALE: 'STALE',
  NO_PERMISSION: 'NO_PERMISSION',
  RATE_LIMITED: 'RATE_LIMITED',
} as const;
export type CanvasRejectReason = (typeof CanvasRejectReason)[keyof typeof CanvasRejectReason];
