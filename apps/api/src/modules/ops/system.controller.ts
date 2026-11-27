import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { JobRef, jobRefSchema, QUEUE_NAMES } from '@nextwave/shared';
import { z } from 'zod';
import { AuthUser, CurrentUser, Roles } from '../../common/decorators/auth.decorators';
import { ZodPipe } from '../../common/pipes/zod.pipe';
import { RetentionService } from './retention.service';
import { SystemService } from './system.service';

const queueParam = z.enum(QUEUE_NAMES);
const nameOnly = jobRefSchema.pick({ name: true });

/** Admin › System (AdminSystem.html). Admin only, like the rest of /admin. */
@Roles('ADMIN')
@Controller('admin/system')
export class SystemController {
  constructor(
    private readonly system: SystemService,
    private readonly retention: RetentionService,
  ) {}

  @Get()
  overview() {
    return this.system.overview();
  }

  @Get('jobs/:queue/failed')
  failed(
    @Param('queue', new ZodPipe(queueParam)) queue: JobRef['queue'],
    @Query(new ZodPipe(nameOnly)) q: { name: string },
  ) {
    return this.system.failedJobs({ queue, name: q.name });
  }

  @Post('jobs/:queue/retry-failed')
  @HttpCode(200)
  retry(
    @CurrentUser() u: AuthUser,
    @Param('queue', new ZodPipe(queueParam)) queue: JobRef['queue'],
    @Body(new ZodPipe(nameOnly)) b: { name: string },
  ) {
    return this.system.retryFailed(u, { queue, name: b.name });
  }

  @Post('backups/run')
  @HttpCode(202)
  backup(@CurrentUser() u: AuthUser) {
    return this.system.enqueue(u, 'backup');
  }

  @Post('backups/restore-test')
  @HttpCode(202)
  restoreTest(@CurrentUser() u: AuthUser) {
    return this.system.enqueue(u, 'restore-test');
  }
}
