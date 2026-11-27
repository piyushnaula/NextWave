import { z } from 'zod';
import { CanvasMode, MeetingAccess } from '../enums';
import { uuid } from './common';

export const MEETING_LENGTHS = [55, 90, 120] as const;
export const MEETING_LIMITS = { titleMax: 120, inviteesMax: 200, startSkewMin: 5, maxAheadDays: 120 } as const;

const isoDate = z
  .string()
  .datetime({ offset: true, message: 'Use an ISO date-time.' })
  .transform((s) => new Date(s));

export const createMeetingSchema = z
  .object({
    title: z.string().trim().min(3, 'Give the meeting a title.').max(MEETING_LIMITS.titleMax),
    access: z.nativeEnum(MeetingAccess),
    /** Section (SECTION) or course (COURSE); omitted for ORG and INVITE. */
    unitId: uuid.optional(),
    /** Needed for SECTION meetings when the host teaches more than one subject there. */
    subjectId: uuid.optional(),
    /** Extra people: required for INVITE, optional guests for the other access types. */
    inviteeIds: z.array(uuid).max(MEETING_LIMITS.inviteesMax).default([]),
    /** Omit (or "now") to start straight away. */
    startsAt: isoDate.optional(),
    durationMin: z.union([z.literal(55), z.literal(90), z.literal(120)]).default(55),
    canvasMode: z.nativeEnum(CanvasMode).default(CanvasMode.DRAW_ALL_EDIT_OWN),
    camerasOffAtJoin: z.boolean().default(true),
    postPackToChat: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    if ((v.access === 'SECTION' || v.access === 'COURSE') && !v.unitId) ctx.addIssue({ code: 'custom', path: ['unitId'], message: v.access === 'SECTION' ? 'Pick a section.' : 'Pick a course.' });
    if (v.access === 'INVITE' && v.inviteeIds.length === 0) ctx.addIssue({ code: 'custom', path: ['inviteeIds'], message: 'Invite at least one person.' });
    if (v.startsAt) {
      const now = Date.now();
      if (v.startsAt.getTime() < now - MEETING_LIMITS.startSkewMin * 60_000) ctx.addIssue({ code: 'custom', path: ['startsAt'], message: 'The start time is in the past.' });
      if (v.startsAt.getTime() > now + MEETING_LIMITS.maxAheadDays * 86_400_000) ctx.addIssue({ code: 'custom', path: ['startsAt'], message: 'Schedule within the next few months.' });
    }
  });
export type CreateMeetingInput = z.infer<typeof createMeetingSchema>;

export const meetingHandSchema = z.object({ meetingId: uuid, up: z.boolean() });
export const meetingIdSchema = z.object({ meetingId: uuid });

// ── responses ──

export type MeetingRole = 'host' | 'guest' | 'participant';

export interface MeetingSummary {
  id: string;
  title: string;
  status: 'SCHEDULED' | 'LIVE' | 'ENDED';
  access: MeetingAccess;
  /** "2023 · Section B" / "B.Tech CSE · course" / "Whole GEHU" / "invite only · 5 people". */
  accessLabel: string;
  host: { id: string; name: string };
  myRole: MeetingRole;
  canvasMode: CanvasMode;
  startsAt: string;
  durationMin: number;
  startedAt: string | null;
  endedAt: string | null;
  camerasOffAtJoin: boolean;
  liveCount: number;
  rosterCount: number | null;
  reminderOn: boolean;
  /** Ended meetings: my minutes in the call, capped to the meeting length. */
  myMinutes: number | null;
  meetingMinutes: number | null;
  /** Host only: the meeting's attendance session, once attendance was taken. */
  attendanceSessionId: string | null;
}

export interface MeetingLists {
  live: MeetingSummary[];
  upcoming: MeetingSummary[];
  ended: MeetingSummary[];
}

export interface JoinTokenResponse {
  token: string;
  /** LiveKit websocket URL for the browser. */
  url: string;
  identity: string;
  role: MeetingRole;
  meeting: MeetingSummary & { chatId: string | null };
  /** Student mic is locked after "Mute all" until the host allows it. */
  micAllowed: boolean;
}

export interface MeetingPerson {
  userId: string;
  name: string;
  inRoster: boolean;
  /** Section label for guests ("2023 · B"). */
  meta: string | null;
  firstJoinAt: string | null;
  reconnected: boolean;
  online: boolean;
  handUp: boolean;
  micAllowed: boolean;
  isHost: boolean;
}

export interface MeetingTeachOption {
  sectionId: string;
  label: string;
  subjects: { id: string; name: string }[];
}

export interface MeetingFormOptions {
  sections: MeetingTeachOption[];
  courses: { id: string; label: string }[];
  canOrg: boolean;
  defaults: { canvasMode: CanvasMode; camerasOffAtJoin: boolean; postPackToChat: boolean };
}
