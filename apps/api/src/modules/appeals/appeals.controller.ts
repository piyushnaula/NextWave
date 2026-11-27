import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import {
  appealsQuerySchema,
  createAppealSchema,
  CreateAppealInput,
  decideAppealSchema,
  DecideAppealInput,
} from '@nextwave/shared';
import { z } from 'zod';
import { AuthUser, CurrentUser, Roles } from '../../common/decorators/auth.decorators';
import { ZodPipe } from '../../common/pipes/zod.pipe';
import { AppealsService } from './appeals.service';

@Controller('attendance/appeals')
export class AppealsController {
  constructor(private readonly appeals: AppealsService) {}

  /** Student: "I was present" about one of my REVIEW / ABSENT records. */
  @Roles('STUDENT')
  @Post()
  create(
    @CurrentUser() u: AuthUser,
    @Body(new ZodPipe(createAppealSchema)) body: CreateAppealInput,
  ) {
    return this.appeals.create(u, body);
  }

  @Roles('FACULTY', 'HEAD')
  @Get()
  list(
    @CurrentUser() u: AuthUser,
    @Query(new ZodPipe(appealsQuerySchema)) q: z.infer<typeof appealsQuerySchema>,
  ) {
    return this.appeals.list(u, q.view);
  }

  @Roles('FACULTY', 'HEAD')
  @Post(':id/decide')
  @HttpCode(200)
  decide(
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(decideAppealSchema)) body: DecideAppealInput,
  ) {
    return this.appeals.decide(u, id, body);
  }
}
