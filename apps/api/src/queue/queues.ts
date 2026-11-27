/**
 * BullMQ queue names. Jobs must be idempotent (at-least-once delivery):
 * every processor re-checks state before acting.
 */
export const Q = {
  attendance: 'attendance', // meeting presence-check deadline
  notify: 'notify', // web push + email fan-out
  canvas: 'canvas', // flush live board to Postgres, snapshots
  media: 'media', // upload type/size checks
  maintenance: 'maintenance', // retention purge, mute expiry
  roster: 'roster', // roster import commit
} as const;
export type QueueName = (typeof Q)[keyof typeof Q];
export const ALL_QUEUES = Object.values(Q);
