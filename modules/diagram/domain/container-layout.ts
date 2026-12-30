import { getNodeBounds, type Bounds } from "../geometry/primitives";
import { containerTitleRatio } from "./shape-definition";
import { pointSchema, sizeSchema, type DiagramEdge, type DiagramNode, type Point, type Size } from "./schema";
import { getEdgeSegments } from "../geometry/routes";
import { ENDPOINT_CLEARANCE } from "../geometry/endpoint-detours";
import { nodeCollision } from "../geometry/node-collision";
import { containerHeader, containerContentBounds, containerTitleHeight, isEffectivelyHidden, nodesById, parentChain } from "./membership";
import { shapes } from "./shapes";

export const containerPadding = 28;

export function fittedContainer(node: DiagramNode, children: readonly DiagramNode[]): { position: Point; size: Size } | null {
  if (!children.length || !shapes[node.type].capabilities.container) return null;
  const padding = containerPadding;
  const boxes = children.map(getNodeBounds);
  const left = Math.min(...boxes.map((box) => box.left)) - padding;
  const right = Math.max(...boxes.map((box) => box.right)) + padding;
  const contentTop = Math.min(...boxes.map((box) => box.top)) - padding;
  const bottom = Math.max(...boxes.map((box) => box.bottom)) + padding;
  const min = shapes[node.type].capabilities.minSize;
  const contentHeight = bottom - contentTop + 1;
  const height = Math.ceil(Math.max(min.height, node.compactTitle ? contentHeight + containerTitleHeight(node) : contentHeight / (1 - containerTitleRatio)));
  const position = { x: Math.floor(left), y: Math.floor(bottom - height) };
  const size = { width: Math.ceil(Math.max(min.width, right - position.x)), height: Math.ceil(bottom - position.y) };
  if (position.x === node.position.x && position.y === node.position.y && size.width === node.size.width && size.height === node.size.height) {
    return null;
  }
  return { position, size };
}


/** Reserve room for internal paths that would otherwise cross the fitted title.
 * Recalculate from the final member positions and keep their anchors and routes intact. */
export function reserveContainerTitleCorridor(node: DiagramNode, members: readonly DiagramNode[], nodes: readonly DiagramNode[], edges: readonly DiagramEdge[]): DiagramNode {
  const memberIds = new Set(members.map(({ id }) => id));
  // Resolve the paths without the new container: the router would already detour around its title.
  const byId = nodesById(nodes);
  const byEdge = new Map(edges.map((edge) => [edge.id, edge]));
  const header = nodeCollision(containerHeader(node), ENDPOINT_CLEARANCE);
  let top = containerContentBounds(node).top;
  for (const edge of edges) {
    if (edge.source.kind !== "attached" || edge.target.kind !== "attached" ||
        !memberIds.has(edge.source.nodeId) || !memberIds.has(edge.target.nodeId)) continue;
    const segments = getEdgeSegments(edge, byId, byEdge);
    if (!segments.some((segment) => header.nearby(segment).length)) continue;
    for (const { start, end } of segments) top = Math.min(top, start.y - containerPadding, end.y - containerPadding);
  }
  if (top >= containerContentBounds(node).top) return node;
  const bottom = node.position.y + node.size.height;
  const height = Math.ceil(node.compactTitle ? bottom - top + 1 + containerTitleHeight(node) : (bottom - top + 1) / (1 - containerTitleRatio));
  const candidate = { ...node, position: { ...node.position, y: bottom - height }, size: { ...node.size, height } };
  if (!pointSchema.safeParse(candidate.position).success || !sizeSchema.safeParse(candidate.size).success) return node;
  const offset = containerPlacement(candidate, members, nodes, []);
  // If the extra room would collide with another card or overflow a parent,
  // keep the original fit so the existing geometry policy can reject it.
  return offset?.x === 0 && offset.y === 0 ? candidate : node;
}

/** Choose the nearest feasible translation of a fitted container and its members.
 * All positions remain absolute; unrelated cards are never moved. */
