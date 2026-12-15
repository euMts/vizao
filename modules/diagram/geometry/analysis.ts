import type { Diagram, DiagramEdge, EdgeEndpoint, EdgeSide, Point } from "../domain/schema";
import {
  distanceBetweenPoints, EPSILON, expandBounds, getNodeCenter, getUnrotatedBounds,
  intersectSegments, pointAt, rotateAround, segmentInBounds, terminalSegments, type Segment,
} from "./primitives";
import { getEdgeSegments } from "./routes";
import { measureRectangles } from "./rectangles";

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

export function findNodeOverlaps(diagram: Diagram, clearance = 0): NodeDiagnostic[] {
  const diagnostics: NodeDiagnostic[] = [];
  pairs(diagram.nodes, (a, b) => {
    const { distance, overlap } = measureRectangles(a, b);
    if (overlap || distance < clearance) {
      diagnostics.push({ kind: overlap ? "node-overlap" : "node-clearance", nodeIds: [a.id, b.id], distance, clearance });
    }
  });
  return diagnostics;
}

function resolveEdges(diagram: Diagram) {
  const nodes = new Map(diagram.nodes.map((node) => [node.id, node]));
  const edges = new Map(diagram.edges.map((edge) => [edge.id, edge]));
  return diagram.edges.map((edge) => ({ edge, segments: getEdgeSegments(edge, nodes, edges) }));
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

export function findEdgeCrossings(diagram: Diagram): EdgeDiagnostic[] {
  return edgeCrossings(resolveEdges(diagram));
}

export function analyzeDiagram(diagram: Diagram, { clearance = 0 }: { clearance?: number } = {}): Diagnostic[] {
  clearance = Number.isFinite(clearance) ? Math.max(0, clearance) : 0;
  const edges = resolveEdges(diagram);
  const diagnostics: Diagnostic[] = [...findNodeOverlaps(diagram, clearance), ...edgeCrossings(edges)];
  for (const node of diagram.nodes) {
    const bounds = getUnrotatedBounds(node);
    const interior = expandBounds(bounds, -EPSILON);
    const expanded = expandBounds(bounds, clearance + EPSILON);
    const center = getNodeCenter(node);
    const toLocal = (point: Point) => rotateAround(point, center, -(node.rotation ?? 0));
    for (const { edge, segments } of edges) {
      const localSegments = node.rotation
        ? segments.map(({ start, end }) => ({ start: toLocal(start), end: toLocal(end) }))
        : segments;
      const source = edge.source.kind === "attached" && edge.source.nodeId === node.id;
      const target = edge.target.kind === "attached" && edge.target.nodeId === node.id;
      const fromSource = source ? terminalSegments(localSegments, expanded, false) : undefined;
      const fromTarget = target ? terminalSegments(localSegments, expanded, true) : undefined;
      let proximity: EdgeNodeDiagnostic | undefined;
      let invasion: EdgeNodeDiagnostic | undefined;
      for (const [index, segment] of localSegments.entries()) {
        const inside = segmentInBounds(segment, interior);
        if (inside) {
          invasion = { kind: "edge-node-intersection", nodeId: node.id, edgeId: edge.id, point: pointAt(segments[index], inside[0]), clearance };
          break;
        }
        const near = segmentInBounds(segment, expanded);
        if (!proximity && near && !fromSource?.has(segment) && !fromTarget?.has(segment)) {
          proximity = { kind: "edge-node-clearance", nodeId: node.id, edgeId: edge.id, point: pointAt(segments[index], near[0]), clearance };
        }
      }
      const diagnostic = invasion ?? proximity;
      if (diagnostic) diagnostics.push(diagnostic);
    }
  }
  return diagnostics;
}
