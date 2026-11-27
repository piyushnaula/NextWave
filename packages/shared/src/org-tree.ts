/**
 * Org tree placement rules, shared by the API (enforcement) and the web (Move / Add choices).
 * Design 08 / ADR-0007: University → Course (→ Course …) → Year → Section.
 *  - a course sits under the university or another course, at most ORG_MAX_COURSE_DEPTH levels deep;
 *  - a course holds sub-courses or years, never both;
 *  - a year sits under a course, a section under a year; the university never moves.
 * Pure functions over the live (non-archived) units of one org: the tree has hundreds of rows.
 */
export type OrgUnitType = 'UNIVERSITY' | 'COURSE' | 'YEAR' | 'SECTION';

export interface OrgTreeNode {
  id: string;
  parentId: string | null;
  type: OrgUnitType;
  name: string;
  shortName: string;
}

/** What labelling needs: any unit row whose `type` is one of the unit type names. */
export interface LabelNode {
  id: string;
  parentId: string | null;
  type: string;
  name: string;
}

export const ORG_MAX_COURSE_DEPTH = 3;

const ALLOWED_PARENT: Record<OrgUnitType, OrgUnitType[]> = {
  UNIVERSITY: [],
  COURSE: ['UNIVERSITY', 'COURSE'],
  YEAR: ['COURSE'],
  SECTION: ['YEAR'],
};

const WHERE: Record<OrgUnitType, string> = {
  UNIVERSITY: 'The university cannot be moved.',
  COURSE: 'A course goes under the university or another course.',
  YEAR: 'A year goes under a course.',
  SECTION: 'A section goes under a year.',
};

type ById = ReadonlyMap<string, OrgTreeNode>;
const index = (nodes: readonly OrgTreeNode[]): ById => new Map(nodes.map((n) => [n.id, n]));

/** True when `nodeId` is `ancestorId` or sits somewhere below it. */
function isWithin(nodeId: string, ancestorId: string, byId: ById): boolean {
  for (let cur = byId.get(nodeId); cur; cur = cur.parentId ? byId.get(cur.parentId) : undefined) if (cur.id === ancestorId) return true;
  return false;
}

/** Course levels from `node` up to the university, counting `node` itself when it is a course. */
function courseLevelsAbove(node: OrgTreeNode, byId: ById): number {
  let n = 0;
  for (let cur: OrgTreeNode | undefined = node; cur; cur = cur.parentId ? byId.get(cur.parentId) : undefined) if (cur.type === 'COURSE') n++;
  return n;
}

/** Course levels in a course's subtree, the course included (a course without sub-courses = 1). */
function courseHeight(courseId: string, nodes: readonly OrgTreeNode[]): number {
  const subs = nodes.filter((n) => n.parentId === courseId && n.type === 'COURSE');
  return 1 + Math.max(0, ...subs.map((s) => courseHeight(s.id, nodes)));
}

/**
 * Why a unit of `type` (the existing unit `unitId`, or a new one when null) cannot go under `parent`,
 * or null when it can. Name clashes are checked separately (the API compares paths).
 */
export function placementError(type: OrgUnitType, unitId: string | null, parent: OrgTreeNode, nodes: readonly OrgTreeNode[]): string | null {
  if (!ALLOWED_PARENT[type].includes(parent.type)) return WHERE[type];
  const byId = index(nodes);
  if (unitId && isWithin(parent.id, unitId, byId)) return `${byId.get(unitId)?.name ?? 'A unit'} cannot go inside itself.`;
  const siblings = nodes.filter((n) => n.parentId === parent.id && n.id !== unitId);
  if (parent.type === 'COURSE') {
    if (type === 'COURSE' && siblings.some((n) => n.type === 'YEAR')) return `${parent.name} holds years, so it cannot also hold courses.`;
    if (type === 'YEAR' && siblings.some((n) => n.type === 'COURSE')) return `${parent.name} holds courses, so its years go inside one of them.`;
  }
  if (type === 'COURSE') {
    const height = unitId ? courseHeight(unitId, nodes) : 1;
    if (courseLevelsAbove(parent, byId) + height > ORG_MAX_COURSE_DEPTH) return `Courses nest at most ${ORG_MAX_COURSE_DEPTH} levels deep.`;
  }
  return null;
}

/** The child types a unit may get next: a course offers whichever of course / year it does not already mix. */
export function allowedChildTypes(parent: OrgTreeNode, nodes: readonly OrgTreeNode[]): OrgUnitType[] {
  return (['COURSE', 'YEAR', 'SECTION'] as const).filter((t) => placementError(t, null, parent, nodes) === null);
}

/**
 * A course as people read it: "B.Tech › ECE" when nested. A sub-course whose name already starts with
 * its parent's name keeps just its own ("B.Tech ECE", not "B.Tech › B.Tech ECE").
 */
export function courseChainLabel(courseId: string, nodes: readonly LabelNode[] | ReadonlyMap<string, LabelNode>): string {
  const byId: ReadonlyMap<string, LabelNode> = nodes instanceof Map ? nodes : new Map((nodes as readonly LabelNode[]).map((n) => [n.id, n]));
  const chain: string[] = [];
  for (let cur = byId.get(courseId); cur && cur.type === 'COURSE'; cur = cur.parentId ? byId.get(cur.parentId) : undefined) chain.unshift(cur.name);
  const out: string[] = [];
  for (const name of chain) {
    const prev = out.at(-1);
    if (prev && name.toLowerCase().startsWith(prev.toLowerCase())) out[out.length - 1] = name;
    else out.push(name);
  }
  return out.join(' › ');
}
