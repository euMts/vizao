import type { DiagramEdge, DiagramNode, Point } from "./schema";
import { containerTitleRatio } from "./shape-definition";
import { shapes } from "./shapes";
import { type Bounds } from "../geometry/primitives";

export function nodesById(nodes: readonly DiagramNode[]) {
  return new Map(nodes.map((node) => [node.id, node]));
}

export function isContainer(node: DiagramNode) {
  return shapes[node.type].capabilities.container;
}

export function parentChain(nodes: ReadonlyMap<string, DiagramNode>, id: string) {
  const chain: string[] = [];
  const seen = new Set<string>();
  let current = nodes.get(id)?.parentId;
  while (current && !seen.has(current)) {
    seen.add(current);
    chain.push(current);
    current = nodes.get(current)?.parentId;
  }
  return chain;
}

export function descendantsOf(nodes: readonly DiagramNode[], ids: Iterable<string>) {
  const children = new Map<string, DiagramNode[]>();
  for (const node of nodes) {
    if (!node.parentId) continue;
    const list = children.get(node.parentId) ?? [];
    list.push(node);
    children.set(node.parentId, list);
  }
  const result: DiagramNode[] = [];
  const seen = new Set<string>();
  const walk = (id: string) => {
    for (const child of children.get(id) ?? []) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      result.push(child);
      walk(child.id);
    }
  };
  for (const id of ids) walk(id);
  return result;
}

type Membership = { locked: Set<string>; hidden: Set<string> };
let membershipNodes: readonly DiagramNode[] | undefined;
let membership: Membership | undefined;

/** Classify one node list once. Drag previews keep the same list, so repeated checks stay cheap. */
function membershipOf(nodes: readonly DiagramNode[]): Membership {
  if (nodes === membershipNodes && membership) return membership;
  const byId = nodesById(nodes);
  const lockedGroups = new Set<string>();
  const hiddenGroups = new Set<string>();
  for (const node of nodes) {
    if (!node.groupId) continue;
    if (node.locked) lockedGroups.add(node.groupId);
    if (node.hidden) hiddenGroups.add(node.groupId);
  }
  const inherited = (id: string, flag: "locked" | "hidden") => {
    const seen = new Set<string>();
    let current = byId.get(id)?.parentId;
    while (current && !seen.has(current)) {
      seen.add(current);
      if (byId.get(current)?.[flag]) return true;
      current = byId.get(current)?.parentId;
    }
    return false;
  };
  const locked = new Set<string>();
  const hidden = new Set<string>();
  for (const node of nodes) {
    if (node.locked || inherited(node.id, "locked") || (node.groupId !== undefined && lockedGroups.has(node.groupId))) locked.add(node.id);
    if (node.hidden || inherited(node.id, "hidden") || (node.groupId !== undefined && hiddenGroups.has(node.groupId))) hidden.add(node.id);
  }
  membershipNodes = nodes;
  membership = { locked, hidden };
  return membership;
}

export function isEffectivelyLocked(nodes: readonly DiagramNode[], id: string) {
  return membershipOf(nodes).locked.has(id);
}

export function isEffectivelyHidden(nodes: readonly DiagramNode[], id: string) {
  return membershipOf(nodes).hidden.has(id);
}

export function containerTitleHeight(node: Pick<DiagramNode, "size" | "compactTitle" | "style">): number {
  if (!node.compactTitle) return node.size.height * containerTitleRatio;
  return Math.min(node.size.height * 0.5, Math.max(36, (node.style.fontSize ?? 13) * 1.5 + 12));
}

export function containerContentBounds(node: DiagramNode): Bounds {
  return {
    left: node.position.x,
    top: node.position.y + containerTitleHeight(node),
    right: node.position.x + node.size.width,
    bottom: node.position.y + node.size.height,
  };
}

export function containerHeader(node: DiagramNode): DiagramNode {
  return { ...node, size: { ...node.size, height: containerTitleHeight(node) } };
}

