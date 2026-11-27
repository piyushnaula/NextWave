import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import {
  addMembersSchema,
  conversationsQuery,
  createConversationSchema,
  messagesQuery,
  moderationActionSchema,
  modMuteSchema,
  modUserSchema,
  notifyMuteSchema,
  reportMessageSchema,
  sendMessageSchema,
  userSearchQuery,
} from '@nextwave/shared';
import { z } from 'zod';
import { AuthUser, CurrentUser, Roles } from '../../common/decorators/auth.decorators';
import { ZodPipe } from '../../common/pipes/zod.pipe';
import { ConversationsService } from './conversations.service';
import { MessagesService } from './messages.service';
import { ModerationService } from './moderation.service';

const readBody = z.object({ seq: z.number().int().min(0) });
const sendBody = sendMessageSchema.innerType().omit({ conversationId: true }).refine((v) => !!v.mediaId || !!v.body?.trim(), { message: 'Type a message.' });

/** REST side of chat (the socket gateway is the fast path for send/receipts; both share the services). */
@Controller('conversations')
export class ConversationsController {
  constructor(
    private readonly conversations: ConversationsService,
    private readonly messages: MessagesService,
    private readonly moderation: ModerationService,
  ) {}

  @Get()
  list(@CurrentUser() u: AuthUser, @Query(new ZodPipe(conversationsQuery)) q: z.infer<typeof conversationsQuery>) {
    return this.conversations.list(u, q);
  }

  @Post()
  create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(createConversationSchema)) body: z.infer<typeof createConversationSchema>) {
    return this.conversations.create(u, body);
  }

  @Get(':id')
  detail(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.conversations.detail(u, id);
  }

  @Get(':id/messages')
  history(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query(new ZodPipe(messagesQuery)) q: z.infer<typeof messagesQuery>) {
    return this.messages.history(u, id, q);
  }

  /** Fallback when the socket is down; same idempotent send as `chat:send`. */
  @Post(':id/messages')
  send(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(sendBody)) body: z.infer<typeof sendBody>) {
    return this.messages.send(u, { ...body, conversationId: id });
  }

  @Post(':id/read')
  @HttpCode(200)
  read(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(readBody)) body: z.infer<typeof readBody>) {
    return this.messages.moveCursor(u, id, body.seq, 'read');
  }

  @Post(':id/members')
  addMembers(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(addMembersSchema)) body: z.infer<typeof addMembersSchema>) {
    return this.conversations.addMembers(u, id, body.userIds);
  }

  @Post(':id/leave')
  @HttpCode(200)
  leave(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.conversations.leave(u, id);
  }

  @Post(':id/mute')
  @HttpCode(200)
  mute(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(notifyMuteSchema)) body: z.infer<typeof notifyMuteSchema>) {
    return this.conversations.muteNotifications(u, id, body.duration);
  }

  @Post(':id/moderation/mute')
  @HttpCode(200)
  modMute(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(modMuteSchema)) body: z.infer<typeof modMuteSchema>) {
    return this.moderation.mute(u, id, body.userId, body.duration, body.reason);
  }

  @Post(':id/moderation/unmute')
  @HttpCode(200)
  modUnmute(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(modUserSchema)) body: z.infer<typeof modUserSchema>) {
    return this.moderation.unmute(u, id, body.userId);
  }

  @Post(':id/moderation/remove')
  @HttpCode(200)
  modKick(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(modUserSchema)) body: z.infer<typeof modUserSchema>) {
    return this.moderation.kick(u, id, body.userId);
  }
}

@Controller('messages')
export class MessagesController {
  constructor(
    private readonly messages: MessagesService,
    private readonly moderation: ModerationService,
  ) {}

  @Delete(':id')
  hide(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.messages.hideForMe(u, id);
  }

  @Get(':id/info')
  info(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.messages.info(u, id);
  }

  @Post(':id/report')
  report(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reportMessageSchema)) body: z.infer<typeof reportMessageSchema>) {
    return this.moderation.report(u, id, body);
  }
}

@Controller('users')
export class PeopleController {
  constructor(private readonly conversations: ConversationsService) {}

  @Get('search')
  search(@CurrentUser() u: AuthUser, @Query(new ZodPipe(userSearchQuery)) q: z.infer<typeof userSearchQuery>) {
    return this.conversations.searchPeople(u, q.q);
  }

  @Get('blocked')
  blocked(@CurrentUser() u: AuthUser) {
    return this.conversations.blockedList(u);
  }

  @Post(':id/block')
  block(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.conversations.block(u, id);
  }

  @Delete(':id/block')
  unblock(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.conversations.unblock(u, id);
  }
}

/** Moderation queue: admins see every group; teachers/owners see the chats they moderate. */
@Roles('FACULTY', 'HEAD', 'ADMIN')
@Controller('moderation')
export class ModerationController {
  constructor(private readonly moderation: ModerationService) {}

  @Get('stats')
  stats(@CurrentUser() u: AuthUser) {
    return this.moderation.stats(u);
  }

  @Get('reports')
  reports(@CurrentUser() u: AuthUser) {
    return this.moderation.queue(u);
  }

  @Get('muted')
  muted(@CurrentUser() u: AuthUser) {
    return this.moderation.mutedMembers(u);
  }

  @Get('handled')
  handled(@CurrentUser() u: AuthUser) {
    return this.moderation.handled(u);
  }

  @Post('messages/:id/actions')
  @HttpCode(200)
  act(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(moderationActionSchema)) body: z.infer<typeof moderationActionSchema>) {
    return this.moderation.act(u, id, body);
  }
}
