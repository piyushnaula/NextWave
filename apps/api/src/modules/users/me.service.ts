import { Injectable } from '@nestjs/common';
import type { AccountState, MeResponse } from '@nextwave/shared';
import { PrismaService } from '../../database/prisma.service';
import { OrgQueryService } from '../org/org-query.service';

export function firstNameOf(name: string): string {
  return name.replace(/^(Dr\.|Prof\.|Mr\.|Ms\.|Mrs\.)\s+/i, '').split(' ')[0] ?? name;
}

@Injectable()
export class MeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly org: OrgQueryService,
  ) {}

  static accountState(u: { status: string; onboardedAt: Date | null; idMismatch: boolean; mustChangePassword?: boolean }): AccountState {
    if (u.status === 'BLOCKED') return 'BLOCKED';
    if (u.status === 'PENDING') return 'PENDING';
    if (u.mustChangePassword) return 'PASSWORD_CHANGE';
    if (!u.onboardedAt) return 'ONBOARDING';
    if (u.idMismatch) return 'ID_MISMATCH';
    return 'ACTIVE';
  }

  async build(userId: string): Promise<MeResponse> {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const [section, headUnits] = await Promise.all([
      u.role === 'STUDENT' ? this.org.studentSection(u.id) : Promise.resolve(null),
      this.prisma.unitMember.findMany({ where: { userId, memberRole: 'HEAD' }, include: { unit: true } }),
    ]);
    // A temporary-password session can do nothing but set a password (the guard enforces it).
    const active = u.status === 'ACTIVE' && !u.mustChangePassword;
    return {
      id: u.id,
      email: u.email,
      name: u.name,
      firstName: firstNameOf(u.name),
      role: u.role,
      status: u.status,
      accountState: MeService.accountState(u),
      enrollmentId: u.enrollmentId,
      emailEnrollmentId: u.emailEnrollmentId,
      department: u.department,
      section,
      headOf: headUnits.map((h) => ({ id: h.unitId, name: h.unit.name })),
      capabilities: {
        chat: active,
        post: active && u.role !== 'STUDENT',
      },
      onboarded: !!u.onboardedAt,
      requestedAt: u.requestedAt?.toISOString() ?? null,
    };
  }
}
