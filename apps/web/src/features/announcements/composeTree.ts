import type { PosterTreeNode } from '@nextwave/shared';

/** Descendants of a node in the flattened (depth-first) poster tree. */
export function descendants(nodes: PosterTreeNode[], id: string): PosterTreeNode[] {
  const i = nodes.findIndex((n) => n.id === id);
  if (i < 0) return [];
  const out: PosterTreeNode[] = [];
  for (let j = i + 1; j < nodes.length && nodes[j]!.depth > nodes[i]!.depth; j++) out.push(nodes[j]!);
  return out;
}

/** Rows covered by a selected ancestor ("Groups below a target get it too"). */
export function impliedIds(nodes: PosterTreeNode[], selected: ReadonlySet<string>): Set<string> {
  const s = new Set<string>();
  for (const id of selected) for (const d of descendants(nodes, id)) s.add(d.id);
  return s;
}

/** Targets actually sent to the server: selected rows that no selected ancestor already covers. */
export function effectiveTargets(nodes: PosterTreeNode[], selected: ReadonlySet<string>): string[] {
  const implied = impliedIds(nodes, selected);
  return [...selected].filter((id) => !implied.has(id));
}

/**
 * Toggle one row. A faculty "year" row (selectAll) flips every permitted section below it;
 * selecting a postable unit drops any explicitly selected descendants it now covers.
 */
export function toggleNode(nodes: PosterTreeNode[], selected: ReadonlySet<string>, n: PosterTreeNode): Set<string> {
  const next = new Set(selected);
  if (n.selectAll) {
    const kids = descendants(nodes, n.id).filter((d) => d.canPost);
    const all = kids.length > 0 && kids.every((k) => next.has(k.id));
    for (const k of kids) {
      if (all) next.delete(k.id);
      else next.add(k.id);
    }
    return next;
  }
  if (!n.canPost) return next;
  if (next.has(n.id)) next.delete(n.id);
  else {
    next.add(n.id);
    for (const d of descendants(nodes, n.id)) next.delete(d.id);
  }
  return next;
}

/** A select-all row reads as checked when every permitted section below it is selected. */
export function isAllSelected(nodes: PosterTreeNode[], selected: ReadonlySet<string>, n: PosterTreeNode): boolean {
  const kids = descendants(nodes, n.id).filter((d) => d.canPost);
  return kids.length > 0 && kids.every((k) => selected.has(k.id));
}
