import { Global, Module, OnModuleInit } from '@nestjs/common';
import { AppealsModule } from '../appeals/appeals.module';
import { BadgesService } from '../users/badges.service';
import { MyAttendanceService } from './my-attendance.service';
import { MyAttendanceController, ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { StatsService } from './stats.service';

@Global()
@Module({
  imports: [AppealsModule],
  controllers: [MyAttendanceController, ReportsController],
  providers: [StatsService, MyAttendanceService, ReportsService],
  exports: [StatsService, MyAttendanceService, ReportsService],
})
export class ReportsModule implements OnModuleInit {
  constructor(
    private readonly badges: BadgesService,
    private readonly reports: ReportsService,
  ) {}
  onModuleInit() {
    // The head's "Reports" nav badge: students below the limit in the course.
    this.badges.register(async (user) => ({ belowLimit: await this.reports.belowBadge(user) }));
  }
}
