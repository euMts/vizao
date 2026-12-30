import { containerHeader, containerContentBounds, isContainer, nodesById, parentChain } from "../domain/membership";
import type { Diagram, DiagramEdge, EdgeEndpoint, EdgeSide, Point } from "../domain/schema";
import {
  distanceBetweenPoints, distanceBetweenRectangles, EPSILON, getNodeBounds,
  intersectSegments, pointAt, type Segment,
} from "./primitives";
import type { RouteIndex } from "./route-index";
import { connectionSlot } from "./connection-slots";
import { parallelConnectionSpacing, sharedStubLimit } from "./route-lanes";
import { getEdgeSegments, resolveEndpoint } from "./routes";
import { measureShapes } from "./shape-overlap";

export { parallelConnectionSpacing, sharedStubLimit };

type DiagramGeometry = Pick<Diagram, "nodes" | "edges">;
import { nodeCollision, terminalContacts } from "./node-collision";

type NodeDiagnostic = {
  kind: "node-overlap" | "node-clearance" | "container-overflow";
  nodeIds: [string, string];
  distance: number;
  clearance: number;
  extent?: number;
};
type EdgeDiagnostic =
  | { kind: "edge-crossing" | "edge-touch"; edgeIds: [string, string]; point: Point; midway?: true }
  | { kind: "edge-overlap"; edgeIds: [string, string]; segment: Segment; length: number }
  | { kind: "edge-proximity"; edgeIds: [string, string]; segment: Segment; length: number; distance: number; clearance: number };
type EdgeNodeDiagnostic = {
  kind: "edge-node-intersection" | "edge-node-clearance";
  nodeId: string;
  edgeId: string;
  point: Point;
  clearance: number;
  extent?: number;
};
export type Diagnostic = NodeDiagnostic | EdgeDiagnostic | EdgeNodeDiagnostic;
export type GeometrySeverity = "error" | "warning" | "informational";

export function geometrySeverity(item: Diagnostic, diagram: DiagramGeometry): GeometrySeverity {
  switch (item.kind) {
    case "edge-touch":
      // A contact away from both terminals reads as a junction between unrelated connections.
      return item.midway ? "warning" : "informational";
    case "edge-crossing":
    case "edge-proximity":
    case "node-clearance":
    case "edge-node-clearance":
      return "warning";
    case "edge-overlap": {
      if (item.length > sharedStubLimit) return "error";
      const nodes = nodesById(diagram.nodes);
      const [first, second] = item.edgeIds.map((id) => diagram.edges.find((edge) => edge.id === id));
      if (!first || !second) return "error";
      const edges = new Map(diagram.edges.map((edge) => [edge.id, edge]));
      const sides = ["source", "target"] as const;
      const terminal = (edge: DiagramEdge, side: EdgeSide) =>
        resolveEndpoint(edge[side], nodes, connectionSlot(edge, side, nodes, edges))?.point;
      for (const a of sides) {
        for (const b of sides) {
          if (!sharedAttachment(first[a], second[b])) continue;
          const start = terminal(first, a);
          const end = terminal(second, b);
          if (start && end && distanceBetweenPoints(start, end) <= EPSILON &&
              [item.segment.start, item.segment.end].some((point) => distanceBetweenPoints(point, start) <= EPSILON)) {
            return "informational";
          }
        }
      }
      return "error";
    }
    default:
      return "error";
  }
}

function pairs<T>(items: readonly T[], visit: (a: T, b: T) => void) {
  for (const [index, item] of items.entries()) {
    for (let next = index + 1; next < items.length; next++) visit(item, items[next]);
  }
}

export function findNodeOverlaps(diagram: Pick<Diagram, "nodes">, clearance = 0): NodeDiagnostic[] {
  const diagnostics: NodeDiagnostic[] = [];
  const nodes = nodesById(diagram.nodes);
  const parents = new Map(diagram.nodes.filter((node) => node.parentId).map(({ id }) => [id, new Set(parentChain(nodes, id))]));
  pairs(diagram.nodes, (a, b) => {
    const ancestor = parents.get(b.id)?.has(a.id) ? a : parents.get(a.id)?.has(b.id) ? b : undefined;
    if (ancestor && isContainer(ancestor)) {
      const child = ancestor === a ? b : a;
      const content = containerContentBounds(ancestor);
      const bounds = getNodeBounds(child);
      const gaps = [bounds.left - content.left, content.right - bounds.right,
        bounds.top - content.top, content.bottom - bounds.bottom];
      const distance = Math.min(...gaps);
      if (distance < -EPSILON || distance < clearance - EPSILON) {
        diagnostics.push({
          kind: distance < -EPSILON ? "container-overflow" : "node-clearance",
          nodeIds: [child.id, ancestor.id],
          distance: Math.max(0, distance),
          clearance,
          ...(distance < 0 && { extent: gaps.reduce((sum, gap) => sum + Math.max(0, -gap), 0) }),
        });
      }
      return;
    }
    const first = getNodeBounds(a);
    const second = getNodeBounds(b);
    const gap = distanceBetweenRectangles(first, second);
    if (gap > EPSILON && gap >= clearance) return;
    const { distance, overlap } = measureShapes(a, b);
    if (overlap || distance < clearance) {
      const width = Math.max(0, Math.min(first.right, second.right) - Math.max(first.left, second.left));
      const height = Math.max(0, Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top));
      const extent = Math.sqrt(width * height);
      diagnostics.push({ kind: overlap ? "node-overlap" : "node-clearance", nodeIds: [a.id, b.id], distance, clearance,
        ...(overlap && { extent: Math.max(0, extent) }) });
    }
  });
  return diagnostics;
}

