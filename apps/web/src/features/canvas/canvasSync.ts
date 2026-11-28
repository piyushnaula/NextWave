import { decide } from '@nextwave/canvas-core';
import { CANVAS_ELEMENT_TYPES } from '@nextwave/shared';
import type { CanvasElement, CanvasMode, CanvasRejectReason } from '@nextwave/shared';

/**
 * Pure client-side sync helpers (unit-tested). The server is the judge; the client uses the same
 * canvas-core rules only to undo a forbidden edit instantly instead of waiting a round trip.
 */

export interface LocalElement {
  id: string;
  type: string;
  version: number;
  isDeleted: boolean;
  customData?: { authorId?: unknown } | null;
  [k: string]: unknown;
}

export interface Ctx {
  me: string;
  hostId: string;
  mode: CanvasMode;
  blocked: boolean;
}

export interface Prepared {
  /** Elements to send, each tagged with its (server-known) owner. */
  send: CanvasElement[];
  /** Local edits the rules forbid: put the server copy back now. */
  revert: { element: CanvasElement; reason: CanvasRejectReason; ownerId: string | null }[];
}

/**
 * Splits locally changed elements into "send" and "revert". New elements are claimed by me;
 * existing ones keep the owner the server told us (never what the scene object happens to carry).
 */
export function prepareChanges(
  changed: readonly LocalElement[],
  server: ReadonlyMap<string, CanvasElement>,
  owners: ReadonlyMap<string, string>,
  ctx: Ctx,
): Prepared {
  const out: Prepared = { send: [], revert: [] };
  for (const el of changed) {
    const stored = server.get(el.id) ?? null;
    const ownerId = stored ? (owners.get(el.id) ?? null) : ctx.me;
    const tagged = {
      ...el,
      customData: { ...(el.customData ?? {}), authorId: ownerId ?? undefined },
    } as unknown as CanvasElement;
    // A new element that was created and erased before we ever sent it: nothing to do.
    if (!stored && el.isDeleted) continue;
    const d = decide(
      stored && ownerId ? { ownerId, version: stored.version, isDeleted: stored.isDeleted } : null,
      tagged,
      { actorId: ctx.me, hostId: ctx.hostId, mode: ctx.mode, blocked: ctx.blocked },
    );
    if (d.accept) out.send.push(tagged);
    else if (d.reason !== 'STALE')
      out.revert.push({
        element: stored ?? ({ ...tagged, isDeleted: true } as CanvasElement),
        reason: d.reason,
        ownerId,
      });
    // STALE locally means we are behind: let the server decide and send the newest copy back.
    else out.send.push(tagged);
  }
  return out;
}

/**
 * Excalidraw also changes elements by itself (text re-measured after a font loads, bindings
 * fixed up). Those still get reverted when the rules forbid them, but only something the user
 * actually did - a new drawing, an erase/restore, or an edit to what they selected - earns a toast.
 */
export function isUserAction(
  local: { id: string; isDeleted: boolean },
  stored: { isDeleted: boolean } | null,
  ui: { selected: Readonly<Record<string, boolean>>; editingId: string | null },
): boolean {
  if (!stored || local.isDeleted !== stored.isDeleted) return true;
  return !!ui.selected[local.id] || ui.editingId === local.id;
}

/** How long after a full state Excalidraw's own tidy-up (fonts, bindings) is absorbed. */
export const SETTLE_MS = 5000;

/**
 * Right after the board loads, Excalidraw normalises what it was given (re-measures text once
 * fonts load, repairs arrow bindings) and bumps versions. Until the user touches the board those
 * are our baseline, not edits: sending them would log "You changed Aman's arrow" for nothing
 * (host) or bounce off the rules (students).
 */
export function absorbAsBaseline(loadedAt: number, lastInputAt: number, now: number): boolean {
  return lastInputAt < loadedAt && now - loadedAt < SETTLE_MS;
}

