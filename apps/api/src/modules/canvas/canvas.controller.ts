import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { canvasActivityQuery } from '@nextwave/shared';
import { z } from 'zod';
import { AuthUser, CurrentUser } from '../../common/decorators/auth.decorators';
import { ZodPipe } from '../../common/pipes/zod.pipe';
import { CanvasService } from './canvas.service';

const elementIdParam = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[\w-]+$/);

/** Host-only canvas reads (activity page, "Who made this?"). Everyone else gets 404. */
@Controller('meetings/:id/canvas')
export class CanvasController {
  constructor(private readonly canvas: CanvasService) {}

  @Get('activity')
  activity(
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodPipe(canvasActivityQuery)) q: z.infer<typeof canvasActivityQuery>,
  ) {
    return this.canvas.activity(u, id, q);
  }

  @Get('erased')
  erased(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.canvas.erased(u, id);
  }

  @Get('stats')
  stats(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.canvas.stats(u, id);
  }

  @Get('people')
  people(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.canvas.people(u, id);
  }

  @Get('elements/:elementId')
  element(
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('elementId', new ZodPipe(elementIdParam)) elementId: string,
  ) {
    return this.canvas.elementInfo(u, id, elementId);
  }
}
