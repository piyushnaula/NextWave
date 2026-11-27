import { z } from 'zod';
import type { NotificationCategory } from '../enums';

/** Inbox filter tabs → stored categories (appeal decisions live under "Attendance"). */
export const NOTIFICATION_FILTERS = {
  attendance: ['ATTENDANCE', 'APPEAL'],
  announcements: ['ANNOUNCEMENT'],
  meetings: ['MEETING'],
  chat: ['CHAT'],
} as const satisfies Record<string, readonly NotificationCategory[]>;
export type NotificationFilter = keyof typeof NOTIFICATION_FILTERS;

const filter = z.enum(Object.keys(NOTIFICATION_FILTERS) as [NotificationFilter, ...NotificationFilter[]]);

export const notificationsQuery = z.object({
  category: filter.optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(30),
});
export type NotificationsQuery = z.infer<typeof notificationsQuery>;

export const readAllSchema = z.object({ category: filter.optional() });

/** Visual hints stored with a notification (`data` jsonb) so the inbox can render the designed rows. */
export interface NotificationBadge {
  label: string;
  tone: 'ok' | 'ink' | 'warn' | 'bad' | 'mute';
}

export interface NotificationItem {
  id: string;
  category: NotificationCategory;
  /** Finer type for the icon: attendance_open, attendance_review, appeal_decision, low_attendance, announcement, meeting, chat, device_linked, … */
  kind: string;
  title: string;
  body: string;
  link: string | null;
  badge: NotificationBadge | null;
  /** Urgent, actionable rows get the light-lime background. */
  highlight: boolean;
  readAt: string | null;
  createdAt: string;
}
