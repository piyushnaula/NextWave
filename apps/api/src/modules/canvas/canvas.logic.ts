import {
  CANVAS_LIMITS,
  CanvasActivityRow,
  CanvasElement,
  CanvasErasedGroup,
  CanvasMode,
  hasUsableIndex,
} from '@nextwave/shared';

/** Pure canvas helpers (no I/O, unit-tested). */

export const MODE_SENTENCE: Record<CanvasMode, string> = {
  HOST_ONLY: 'Host only',
  DRAW_ALL_EDIT_OWN: 'Everyone draws, edit own only',
  ALL_FULL: 'Everyone full',
};

const TYPE_WORD: Record<string, string> = {
  rectangle: 'box',
  ellipse: 'ellipse',
  diamond: 'diamond',
  arrow: 'arrow',
  line: 'line',
  freedraw: 'stroke',
  text: 'text',
};
export const typeWord = (t: string) => TYPE_WORD[t] ?? 'element';
const PLURAL: Record<string, string> = {
  rectangle: 'boxes',
  ellipse: 'ellipses',
  diamond: 'diamonds',
  arrow: 'arrows',
  line: 'lines',
  freedraw: 'freehand strokes',
  text: 'texts',
};

/** Why `sanitizeElement` refused an element the rules accepted (logged and sent back as the reason). */
export type SanitizeRefusal = 'TOO_LARGE' | 'BAD_INDEX';

export type Sanitized =
  { ok: true; element: CanvasElement } | { ok: false; reason: SanitizeRefusal };

/**
 * What the server stores for an accepted element: the owner is stamped by the server (never
 * taken from the client), links must be plain http(s), and oversized elements are refused.
 * A malformed z-order `index` is refused too: stored, it would stop every client loading the
 * board (Excalidraw's restore throws on it). Null/missing is kept; Excalidraw fills it in.
 */
