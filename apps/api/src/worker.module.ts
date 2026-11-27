import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { CoreModule } from './core.module';
import { FEATURE_MODULES } from './feature.modules';
import { WorkerOps, WORKER_PROCESSOR_CLASSES } from './modules/ops/process-ops';
import { WORKER_PROCESSOR_LIST, WORKER_PROCESSORS } from './worker.processors';

/** Worker process: same services, no HTTP controllers or sockets, plus BullMQ processors. */
@Module({
  imports: [
    LoggerModule.forRoot({
      pinoHttp: {
        level: process.env.NODE_ENV === 'production' ? 'info' : 'debug',
        transport: process.env.NODE_ENV === 'development' ? { target: 'pino-pretty', options: { singleLine: true } } : undefined,
      },
    }),
    CoreModule,
    ...FEATURE_MODULES,
  ],
  providers: [...WORKER_PROCESSORS, WorkerOps, { provide: WORKER_PROCESSOR_CLASSES, useValue: WORKER_PROCESSOR_LIST }],
})
export class WorkerModule {}
