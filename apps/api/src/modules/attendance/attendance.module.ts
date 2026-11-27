import { Module, OnModuleInit } from '@nestjs/common';
import { ChatModule } from '../chat/chat.module';
import { AttendanceShareService } from './attendance-share.service';
import { BadgesService } from '../users/badges.service';
import { AdminAttendanceController, AttendanceController } from './attendance.controller';
import { AttendanceGateway } from './attendance.gateway';
import { AttendanceService } from './attendance.service';
import { RollCallService } from './roll-call.service';
import { SessionLifecycleService } from './session-lifecycle.service';

@Module({
  imports: [ChatModule],
  controllers: [AttendanceController, AdminAttendanceController],
  providers: [AttendanceService, RollCallService, SessionLifecycleService, AttendanceGateway, AttendanceShareService],
  exports: [AttendanceService, SessionLifecycleService],
})
export class AttendanceModule implements OnModuleInit {
  constructor(
    private readonly badges: BadgesService,
    private readonly attendance: AttendanceService,
  ) {}
  onModuleInit() {
    this.badges.register(async (user) => ({ review: await this.attendance.reviewBadge(user) }));
  }
}
