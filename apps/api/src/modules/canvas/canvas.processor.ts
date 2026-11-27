import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { OnModuleInit } from '@nestjs/common';
import { Job, Queue } from 'bullmq';
import { Q } from '../../queue/queues';
import { CanvasService } from './canvas.service';

const FLUSH_EVERY_MS = 2000;

/** Worker-only: flushes live boards from Redis to Postgres every ~2 s (ADR-0002). */
@Processor(Q.canvas, { concurrency: 1 })
export class CanvasProcessor extends WorkerHost implements OnModuleInit {
  constructor(
    private readonly canvas: CanvasService,
    @InjectQueue(Q.canvas) private readonly queue: Queue,
  ) {
    super();
  }

  async onModuleInit() {
    // One scheduler with a fixed id: restarts and extra workers never stack copies.
    await this.queue.upsertJobScheduler(
      'canvas-flush',
      { every: FLUSH_EVERY_MS },
      { name: 'flush', opts: { removeOnComplete: true, removeOnFail: 20 } },
    );
  }

  async process(job: Job) {
    if (job.name === 'flush') return { written: await this.canvas.flushAll() };
    return null;
  }
}
