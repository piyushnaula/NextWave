import { z } from 'zod';
import { uuid } from './common';

export const CHAT_LIMITS = {
  bodyMax: 4000,
  groupTitleMax: 60,
  groupMembersMax: 256,
  historyPage: 50,
  syncPerConversation: 200,
} as const;

export const CONVERSATION_TABS = ['all', 'direct', 'groups', 'sections'] as const;
export type ConversationTab = (typeof CONVERSATION_TABS)[number];

export const conversationsQuery = z.object({
  type: z.enum(CONVERSATION_TABS).default('all'),
  q: z.string().trim().max(60).optional(),
});

export const createConversationSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('DIRECT'), userId: uuid }),
  z.object({
    type: z.literal('GROUP'),
    title: z.string().trim().min(2, 'Give the group a name.').max(CHAT_LIMITS.groupTitleMax),
    memberIds: z.array(uuid).min(1, 'Pick at least one person.').max(CHAT_LIMITS.groupMembersMax - 1),
  }),
]);
export type CreateConversationInput = z.infer<typeof createConversationSchema>;

export const addMembersSchema = z.object({ userIds: z.array(uuid).min(1).max(50) });

/** Text, or an uploaded file (the server derives IMAGE/VIDEO/FILE from the verified upload). */
export const sendMessageSchema = z
  .object({
    clientMsgId: uuid,
    conversationId: uuid,
    body: z.string().max(CHAT_LIMITS.bodyMax).optional(),
    mediaId: uuid.optional(),
    replyToId: uuid.optional(),
  })
  .refine((v) => !!v.mediaId || !!v.body?.trim(), { message: 'Type a message.' });
export type SendMessageInput = z.infer<typeof sendMessageSchema>;

export const messagesQuery = z.object({
  beforeSeq: z.coerce.number().int().min(1).optional(),
  afterSeq: z.coerce.number().int().min(0).optional(),
  q: z.string().trim().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(CHAT_LIMITS.historyPage),
});

export const cursorUpdateSchema = z.object({ conversationId: uuid, seq: z.number().int().min(0) });
export const typingSchema = z.object({ conversationId: uuid, typing: z.boolean() });
export const syncSchema = z.object({
  cursors: z.array(z.object({ conversationId: uuid, lastSeq: z.number().int().min(0) })).max(500),
});

export const NOTIFY_MUTE_OPTIONS = ['1h', '8h', '1w', 'forever', 'off'] as const;
export const notifyMuteSchema = z.object({ duration: z.enum(NOTIFY_MUTE_OPTIONS) });

export const MOD_MUTE_DURATIONS = { '1h': 60, '1d': 24 * 60, '7d': 7 * 24 * 60 } as const;
export type ModMuteDuration = keyof typeof MOD_MUTE_DURATIONS;
export const MOD_MUTE_LABEL: Record<ModMuteDuration, string> = { '1h': '1 hour', '1d': '1 day', '7d': '7 days' };
const modDuration = z.enum(Object.keys(MOD_MUTE_DURATIONS) as [ModMuteDuration, ...ModMuteDuration[]]);

export const modMuteSchema = z.object({ userId: uuid, duration: modDuration, reason: z.string().trim().min(2).max(120) });
export const modUserSchema = z.object({ userId: uuid });

export const REPORT_REASONS = [
  { value: 'SPAM', label: 'Spam or selling', short: 'spam' },
  { value: 'ABUSE', label: 'Rude or hurtful words', short: 'rude words' },
  { value: 'CHEATING', label: 'Cheating / exam leak', short: 'cheating' },
  { value: 'HARMFUL_FILE', label: 'Harmful file or link', short: 'wrong file' },
  { value: 'OTHER', label: 'Something else', short: 'other' },
] as const;
export type ReportReasonValue = (typeof REPORT_REASONS)[number]['value'];

export const reportMessageSchema = z.object({
  reason: z.enum(REPORT_REASONS.map((r) => r.value) as [ReportReasonValue, ...ReportReasonValue[]]),
  details: z.string().trim().max(500).optional(),
  hideSender: z.boolean().default(false),
});

export const moderationActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('remove') }),
  z.object({ action: z.literal('mute'), duration: modDuration }),
  z.object({ action: z.literal('kick') }),
  z.object({ action: z.literal('dismiss') }),
]);
export type ModerationAction = z.infer<typeof moderationActionSchema>;

export const userSearchQuery = z.object({ q: z.string().trim().min(2).max(60) });

// ── responses ──

export interface ChatMedia {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  kind: string;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  seq: number;
  clientMsgId: string | null;
  type: 'TEXT' | 'IMAGE' | 'VIDEO' | 'FILE' | 'SYSTEM';
  sender: { id: string; name: string } | null;
  body: string | null;
  media: ChatMedia | null;
  replyTo: { id: string; senderName: string | null; body: string | null; removed: boolean } | null;
  createdAt: string;
  /** Removed by a moderator: body and media are withheld. */
  removed: boolean;
}

export interface ConversationSummary {
  id: string;
  type: 'DIRECT' | 'GROUP' | 'SECTION' | 'BROADCAST';
  title: string;
  initials: string;
  readOnly: boolean;
  canPost: boolean;
  unread: number;
  lastSeq: number;
  lastMessageAt: string | null;
  last: { senderName: string | null; mine: boolean; preview: string; seq: number } | null;
  /** Direct chats: the other person (for the online dot) and whether they read my last message. */
  peer: { id: string; online: boolean; readMyLast: boolean } | null;
  mutedUntil: string | null;
}

export interface ConversationMemberInfo {
  id: string;
  name: string;
  role: 'MEMBER' | 'MOD' | 'OWNER';
  lastReadSeq: number;
  lastDeliveredSeq: number;
  online: boolean;
  postMutedUntil: string | null;
}

export interface ConversationDetail extends ConversationSummary {
  about: string | null;
  myRole: 'MEMBER' | 'MOD' | 'OWNER';
  canModerate: boolean;
  postMutedUntil: string | null;
  memberCount: number;
  onlineCount: number;
  /** Member cursors (receipts) — omitted for very large channels. */
  members: ConversationMemberInfo[] | null;
  moderators: { id: string; name: string }[];
  media: { files: number; images: number; recent: ChatMedia[] };
}

export interface SendAck {
  clientMsgId: string;
  id: string;
  seq: number;
  createdAt: string;
  duplicate: boolean;
}

export interface MessageInfo {
  readBy: { id: string; name: string }[];
  deliveredTo: { id: string; name: string }[];
  pending: number;
}

export interface PersonResult {
  id: string;
  name: string;
  meta: string;
  role: 'STUDENT' | 'FACULTY' | 'HEAD' | 'ADMIN';
}

export interface ModerationReport {
  messageId: string;
  conversation: { id: string; title: string; type: string };
  count: number;
  reason: ReportReasonValue;
  latestAt: string;
  sender: { id: string; name: string; enrollmentId: string | null } | null;
  body: string | null;
  media: ChatMedia | null;
  removed: boolean;
  before: string | null;
  after: string | null;
  history: string[];
  canKick: boolean;
}

export interface MutedMember {
  conversation: { id: string; title: string };
  user: { id: string; name: string };
  by: string | null;
  reason: string | null;
  until: string;
}

export interface HandledItem {
  id: string;
  action: string;
  summary: string;
  at: string;
}

export interface ModerationStats {
  openReports: number;
  mutedNow: number;
  mutedGroups: number;
  removed30d: number;
  blockedUploads30d: number;
}