export function boundsContain(bounds: Bounds, point: Point) {
  return point.x >= bounds.left && point.x <= bounds.right && point.y >= bounds.top && point.y <= bounds.bottom;
}

/** Front-most container whose content area contains the point, excluding the moved subtree. */
export function dropContainerId(nodes: readonly DiagramNode[], movingIds: ReadonlySet<string>, point: Point, order: readonly string[]) {
  const blocked = new Set(movingIds);
  for (const descendant of descendantsOf(nodes, movingIds)) blocked.add(descendant.id);
  const rank = new Map(order.map((id, index) => [id, index]));
  return nodes.filter((node) => isContainer(node) && !blocked.has(node.id) && boundsContain(containerContentBounds(node), point))
    .sort((a, b) => (rank.get(b.id) ?? 0) - (rank.get(a.id) ?? 0))[0]?.id;
}

export function wouldCycle(nodes: readonly DiagramNode[], ids: readonly string[], parentId: string | null) {
  if (!parentId) return false;
  const blocked = new Set(ids);
  for (const descendant of descendantsOf(nodes, ids)) blocked.add(descendant.id);
  return blocked.has(parentId);
}

export const lockedDescendantMoveMessage = "A locked element inside this container cannot be moved.";

/**
 * Cards that are free to select but would drag a locked card with them.
 * Matches `moveBlockedByLockedDescendant` for each id, in one pass.
 */
export function contentsBlockedIds(nodes: readonly DiagramNode[]): ReadonlySet<string> {
  const { locked } = membershipOf(nodes);
  const byId = nodesById(nodes);
  const blocked = new Set<string>();
  for (const node of nodes) {
    if (!locked.has(node.id)) continue;
    const seen = new Set<string>();
    let current = node.parentId;
    while (current && !seen.has(current)) {
      seen.add(current);
      if (!locked.has(current)) blocked.add(current);
      current = byId.get(current)?.parentId;
    }
  }
  const groups = new Map<string, DiagramNode[]>();
  for (const node of nodes) {
    if (!node.groupId) continue;
    const members = groups.get(node.groupId) ?? [];
    members.push(node);
    groups.set(node.groupId, members);
  }
  for (const members of groups.values()) {
    if (!members.some((member) => locked.has(member.id) || blocked.has(member.id))) continue;
    for (const member of members) {
      if (!locked.has(member.id)) blocked.add(member.id);
    }
  }
  return blocked;
}

/** The selection itself is free, but moving it would also move a locked descendant. */
export function moveBlockedByLockedDescendant(nodes: readonly DiagramNode[], ids: Iterable<string>) {
  const explicit = [...ids];
  if (explicit.some((id) => isEffectivelyLocked(nodes, id))) return false;
  const positions = new Map(explicit.flatMap((id) => {
    const node = nodes.find((item) => item.id === id);
    return node ? [[id, { x: node.position.x + 1, y: node.position.y }] as const] : [];
  }));
  const expanded = expandedMovePositions(nodes, positions);
  return [...expanded.keys()].some((id) => !positions.has(id) && isEffectivelyLocked(nodes, id));
}

