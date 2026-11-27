import { z } from 'zod';
import { Priority } from '../enums';
import { uuid } from './common';

export const ANNOUNCEMENT_LIMITS = {
  titleMax: 140,
  bodyMax: 5000,
  targetsMax: 50,
  attachmentsMax: 10,
  senderLabelMax: 60,
  /** Minimum gap between two reminders for the same notice. */
  remindCooldownH: 6,
} as const;

const isoDate = z
  .string()
  .datetime({ offset: true, message: 'Use an ISO date-time.' })
  .transform((s) => new Date(s));

const title = z.string().trim().min(3, 'Title is too short.').max(ANNOUNCEMENT_LIMITS.titleMax);
const body = z.string().trim().min(1, 'Write a message.').max(ANNOUNCEMENT_LIMITS.bodyMax);

export const createAnnouncementSchema = z
  .object({
    title,
    body,
    priority: z.nativeEnum(Priority).default(Priority.NORMAL),
    requiresAck: z.boolean().default(false),
    targetUnitIds: z.array(uuid).min(1, 'Pick at least one group.').max(ANNOUNCEMENT_LIMITS.targetsMax),
    attachmentIds: z.array(uuid).max(ANNOUNCEMENT_LIMITS.attachmentsMax).default([]),
    dueAt: isoDate.optional(),
    expiresAt: isoDate.optional(),
    /** Office name shown as the sender ("HOD Office"). Heads and admins only; others post as themselves. */
    senderLabel: z.string().trim().min(2).max(ANNOUNCEMENT_LIMITS.senderLabelMax).optional(),
  })
  .superRefine((v, ctx) => {
    const now = Date.now();
    if (v.expiresAt && v.expiresAt.getTime() <= now) ctx.addIssue({ code: 'custom', path: ['expiresAt'], message: '“Show until” must be in the future.' });
    if (v.dueAt && v.dueAt.getTime() <= now) ctx.addIssue({ code: 'custom', path: ['dueAt'], message: 'The due date must be in the future.' });
    if (v.dueAt && v.expiresAt && v.dueAt > v.expiresAt) ctx.addIssue({ code: 'custom', path: ['dueAt'], message: 'The due date must be before “show until”.' });
  });
export type CreateAnnouncementInput = z.infer<typeof createAnnouncementSchema>;

/**
 * Edits keep the audience and the acknowledgement requirement fixed: changing either would
 * silently invalidate the recipient snapshot and the "who has acknowledged" numbers.
 */
export const updateAnnouncementSchema = z
  .object({
    title: title.optional(),
    body: body.optional(),
    priority: z.nativeEnum(Priority).optional(),
    dueAt: isoDate.nullable().optional(),
    expiresAt: isoDate.nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Nothing to change.' })
  .superRefine((v, ctx) => {
    if (v.expiresAt && v.expiresAt.getTime() <= Date.now()) ctx.addIssue({ code: 'custom', path: ['expiresAt'], message: '“Show until” must be in the future.' });
  });
export type UpdateAnnouncementInput = z.infer<typeof updateAnnouncementSchema>;

export const ANNOUNCEMENT_FILTERS = ['all', 'important', 'ack', 'expired'] as const;
export type AnnouncementFilter = (typeof ANNOUNCEMENT_FILTERS)[number];

export const announcementFeedQuery = z.object({
  filter: z.enum(ANNOUNCEMENT_FILTERS).default('all'),
  q: z.string().trim().max(100).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type AnnouncementFeedQuery = z.infer<typeof announcementFeedQuery>;

export const markReadSchema = z.object({ ids: z.array(uuid).min(1).max(50) });

// ── responses ──

export interface AnnouncementAttachmentInfo {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  /** Short type badge: "pdf", "img", "doc", "zip", "video". */
  kind: string;
}

export interface AnnouncementItem {
  id: string;
  title: string;
  body: string;
  priority: Priority;
  requiresAck: boolean;
  dueAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  editedAt: string | null;
  sender: string;
  /** Labels of the targets this viewer receives it through ("B.Tech · 2023", "Section B", "GEHU"). */
  audience: string[];
  attachments: AnnouncementAttachmentInfo[];
  expired: boolean;
  me: { seenAt: string | null; ackAt: string | null };
  /** True for the author (and admins): the card links to its stats. */
  canManage: boolean;
}

export interface AnnouncementSummary {
  /** University → course → year → section chips for this viewer. */
  audiencePath: string[];
  needsAction: { id: string; title: string; kind: 'ack' | 'due'; dueAt: string | null }[];
  bySender: { sender: string; count: number }[];
}

export interface PosterTreeNode {
  id: string;
  name: string;
  type: 'UNIVERSITY' | 'COURSE' | 'YEAR' | 'SECTION';
  depth: number;
  parentId: string | null;
  canPost: boolean;
  /** Year rows for faculty: selecting it selects every permitted section below. */
  selectAll: boolean;
  /** Mono note next to the name: "61 · you teach", "course · head only", … */
  note: string;
  students: number;
  label: string;
}

export interface PosterScope {
  nodes: PosterTreeNode[];
  canSetSender: boolean;
  defaultSender: string;
}

export interface ReachEstimate {
  recipients: number;
  students: number;
}

export interface AnnouncementStats {
  announcement: AnnouncementItem & { targets: { id: string; label: string; short: string }[]; lastRemindedAt: string | null; remindAvailableAt: string | null };
  delivered: number;
  seen: number;
  acked: number;
  notAcked: number;
  notOpened: number;
  bySection: { label: string; total: number; seen: number; acked: number }[];
  /** Cumulative counts at evenly spaced points from post time to now (or expiry). */
  timeline: { at: string; seen: number; acked: number }[];
  /** Users still to act: not acknowledged (or not seen when ack is not required). Not-opened first. */
  pending: { userId: string; name: string; section: string | null; state: 'not_opened' | 'seen' }[];
  pendingTotal: number;
}

export interface MyAnnouncementRow {
  id: string;
  title: string;
  sentTo: string;
  delivered: number;
  seen: number;
  acked: number | null;
  status: 'live' | 'expired';
  createdAt: string;
}
