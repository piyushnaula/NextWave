import { z } from 'zod';

// ── Admin › System (AdminSystem.html) ──

export const QUEUE_NAMES = [
  'attendance',
  'notify',
  'canvas',
  'media',
  'maintenance',
  'roster',
] as const;
export type QueueNameDto = (typeof QUEUE_NAMES)[number];

export const jobRefSchema = z.object({
  queue: z.enum(QUEUE_NAMES),
  name: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/, 'Unknown job.'),
});
export type JobRef = z.infer<typeof jobRefSchema>;

export type ServiceStatus = 'ok' | 'slow' | 'down' | 'off';

export interface ServiceTile {
  key: string;
  name: string;
  status: ServiceStatus;
  /** Mono detail line, e.g. "pool 18/50 · 4 ms". */
  detail: string;
}

export interface LatencyKpi {
  /** p95 over the last 15 minutes (slowest API copy); null when nothing happened. */
  p95Ms: number | null;
  targetMs: number;
  samples: number;
}

export interface SystemJobRow {
  queue: QueueNameDto;
  name: string;
  label: string;
  waiting: number;
  done1h: number;
  failed: number;
  /** Retry for jobs that are safe to repeat; See for everything else that failed. */
  action: 'retry' | 'see' | null;
}

export interface FailedJob {
  id: string;
  name: string;
  attempts: number;
  failedAt: string | null;
  reason: string;
}

export type BackupRunStatus = 'running' | 'ok' | 'failed' | 'pruned';
export interface BackupRunDto {
  id: string;
  kind: 'BACKUP' | 'RESTORE_TEST';
  status: BackupRunStatus;
  sizeBytes: number | null;
  startedAt: string;
  finishedAt: string | null;
  note: string | null;
}

export interface SystemOverview {
  at: string;
  kpis: {
    online: number;
    chat: LatencyKpi;
    canvas: LatencyKpi;
    /** Class hours (Mon–Sat 08:00–18:00 IST) this month; null before the first sample. */
    uptime: { pct: number | null; minutes: number; goalPct: number };
  };
  services: ServiceTile[];
  /** LiveKit slow or down: show "Video is slow. Chat and canvas keep working…". */
  videoDegraded: boolean;
  jobs: SystemJobRow[];
  backups: {
    lastBackup: BackupRunDto | null;
    lastRestoreTest: BackupRunDto | null;
    /** Restore tests older than this many days are shown amber. */
    restoreStaleDays: number;
    running: { backup: boolean; restoreTest: boolean };
    recent: BackupRunDto[];
  };
  grafanaUrl: string | null;
}