export function expandedMovePositions(nodes: readonly DiagramNode[], positions: ReadonlyMap<string, Point>) {
  const byId = nodesById(nodes);
  const result = new Map(positions);
  const deltas = new Map<string, Point>();
  for (const [id, next] of positions) {
    const node = byId.get(id);
    if (!node) continue;
    deltas.set(id, { x: next.x - node.position.x, y: next.y - node.position.y });
  }
  const groupDelta = new Map<string, Point>();
  for (const node of nodes) {
    if (!node.groupId || !deltas.has(node.id) || groupDelta.has(node.groupId)) continue;
    groupDelta.set(node.groupId, deltas.get(node.id)!);
  }
  for (const node of nodes) {
    if (result.has(node.id) || !node.groupId) continue;
    const delta = groupDelta.get(node.groupId);
    if (!delta) continue;
    result.set(node.id, { x: node.position.x + delta.x, y: node.position.y + delta.y });
    deltas.set(node.id, delta);
  }
  const ancestorDelta = (node: DiagramNode): Point | undefined => {
    let current = node.parentId;
    while (current) {
      const delta = deltas.get(current);
      if (delta) return delta;
      current = byId.get(current)?.parentId;
    }
  };
  for (const node of nodes) {
    if (result.has(node.id)) continue;
    const delta = ancestorDelta(node);
    if (!delta) continue;
    result.set(node.id, { x: node.position.x + delta.x, y: node.position.y + delta.y });
  }
  return result;
}

function relatedIds(nodes: readonly DiagramNode[], ids: readonly string[]) {
  const selected = new Set(ids);
  for (const node of nodes) {
    if (node.groupId && nodes.some((member) => member.groupId === node.groupId && selected.has(member.id))) selected.add(node.id);
  }
  return selected;
}

/** Lock or unlock the selection, its group, and any ancestor that still imposes the state. */
export function lockTargets(nodes: readonly DiagramNode[], ids: readonly string[], locked: boolean) {
  const byId = nodesById(nodes);
  const targets = new Map<string, boolean>();
  const selected = relatedIds(nodes, ids);
  if (locked) {
    for (const id of selected) targets.set(id, true);
    return targets;
  }
  for (const id of selected) {
    targets.set(id, false);
    for (const parent of parentChain(byId, id)) {
      if (byId.get(parent)?.locked) targets.set(parent, false);
    }
  }
  return targets;
}

export function hideTargets(nodes: readonly DiagramNode[], ids: readonly string[], hidden: boolean) {
  const byId = nodesById(nodes);
  const targets = new Map<string, boolean>();
  const selected = relatedIds(nodes, ids);
  if (hidden) {
    for (const id of selected) targets.set(id, true);
    return targets;
  }
  for (const id of selected) {
    targets.set(id, false);
    for (const parent of parentChain(byId, id)) {
      if (byId.get(parent)?.hidden) targets.set(parent, false);
    }
  }
  return targets;
}

export function edgeVisuallyHidden(edge: DiagramEdge, nodes: readonly DiagramNode[], edges: readonly DiagramEdge[]) {
  const byId = new Map(edges.map((item) => [item.id, item]));
  const seen = new Set<string>();
  let current: DiagramEdge | undefined = edge;
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    for (const endpoint of [current.source, current.target]) {
      if (endpoint.kind === "attached" && isEffectivelyHidden(nodes, endpoint.nodeId)) return true;
    }
    current = current.branch ? byId.get(current.branch.edgeId) : undefined;
  }
  return false;
}

/** Keep each container behind its descendants. Returns the same list when the order already complies. */
export function withParentsBehind(order: readonly string[], nodes: readonly DiagramNode[]) {
  const byId = nodesById(nodes);
  let next = order;
  const parents = nodes.filter((node) => nodes.some((child) => parentChain(byId, child.id).includes(node.id)))
    .sort((a, b) => parentChain(byId, b.id).length - parentChain(byId, a.id).length);
  for (const parent of parents) {
    const index = new Map(next.map((id, position) => [id, position]));
    const parentIndex = index.get(parent.id);
    if (parentIndex === undefined) continue;
    const childIndexes = nodes.flatMap((node) => parentChain(byId, node.id).includes(parent.id) ? [index.get(node.id)!] : []);
    if (!childIndexes.length || parentIndex < Math.min(...childIndexes)) continue;
    const rearranged = next.filter((id) => id !== parent.id);
    rearranged.splice(Math.min(...childIndexes), 0, parent.id);
    next = rearranged;
  }
  return next.every((id, index) => id === order[index]) ? order : next;
}
