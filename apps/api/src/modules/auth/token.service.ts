import { Inject, Injectable } from '@nestjs/common';
import type { Role } from '@nextwave/shared';
import Redis from 'ioredis';
import jwt from 'jsonwebtoken';
import { createHash, randomBytes } from 'node:crypto';
import type { AuthUser } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import { AppConfig } from '../../config/config.module';
import { REDIS } from '../../redis/redis.module';

interface AccessClaims {
  sub: string;
  role: Role;
  org: string;
  sid: string;
  /** per-user token version; bumping it kills every older access token */
  tv: number;
  /** present (true) while the user still has an admin-issued temporary password */
  pc?: true;
}

/**
 * Access tokens: short-lived HS256 JWTs. Revocation (logout-all, block, role change)
 * is enforced within seconds via Redis markers checked on every request, so a stolen
 * access token does not live for its full 15 minutes after the user is cut off.
 */
@Injectable()
export class TokenService {
  constructor(
    private readonly config: AppConfig,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async signAccess(user: { id: string; role: Role; orgId: string; mustChangePassword?: boolean }, sessionId: string): Promise<string> {
    const tv = Number((await this.redis.get(`tv:${user.id}`)) ?? 0);
    const claims: AccessClaims = { sub: user.id, role: user.role, org: user.orgId, sid: sessionId, tv, ...(user.mustChangePassword ? { pc: true as const } : {}) };
    return jwt.sign(claims, this.config.env.JWT_ACCESS_SECRET, {
      algorithm: 'HS256',
      expiresIn: this.config.env.JWT_ACCESS_TTL_SECONDS,
      issuer: 'nextwave',
      audience: 'nextwave-web',
    });
  }

  async verifyAccess(token: string): Promise<AuthUser> {
    let claims: AccessClaims;
    try {
      claims = jwt.verify(token, this.config.env.JWT_ACCESS_SECRET, {
        algorithms: ['HS256'],
        issuer: 'nextwave',
        audience: 'nextwave-web',
      }) as AccessClaims;
    } catch {
      throw AppError.unauthorized();
    }
    const [sessionRevoked, tv] = await this.redis.mget(`revoked:sid:${claims.sid}`, `tv:${claims.sub}`);
    if (sessionRevoked) throw AppError.unauthorized();
    if (Number(tv ?? 0) !== claims.tv) throw AppError.unauthorized();
    return { id: claims.sub, role: claims.role, orgId: claims.org, sessionId: claims.sid, mustChangePassword: claims.pc === true };
  }

  /** Kill one session's access tokens immediately. */
  async revokeSession(sessionId: string) {
    await this.redis.set(`revoked:sid:${sessionId}`, '1', 'EX', this.config.env.JWT_ACCESS_TTL_SECONDS + 60);
  }

  /** Kill every access token issued to this user up to now (logout-all, block, role change). */
  async revokeUser(userId: string) {
    await this.redis.incr(`tv:${userId}`);
  }

  newRefreshToken(): { token: string; hash: string } {
    const token = randomBytes(48).toString('base64url');
    return { token, hash: TokenService.hashRefresh(token) };
  }

  static hashRefresh(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}
