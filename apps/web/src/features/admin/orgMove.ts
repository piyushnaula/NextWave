/**
 * Where a unit can be moved in the org tree. The level rules (course under the university or a
 * course, no mixing, no cycles, depth) come from @nextwave/shared `placementError`, the same function
 * the API enforces; this adds readable labels and the name-clash check.
 */
import { courseChainLabel, placementError, type OrgTreeNode, type OrgUnitType } from '@nextwave/shared';

export type UnitType = OrgUnitType;
export type MoveNode = OrgTreeNode;

export interface MoveTarget {
  id: string;
  /** Readable place, e.g. "B.Tech ECE · 2023" (never the internal path). */
  label: string;
  /** Set when the move would be refused: the target already has a unit with the same short name. */
  blocked: string | null;
}

/** Same rule as the API's path slug: two units clash when their short names slug the same. */
export const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'unit';

/** "B.Tech › ECE · 2023 · A": the course chain, then year and section short names. */
export function placeLabel(node: MoveNode, byId: Map<string, MoveNode>): string {
  const tail: string[] = [];
  let cur: MoveNode | undefined = node;
  for (; cur && (cur.type === 'YEAR' || cur.type === 'SECTION'); cur = cur.parentId ? byId.get(cur.parentId) : undefined) tail.unshift(cur.shortName || cur.name);
  if (!cur) return tail.join(' · ') || node.name;
  if (cur.type === 'UNIVERSITY') return [cur.name, ...tail].join(' · ');
  return [courseChainLabel(cur.id, byId), ...tail].join(' · ');
}

/** Every place the unit may move to (not where it is now), readable and sorted. */
export function moveTargets(unit: MoveNode, nodes: MoveNode[]): MoveTarget[] {
  if (unit.type === 'UNIVERSITY') return [];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const key = slug(unit.shortName || unit.name);
  return nodes
    .filter((p) => p.id !== unit.parentId && placementError(unit.type, unit.id, p, nodes) === null)
    .map((p) => {
      const clash = nodes.find((c) => c.parentId === p.id && c.id !== unit.id && slug(c.shortName || c.name) === key);
      return { id: p.id, label: placeLabel(p, byId), blocked: clash ? `already has ${clash.name}` : null };
    })
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
}
