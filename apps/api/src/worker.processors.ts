import type { Provider } from '@nestjs/common';
import { RosterProcessor } from './modules/admin/roster.processor';
import { AttendanceProcessor } from './modules/attendance/attendance.processor';
import { CanvasProcessor } from './modules/canvas/canvas.processor';
import { MaintenanceProcessor } from './modules/meetings/meetings.processor';
import { PushProcessor } from './modules/notifications/push.processor';

/** BullMQ processors (one per queue), registered only in the worker process. */
export const WORKER_PROCESSOR_LIST = [RosterProcessor, AttendanceProcessor, PushProcessor, MaintenanceProcessor, CanvasProcessor];
export const WORKER_PROCESSORS: Provider[] = WORKER_PROCESSOR_LIST;
