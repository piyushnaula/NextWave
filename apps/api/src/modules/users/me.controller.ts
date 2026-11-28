import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { pushSubscriptionSchema, settingsUpdateSchema } from '@nextwave/shared';
import { z } from 'zod';
import { AuditService } from '../../audit/audit.service';
import { AllowPasswordChange, AuthUser, CurrentUser } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import { ZodPipe } from '../../common/pipes/zod.pipe';
import { PrismaService } from '../../database/prisma.service';
import { SessionService } from '../auth/session.service';
import { BadgesService } from './badges.service';
import { MeService } from './me.service';
import { SettingsService } from './settings.service';

const disputeSchema = z.object({ note: z.string().trim().max(500).optional() });

@Controller('me')
export class MeController {
  constructor(
    private readonly me: MeService,
    private readonly settings: SettingsService,
    private readonly sessions: SessionService,
    private readonly badges: BadgesService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @AllowPasswordChange()
  @Get()
  get(@CurrentUser() user: AuthUser) {
    return this.me.build(user.id);
  }

  @Get('badges')
  getBadges(@CurrentUser() user: AuthUser) {
    return this.badges.forUser(user);
  }

  // ── onboarding ──

  /** "Something is wrong" on the roster-confirmation step → flag for the admin. */
  @Post('roster-dispute')
  @HttpCode(202)
  async dispute(@CurrentUser() user: AuthUser, @Body(new ZodPipe(disputeSchema)) body: z.infer<typeof disputeSchema>) {
    const open = await this.prisma.adminFlag.findFirst({ where: { userId: user.id, type: 'ROSTER_DISPUTE', status: 'OPEN' } });
    if (!open) await this.prisma.adminFlag.create({ data: { type: 'ROSTER_DISPUTE', userId: user.id, data: { note: body.note ?? null } } });
    return { ok: true };
  }

  @Post('onboarding/complete')
  @HttpCode(200)
  async completeOnboarding(@CurrentUser() user: AuthUser) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    if (u.status !== 'ACTIVE') throw AppError.forbidden('Your account is not active yet.');
    if (!u.onboardedAt) {
      await this.prisma.user.update({ where: { id: user.id }, data: { onboardedAt: new Date() } });
      await this.audit.log({ actorId: user.id, action: 'user.onboarded', entityType: 'user', entityId: user.id, summary: 'Finished first-login setup' });
    }
    return this.me.build(user.id);
  }

  // ── signed-in sessions ──

  @Get('sessions')
  async listSessions(@CurrentUser() user: AuthUser) {
    const rows = await this.prisma.authSession.findMany({
      where: { userId: user.id, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { lastUsedAt: 'desc' },
    });
    return rows.map((s) => ({
      id: s.id,
      device: describeAgent(s.userAgent),
      lastUsedAt: s.lastUsedAt.toISOString(),
      createdAt: s.createdAt.toISOString(),
      isCurrent: s.id === user.sessionId,
    }));
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  async revokeSession(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const s = await this.prisma.authSession.findFirst({ where: { id, userId: user.id } });
    if (!s) throw AppError.notFound('Session not found.');
    await this.sessions.revoke(id);
  }

  // ── settings ──

  @Get('settings')
  getSettings(@CurrentUser() user: AuthUser) {
    return this.settings.get(user.id);
  }

  @Put('settings')
  putSettings(@CurrentUser() user: AuthUser, @Body(new ZodPipe(settingsUpdateSchema)) body: z.infer<typeof settingsUpdateSchema>) {
    return this.settings.update(user.id, body);
  }

  // ── web push ──

  @Post('push-subscriptions')
  @HttpCode(201)
  async subscribe(@CurrentUser() user: AuthUser, @Body(new ZodPipe(pushSubscriptionSchema)) body: z.infer<typeof pushSubscriptionSchema>) {
    await this.prisma.pushSubscription.upsert({
      where: { endpoint: body.endpoint },
      create: { userId: user.id, endpoint: body.endpoint, p256dh: body.keys.p256dh, auth: body.keys.auth },
      update: { userId: user.id, p256dh: body.keys.p256dh, auth: body.keys.auth },
    });
    return { ok: true };
  }

  @Delete('push-subscriptions')
  @HttpCode(204)
  async unsubscribe(@CurrentUser() user: AuthUser, @Body(new ZodPipe(z.object({ endpoint: z.string().url() }))) body: { endpoint: string }) {
    await this.prisma.pushSubscription.deleteMany({ where: { userId: user.id, endpoint: body.endpoint } });
  }
}

/** "Chrome · Windows" from a user agent. */
function describeAgent(ua: string | null): string {
  if (!ua) return 'Unknown device';
  const os = /Android/i.test(ua) ? 'Android' : /iPhone|iPad/i.test(ua) ? 'iOS' : /Windows/i.test(ua) ? 'Windows' : /Mac OS X/i.test(ua) ? 'macOS' : /Linux/i.test(ua) ? 'Linux' : 'Unknown';
  const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${br} · ${os}`;
}
