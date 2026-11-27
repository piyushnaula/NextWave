import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Role } from '@nextwave/shared';
import type { Request } from 'express';

/** Identity attached to every authenticated request — always from the verified token, never the body. */
export interface AuthUser {
  id: string;
  role: Role;
  orgId: string;
  sessionId: string;
}

export interface AuthedRequest extends Request {
  user: AuthUser;
}

export const IS_PUBLIC = 'isPublic';
/** Skips the global JWT guard (sign-in, sign-up, health, signed webhooks). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const ROLES = 'roles';
/** Coarse role gate; fine-grained scope checks (which section, which course) happen in services. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest<AuthedRequest>().user;
});
