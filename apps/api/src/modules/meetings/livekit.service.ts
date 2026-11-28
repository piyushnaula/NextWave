import { Injectable, Logger } from '@nestjs/common';
import { ErrorCode } from '@nextwave/shared';
import { AccessToken, RoomServiceClient, TrackSource, TrackType, WebhookEvent, WebhookReceiver } from 'livekit-server-sdk';
import { AppError } from '../../common/errors/app-error';
import { AppConfig } from '../../config/config.module';

/**
 * Short on purpose: LiveKit refreshes tokens for connected participants, and a removed person's
 * old token must stop working soon (the webhook also kicks banned rejoins immediately).
 */
const TOKEN_TTL_S = 15 * 60;
const CALL_TIMEOUT_MS = 5000;

export interface TokenInput {
  room: string;
  identity: string;
  name: string;
  metadata: Record<string, unknown>;
  host: boolean;
  micAllowed: boolean;
}

/**
 * The only place that talks to LiveKit. Identity is always our user id and the display name
 * comes from the roster, set in the token: participants cannot rename themselves
 * (`canUpdateOwnMetadata: false`). Students never get screen share or the data channel (we use
 * our own socket for chat/hands, so it is audited and rate-limited).
 */
@Injectable()
export class LiveKitService {
  private readonly logger = new Logger(LiveKitService.name);
  private readonly rooms: RoomServiceClient;
  private readonly receiver: WebhookReceiver;

  constructor(private readonly config: AppConfig) {
    const e = config.env;
    this.rooms = new RoomServiceClient(e.LIVEKIT_HTTP_URL, e.LIVEKIT_API_KEY, e.LIVEKIT_API_SECRET);
    this.receiver = new WebhookReceiver(e.LIVEKIT_API_KEY, e.LIVEKIT_API_SECRET);
  }

  get url() {
    return this.config.env.LIVEKIT_URL;
  }

  static sources(host: boolean, micAllowed: boolean): TrackSource[] {
    if (host) return [TrackSource.CAMERA, TrackSource.MICROPHONE, TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO];
    return micAllowed ? [TrackSource.CAMERA, TrackSource.MICROPHONE] : [TrackSource.CAMERA];
  }

  async token(i: TokenInput): Promise<string> {
    const at = new AccessToken(this.config.env.LIVEKIT_API_KEY, this.config.env.LIVEKIT_API_SECRET, {
      identity: i.identity,
      name: i.name,
      ttl: TOKEN_TTL_S,
      metadata: JSON.stringify(i.metadata),
    });
    at.addGrant({
      room: i.room,
      roomJoin: true,
      canSubscribe: true,
      canPublish: true,
      canPublishSources: LiveKitService.sources(i.host, i.micAllowed),
      canPublishData: i.host,
      canUpdateOwnMetadata: false,
      // No roomAdmin: with it a host could call LiveKit's room API directly and remove or
      // re-permission people with no ban row and no audit entry. The API does those calls.
      roomAdmin: false,
    });
    return at.toJwt();
  }

  /** Calls LiveKit with a timeout. "Not found" (room/participant already gone) is not an error for cleanup calls. */
  private async call<T>(what: string, fn: () => Promise<T>, opts: { tolerateMissing?: boolean } = {}): Promise<T | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        fn(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('timeout')), CALL_TIMEOUT_MS);
        }),
      ]);
    } catch (err) {
      const msg = (err as Error).message ?? '';
      if (opts.tolerateMissing && /not.?found|does not exist|404/i.test(msg)) return null;
      this.logger.warn(`livekit ${what} failed: ${msg}`);
      throw new AppError(503, ErrorCode.MEDIA_UNAVAILABLE, 'The video service is not responding. Try again in a moment.');
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** Rooms open on the media server right now (Admin › System). Throws 503 when LiveKit does not answer. */
  async roomCount(): Promise<number> {
    return ((await this.call('rooms', () => this.rooms.listRooms())) ?? []).length;
  }

  async participants(room: string) {
    return (await this.call('list', () => this.rooms.listParticipants(room), { tolerateMissing: true })) ?? [];
  }

  /** Mutes every microphone track of one participant (host action). */
  async muteMic(room: string, identity: string) {
    const p = await this.call('get', () => this.rooms.getParticipant(room, identity), { tolerateMissing: true });
    if (!p) return 0;
    const mics = p.tracks.filter((t) => t.type === TrackType.AUDIO && t.source === TrackSource.MICROPHONE && !t.muted);
    for (const t of mics) await this.call('mute', () => this.rooms.mutePublishedTrack(room, identity, t.sid, true), { tolerateMissing: true });
    return mics.length;
  }

  /** Grants or revokes the right to publish a microphone (atomic permission update). */
  async setMicAllowed(room: string, identity: string, allowed: boolean) {
    await this.call(
      'permission',
      () =>
        this.rooms.updateParticipant(room, identity, {
          permission: { canSubscribe: true, canPublish: true, canPublishData: false, canPublishSources: LiveKitService.sources(false, allowed) },
        }),
      { tolerateMissing: true },
    );
  }

  async remove(room: string, identity: string) {
    await this.call('remove', () => this.rooms.removeParticipant(room, identity), { tolerateMissing: true });
  }

  async endRoom(room: string) {
    await this.call('delete', () => this.rooms.deleteRoom(room), { tolerateMissing: true });
  }

  /** Verifies the signed webhook (JWT with a sha256 of the exact body) and parses it. */
  async verifyWebhook(rawBody: string, authHeader: string | undefined): Promise<WebhookEvent> {
    try {
      return await this.receiver.receive(rawBody, authHeader);
    } catch {
      throw AppError.unauthorized('Invalid webhook signature.');
    }
  }
}
