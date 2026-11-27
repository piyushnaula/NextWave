import { Injectable } from '@nestjs/common';
import { BLOCKED_FILE_TYPES, ErrorCode, FILE_KINDS, fileExtension, fileKind, MediaInfo, MediaPurpose, UploadUrlInput, UploadUrlResponse } from '@nextwave/shared';
import type { Media } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import { RateLimitService } from '../../common/rate-limit.service';
import { PrismaService } from '../../database/prisma.service';
import { PolicyService } from '../../policy/policy.service';
import { StorageService } from '../../storage/storage.service';

const UPLOAD_URL_TTL_S = 300;
const DOWNLOAD_URL_TTL_S = 300;
const SNIFF_BYTES = 16;
const UPLOADS_PER_HOUR = 60;

/** Decides whether a user may read a media item of one purpose (registered by chat, announcements). */
export type MediaAccessCheck = (user: AuthUser, media: Media) => Promise<boolean>;

export const toMediaInfo = (m: Media): MediaInfo => ({
  id: m.id,
  fileName: m.fileName,
  mimeType: m.mimeType,
  sizeBytes: m.sizeBytes,
  status: m.status,
  kind: fileKind(m.fileName),
  blockedReason: m.blockedReason,
});

/**
 * Upload flow: (1) ask for a presigned PUT — extension, MIME and size are checked against the
 * admin policy before any URL is handed out; (2) the browser uploads straight to storage;
 * (3) `complete` verifies the stored object (real size and magic bytes) and only then marks it
 * READY. The check is a HEAD plus a 16-byte ranged GET, cheap enough to run inline so the
 * composer gets an immediate answer instead of polling a worker job.
 */
@Injectable()
export class MediaService {
  private readonly access = new Map<MediaPurpose, MediaAccessCheck>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly policy: PolicyService,
    private readonly rate: RateLimitService,
  ) {}

  registerAccess(purpose: MediaPurpose, check: MediaAccessCheck) {
    this.access.set(purpose, check);
  }

  async uploadUrl(user: AuthUser, input: UploadUrlInput): Promise<UploadUrlResponse> {
    if (input.purpose === 'ANNOUNCEMENT' && user.role === 'STUDENT') throw AppError.forbidden('Only staff attach files to announcements.');
    await this.rate.enforce(`media:upload:${user.id}`, UPLOADS_PER_HOUR, 3600, 'Too many uploads. Try again later.');
    const { files } = await this.policy.get(user.orgId);
    const ext = fileExtension(input.fileName);
    const known = FILE_KINDS[ext];
    if (!ext || (BLOCKED_FILE_TYPES as readonly string[]).includes(ext) || !files.allowedTypes.includes(ext) || !known)
      throw AppError.unprocessable(ErrorCode.FILE_TYPE_BLOCKED, `.${ext || '?'} files are not allowed. Allowed: ${files.allowedTypes.join(', ')}.`);
    if (!known.mimes.includes(input.mimeType.toLowerCase()))
      throw AppError.unprocessable(ErrorCode.FILE_TYPE_BLOCKED, 'The file type does not match its name.');
    if (input.size > files.maxSizeMb * 1024 * 1024)
      throw AppError.unprocessable(ErrorCode.FILE_TOO_LARGE, `Files can be up to ${files.maxSizeMb} MB.`);

    const id = randomUUID();
    const mime = input.mimeType.toLowerCase();
    const storageKey = `media/${input.purpose.toLowerCase()}/${new Date().toISOString().slice(0, 7)}/${id}.${ext}`;
    await this.prisma.media.create({
      data: { id, ownerId: user.id, storageKey, fileName: input.fileName, mimeType: mime, sizeBytes: input.size, purpose: input.purpose },
    });
    const uploadUrl = await this.storage.presignPut(storageKey, mime, UPLOAD_URL_TTL_S);
    return { mediaId: id, uploadUrl, headers: { 'Content-Type': mime } };
  }

  async complete(user: AuthUser, id: string): Promise<MediaInfo> {
    const m = await this.prisma.media.findFirst({ where: { id, ownerId: user.id } });
    if (!m) throw AppError.notFound('File not found.');
    if (m.status !== 'UPLOADING') return toMediaInfo(m);

    const head = await this.storage.head(m.storageKey);
    if (!head) throw AppError.conflict(ErrorCode.MEDIA_NOT_READY, 'The upload has not finished yet.');
    const { files } = await this.policy.get(user.orgId);
    let reason: string | null = null;
    if (head.size !== m.sizeBytes) reason = 'size differs from what was declared';
    else if (head.size > files.maxSizeMb * 1024 * 1024) reason = 'file too large';
    else {
      const first = await this.storage.getBuffer(m.storageKey, `bytes=0-${SNIFF_BYTES - 1}`);
      const kind = FILE_KINDS[fileExtension(m.fileName)];
      const matches = !!kind && kind.magic.some((sig) => sig.bytes.every((b, i) => first[sig.offset + i] === b));
      if (!matches) reason = 'content does not match the file type';
    }
    if (reason) {
      await this.storage.delete(m.storageKey).catch(() => undefined);
      const blocked = await this.prisma.media.update({ where: { id }, data: { status: 'BLOCKED', blockedReason: reason } });
      throw AppError.unprocessable(ErrorCode.FILE_TYPE_BLOCKED, `File rejected: ${reason}.`, toMediaInfo(blocked));
    }
    const ready = await this.prisma.media.update({ where: { id }, data: { status: 'READY' } });
    return toMediaInfo(ready);
  }

  /** Short-lived download link. Owner always; others through the purpose's access rule. */
  async downloadUrl(user: AuthUser, id: string): Promise<{ url: string; expiresAt: string }> {
    const m = await this.prisma.media.findUnique({ where: { id } });
    if (!m || m.status !== 'READY') throw AppError.notFound('File not found.');
    const allowed = m.ownerId === user.id || (await this.access.get(m.purpose)?.(user, m)) === true;
    if (!allowed) throw AppError.notFound('File not found.');
    const inline = m.mimeType.startsWith('image/') || m.mimeType === 'video/mp4';
    const url = await this.storage.presignGet(m.storageKey, { fileName: m.fileName, inline, expiresInS: DOWNLOAD_URL_TTL_S });
    return { url, expiresAt: new Date(Date.now() + DOWNLOAD_URL_TTL_S * 1000).toISOString() };
  }
}
