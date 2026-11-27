import { Controller, Get, Query } from '@nestjs/common';
import { periodSchema } from '@nextwave/shared';
import { z } from 'zod';
import { AuthUser, CurrentUser, Roles } from '../../common/decorators/auth.decorators';
import { ZodPipe } from '../../common/pipes/zod.pipe';
import { DashboardsService } from './dashboards.service';

const periodQuery = z.object({ period: periodSchema.default('week') });

@Controller()
export class DashboardsController {
  constructor(private readonly dashboards: DashboardsService) {}

  @Roles('STUDENT')
  @Get('me/dashboard')
  student(
    @CurrentUser() u: AuthUser,
    @Query(new ZodPipe(periodQuery)) q: z.infer<typeof periodQuery>,
  ) {
    return this.dashboards.student(u, q.period);
  }

  @Roles('FACULTY', 'HEAD')
  @Get('faculty/dashboard')
  faculty(@CurrentUser() u: AuthUser) {
    return this.dashboards.faculty(u);
  }
}
