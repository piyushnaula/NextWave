import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { JobRegistry } from '../../queue/job-registry';
import { Q } from '../../queue/queues';
import { MeetingsService } from './meetings.service';

/**
 * Worker-only consumer of the maintenance queue. Today: "starts in 10 minutes" meeting
 * reminders. Retention purge jobs (M10) are added here by job name.
 */
@Processor(Q.maintenance, { concurrency: 2 })
export class MaintenanceProcessor extends WorkerHost {
  constructor(
    private readonly meetings: MeetingsService,
    private readonly jobs: JobRegistry,
  ) {
    super();
  }

  async process(job: Job<{ meetingId?: string }>): Promise<unknown> {
    if (job.name === 'meeting-reminder' && job.data.meetingId) return { sent: await this.meetings.sendReminders(job.data.meetingId) };
    // Post-class pack (recap) and other registered jobs.
    return (await this.jobs.run(Q.maintenance, job.name, job.data)) ?? null;
  }
}
