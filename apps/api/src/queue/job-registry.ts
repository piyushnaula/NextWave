import { Injectable } from '@nestjs/common';
import type { QueueName } from './queues';

type Handler = (data: unknown) => Promise<unknown>;

/**
 * BullMQ allows one processor per queue. Feature modules that add a job to an existing queue
 * (meeting attendance → `attendance`, recap → `maintenance`) register a handler here instead of
 * making the queue's processor import them (which would create module cycles).
 */
@Injectable()
export class JobRegistry {
  private readonly handlers = new Map<string, Handler>();

  register(queue: QueueName, name: string, fn: Handler) {
    this.handlers.set(`${queue}:${name}`, fn);
  }

  /** Runs a registered handler; `undefined` when nobody registered this job name. */
  async run(queue: QueueName, name: string, data: unknown): Promise<unknown> {
    const fn = this.handlers.get(`${queue}:${name}`);
    return fn ? fn(data) : undefined;
  }
}
