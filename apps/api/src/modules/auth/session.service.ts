import { Injectable } from '@nestjs/common';
import type { Role } from '@nextwave/shared';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { AppError } from '../../common/errors/app-error';
import { AppConfig } from '../../config/config.module';
import { PrismaService } from '../../database/prisma.service';
import { RealtimeService } from '../../realtime/realtime.service';
import { TokenService } from './token.service';

export const REFRESH_COOKIE = 'nw_rt';
const COOKIE_PATH = '/api/v1/auth';
/** Without "keep me signed in": the cookie dies with the browser and the server caps the session at 12 h. */
const SHORT_SESSION_MS = 12 * 3600_000;
/** Two tabs refreshing at the same moment both present the same token; the loser gets this grace. */
const ROTATION_GRACE_MS = 30_000;

interface SessionUser {
  id: string;
  role: Role;
  orgId: string;
  status: string;
  /** carried into the access token so the guard can limit a temporary-password session */
  mustChangePassword?: boolean;
}

/**
 * Refresh tokens: opaque random strings, stored hashed, rotated on every use.
 * Presenting an already-rotated token (outside the grace window) means it was copied →
 * the whole family is revoked (refresh-token reuse detection).
 */
@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly config: AppConfig,
    private readonly realtime: RealtimeService,
  ) {}

  async create(
    user: SessionUser,
    opts: { remember: boolean; req: Request; res: Response; sessionTtlDays: number },
  ) {
    const { token, hash } = this.tokens.newRefreshToken();
    const ttlMs = opts.remember ? opts.sessionTtlDays * 86_400_000 : SHORT_SESSION_MS;
    const session = await this.prisma.authSession.create({
      data: {
        userId: user.id,
        familyId: randomUUID(),
        refreshHash: hash,
        remember: opts.remember,
        userAgent: (opts.req.headers['user-agent'] ?? '').slice(0, 300),
        ip: opts.req.ip ?? null,
        expiresAt: new Date(Date.now() + ttlMs),
      },
    });
    this.setCookie(opts.res, token, opts.remember ? ttlMs : undefined);
    const accessToken = await this.tokens.signAccess(user, session.id);
    return { session, accessToken };
  }

  async rotate(req: Request, res: Response): Promise<{ accessToken: string; userId: string; sessionId: string }> {
    const raw = req.cookies?.[REFRESH_COOKIE] as string | undefined;
    if (!raw) throw AppError.unauthorized();
    const hash = TokenService.hashRefresh(raw);
    const s = await this.prisma.authSession.findUnique({ where: { refreshHash: hash }, include: { user: true } });
    if (!s) {
      this.clearCookie(res);
      throw AppError.unauthorized();
    }
    if (s.revokedAt) {
      const withinGrace = s.replacedBy && Date.now() - s.revokedAt.getTime() < ROTATION_GRACE_MS;
      if (withinGrace) {
        const next = await this.prisma.authSession.findUnique({ where: { id: s.replacedBy! } });
        if (next && !next.revokedAt && next.expiresAt > new Date() && s.user.status !== 'BLOCKED') {
          return { accessToken: await this.tokens.signAccess(s.user, next.id), userId: s.userId, sessionId: next.id };
        }
      }
      if (s.replacedBy) await this.revokeFamily(s.familyId); // reuse of a rotated token → assume theft
      this.clearCookie(res);
      throw AppError.unauthorized();
    }
    if (s.expiresAt <= new Date() || s.user.status === 'BLOCKED') {
      await this.prisma.authSession.update({ where: { id: s.id }, data: { revokedAt: new Date() } });
      this.clearCookie(res);
      throw AppError.unauthorized();
    }

    const { token, hash: newHash } = this.tokens.newRefreshToken();
    const next = await this.prisma.$transaction(async (tx) => {
      // Conditional revoke: exactly one concurrent refresh wins the rotation.
      const won = await tx.authSession.updateMany({ where: { id: s.id, revokedAt: null }, data: { revokedAt: new Date() } });
      if (won.count !== 1) return null;
      const created = await tx.authSession.create({
        data: {
          userId: s.userId,
          familyId: s.familyId,
          refreshHash: newHash,
          remember: s.remember,
          userAgent: (req.headers['user-agent'] ?? s.userAgent ?? '').slice(0, 300),
          ip: req.ip ?? s.ip,
          expiresAt: s.expiresAt, // rotation never extends the absolute lifetime
        },
      });
      await tx.authSession.update({ where: { id: s.id }, data: { replacedBy: created.id } });
      return created;
    });
    if (!next) return this.rotate(req, res); // lost the race → take the grace path
    this.setCookie(res, token, s.remember ? s.expiresAt.getTime() - Date.now() : undefined);
    return { accessToken: await this.tokens.signAccess(s.user, next.id), userId: s.userId, sessionId: next.id };
  }

  async revoke(sessionId: string) {
    await this.prisma.authSession.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date() } });
    await this.tokens.revokeSession(sessionId);
  }

  /** Revoke by refresh cookie (logout even when the access token already expired). */
  async revokeByCookie(req: Request) {
    const raw = req.cookies?.[REFRESH_COOKIE] as string | undefined;
    if (!raw) return null;
    const s = await this.prisma.authSession.findUnique({ where: { refreshHash: TokenService.hashRefresh(raw) } });
    if (s) await this.revoke(s.id);
    return s?.userId ?? null;
  }

  async revokeFamily(familyId: string) {
    const sessions = await this.prisma.authSession.findMany({ where: { familyId }, select: { id: true } });
    await this.prisma.authSession.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: new Date() } });
    await Promise.all(sessions.map((x) => this.tokens.revokeSession(x.id)));
  }

  /** Sign out everywhere (also used for password reset, block, role change). */
  async revokeAllForUser(userId: string, opts: { exceptSessionId?: string } = {}) {
    // A login is a FAMILY of sessions (one per refresh). The caller's access token may name an
    // older member than the one their cookie holds now (another tab refreshed in between), so
    // "keep mine" means keep the family, not the single id; keeping the id signed the caller out.
    const keepFamily = opts.exceptSessionId
      ? ((await this.prisma.authSession.findUnique({ where: { id: opts.exceptSessionId }, select: { familyId: true } }))?.familyId ?? null)
      : null;
    const sessions = await this.prisma.authSession.findMany({ where: { userId, revokedAt: null }, select: { id: true, familyId: true } });
    const ids = sessions.filter((s) => !keepFamily || s.familyId !== keepFamily).map((s) => s.id);
    await this.prisma.authSession.updateMany({ where: { id: { in: ids } }, data: { revokedAt: new Date() } });
    if (opts.exceptSessionId) {
      // Bump the token version: that also kills access tokens issued under session ids that were
      // already rotated away (they were never marked). The caller's own token dies with them and
      // is renewed by their still-valid refresh cookie on the next request.
      await this.tokens.revokeUser(userId);
    } else {
      await this.tokens.revokeUser(userId);
      await this.realtime.disconnectUser(userId);
    }
    return ids.length;
  }

  setCookie(res: Response, token: string, maxAgeMs?: number) {
    res.cookie(REFRESH_COOKIE, token, {
      httpOnly: true,
      secure: this.config.env.COOKIE_SECURE,
      sameSite: 'lax',
      path: COOKIE_PATH,
      ...(maxAgeMs ? { maxAge: maxAgeMs } : {}),
    });
  }

  clearCookie(res: Response) {
    res.clearCookie(REFRESH_COOKIE, { httpOnly: true, secure: this.config.env.COOKIE_SECURE, sameSite: 'lax', path: COOKIE_PATH });
  }
}
