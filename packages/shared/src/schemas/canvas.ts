import { z } from 'zod';
import { CanvasMode } from '../enums';
import { uuid } from './common';

export const CANVAS_LIMITS = {
  elementsPerMessage: 200,
  elementBytes: 64 * 1024,
  messageBytes: 512 * 1024,
  elementsPerBoard: 5000,
  updatesPerSecond: 20,
  pointersPerSecond: 30,
  restoreBatch: 500,
} as const;

/** Phase 1 tools: no images, embeds or frames (spec §12.5: images later, through the media upload). */
export const CANVAS_ELEMENT_TYPES = [
  'rectangle',
  'ellipse',
  'diamond',
  'arrow',
  'line',
  'freedraw',
  'text',
] as const;

/** The smallest integer part is reserved by `fractional-indexing` and is never a valid key. */
const RESERVED_SMALLEST_KEY = `A${'0'.repeat(26)}`;

/**
 * True when `key` is a well-formed Excalidraw z-order key (`fractional-indexing` 3.2, base 62:
 * "a0", "a1V", "Zz"). Mirrors that library's `validateOrderKey`: a letter head whose position
 * fixes the integer part's length ('a' → 2 chars, 'b' → 3, 'Z' → 2, 'Y' → 3), digits from the
 * base-62 alphabet only, and no trailing '0' in the fractional part.
 *
 * Excalidraw's own `isValidFractionalIndex` only checks ordering; a malformed key such as "b0"
 * passes that check, becomes a neighbour bound, and makes `generateNKeysBetween` throw inside
 * `restore`, which leaves every client on "Loading scene…". Null/missing is fine: Excalidraw
 * generates a fresh key for those.
 */
export function isFractionalIndexKey(key: unknown): key is string {
  if (typeof key !== 'string' || !/^[A-Za-z][0-9A-Za-z]*$/.test(key)) return false;
  if (key === RESERVED_SMALLEST_KEY) return false;
  const head = key.charCodeAt(0);
  const integerLength =
    key[0]! >= 'a' ? head - 'a'.charCodeAt(0) + 2 : 'Z'.charCodeAt(0) - head + 2;
  if (key.length < integerLength) return false;
  return !key.slice(integerLength).endsWith('0');
}

/** `index` is absent, null, or a well-formed key (anything else would break `restore`). */
export function hasUsableIndex(el: object): boolean {
  const index = (el as { index?: unknown }).index;
  return index == null || isFractionalIndexKey(index);
}

/**
 * The element with a malformed `index` replaced by null so Excalidraw regenerates it. Returns the
 * same object when there is nothing to fix.
 */
export function withUsableIndex<T extends object>(el: T): T {
  return hasUsableIndex(el) ? el : { ...el, index: null };
}

/**
 * One Excalidraw element as sent by the client. Only the fields the rules read are typed;
 * the rest passes through (size-capped on the server) so the drawing survives round trips.
 */
export const canvasElementSchema = z
  .object({
    id: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[\w-]+$/),
    type: z.enum(CANVAS_ELEMENT_TYPES),
    version: z.number().int().min(1).max(1_000_000_000),
    isDeleted: z.boolean(),
    customData: z
      .object({ authorId: z.string().max(64).optional() })
      .passthrough()
      .nullable()
      .optional(),
  })
  .passthrough();
export type CanvasElementInput = z.infer<typeof canvasElementSchema>;

export const canvasJoinSchema = z.object({ meetingId: uuid });
export const canvasUpdateSchema = z.object({
  meetingId: uuid,
  elements: z.array(canvasElementSchema).min(1).max(CANVAS_LIMITS.elementsPerMessage),
});
export const canvasPointerSchema = z.object({
  meetingId: uuid,
  x: z.number().finite(),
  y: z.number().finite(),
});
export const canvasModeSchema = z.object({ meetingId: uuid, mode: z.nativeEnum(CanvasMode) });
export const canvasUserSchema = z.object({ meetingId: uuid, userId: uuid });
export const canvasRestoreSchema = z.object({
  meetingId: uuid,
  elementIds: z.array(z.string().min(1).max(64)).min(1).max(CANVAS_LIMITS.restoreBatch),
});

export const canvasActivityQuery = z.object({
  filter: z.enum(['all', 'undone']).default('all'),
  beforeSeq: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(60),
});

// ── responses ──

/** Excalidraw element as stored/broadcast (opaque beyond the typed fields). */
export type CanvasElement = CanvasElementInput & Record<string, unknown>;

/** `canvas:host_open` payload; students in the video view are asked to open the canvas. */
export interface CanvasHostOpen {
  meetingId: string;
  open: boolean;
  hostName: string | null;
}

export interface CanvasState {
  boardId: string;
  meetingId: string;
  title: string;
  hostId: string;
  hostName: string;
  mode: CanvasMode;
  seq: number;
  elements: CanvasElement[];
  blocked: string[];
  /** Display names of everyone who owns an element or is in the meeting (for author tags). */
  people: Record<string, string>;
  lastClear: { seq: number; count: number } | null;
}

export interface CanvasUpdateAck {
  accepted: { id: string; version: number; seq: number }[];
  /** Server copies the client must take back (rejected changes), with the reason per element. */
  reverts: { element: CanvasElement; reason: string; ownerId: string | null }[];
  dropped: boolean;
}

export interface CanvasElementInfo {
  id: string;
  type: string;
  version: number;
  isDeleted: boolean;
  owner: { id: string; name: string };
  lastEditor: { id: string; name: string; at: string };
  blockedTries: { count: number; names: string[] };
}

export interface CanvasActivityRow {
  seq: number;
  at: string;
  action: string;
  /** Badge word: undone / create / erase / update / block / unblock / restore / mode / clear. */
  badge: string;
  text: string;
  actorId: string;
}

export interface CanvasErasedGroup {
  key: string;
  elementIds: string[];
  what: string;
  meta: string;
  at: string;
}

export interface CanvasStats {
  changes: number;
  elements: number;
  erased: number;
  undone: number;
  blocked: number;
}

export interface CanvasPerson {
  userId: string;
  name: string;
  blocked: boolean;
}
