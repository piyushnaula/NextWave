import { CanvasAction, CanvasMode, CanvasRejectReason } from '@nextwave/shared';

/** What the server already knows about an element (null for a brand-new element). */
export interface StoredElementMeta {
  ownerId: string;
  version: number;
  isDeleted: boolean;
}

/** The fields of an incoming Excalidraw element that the rules look at. */
export interface IncomingElement {
  id: string;
  version: number;
  isDeleted: boolean;
  customData?: { authorId?: unknown } | null;
}

export interface DecideContext {
  actorId: string;
  hostId: string;
  mode: CanvasMode;
  /** actor is on the board's blocked list */
  blocked: boolean;
}

export type ElementAction =
  | typeof CanvasAction.CREATE
  | typeof CanvasAction.UPDATE
  | typeof CanvasAction.DELETE
  | typeof CanvasAction.RESTORE;

export type Decision =
  | { accept: true; action: ElementAction }
  | { accept: false; reason: CanvasRejectReason; action?: ElementAction };

/** Who may create new elements in a mode. Blocked users are handled before this. */
export function canCreate(mode: CanvasMode, isHost: boolean): boolean {
  return isHost || mode !== CanvasMode.HOST_ONLY;
}

/**
 * Permission table (docs/nextwave.md §12.5):
 *
 * | Action                | HOST_ONLY | DRAW_ALL_EDIT_OWN | ALL_FULL         |
 * |-----------------------|-----------|-------------------|------------------|
 * | Update/Delete own     | Host      | Everyone          | Everyone         |
 * | Update/Delete other's | Host      | Host only         | Everyone         |
 * | Restore               | Host      | Host or owner     | Host or owner    |
 */
export function canApply(
  action: ElementAction,
  mode: CanvasMode,
  isHost: boolean,
  isOwner: boolean,
): boolean {
  if (isHost) return true;
  if (mode === CanvasMode.HOST_ONLY) return false;
  switch (action) {
    case CanvasAction.CREATE:
      return true;
    case CanvasAction.RESTORE:
      return isOwner;
    case CanvasAction.UPDATE:
    case CanvasAction.DELETE:
      return mode === CanvasMode.ALL_FULL || isOwner;
  }
}

/** Erase and restore are just flips of `isDeleted`; everything else is an update (move, resize, recolor, text). */
export function detectAction(
  stored: StoredElementMeta | null,
  incoming: IncomingElement,
): ElementAction {
  if (!stored) return CanvasAction.CREATE;
  if (!stored.isDeleted && incoming.isDeleted) return CanvasAction.DELETE;
  if (stored.isDeleted && !incoming.isDeleted) return CanvasAction.RESTORE;
  return CanvasAction.UPDATE;
}

function claimedAuthor(incoming: IncomingElement): string | null {
  const a = incoming.customData?.authorId;
  return typeof a === 'string' ? a : null;
}

/**
 * The server's single judgement for one incoming element. Order matters and mirrors the spec:
 * blocked → new element (draw permission, honest author) → stale version → owner immutable →
 * action → permission. Pure: no I/O, so the full matrix is unit-tested.
 */
export function decide(
  stored: StoredElementMeta | null,
  incoming: IncomingElement,
  ctx: DecideContext,
): Decision {
  const isHost = ctx.actorId === ctx.hostId;

  if (ctx.blocked && !isHost) return { accept: false, reason: CanvasRejectReason.BLOCKED };

  if (!stored) {
    if (!canCreate(ctx.mode, isHost))
      return {
        accept: false,
        reason: CanvasRejectReason.NO_DRAW_PERMISSION,
        action: CanvasAction.CREATE,
      };
    // The client tags new elements with its user id; it must be the real actor (never trusted alone).
    if (claimedAuthor(incoming) !== ctx.actorId)
      return { accept: false, reason: CanvasRejectReason.BAD_AUTHOR, action: CanvasAction.CREATE };
    return { accept: true, action: CanvasAction.CREATE };
  }

  // Someone else changed it first: first writer wins, the loser gets the winner's copy back.
  if (!(incoming.version > stored.version))
    return { accept: false, reason: CanvasRejectReason.STALE };

  // Ownership can never be rewritten by a client.
  if (claimedAuthor(incoming) !== stored.ownerId)
    return { accept: false, reason: CanvasRejectReason.BAD_AUTHOR };

  const action = detectAction(stored, incoming);
  if (!canApply(action, ctx.mode, isHost, stored.ownerId === ctx.actorId)) {
    return { accept: false, reason: CanvasRejectReason.NO_PERMISSION, action };
  }
  return { accept: true, action };
}
