import type { DiagramEdge, Point } from "../domain/schema";
import { distanceBetweenPoints, EPSILON, pointAt, projectToSegment, type Segment } from "./primitives";
import { curveMidpoint, getCurveControl } from "./routes";

export type RouteGrip =
  | { kind: "waypoint" | "segment"; index: number; point: Point }
  | { kind: "curve"; point: Point };

export function routeGrips(edge: DiagramEdge, segments: Segment[], from: Point, to: Point): RouteGrip[] {
  if (edge.route.kind === "curved") {
    const preferred = curveMidpoint(from, to, getCurveControl(edge, from, to));
    const candidates = edge.route.mode === "auto"
      ? [preferred, { x: from.x + to.x - preferred.x, y: from.y + to.y - preferred.y }]
      : [preferred];
    let point = preferred;
    let gap = Infinity;
    for (const candidate of candidates) {
      for (const segment of segments) {
        const projected = pointAt(segment, projectToSegment(candidate, segment));
        const distance = distanceBetweenPoints(candidate, projected);
        if (distance >= gap) continue;
        gap = distance;
        point = projected;
      }
    }
    return [{ kind: "curve", point }];
  }
  const waypoints = edge.route.mode === "manual" ? edge.route.waypoints : [];
  const grips: RouteGrip[] = waypoints.map((point, index) => ({ kind: "waypoint", index, point }));
  segments.forEach((segment, index) => {
    const point = pointAt(segment, 0.5);
    if (!waypoints.some((waypoint) => distanceBetweenPoints(waypoint, point) <= EPSILON)) {
      grips.push({ kind: "segment", index, point });
    }
  });
  return grips;
}

export function editRoute(
  edge: DiagramEdge,
  segments: Segment[],
  from: Point,
  to: Point,
  grip: RouteGrip,
  position: Point,
): DiagramEdge["route"] {
  if (grip.kind === "curve") {
    return { mode: "manual", kind: "curved", control: {
      x: 2 * position.x - (from.x + to.x) / 2,
      y: 2 * position.y - (from.y + to.y) / 2,
    } };
  }
  const kind = edge.route.kind === "orthogonal" ? "orthogonal" : "polyline";
  if (grip.kind === "waypoint" && edge.route.mode === "manual" && edge.route.kind !== "curved") {
    return { mode: "manual", kind, waypoints: edge.route.waypoints.map((point, index) => index === grip.index ? position : point) };
  }

  const segment = segments[grip.index];
  if (!segment) return edge.route;
  const vertices = [from, ...segments.map(({ end }) => end)];
  if (kind === "polyline") {
    vertices.splice(grip.index + 1, 0, position);
    return { mode: "manual", kind, waypoints: vertices.slice(1, -1) };
  }
  const dx = segment.start.x === segment.end.x ? position.x - grip.point.x : 0;
  const dy = segment.start.y === segment.end.y ? position.y - grip.point.y : 0;
  const first = { x: segment.start.x + dx, y: segment.start.y + dy };
  const last = { x: segment.end.x + dx, y: segment.end.y + dy };
  const before = grip.index === 0 ? [from] : vertices.slice(0, grip.index);
  const after = grip.index === segments.length - 1 ? [to] : vertices.slice(grip.index + 2);
  return { mode: "manual", kind, waypoints: [...before, first, last, ...after].slice(1, -1) };
}
