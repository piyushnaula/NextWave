import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthUser } from '../decorators/auth.decorators';
import { RateLimitService } from '../rate-limit.service';

/** CSV downloads per person per 10 minutes. Exports run whole-semester queries (up to 50k rows). */
export const EXPORTS_PER_WINDOW = 20;
const WINDOW_S = 600;

/**
 * Per-user limit shared by every CSV export (`@UseGuards(ExportLimitGuard)`), so one script
 * cannot hammer the database with report exports. Runs after the global AuthGuard.
 */
@Injectable()
export class ExportLimitGuard implements CanActivate {
  constructor(private readonly rate: RateLimitService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const user = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>().user;
    if (user)
      await this.rate.enforce(
        `csv:${user.id}`,
        EXPORTS_PER_WINDOW,
        WINDOW_S,
        'You have downloaded many exports in the last few minutes. Try again shortly.',
      );
    return true;
  }
}
