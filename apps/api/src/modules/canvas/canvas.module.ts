import { Module, OnModuleInit } from '@nestjs/common';
import { MeetingsModule } from '../meetings/meetings.module';
import { MeetingsService } from '../meetings/meetings.service';
import { CanvasController } from './canvas.controller';
import { CanvasGateway } from './canvas.gateway';
import { CanvasService } from './canvas.service';
import { CanvasStore } from './canvas.store';

@Module({
  imports: [MeetingsModule],
  controllers: [CanvasController],
  providers: [CanvasStore, CanvasService, CanvasGateway],
  exports: [CanvasService],
})
export class CanvasModule implements OnModuleInit {
  constructor(
    private readonly meetings: MeetingsService,
    private readonly canvas: CanvasService,
  ) {}

  onModuleInit() {
    // Meeting end → final flush + snapshot; removed participant → out of the board room.
    this.meetings.onEnded((meetingId) => this.canvas.finalize(meetingId));
    this.meetings.onRemoved((meetingId, userId) => this.canvas.removeFromBoard(meetingId, userId));
    // A student joining while the host is on the board is asked to open it too.
    this.meetings.onSocketJoin(async (_user, meetingId) => ({
      hostOnCanvas: await this.canvas.hostOnBoard(meetingId),
    }));
  }
}
