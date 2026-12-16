import type { Diagram, DiagramEdge, EdgeEndpoint, EdgeSide, Point } from "../domain/schema";
import {
  distanceBetweenPoints, distanceBetweenRectangles, EPSILON, getNodeBounds,
  intersectSegments, pointAt, type Segment,
} from "./primitives";
import type { RouteIndex } from "./route-index";
import { getEdgeSegments } from "./routes";
import { measureShapes } from "./shape-overlap";

type DiagramGeometry = Pick<Diagram, "nodes" | "edges">;
import { nodeCollision, terminalContacts } from "./node-collision";

type NodeDiagnostic = {
  kind: "node-overlap" | "node-clearance";
  nodeIds: [string, string];
  distance: number;
  clearance: number;
};
type EdgeDiagnostic =
  | { kind: "edge-crossing" | "edge-touch"; edgeIds: [string, string]; point: Point }
  | { kind: "edge-overlap"; edgeIds: [string, string]; segment: Segment; length: number };
type EdgeNodeDiagnostic = {
  kind: "edge-node-intersection" | "edge-node-clearance";
  nodeId: string;
  edgeId: string;
  point: Point;
  clearance: number;
};
export type Diagnostic = NodeDiagnostic | EdgeDiagnostic | EdgeNodeDiagnostic;

function pairs<T>(items: readonly T[], visit: (a: T, b: T) => void) {
  for (const [index, item] of items.entries()) {
    for (let next = index + 1; next < items.length; next++) visit(item, items[next]);
  }
}

export function findNodeOverlaps(diagram: Pick<Diagram, "nodes">, clearance = 0): NodeDiagnostic[] {
  const diagnostics: NodeDiagnostic[] = [];
  pairs(diagram.nodes, (a, b) => {
    const gap = distanceBetweenRectangles(getNodeBounds(a), getNodeBounds(b));
    if (gap > EPSILON && gap >= clearance) return;
    const { distance, overlap } = measureShapes(a, b);
    if (overlap || distance < clearance) {
      diagnostics.push({ kind: overlap ? "node-overlap" : "node-clearance", nodeIds: [a.id, b.id], distance, clearance });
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

function branchContact(edge: DiagramEdge, parent: DiagramEdge, terminals: EdgeSide[]) {
  return edge.branch?.edgeId === parent.id && terminals.includes(edge.routingReversed ? "target" : "source");
}

function edgeCrossings(edges: ReturnType<typeof resolveEdges>): EdgeDiagnostic[] {
  const diagnostics: EdgeDiagnostic[] = [];
  pairs(edges, (a, b) => {
    const edgeIds: [string, string] = [a.edge.id, b.edge.id];
    const points: Extract<EdgeDiagnostic, { point: Point }>[] = [];
    a.segments.forEach((segmentA, indexA) => b.segments.forEach((segmentB, indexB) => {
      const intersection = intersectSegments(segmentA, segmentB);
      if (!intersection) return;
      if (intersection.kind === "overlap") {
        const { segment } = intersection;
        diagnostics.push({ kind: "edge-overlap", edgeIds, segment, length: distanceBetweenPoints(segment.start, segment.end) });
        return;
      }
      const { point } = intersection;
      const terminalA = terminalAt(a.segments, indexA, point);
      const terminalB = terminalAt(b.segments, indexB, point);
      if (branchContact(a.edge, b.edge, terminalA) || branchContact(b.edge, a.edge, terminalB)) return;
      if (terminalA.some((sideA) => terminalB.some((sideB) => sharedAttachment(a.edge[sideA], b.edge[sideB])))) return;
      const kind = intersection.kind === "crossing" || pathsCrossAt(a.segments, b.segments, point)
        ? "edge-crossing" : "edge-touch";
      const existing = points.find((item) => distanceBetweenPoints(item.point, point) <= EPSILON);
      if (existing) {
        if (kind === "edge-crossing") existing.kind = kind;
      } else {
        points.push({ kind, edgeIds, point });
      }
    }));
    diagnostics.push(...points);
  });
  return diagnostics;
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
  clearance = 0, routes,
}: { clearance?: number; routes?: RouteIndex } = {}): Diagnostic[] {
  clearance = Number.isFinite(clearance) ? Math.max(0, clearance) : 0;
  const edges = resolveEdges(diagram, routes);
  const diagnostics: Diagnostic[] = [...findNodeOverlaps(diagram, clearance), ...edgeCrossings(edges)];
  for (const node of diagram.nodes) {
    const collision = nodeCollision(node, clearance + EPSILON);
    for (const { edge, segments } of edges) {
      const source = edge.source.kind === "attached" && edge.source.nodeId === node.id;
      const target = edge.target.kind === "attached" && edge.target.nodeId === node.id;
      const fromSource = source ? terminalContacts(segments, collision.nearby, false) : undefined;
      const fromTarget = target ? terminalContacts(segments, collision.nearby, true) : undefined;
      let proximity: EdgeNodeDiagnostic | undefined;
      let invasion: EdgeNodeDiagnostic | undefined;
      for (const segment of segments) {
        const [inside] = collision.interior(segment);
        if (inside) {
          invasion = { kind: "edge-node-intersection", nodeId: node.id, edgeId: edge.id, point: pointAt(segment, inside[0]), clearance };
          break;
        }
        const [near] = collision.nearby(segment);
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
