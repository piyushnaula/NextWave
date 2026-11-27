import { Module, OnModuleInit } from '@nestjs/common';
import { JobRegistry } from '../../queue/job-registry';
import { Q } from '../../queue/queues';
import { MeetingsModule } from '../meetings/meetings.module';
import { BackupService } from './backup.service';
import { RetentionService } from './retention.service';
import { SystemController } from './system.controller';
import { SystemService } from './system.service';

/** M10 operations: retention jobs, backups, Admin › System. */
@Module({
  imports: [MeetingsModule],
  controllers: [SystemController],
  providers: [RetentionService, BackupService, SystemService],
  exports: [RetentionService, BackupService],
})
export class OpsModule implements OnModuleInit {
  constructor(
    private readonly retention: RetentionService,
    private readonly backups: BackupService,
    private readonly jobs: JobRegistry,
  ) {}

  onModuleInit() {
    const actor = (data: unknown) => (data as { actorId?: string } | undefined)?.actorId ?? null;
    this.jobs.register(Q.maintenance, 'retention-chat', () => this.retention.purgeChat());
    this.jobs.register(Q.maintenance, 'retention-canvas', () => this.retention.purgeCanvas());
    this.jobs.register(Q.maintenance, 'cleanup', () => this.retention.cleanup());
    this.jobs.register(Q.maintenance, 'mute-expiry', () => this.retention.expireMutes());
    this.jobs.register(Q.maintenance, 'backup', (data) => this.backups.backup(actor(data)));
    this.jobs.register(Q.maintenance, 'restore-test', (data) =>
      this.backups.restoreTest(actor(data)),
    );
  }
}
