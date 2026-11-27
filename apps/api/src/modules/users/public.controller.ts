import { Controller, Get } from '@nestjs/common';
import { Public } from '../../common/decorators/auth.decorators';
import { AppConfig } from '../../config/config.module';

/** Non-secret runtime config the browser needs (the VAPID key is public by design). */
@Controller('public')
export class PublicController {
  constructor(private readonly config: AppConfig) {}

  @Public()
  @Get('config')
  get() {
    return { vapidPublicKey: this.config.env.VAPID_PUBLIC_KEY || null, livekitUrl: this.config.env.LIVEKIT_URL };
  }
}