export function sanitizeElement(el: CanvasElement, ownerId: string): Sanitized {
  if (!hasUsableIndex(el)) return { ok: false, reason: 'BAD_INDEX' };
  const copy: CanvasElement = {
    ...el,
    customData: { ...(el.customData ?? {}), authorId: ownerId },
  };
  const link = (copy as { link?: unknown }).link;
  if (link != null && !(typeof link === 'string' && /^https?:\/\/[^\s"<>]{1,2000}$/i.test(link)))
    (copy as { link?: unknown }).link = null;
  delete (copy as { fileId?: unknown }).fileId;
  cleanStrings(copy);
  if (JSON.stringify(copy).length > CANVAS_LIMITS.elementBytes)
    return { ok: false, reason: 'TOO_LARGE' };
  return { ok: true, element: copy };
}

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
/** Text Postgres can store in jsonb: no NUL and no half surrogate pairs. */
export function pgSafe(text: string): string {
  return text.replace(/\u0000/g, '').replace(LONE_SURROGATE, '\uFFFD');
}
/** Applies pgSafe to every string inside an element, in place (elements are plain JSON). */
function cleanStrings(node: unknown, depth = 0): void {
  if (!node || typeof node !== 'object' || depth > 8) return;
  const rec = node as Record<string, unknown>;
  for (const k of Object.keys(rec)) {
    const v = rec[k];
    if (typeof v === 'string') rec[k] = pgSafe(v);
    else cleanStrings(v, depth + 1);
  }
}

/** Short human label: "Text “2NF?”", "box", "arrow". */
export function elementLabel(el: { type: string; text?: unknown }): string {
  if (el.type === 'text' && typeof el.text === 'string' && el.text.trim()) {
    const t = el.text.trim().replace(/\s+/g, ' ');
    // Cut by code point: slicing UTF-16 units can split an emoji into half a character, which
    // Postgres refuses to store as JSON (and then every later flush of the board fails).
    const chars = Array.from(pgSafe(t));
    return `text “${chars.length > 40 ? `${chars.slice(0, 39).join('')}…` : chars.join('')}”`;
  }
  return typeWord(el.type);
}

export interface LogRow {
  seq: number;
  at: Date;
  action: string;
  actorId: string;
  elementId: string | null;
  version: number | null;
  reason: string | null;
  data: Record<string, unknown> | null;
}

const BADGE: Record<string, string> = {
  REJECTED: 'undone',
  CREATE: 'create',
  DELETE: 'erase',
  UPDATE: 'update',
  RESTORE: 'restore',
  BLOCK_USER: 'block',
  UNBLOCK_USER: 'unblock',
  MODE_CHANGE: 'mode',
  CLEAR: 'clear',
  UNDO_CLEAR: 'restore',
};

const VERB: Record<string, string> = {
  UPDATE: 'change',
  DELETE: 'erase',
  RESTORE: 'restore',
  CREATE: 'draw',
};

/**
 * Activity sentences, newest first. Bursts of erases by one person within a minute become one
 * row ("Rahul Negi erased 12 of his own strokes"); everything else is one row per change.
 */
export function renderActivity(
  rows: LogRow[],
  names: (id: string | null | undefined) => string,
  viewerId: string,
): CanvasActivityRow[] {
  const who = (id: string | null | undefined) => (id === viewerId ? 'You' : names(id));
  const whose = (ownerId: unknown, actorId: string) =>
    ownerId === actorId
      ? actorId === viewerId
        ? 'your own'
        : 'their own'
      : ownerId === viewerId
        ? 'your'
        : `${names(ownerId as string)}’s`;
  const sorted = [...rows].sort((a, b) => b.seq - a.seq);
  const out: CanvasActivityRow[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const r = sorted[i]!;
    const d = r.data ?? {};
    const type = typeWord(String(d.type ?? ''));
    let text: string;
    switch (r.action) {
      case 'DELETE': {
        // Merge older consecutive erases by the same actor within 60 s.
        let j = i;
        const owners = [d.ownerId];
        while (
          j + 1 < sorted.length &&
          sorted[j + 1]!.action === 'DELETE' &&
          sorted[j + 1]!.actorId === r.actorId &&
          r.at.getTime() - sorted[j + 1]!.at.getTime() <= 60_000
        ) {
          j++;
          owners.push(sorted[j]!.data?.ownerId);
        }
        const n = j - i + 1;
        const allOwn = owners.every((o) => o === r.actorId);
        text =
          n === 1
            ? `${who(r.actorId)} erased ${whose(d.ownerId, r.actorId)} ${type}`
            : `${who(r.actorId)} erased ${n}${allOwn ? ` of ${r.actorId === viewerId ? 'your' : 'their'} own` : ''} elements`;
        i = j;
        break;
      }
      case 'CREATE':
        text = `${who(r.actorId)} added ${typeof d.label === 'string' && d.label.startsWith('text') ? d.label : `a ${type}`}`;
        break;
      case 'UPDATE':
        text = `${who(r.actorId)} changed ${whose(d.ownerId, r.actorId)} ${type}${typeof d.fromVersion === 'number' && r.version ? ` (v${d.fromVersion} → v${r.version})` : ''}`;
        break;
      case 'RESTORE':
        text = `${who(r.actorId)} restored ${d.count ?? 1} element${d.count === 1 || d.count == null ? '' : 's'}`;
        break;
      case 'CLEAR':
        text = `${who(r.actorId)} cleared the board (${d.count ?? 0} hidden, snapshot saved)`;
        break;
      case 'UNDO_CLEAR':
        text = `${who(r.actorId)} undid the clear (${d.count ?? 0} back)`;
        break;
      case 'MODE_CHANGE':
        text = `${who(r.actorId)} set mode to ${MODE_SENTENCE[d.mode as CanvasMode] ?? String(d.mode)}`;
        break;
      case 'BLOCK_USER':
        text = `${who(r.actorId)} stopped ${who(d.userId as string)} from drawing`;
        break;
      case 'UNBLOCK_USER':
        text = `${who(r.actorId)} let ${who(d.userId as string)} draw again`;
        break;
      case 'REJECTED': {
        const verb = VERB[String(d.action ?? '')] ?? 'change';
        const target = d.ownerId ? `${whose(d.ownerId, r.actorId)} ${type}` : `a ${type}`;
        text =
          r.reason === 'STALE'
            ? `Two people changed ${target} at once — ${who(r.actorId)} came second (stale)`
            : r.reason === 'BLOCKED'
              ? `${who(r.actorId)} tried to draw while blocked`
              : r.reason === 'NO_DRAW_PERMISSION'
                ? `${who(r.actorId)} tried to draw while only the host could`
                : r.reason === 'BAD_AUTHOR'
                  ? `${who(r.actorId)} sent a change with the wrong owner — ignored`
                  : r.reason === 'BAD_INDEX'
                    ? `${who(r.actorId)} sent ${target} with a broken layer order — ignored`
                    : `${who(r.actorId)} tried to ${verb} ${target} — no permission`;
        break;
      }
      default:
        text = `${who(r.actorId)} · ${r.action.toLowerCase()}`;
    }
    out.push({
      seq: r.seq,
      at: r.at.toISOString(),
      action: r.action,
      badge: BADGE[r.action] ?? r.action.toLowerCase(),
      text,
      actorId: r.actorId,
    });
  }
  return out;
}

export interface ErasedSource {
  id: string;
  type: string;
  text?: unknown;
  ownerId: string;
  deletedBy: string | null;
  at: string;
}

/** Erased elements grouped per (owner, eraser, minute) for the "Erased items" card. */
export function groupErased(
  items: ErasedSource[],
  names: (id: string | null | undefined) => string,
  viewerId: string,
): CanvasErasedGroup[] {
  const groups = new Map<string, ErasedSource[]>();
  for (const it of items) {
    const key = `${it.ownerId}|${it.deletedBy ?? ''}|${it.at.slice(0, 16)}`;
    groups.set(key, [...(groups.get(key) ?? []), it]);
  }
  const short = (id: string | null) => (id === viewerId ? 'you' : (names(id).split(' ')[0] ?? ''));
  const hm = (iso: string) =>
    new Date(iso).toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'Asia/Kolkata',
    });
  return [...groups.entries()]
    .map(([key, list]) => {
      const first = list[0]!;
      const types = new Set(list.map((x) => x.type));
      const what =
        list.length === 1
          ? elementLabel(first).replace(/^./, (c) => c.toUpperCase())
          : types.size === 1
            ? `${list.length} ${PLURAL[first.type] ?? 'elements'}`
            : `${list.length} elements`;
      const latest = list
        .map((x) => x.at)
        .sort()
        .at(-1)!;
      return {
        key,
        elementIds: list.map((x) => x.id),
        what,
        meta: `by ${first.ownerId === viewerId ? 'you' : names(first.ownerId)} · erased by ${short(first.deletedBy)} · ${hm(latest)}`,
        at: latest,
      };
    })
    .sort((a, b) => b.at.localeCompare(a.at));
}

/**
 * Log compaction for Postgres: consecutive UPDATEs of the same element by the same actor within
 * 500 ms keep only the last (dragging produces dozens). Rejections and every other action stay.
 */
export function compactLog<
  T extends { seq: number; action: string; elementId: string | null; actorId: string; at: string },
>(entries: T[], windowMs = 500): T[] {
  const out: T[] = [];
  const sorted = [...entries].sort((a, b) => a.seq - b.seq);
  for (let i = 0; i < sorted.length; i++) {
    const e = sorted[i]!;
    const next = sorted[i + 1];
    const superseded =
      e.action === 'UPDATE' &&
      next &&
      next.action === 'UPDATE' &&
      next.elementId === e.elementId &&
      next.actorId === e.actorId &&
      new Date(next.at).getTime() - new Date(e.at).getTime() <= windowMs;
    if (!superseded) out.push(e);
  }
  return out;
}
