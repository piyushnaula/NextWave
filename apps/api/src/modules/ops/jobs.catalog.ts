import type { SystemJobRow } from '@nextwave/shared';
import { Q, QueueName } from '../../queue/queues';

export interface CatalogJob {
  queue: QueueName;
  name: string;
  label: string;
  /** Safe to re-run from the System page (idempotent and not personal-data heavy). */
  retry: boolean;
}

/**
 * Every job the worker runs, with the plain label Admin › System shows. Jobs not listed here
 * still appear (by name) when they have work, so a new job is never invisible.
 */
export const JOB_CATALOG: CatalogJob[] = [
  {
    queue: Q.attendance,
    name: 'presence-decide',
    label: 'Meeting attendance decision',
    retry: true,
  },
  { queue: Q.notify, name: 'push', label: 'Push notification', retry: true },
  { queue: Q.canvas, name: 'flush', label: 'Canvas save (every 2 s)', retry: false },
  { queue: Q.roster, name: 'commit', label: 'Roster import', retry: false },
  { queue: Q.maintenance, name: 'meeting-reminder', label: 'Meeting reminder', retry: true },
  { queue: Q.maintenance, name: 'recap-post', label: 'Post-class pack', retry: true },
  { queue: Q.maintenance, name: 'retention-chat', label: 'Delete old chat', retry: true },
  {
    queue: Q.maintenance,
    name: 'retention-canvas',
    label: 'Delete old canvas boards',
    retry: true,
  },
  { queue: Q.maintenance, name: 'cleanup', label: 'Clean up uploads and sign-ins', retry: true },
  { queue: Q.maintenance, name: 'mute-expiry', label: 'End expired mutes', retry: true },
  { queue: Q.maintenance, name: 'backup', label: 'Database backup', retry: true },
  { queue: Q.maintenance, name: 'restore-test', label: 'Restore test', retry: false },
];

/** Repeatable schedules (campus time). One fixed scheduler id each, so restarts never stack copies. */
export const SCHEDULES: { name: string; pattern: string; attempts: number }[] = [
  { name: 'retention-chat', pattern: '40 2 * * *', attempts: 3 },
  { name: 'retention-canvas', pattern: '50 2 * * *', attempts: 3 },
  { name: 'backup', pattern: '0 3 * * *', attempts: 2 },
  // Monthly, so the "last restore test" never goes stale (amber after 30 days) unattended.
  { name: 'restore-test', pattern: '0 4 1 * *', attempts: 1 },
  { name: 'cleanup', pattern: '15 * * * *', attempts: 3 },
  { name: 'mute-expiry', pattern: '*/15 * * * *', attempts: 3 },
];
export const SCHEDULE_TZ = 'Asia/Kolkata';

export function jobAction(job: CatalogJob | undefined, failed: number): SystemJobRow['action'] {
  if (!failed) return null;
  return job?.retry ? 'retry' : 'see';
}
