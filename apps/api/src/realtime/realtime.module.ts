import { Global, Module } from '@nestjs/common';
import { PresenceService } from './presence.service';
import { RealtimeGateway } from './realtime.gateway';
import { RealtimeService } from './realtime.service';

/** Emit-side services, available in both the API and the worker process. */
@Global()
@Module({ providers: [RealtimeService, PresenceService], exports: [RealtimeService, PresenceService] })
export class RealtimeCoreModule {}

/** The Socket.IO server itself — API process only. */
@Module({ providers: [RealtimeGateway] })
export class RealtimeGatewayModule {}