export function containerPlacement(node: DiagramNode, members: readonly DiagramNode[], nodes: readonly DiagramNode[], fixedIds: readonly string[]) {
  return containerPlacements(node, members, nodes, fixedIds)[0] ?? null;
}

export function containerPlacements(node: DiagramNode, members: readonly DiagramNode[], nodes: readonly DiagramNode[], fixedIds: readonly string[], alternatives = false): Point[] {
  const byId = nodesById(nodes);
  const memberIds = new Set(members.map(({ id }) => id));
  const ancestors = new Set(node.parentId ? [node.parentId, ...parentChain(byId, node.parentId)] : []);
  const obstacles = nodes.filter(({ id }) => !memberIds.has(id) && !ancestors.has(id)).map(getNodeBounds);
  const area = node.parentId ? containerContentBounds(byId.get(node.parentId)!) : undefined;
  const bounds = getNodeBounds(node);
  const overlaps = (a: Bounds, b: Bounds) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const fits = (dx: number, dy: number) => {
    const moved = { left: bounds.left + dx, right: bounds.right + dx, top: bounds.top + dy, bottom: bounds.bottom + dy };
    return (!area || (moved.left >= area.left && moved.right <= area.right && moved.top >= area.top && moved.bottom <= area.bottom)) &&
      !obstacles.some((obstacle) => overlaps(moved, obstacle));
  };
  const currentFits = fits(0, 0);
  if (currentFits && !alternatives) return [{ x: 0, y: 0 }];
  const fixed = new Set(fixedIds);
  // Moving a partial group would violate the shared movement semantics.
  if (members.some((member) => fixed.has(member.id) || isEffectivelyHidden(nodes, member.id) ||
    (member.groupId && nodes.some((other) => other.groupId === member.groupId && !memberIds.has(other.id))))) return currentFits ? [{ x: 0, y: 0 }] : [];
  const candidates: Point[] = currentFits ? [{ x: 0, y: 0 }] : [];
  for (const obstacle of obstacles) {
    if (!overlaps(bounds, obstacle)) continue;
    candidates.push(
      { x: Math.floor(obstacle.left - bounds.right), y: 0 },
      { x: Math.ceil(obstacle.right - bounds.left), y: 0 },
      { x: 0, y: Math.floor(obstacle.top - bounds.bottom) },
      { x: 0, y: Math.ceil(obstacle.bottom - bounds.top) },
    );
  }
  if (area) {
    // Candidate corners along the parent and nearby obstacle boundaries.
    const xs = [area.left - bounds.left, area.right - bounds.right, 0];
    const ys = [area.top - bounds.top, area.bottom - bounds.bottom, 0];
    for (const obstacle of obstacles.filter((box) => overlaps(box, area)).slice(0, 32)) {
      xs.push(obstacle.left - bounds.right - containerPadding, obstacle.right - bounds.left + containerPadding);
      ys.push(obstacle.top - bounds.bottom - containerPadding, obstacle.bottom - bounds.top + containerPadding);
    }
    for (const x of xs) for (const y of ys) candidates.push({ x, y });
    candidates.push({ x: Math.max(area.left - bounds.left, Math.min(0, area.right - bounds.right)),
      y: Math.max(area.top - bounds.top, Math.min(0, area.bottom - bounds.bottom)) });
  } else if (obstacles.length) {
    candidates.push(
      { x: Math.ceil(Math.max(...obstacles.map(({ right }) => right)) - bounds.left + containerPadding), y: 0 },
      { x: 0, y: Math.ceil(Math.max(...obstacles.map(({ bottom }) => bottom)) - bounds.top + containerPadding) },
    );
  }
  const valid = [...new Map(candidates.map((point) => [`${point.x}:${point.y}`, point])).values()]
    .sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y) || a.x - b.x || a.y - b.y)
    .filter(({ x, y }) => fits(x, y));
  return alternatives ? valid.slice(0, 8) : valid.slice(0, 1);
}