/**
 * After a reconnect the server sends the whole board again. Replacing the scene with it wiped
 * whatever was drawn while offline. These local elements survive the re-join, and the next flush
 * sends them:
 * - never seen by the server (not in the new state and not in what it had told us before):
 *   drawn while offline, or sent in a message that got lost;
 * - mine and newer than the server's copy: my own unsent edit or erase.
 * Everything else takes the server's copy - other people's drawings we edited offline, and
 * elements the server had before but no longer lists, cannot be told from stale data here.
 */
export function keepOnRejoin<L extends { id: string; version: number }>(
  local: readonly L[],
  fresh: ReadonlyMap<string, CanvasElement>,
  before: ReadonlyMap<string, CanvasElement>,
  me: string,
): L[] {
  return local.filter((l) => {
    const s = fresh.get(l.id);
    if (!s) return !before.has(l.id);
    const owner = (s.customData as { authorId?: unknown } | null | undefined)?.authorId;
    return owner === me && l.version > s.version;
  });
}

/** Delay before retry number `n` (1-based): doubles from `baseMs`, never above `maxMs`. */
export const backoffMs = (n: number, baseMs: number, maxMs: number) =>
  Math.min(baseMs * 2 ** Math.max(0, n - 1), maxMs);

const SUPPORTED = new Set<string>(CANVAS_ELEMENT_TYPES);

/**
 * Excalidraw keyboard shortcuts can still create element types the class board does not take
 * (frames, embeds, images). The server would refuse the whole message, so split them off first.
 */
export function splitSupported<E extends { type: string }>(
  changed: readonly E[],
): { ok: E[]; unsupported: E[] } {
  const ok: E[] = [];
  const unsupported: E[] = [];
  for (const e of changed) (SUPPORTED.has(e.type) ? ok : unsupported).push(e);
  return { ok, unsupported };
}

const PALETTE = [
  '#3d44f0',
  '#0f9d77',
  '#e39b0b',
  '#8a4dff',
  '#c63b20',
  '#0b6e9e',
  '#b8336a',
  '#5c7c13',
];

/** Stable per-person colour (the host is always ink). */
export function colorFor(userId: string, hostId: string): string {
  if (userId === hostId) return '#15161c';
  let h = 0;
  for (let i = 0; i < userId.length; i++) h = (h * 31 + userId.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length]!;
}

export const firstName = (name: string | undefined) =>
  (name ?? 'Someone').replace(/^(dr|prof|mr|ms|mrs)\.?\s+/i, '').split(/\s+/)[0] ?? 'Someone';

const TYPE_WORD: Record<string, string> = {
  rectangle: 'box',
  ellipse: 'ellipse',
  diamond: 'diamond',
  arrow: 'arrow',
  line: 'line',
  freedraw: 'drawing',
  text: 'text',
};

/** Toast copy per reason (StudentCanvas / MeetingCanvas designs). */
export function revertMessage(
  reason: string,
  ownerName: string | null,
  type: string,
  ctx: { isHostView: boolean; actorName?: string },
): string {
  const thing = `${ownerName ? `${firstName(ownerName)}’s` : 'this'} ${TYPE_WORD[type] ?? 'element'}`;
  switch (reason) {
    case 'NO_PERMISSION':
      return ctx.isHostView && ctx.actorName
        ? `${firstName(ctx.actorName)} tried to change ${thing}. Only the owner or host can change it.`
        : `This is ${thing}. Only the owner or host can change it.`;
    case 'BLOCKED':
    case 'NO_DRAW_PERMISSION':
      return ctx.isHostView && ctx.actorName
        ? `${firstName(ctx.actorName)} tried to draw but cannot right now.`
        : 'You cannot change the board right now.';
    case 'STALE':
      return 'Someone changed this at the same moment. You now see their version.';
    case 'TOO_LARGE':
      return 'That drawing is too large to share.';
    case 'BAD_INDEX':
      return 'That drawing could not be shared (its layer order was broken). Try drawing it again.';
    case 'UNSUPPORTED':
      return 'That tool is not available on the class board.';
    default:
      return 'That change was undone.';
  }
}
