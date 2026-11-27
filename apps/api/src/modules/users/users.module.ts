import { Global, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BadgesService } from './badges.service';
import { MeController } from './me.controller';
import { PublicController } from './public.controller';
import { MeService } from './me.service';
import { SettingsService } from './settings.service';

@Global()
@Module({
  imports: [AuthModule],
  controllers: [MeController, PublicController],
  providers: [MeService, SettingsService, BadgesService],
  exports: [MeService, SettingsService, BadgesService],
})
export class UsersModule {}
