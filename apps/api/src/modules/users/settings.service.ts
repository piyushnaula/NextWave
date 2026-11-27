import { Injectable } from '@nestjs/common';
import {
  DEFAULT_FACULTY_DEFAULTS,
  DEFAULT_NOTIFY_PREFS,
  FacultyDefaults,
  NotifyPrefs,
  SettingsResponse,
  SettingsUpdate,
} from '@nextwave/shared';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';

@Injectable()
export class SettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async get(userId: string): Promise<SettingsResponse> {
    const s = await this.prisma.userSettings.upsert({ where: { userId }, create: { userId }, update: {} });
    return {
      notifyPrefs: { ...DEFAULT_NOTIFY_PREFS, ...(s.notifyPrefs as Partial<NotifyPrefs>) },
      quietEnabled: s.quietEnabled,
      quietStart: s.quietStart,
      quietEnd: s.quietEnd,
      facultyDefaults: { ...DEFAULT_FACULTY_DEFAULTS, ...(s.facultyDefaults as Partial<FacultyDefaults>) },
    };
  }

  async update(userId: string, patch: SettingsUpdate): Promise<SettingsResponse> {
    const cur = await this.get(userId);
    await this.prisma.userSettings.update({
      where: { userId },
      data: {
        notifyPrefs: { ...cur.notifyPrefs, ...(patch.notifyPrefs ?? {}) } as Prisma.InputJsonValue,
        facultyDefaults: { ...cur.facultyDefaults, ...(patch.facultyDefaults ?? {}) } as Prisma.InputJsonValue,
        quietEnabled: patch.quietEnabled ?? cur.quietEnabled,
        quietStart: patch.quietStart ?? cur.quietStart,
        quietEnd: patch.quietEnd ?? cur.quietEnd,
      },
    });
    return this.get(userId);
  }
}
