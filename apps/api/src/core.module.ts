import { Module } from '@nestjs/common';
import { AuditModule } from './audit/audit.service';
import { RateLimitModule } from './common/rate-limit.service';
import { ConfigModule } from './config/config.module';
import { DatabaseModule } from './database/prisma.service';
import { MailModule } from './mail/mail.service';
import { AuthCoreModule } from './modules/auth/auth-core.module';
import { FeatureFlagsModule } from './policy/feature-flags.service';
import { PolicyModule } from './policy/policy.service';
import { QueueModule } from './queue/queue.module';
import { RealtimeCoreModule } from './realtime/realtime.module';
import { RedisModule } from './redis/redis.module';
import { StorageModule } from './storage/storage.service';

/** Infrastructure shared by the API and the worker process. */
@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    RedisModule,
    RateLimitModule,
    QueueModule,
    StorageModule,
    MailModule,
    PolicyModule,
    FeatureFlagsModule,
    AuditModule,
    AuthCoreModule,
    RealtimeCoreModule,
  ],
})
export class CoreModule {}
