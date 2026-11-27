import { Global, Injectable, Module } from '@nestjs/common';
import { ErrorCode } from '@nextwave/shared';
import { AppError } from '../common/errors/app-error';
import { PrismaService } from '../database/prisma.service';

export const FEATURE_KEYS = ['chat', 'canvas', 'meeting_attendance', 'push'] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];

const LABELS: Record<FeatureKey, string> = {
  chat: 'Chat',
  canvas: 'Shared canvas',
  meeting_attendance: 'Meeting attendance',
  push: 'Push notifications',
};

/** Kill switches (spec §13 "feature flags"): turn one broken feature off without a redeploy. */
@Injectable()
export class FeatureFlagsService {
  private cache: { at: number; flags: Record<FeatureKey, boolean> } | null = null;

  constructor(private readonly prisma: PrismaService) {}

  async all(): Promise<Record<FeatureKey, boolean>> {
    if (this.cache && Date.now() - this.cache.at < 5000) return this.cache.flags;
    const rows = await this.prisma.featureFlag.findMany();
    const flags = Object.fromEntries(FEATURE_KEYS.map((k) => [k, rows.find((r) => r.key === k)?.enabled ?? true])) as Record<
      FeatureKey,
      boolean
    >;
    this.cache = { at: Date.now(), flags };
    return flags;
  }

  async isOn(key: FeatureKey) {
    return (await this.all())[key];
  }

  async assertOn(key: FeatureKey) {
    if (!(await this.isOn(key)))
      throw AppError.unprocessable(ErrorCode.FEATURE_DISABLED, `${LABELS[key]} is switched off by the admin right now.`);
  }

  invalidate() {
    this.cache = null;
  }
}

@Global()
@Module({ providers: [FeatureFlagsService], exports: [FeatureFlagsService] })
export class FeatureFlagsModule {}