function resolveEdges(diagram: DiagramGeometry, routes?: RouteIndex) {
  const nodes = new Map(diagram.nodes.map((node) => [node.id, node]));
  const edges = new Map(diagram.edges.map((edge) => [edge.id, edge]));
  return diagram.edges.map((edge) => ({
    edge,
    segments: routes ? routes.read(edge, nodes, edges) : getEdgeSegments(edge, nodes, edges),
  }));
}

function sharedAttachment(a: EdgeEndpoint, b: EdgeEndpoint) {
  return a.kind === "attached" && b.kind === "attached" && a.nodeId === b.nodeId;
}

function sharesTerminal(a: DiagramEdge, sidesA: EdgeSide[], b: DiagramEdge, sidesB: EdgeSide[]) {
  return sidesA.some((sideA) => sidesB.some((sideB) => sharedAttachment(a[sideA], b[sideB])));
}

function branchContact(edge: DiagramEdge, parent: DiagramEdge, terminals: EdgeSide[]) {
  return edge.branch?.edgeId === parent.id && terminals.includes(edge.routingReversed ? "target" : "source");
}

function edgeCrossings(edges: ReturnType<typeof resolveEdges>, connectionId?: string): EdgeDiagnostic[] {
  const diagnostics: EdgeDiagnostic[] = [];
  pairs(edges, (a, b) => {
    if (connectionId && a.edge.id !== connectionId && b.edge.id !== connectionId) return;
    const edgeIds: [string, string] = [a.edge.id, b.edge.id];
    const points: Extract<EdgeDiagnostic, { point: Point }>[] = [];
    const stubEnds: Point[] = [];
    a.segments.forEach((segmentA, indexA) => b.segments.forEach((segmentB, indexB) => {
      const intersection = intersectSegments(segmentA, segmentB);
      if (!intersection) return;
      if (intersection.kind === "overlap") {
        const { segment } = intersection;
        const length = distanceBetweenPoints(segment.start, segment.end);
        diagnostics.push({ kind: "edge-overlap", edgeIds, segment, length });
        if (length > sharedStubLimit) return;
        for (const [terminal, end] of [[segment.start, segment.end], [segment.end, segment.start]]) {
          if (sharesTerminal(a.edge, terminalAt(a.segments, indexA, terminal), b.edge, terminalAt(b.segments, indexB, terminal))) stubEnds.push(end);
        }
        return;
      }
      const { point } = intersection;
      const terminalA = terminalAt(a.segments, indexA, point);
      const terminalB = terminalAt(b.segments, indexB, point);
      if (branchContact(a.edge, b.edge, terminalA) || branchContact(b.edge, a.edge, terminalB)) return;
      if (sharesTerminal(a.edge, terminalA, b.edge, terminalB)) return;
      const kind = intersection.kind === "crossing" || pathsCrossAt(a.segments, b.segments, point)
        ? "edge-crossing" : "edge-touch";
      const midway = !terminalA.length && !terminalB.length;
      const existing = points.find((item) => distanceBetweenPoints(item.point, point) <= EPSILON);
      if (existing) {
        if (kind === "edge-crossing") existing.kind = kind;
        if (!midway) delete existing.midway;
      } else {
        points.push({ kind, edgeIds, point, ...(midway && { midway: true as const }) });
      }
    }));
    for (const item of points) {
      // Paths that part at the end of a legitimate shared stub are not an unrelated junction.
      if (item.kind === "edge-touch" && stubEnds.some((end) => distanceBetweenPoints(end, item.point) <= EPSILON)) delete item.midway;
    }
    diagnostics.push(...points);
    const proximity = parallelProximity(a.segments, b.segments);
    if (proximity) diagnostics.push({ kind: "edge-proximity", edgeIds, ...proximity });
  });
  return diagnostics;
}

function axisOf(segment: Segment) {
  if (Math.abs(segment.start.y - segment.end.y) <= EPSILON) return "horizontal";
  if (Math.abs(segment.start.x - segment.end.x) <= EPSILON) return "vertical";
}

/**
 * Finds the longest side-by-side run of two orthogonal paths closer than the spacing.
 * Exact collinear contact is an overlap, and runs up to the shared stub limit are ignored.
 */
