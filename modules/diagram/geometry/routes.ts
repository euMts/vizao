import type { DiagramEdge, DiagramNode, EdgeEndpoint, Point } from "../domain/schema";
import { distanceBetweenPoints, distanceToSegment, EPSILON, pointAt, resolveAnchor, type Segment } from "./primitives";
import { protectEndpointRoute } from "./endpoint-detours";

export function resolveEndpoint(ref: EdgeEndpoint, nodes: ReadonlyMap<string, DiagramNode>): { point: Point; outward?: Point; normal?: Point } | undefined {
  if (ref.kind === "free") return { point: ref.point };
  const node = nodes.get(ref.nodeId);
  const anchor = node && resolveAnchor(node, ref.portId);
  if (!anchor) return;
  const { point, normal } = anchor;
  const outward = Math.abs(normal.x) >= Math.abs(normal.y)
    ? { x: Math.sign(normal.x), y: 0 }
    : { x: 0, y: Math.sign(normal.y) };
  return { point, outward, normal };
}

function appendPoint(points: Point[], point: Point) {
  const last = points.at(-1);
  if (last?.x === point.x && last.y === point.y) return;
  const previous = points.at(-2);
  if (last && previous && (
    (previous.x === last.x && last.x === point.x && (last.y - previous.y) * (point.y - last.y) > 0) ||
    (previous.y === last.y && last.y === point.y && (last.x - previous.x) * (point.x - last.x) > 0)
  )) {
    points.pop();
  }
  points.push(point);
}

function orthogonalPoints(points: Point[], horizontalFirst: boolean, horizontalLast: boolean): Point[] {
  const resolved: Point[] = [];
  points.forEach((point, index) => {
    const previous = resolved.at(-1);
    if (previous && previous.x !== point.x && previous.y !== point.y) {
      const horizontal = index === 1 ? horizontalFirst : index !== points.length - 1 || !horizontalLast;
      appendPoint(resolved, horizontal ? { x: point.x, y: previous.y } : { x: previous.x, y: point.y });
    }
    appendPoint(resolved, point);
  });
  return resolved;
}

export function getCurveControl(edge: DiagramEdge, from: Point, to: Point): Point {
  if (edge.route.kind === "curved" && edge.route.mode === "manual") return edge.route.control;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  const bow = length ? Math.min(0.5, 140 / length) : 0;
  return { x: (from.x + to.x) / 2 - dy * bow, y: (from.y + to.y) / 2 + dx * bow };
}

export function curveMidpoint(start: Point, end: Point, control: Point): Point {
  return { x: (start.x + 2 * control.x + end.x) / 4, y: (start.y + 2 * control.y + end.y) / 4 };
}

function curvePoints(start: Point, end: Point, control: Point): Point[] {
  const points = [start];
  function sample(start: Point, end: Point, control: Point, depth: number) {
    if (depth === 10 || distanceToSegment(control, { start, end }) <= 0.25) {
      points.push(end);
      return;
    }
    const left = pointAt({ start, end: control }, 0.5);
    const right = pointAt({ start: control, end }, 0.5);
    const middle = pointAt({ start: left, end: right }, 0.5);
    sample(start, middle, left, depth + 1);
    sample(middle, end, right, depth + 1);
  }
  sample(start, end, control, 0);
  return points;
}

function routePoints(edge: DiagramEdge, source: NonNullable<ReturnType<typeof resolveEndpoint>>, target: typeof source): Point[] {
  const from = source.point;
  const to = target.point;
  const { route } = edge;
  if (route.kind === "straight") return [from, to];
  if (route.kind === "curved") return curvePoints(from, to, getCurveControl(edge, from, to));
  if (route.mode === "manual" && route.kind === "polyline") return [from, ...route.waypoints, to];
  if (route.mode === "manual" && route.waypoints.length) {
    return orthogonalPoints(
      [from, ...route.waypoints, to],
      source.outward?.x !== 0,
      target.outward?.x !== 0,
    );
  }

  const stub = ({ point, outward }: typeof source) => outward
    ? { x: point.x + 20 * outward.x, y: point.y + 20 * outward.y }
    : point;
  const start = stub(source);
  const end = stub(target);
  const midpoint = (start.x + end.x) / 2;
  const waypoints = source.outward?.x && target.outward?.x
    ? [start, { x: midpoint, y: start.y }, { x: midpoint, y: end.y }, end]
    : [start, end];
  return orthogonalPoints([from, ...waypoints, to], true, true);
}

export function resolveEdgeSegments(
  edge: DiagramEdge,
  nodes: ReadonlyMap<string, DiagramNode>,
  { requireClearance = true } = {},
): Segment[] | undefined {
  const source = resolveEndpoint(edge.source, nodes);
  const target = resolveEndpoint(edge.target, nodes);
  if (!source || !target) return;
  const cards = new Set<DiagramNode>();
  for (const endpoint of [edge.source, edge.target]) {
    const node = endpoint.kind === "attached" ? nodes.get(endpoint.nodeId) : undefined;
    if (node) cards.add(node);
  }
  const waypoints = edge.route.mode === "manual" && edge.route.kind !== "curved" ? edge.route.waypoints : [];
  const route = routePoints(edge, source, target);
  const detour = protectEndpointRoute(route, source, target, [...cards], edge.route.kind === "orthogonal", waypoints);
  if (!detour && requireClearance) return;
  const points = detour ?? route;
  return points.slice(1).flatMap((end, index) => {
    const start = points[index];
    return distanceBetweenPoints(start, end) > EPSILON ? [{ start, end }] : [];
  });
}

export function getEdgeSegments(edge: DiagramEdge, nodes: ReadonlyMap<string, DiagramNode>): Segment[] {
  return resolveEdgeSegments(edge, nodes, { requireClearance: false }) ?? [];
}

export function getEdgeLength(edge: DiagramEdge, nodes: ReadonlyMap<string, DiagramNode>): number {
  return getEdgeSegments(edge, nodes).reduce((length, { start, end }) => length + distanceBetweenPoints(start, end), 0);
}
