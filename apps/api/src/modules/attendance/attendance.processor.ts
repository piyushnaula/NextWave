import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { JobRegistry } from '../../queue/job-registry';
import { Q } from '../../queue/queues';

/**
 * Worker-only consumer of the attendance queue. Roll call needs no jobs; meeting attendance
 * registers its presence-check deadline here (`presence-decide`).
 */
@Processor(Q.attendance, { concurrency: 10 })
export class AttendanceProcessor extends WorkerHost {
  constructor(private readonly jobs: JobRegistry) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    return (await this.jobs.run(Q.attendance, job.name, job.data)) ?? null;
  }
}
