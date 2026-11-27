/**
 * Client-side sync helpers (pure). The web wrapper uses them to send only what changed and to
 * merge remote elements without echo loops or clobbering what the user is drawing right now.
 */

export interface VersionedElement {
  id: string;
  version: number;
  /** Excalidraw's fractional z-order key (absent on very old elements). */
  index?: string | null;
}

/**
 * Excalidraw orders the scene by fractional `index` (ties broken by id) and "repairs" any element
 * whose position disagrees with its index by giving it a new one - which bumps its version and
 * makes it look edited. Keeping the merged list in index order avoids those phantom edits.
 * Elements without an index keep their relative order after the indexed ones.
 */
export function orderByIndex<E extends VersionedElement>(elements: readonly E[]): E[] {
  const indexed = elements.filter((e) => typeof e.index === 'string');
  const rest = elements.filter((e) => typeof e.index !== 'string');
  indexed.sort((a, b) =>
    a.index! < b.index! ? -1 : a.index! > b.index! ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  return [...indexed, ...rest];
}

/** Elements whose version grew since we last sent or received them (spec §12.5 client step 3). */
export function changedSince<E extends VersionedElement>(
  elements: readonly E[],
  known: ReadonlyMap<string, number>,
): E[] {
  return elements.filter((el) => el.version > (known.get(el.id) ?? -1));
}

/**
 * Merge remote elements into the local scene:
 * - keep the remote copy only when its version is higher (or `force` for server reverts / full state),
 * - never replace the element the user is actively editing (unless forced by a revert),
 * - returns the merged list (in fractional-index order, see `orderByIndex`) plus the ids that
 *   changed so callers can update `known` BEFORE calling updateScene (prevents re-sending them =
 *   echo loop, client step 6).
 */
export function mergeRemote<E extends VersionedElement>(
  local: readonly E[],
  remote: readonly E[],
  opts: { editingId?: string | null; force?: boolean } = {},
): { elements: E[]; applied: E[] } {
  const byId = new Map(local.map((e) => [e.id, e] as const));
  const applied: E[] = [];
  for (const r of remote) {
    const l = byId.get(r.id);
    if (!opts.force && r.id === opts.editingId) continue;
    if (opts.force || !l || r.version > l.version) {
      byId.set(r.id, r);
      applied.push(r);
    }
  }
  // Preserve local order, append new ones at the end (z-order of new elements = arrival order).
  const seen = new Set<string>();
  const out: E[] = [];
  for (const e of local) {
    out.push(byId.get(e.id)!);
    seen.add(e.id);
  }
  for (const r of remote)
    if (!seen.has(r.id) && byId.get(r.id) === r) {
      out.push(r);
      seen.add(r.id);
    }
  return { elements: orderByIndex(out), applied };
}

/** Gap detection on server sequence numbers (spec §12.5 "Gap check"). */
export function detectGap(
  lastSeq: number,
  incomingSeq: number,
): { gap: boolean; from: number; to: number } {
  return { gap: incomingSeq > lastSeq + 1, from: lastSeq + 1, to: incomingSeq - 1 };
}
