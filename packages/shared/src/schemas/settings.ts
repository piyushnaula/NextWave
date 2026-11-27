import { z } from 'zod';
import { CanvasMode } from '../enums';

/** Per-user notification switches (student Settings + FacultySettings "Alerts"). */
export const NOTIFY_KEYS = [
  /** Attendance alerts (key kept for stored preferences): students marked absent, teachers' classes waiting for review. */
  'attendanceOpen',
  'announcements',
  'meetingPresence',
  'chat',
  'lowAttendance',
  'appealNew',
  'reviewWaiting',
  'reportedMessage',
] as const;
export type NotifyKey = (typeof NOTIFY_KEYS)[number];
export type NotifyPrefs = Record<NotifyKey, boolean>;

export const DEFAULT_NOTIFY_PREFS: NotifyPrefs = {
  attendanceOpen: true,
  announcements: true,
  meetingPresence: true,
  chat: true,
  lowAttendance: true,
  appealNew: true,
  reviewWaiting: true,
  reportedMessage: true,
};

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM.');

export const facultyDefaultsSchema = z.object({
  timetablePrefill: z.boolean(),
  notePresets: z.array(z.string().trim().min(1).max(60)).max(12),
  canvasMode: z.nativeEnum(CanvasMode),
  presenceCheck: z.boolean(),
  postRecapToChat: z.boolean(),
  camerasOffAtJoin: z.boolean(),
});
export type FacultyDefaults = z.infer<typeof facultyDefaultsSchema>;

export const DEFAULT_FACULTY_DEFAULTS: FacultyDefaults = {
  timetablePrefill: true,
  notePresets: ['Saw student in class', 'Came late', 'Not in class', 'Medical / approved leave', 'On official duty'],
  canvasMode: CanvasMode.DRAW_ALL_EDIT_OWN,
  presenceCheck: true,
  postRecapToChat: true,
  camerasOffAtJoin: true,
};

export const settingsUpdateSchema = z.object({
  notifyPrefs: z.object(Object.fromEntries(NOTIFY_KEYS.map((k) => [k, z.boolean()])) as Record<NotifyKey, z.ZodBoolean>).partial().optional(),
  quietEnabled: z.boolean().optional(),
  quietStart: hhmm.optional(),
  quietEnd: hhmm.optional(),
  facultyDefaults: facultyDefaultsSchema.partial().optional(),
});
export type SettingsUpdate = z.infer<typeof settingsUpdateSchema>;

export interface SettingsResponse {
  notifyPrefs: NotifyPrefs;
  quietEnabled: boolean;
  quietStart: string;
  quietEnd: string;
  facultyDefaults: FacultyDefaults;
}

/**
 * Browser push services we deliver to. The worker POSTs to the subscription endpoint, so an
 * arbitrary URL would let anyone make our server call internal addresses (SSRF).
 */
const PUSH_HOST_SUFFIXES = ['fcm.googleapis.com', 'android.googleapis.com', 'push.services.mozilla.com', 'notify.windows.com', 'push.apple.com'];

export function isAllowedPushEndpoint(endpoint: string): boolean {
  // https only; the host part cannot contain ":" (port) or "@" (userinfo).
  const m = /^https:\/\/([a-z0-9.-]+)(?:\/|$)/i.exec(endpoint);
  if (!m) return false;
  const host = m[1]!.toLowerCase();
  return PUSH_HOST_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`));
}

export const pushSubscriptionSchema = z.object({
  endpoint: z.string().url().max(1000).refine(isAllowedPushEndpoint, 'Unsupported push service.'),
  keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) }),
});
