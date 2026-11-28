import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Role } from '@nextwave/shared';
import type { Request } from 'express';

/** Identity attached to every authenticated request — always from the verified token, never the body. */
export interface AuthUser {
  id: string;
  role: Role;
  orgId: string;
  sessionId: string;
  /** Signed in with a temporary password: only routes marked @AllowPasswordChange() are open. */
  mustChangePassword: boolean;
}

export interface AuthedRequest extends Request {
  user: AuthUser;
}

export const IS_PUBLIC = 'isPublic';
/** Skips the global JWT guard (sign-in, sign-up, health, signed webhooks). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const ALLOW_PASSWORD_CHANGE = 'allowPasswordChange';
/**
 * Routes a temporary-password session may call (see who it is, set the password, sign out).
 * Everything else is refused by the global guard until a permanent password is set.
 */
export const AllowPasswordChange = () => SetMetadata(ALLOW_PASSWORD_CHANGE, true);

export const ROLES = 'roles';
/** Coarse role gate; fine-grained scope checks (which section, which course) happen in services. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest<AuthedRequest>().user;
});