function parallelProximity(a: readonly Segment[], b: readonly Segment[]) {
  let closest: { segment: Segment; length: number; distance: number; clearance: number } | undefined;
  for (const first of a) {
    const axis = axisOf(first);
    if (!axis) continue;
    for (const second of b) {
      if (axisOf(second) !== axis) continue;
      const along = axis === "horizontal" ? "x" : "y";
      const across = axis === "horizontal" ? "y" : "x";
      const distance = Math.abs(first.start[across] - second.start[across]);
      if (distance <= EPSILON || distance >= parallelConnectionSpacing) continue;
      const from = Math.max(Math.min(first.start[along], first.end[along]), Math.min(second.start[along], second.end[along]));
      const to = Math.min(Math.max(first.start[along], first.end[along]), Math.max(second.start[along], second.end[along]));
      const length = to - from;
      if (length <= sharedStubLimit || (closest && length <= closest.length)) continue;
      const point = (value: number) => axis === "horizontal"
        ? { x: value, y: first.start.y } : { x: first.start.x, y: value };
      closest = { segment: { start: point(from), end: point(to) }, length, distance, clearance: parallelConnectionSpacing };
    }
  }
  return closest;
}

function terminalAt(segments: Segment[], index: number, point: Point) {
  const sides: ("source" | "target")[] = [];
  if (index === 0 && distanceBetweenPoints(point, segments[index].start) <= EPSILON) sides.push("source");
  if (index === segments.length - 1 && distanceBetweenPoints(point, segments[index].end) <= EPSILON) sides.push("target");
  return sides;
}

function pathsCrossAt(a: Segment[], b: Segment[], point: Point): boolean {
  const angles = (segments: Segment[]) => segments.flatMap((segment) => {
    const intersection = intersectSegments(segment, { start: point, end: point });
    if (!intersection) return [];
    return [segment.start, segment.end].filter((end) => distanceBetweenPoints(end, point) > EPSILON)
      .map((end) => Math.atan2(end.y - point.y, end.x - point.x));
  });
  const raysA = angles(a);
  const raysB = angles(b);
  if (raysA.length !== 2 || raysB.length !== 2) return false;
  const rays = [...raysA.map((angle) => ({ angle, side: "a" })), ...raysB.map((angle) => ({ angle, side: "b" }))]
    .sort((left, right) => left.angle - right.angle);
  return rays.every((ray, index) => {
    const next = rays[(index + 1) % rays.length];
    return ray.side !== next.side && Math.abs(Math.sin((ray.angle - next.angle) / 2)) > EPSILON;
  });
}

export function findEdgeCrossings(diagram: DiagramGeometry): EdgeDiagnostic[] {
  return edgeCrossings(resolveEdges(diagram));
}

export function analyzeDiagram<T extends DiagramGeometry>(diagram: T, {
  clearance = 0, routes, connectionId,
}: { clearance?: number; routes?: RouteIndex; connectionId?: string } = {}): Diagnostic[] {
  clearance = Number.isFinite(clearance) ? Math.max(0, clearance) : 0;
  const edges = resolveEdges(diagram, routes);
  const diagnostics: Diagnostic[] = [
    ...(connectionId ? [] : findNodeOverlaps(diagram, clearance)),
    ...edgeCrossings(edges, connectionId),
  ];
  const checkedEdges = connectionId ? edges.filter(({ edge }) => edge.id === connectionId) : edges;
  for (const node of diagram.nodes) {
    const container = isContainer(node);
    const header = container ? nodeCollision(containerHeader(node), clearance + EPSILON) : undefined;
    const collision = nodeCollision(node, clearance + EPSILON);
    for (const { edge, segments } of checkedEdges) {
      const source = edge.source.kind === "attached" && edge.source.nodeId === node.id;
      const target = edge.target.kind === "attached" && edge.target.nodeId === node.id;
      const obstacle = header ?? collision;
      const fromSource = source ? terminalContacts(segments, obstacle.nearby, false) : undefined;
      const fromTarget = target ? terminalContacts(segments, obstacle.nearby, true) : undefined;
      let proximity: EdgeNodeDiagnostic | undefined;
      let invasion: EdgeNodeDiagnostic | undefined;
      for (const segment of segments) {
        const intervals = obstacle.interior(segment);
        if (intervals.length) {
          // An edge attached to the frame may enter or leave its title at its
          // own terminal. A later return through the title is still an error.
          if (container && (fromSource?.has(segment) || fromTarget?.has(segment))) continue;
          const extent = intervals.reduce((sum, [start, end]) => sum + (end - start) * distanceBetweenPoints(segment.start, segment.end), 0);
          if (invasion) invasion.extent = (invasion.extent ?? 0) + extent;
          else invasion = { kind: "edge-node-intersection", nodeId: node.id, edgeId: edge.id,
            point: pointAt(segment, intervals[0][0]), clearance, extent };
          continue;
        }
        const [near] = obstacle.nearby(segment);
        if (!proximity && near && !fromSource?.has(segment) && !fromTarget?.has(segment)) {
          proximity = { kind: "edge-node-clearance", nodeId: node.id, edgeId: edge.id, point: pointAt(segment, near[0]), clearance };
        }
      }
      const diagnostic = invasion ?? proximity;
      if (diagnostic) diagnostics.push(diagnostic);
    }
  }
  return diagnostics;
}
