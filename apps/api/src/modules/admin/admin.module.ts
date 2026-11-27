import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AdminController } from './admin.controller';
import { OrgAdminService } from './org-admin.service';
import { PlatformAdminService } from './platform-admin.service';
import { RosterService } from './roster.service';
import { TeachingAdminService } from './teaching-admin.service';
import { UsersAdminService } from './users-admin.service';

@Module({
  imports: [AuthModule],
  controllers: [AdminController],
  providers: [OrgAdminService, RosterService, UsersAdminService, PlatformAdminService, TeachingAdminService],
  exports: [OrgAdminService, RosterService, UsersAdminService],
})
export class AdminModule {}
