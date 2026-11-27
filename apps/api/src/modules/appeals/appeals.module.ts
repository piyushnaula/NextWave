import { Module, OnModuleInit } from '@nestjs/common';
import { BadgesService } from '../users/badges.service';
import { AppealsController } from './appeals.controller';
import { AppealsService } from './appeals.service';

@Module({
  controllers: [AppealsController],
  providers: [AppealsService],
  exports: [AppealsService],
})
export class AppealsModule implements OnModuleInit {
  constructor(
    private readonly badges: BadgesService,
    private readonly appeals: AppealsService,
  ) {}
  onModuleInit() {
    this.badges.register(async (user) => ({ appeals: await this.appeals.openCount(user) }));
  }
}
