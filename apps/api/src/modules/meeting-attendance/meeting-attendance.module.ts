import { Module, OnModuleInit } from '@nestjs/common';
import { JobRegistry } from '../../queue/job-registry';
import { Q } from '../../queue/queues';
import { AttendanceModule } from '../attendance/attendance.module';
import { ChatModule } from '../chat/chat.module';
import { MeetingsModule } from '../meetings/meetings.module';
import { MeetingsService } from '../meetings/meetings.service';
import {
  MeetingAttendanceController,
  MeetingRecapController,
} from './meeting-attendance.controller';
import { MeetingAttendanceGateway } from './meeting-attendance.gateway';
import { MeetingAttendanceService } from './meeting-attendance.service';
import { MeetingRecapService } from './meeting-recap.service';

@Module({
  imports: [MeetingsModule, AttendanceModule, ChatModule],
  controllers: [MeetingAttendanceController, MeetingRecapController],
  providers: [MeetingAttendanceService, MeetingRecapService, MeetingAttendanceGateway],
  exports: [MeetingAttendanceService, MeetingRecapService],
})
export class MeetingAttendanceModule implements OnModuleInit {
  constructor(
    private readonly meetings: MeetingsService,
    private readonly attendance: MeetingAttendanceService,
    private readonly recaps: MeetingRecapService,
    private readonly jobs: JobRegistry,
  ) {}

  onModuleInit() {
    // Deadline job (worker), a still-running check when the class ends, the join ack prompt,
    // and the after-class pack post (delayed so the canvas finishes its final flush first).
    this.jobs.register(Q.attendance, 'presence-decide', (data) =>
      this.attendance.decideJob((data as { checkId: string }).checkId),
    );
    this.jobs.register(Q.maintenance, 'recap-post', (data) =>
      this.recaps.postPack((data as { meetingId: string }).meetingId),
    );
    this.meetings.onEnded((meetingId) => this.attendance.onMeetingEnded(meetingId));
    this.meetings.onEnded((meetingId) => this.recaps.schedulePost(meetingId));
    this.meetings.onSocketJoin(async (user, meetingId) => ({
      presence: await this.attendance.promptFor(user, meetingId),
    }));
  }
}
