/** Socket.IO event names (docs/design/04-api-contract.md). One place so client and server never drift. */
export const Ev = {
  // chat
  chatSend: 'chat:send',
  chatAck: 'chat:ack',
  chatNew: 'chat:new',
  chatDelivered: 'chat:delivered',
  chatRead: 'chat:read',
  chatReceipt: 'chat:receipt',
  chatSync: 'chat:sync',
  chatMissed: 'chat:missed',
  chatTyping: 'chat:typing',
  /** A message was removed by a moderator (tombstone it). */
  chatRemoved: 'chat:removed',
  /** Conversation list changed for me (added, removed, renamed, muted) — refetch. */
  chatConversation: 'chat:conversation',
  presenceUpdate: 'presence:update',
  // feed
  announcementNew: 'announcement:new',
  notificationNew: 'notification:new',
  badgesUpdate: 'badges:update',
  // attendance
  attendanceSubscribe: 'attendance:subscribe',
  attendanceUpdate: 'attendance:update',
  // meetings
  meetingJoin: 'meeting:join',
  meetingLeave: 'meeting:leave',
  meetingPresenceCheck: 'meeting:presence_check',
  meetingPresenceOk: 'meeting:presence_ok',
  /** host: one more "I'm here" (live counters) */
  meetingPresenceAnswer: 'meeting:presence_answer',
  /** host + prompted students: the check was decided (or stopped early) */
  meetingPresenceDone: 'meeting:presence_done',
  meetingHand: 'meeting:hand',
  meetingEnded: 'meeting:ended',
  meetingState: 'meeting:state',
  // canvas
  canvasJoin: 'canvas:join',
  canvasLeave: 'canvas:leave',
  canvasState: 'canvas:state',
  canvasMissed: 'canvas:missed',
  canvasUpdate: 'canvas:update',
  canvasAck: 'canvas:ack',
  canvasRevert: 'canvas:revert',
  canvasRejected: 'canvas:rejected',
  canvasPointer: 'canvas:pointer',
  canvasClear: 'canvas:clear',
  canvasUndoClear: 'canvas:undo_clear',
  canvasRestore: 'canvas:restore',
  canvasMode: 'canvas:mode',
  canvasBlock: 'canvas:block',
  canvasUnblock: 'canvas:unblock',
  canvasBlocked: 'canvas:blocked',
  canvasResync: 'canvas:resync',
  /** server → meeting room: the host opened (open: true) or left (false) the shared canvas. */
  canvasHostOpen: 'canvas:host_open',
  // admin
  rosterProgress: 'roster:progress',
} as const;
export type EventName = (typeof Ev)[keyof typeof Ev];

/** Socket acknowledgement envelope for client → server events. */
export type SocketAck<T = unknown> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

export const Rooms = {
  user: (id: string) => `user:${id}`,
  conversation: (id: string) => `conv:${id}`,
  section: (id: string) => `section:${id}`,
  attendanceTeacher: (sessionId: string) => `att:${sessionId}`,
  meeting: (id: string) => `meeting:${id}`,
  board: (id: string) => `board:${id}`,
  admins: () => 'admins',
};
