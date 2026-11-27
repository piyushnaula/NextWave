import { z } from 'zod';
import { MediaPurpose } from '../enums';

/**
 * File types the server can actually verify: extension → accepted MIME types + magic bytes.
 * An extension the admin allows but that is not listed here is still refused, because we
 * could not check that the bytes match the name.
 */
export const FILE_KINDS: Record<string, { mimes: string[]; kind: string; magic: { offset: number; bytes: number[] }[] }> = {
  jpg: { mimes: ['image/jpeg'], kind: 'img', magic: [{ offset: 0, bytes: [0xff, 0xd8, 0xff] }] },
  jpeg: { mimes: ['image/jpeg'], kind: 'img', magic: [{ offset: 0, bytes: [0xff, 0xd8, 0xff] }] },
  png: { mimes: ['image/png'], kind: 'img', magic: [{ offset: 0, bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] }] },
  pdf: { mimes: ['application/pdf'], kind: 'pdf', magic: [{ offset: 0, bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] }] },
  mp4: { mimes: ['video/mp4'], kind: 'video', magic: [{ offset: 4, bytes: [0x66, 0x74, 0x79, 0x70] }] },
  docx: {
    mimes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    kind: 'doc',
    magic: [{ offset: 0, bytes: [0x50, 0x4b, 0x03, 0x04] }],
  },
  pptx: {
    mimes: ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
    kind: 'ppt',
    magic: [{ offset: 0, bytes: [0x50, 0x4b, 0x03, 0x04] }],
  },
  zip: { mimes: ['application/zip', 'application/x-zip-compressed'], kind: 'zip', magic: [{ offset: 0, bytes: [0x50, 0x4b, 0x03, 0x04] }] },
};

export const fileExtension = (fileName: string) => {
  const i = fileName.lastIndexOf('.');
  return i < 0 ? '' : fileName.slice(i + 1).toLowerCase();
};

export const fileKind = (fileName: string) => FILE_KINDS[fileExtension(fileName)]?.kind ?? 'file';

export const uploadUrlSchema = z.object({
  fileName: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .refine((s) => !/[\\/\u0000-\u001f]/.test(s), 'Invalid file name.'),
  mimeType: z.string().trim().min(3).max(120),
  size: z.number().int().min(1).max(50 * 1024 * 1024),
  purpose: z.nativeEnum(MediaPurpose),
});
export type UploadUrlInput = z.infer<typeof uploadUrlSchema>;

export interface UploadUrlResponse {
  mediaId: string;
  uploadUrl: string;
  /** Headers the browser must send with the PUT (content type is part of the signature). */
  headers: Record<string, string>;
}

export interface MediaInfo {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  status: 'UPLOADING' | 'READY' | 'BLOCKED';
  kind: string;
  blockedReason: string | null;
}
