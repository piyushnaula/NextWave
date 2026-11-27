import { Controller, Get, Inject, Module, Res } from '@nestjs/common';
import type { Response } from 'express';
import Redis from 'ioredis';
import { Public } from '../common/decorators/auth.decorators';
import { AppConfig } from '../config/config.module';
import { PrismaService } from '../database/prisma.service';
import { REDIS } from '../redis/redis.module';
import { StorageService } from '../storage/storage.service';

export interface ServiceHealth {
  name: string;
  ok: boolean;
  latencyMs: number;
  critical: boolean;
}

async function timed(name: string, critical: boolean, fn: () => Promise<unknown>): Promise<ServiceHealth> {
  const start = Date.now();
  try {
    const res = await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 2000))]);
    return { name, ok: res !== false, latencyMs: Date.now() - start, critical };
  } catch {
    return { name, ok: false, latencyMs: Date.now() - start, critical };
  }
}

export async function checkServices(deps: {
  prisma: PrismaService;
  redis: Redis;
  storage: StorageService;
  livekitHttpUrl: string;
}): Promise<ServiceHealth[]> {
  return Promise.all([
    timed('postgres', true, () => deps.prisma.$queryRaw`SELECT 1`),
    timed('redis', true, () => deps.redis.ping()),
    timed('storage', false, () => deps.storage.ping()),
    // LiveKit answers "OK" on its HTTP root; meetings fail but everything else keeps working without it.
    timed('livekit', false, () => fetch(deps.livekitHttpUrl).then((r) => r.ok)),
  ]);
}

@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly storage: StorageService,
    private readonly config: AppConfig,
  ) {}

  /** Liveness: the process is up (Nginx/Docker restart signal). */
  @Public()
  @Get()
  live() {
    return { ok: true };
  }

  /** Readiness: 503 when a critical dependency (Postgres, Redis) is down, so the LB stops routing here. */
  @Public()
  @Get('ready')
  async ready(@Res() res: Response) {
    const services = await checkServices({
      prisma: this.prisma,
      redis: this.redis,
      storage: this.storage,
      livekitHttpUrl: this.config.env.LIVEKIT_HTTP_URL,
    });
    const ok = services.every((s) => s.ok || !s.critical);
    res.status(ok ? 200 : 503).json({ ok, services });
  }
}

@Module({ controllers: [HealthController] })
export class HealthModule {}
