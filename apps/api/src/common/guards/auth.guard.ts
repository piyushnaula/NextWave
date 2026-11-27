import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '@nextwave/shared';
import { TokenService } from '../../modules/auth/token.service';
import { AuthedRequest, IS_PUBLIC, ROLES } from '../decorators/auth.decorators';
import { AppError } from '../errors/app-error';

/**
 * Global guard: every route requires a valid access token unless marked @Public().
 * Then checks @Roles(). Scope (which section/course) is checked in services.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (ctx.getType() !== 'http') return true;
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()]);
    if (isPublic) return true;

    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw AppError.unauthorized();
    req.user = await this.tokens.verifyAccess(header.slice(7));

    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES, [ctx.getHandler(), ctx.getClass()]);
    if (roles && !roles.includes(req.user.role)) throw AppError.forbidden();
    return true;
  }
}
