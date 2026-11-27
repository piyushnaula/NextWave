import { MiddlewareConsumer, Module, NestModule, RequestMethod } from '@nestjs/common';
import { raw } from 'express';
import { LiveKitService } from './livekit.service';
import { LiveKitWebhookController, MeetingsController } from './meetings.controller';
import { MeetingsGateway } from './meetings.gateway';
import { MeetingsService } from './meetings.service';

@Module({
  controllers: [MeetingsController, LiveKitWebhookController],
  providers: [MeetingsService, LiveKitService, MeetingsGateway],
  exports: [MeetingsService, LiveKitService],
})
export class MeetingsModule implements NestModule {
  /** The webhook signature covers the exact bytes, so that route gets the raw body (LiveKit sends application/webhook+json). */
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(raw({ type: () => true, limit: '256kb' })).forRoutes({ path: 'webhooks/livekit', method: RequestMethod.POST });
  }
}
