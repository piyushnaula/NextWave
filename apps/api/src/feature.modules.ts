import { AdminModule } from './modules/admin/admin.module';
import { AnnouncementsModule } from './modules/announcements/announcements.module';
import { AppealsModule } from './modules/appeals/appeals.module';
import { AttendanceModule } from './modules/attendance/attendance.module';
import { AuthModule } from './modules/auth/auth.module';
import { CanvasModule } from './modules/canvas/canvas.module';
import { ChatModule } from './modules/chat/chat.module';
import { DashboardsModule } from './modules/dashboards/dashboards.module';
import { MediaModule } from './modules/media/media.module';
import { MeetingAttendanceModule } from './modules/meeting-attendance/meeting-attendance.module';
import { MeetingsModule } from './modules/meetings/meetings.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { OpsModule } from './modules/ops/ops.module';
import { OrgModule } from './modules/org/org.module';
import { ReportsModule } from './modules/reports/reports.module';
import { UsersModule } from './modules/users/users.module';

/**
 * Feature modules (each milestone adds its module here). Shared by AppModule (controllers,
 * gateways) and WorkerModule (processors) so services are wired identically in both.
 */
export const FEATURE_MODULES = [OrgModule, ReportsModule, NotificationsModule, AuthModule, UsersModule, AdminModule, AttendanceModule, MediaModule, AnnouncementsModule, ChatModule, MeetingsModule, CanvasModule, MeetingAttendanceModule, AppealsModule, DashboardsModule, OpsModule];
