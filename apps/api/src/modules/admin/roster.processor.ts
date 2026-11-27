import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Q } from '../../queue/queues';
import { RosterService } from './roster.service';

/** Worker-only: applies a validated roster import in the background. */
@Processor(Q.roster, { concurrency: 1 })
export class RosterProcessor extends WorkerHost {
  constructor(private readonly roster: RosterService) {
    super();
  }
  async process(job: Job<{ importId: string; actorId: string; orgId: string }>) {
    return this.roster.apply(job.data.importId, job.data.actorId, job.data.orgId);
  }
}
