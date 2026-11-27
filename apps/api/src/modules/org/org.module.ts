import { Global, Module } from '@nestjs/common';
import { OrgQueryService } from './org-query.service';
import { SectionChatService } from './section-chat.service';

@Global()
@Module({ providers: [OrgQueryService, SectionChatService], exports: [OrgQueryService, SectionChatService] })
export class OrgModule {}
