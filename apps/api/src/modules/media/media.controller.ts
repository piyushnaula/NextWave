import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { uploadUrlSchema } from '@nextwave/shared';
import { z } from 'zod';
import { AuthUser, CurrentUser } from '../../common/decorators/auth.decorators';
import { ZodPipe } from '../../common/pipes/zod.pipe';
import { MediaService } from './media.service';

@Controller('media')
export class MediaController {
  constructor(private readonly media: MediaService) {}

  @Post('upload-url')
  uploadUrl(@CurrentUser() u: AuthUser, @Body(new ZodPipe(uploadUrlSchema)) body: z.infer<typeof uploadUrlSchema>) {
    return this.media.uploadUrl(u, body);
  }

  @Post(':id/complete')
  @HttpCode(200)
  complete(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.media.complete(u, id);
  }

  @Get(':id/url')
  url(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.media.downloadUrl(u, id);
  }
}
