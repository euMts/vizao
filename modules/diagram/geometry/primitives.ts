import { inputLimits } from "../../../lib/input-limits";
import type { DiagramNode, PerimeterLocation, Point } from "../domain/schema";
import { getShapePerimeter, shapeUnitPoint } from "../domain/shape-perimeter";
import { shapes } from "../domain/shapes";

export const EPSILON = 1e-7;

export type Bounds = { left: number; top: number; right: number; bottom: number };
export type Segment = { start: Point; end: Point };
export type SegmentIntersection =
  | { kind: "crossing" | "touch"; point: Point }
  | { kind: "overlap"; segment: Segment };

export function getUnrotatedBounds({ position, size }: DiagramNode): Bounds {
  return { left: position.x, top: position.y, right: position.x + size.width, bottom: position.y + size.height };
}

export function getNodeCenter({ position, size }: DiagramNode): Point {
  return { x: position.x + size.width / 2, y: position.y + size.height / 2 };
}

export function rotateVector(point: Point, degrees: number): Point {
  const radians = degrees * Math.PI / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return { x: point.x * cos - point.y * sin, y: point.x * sin + point.y * cos };
}

export function rotateAround(point: Point, center: Point, degrees: number): Point {
  if (!degrees) return point;
  const rotated = rotateVector({ x: point.x - center.x, y: point.y - center.y }, degrees);
  return { x: center.x + rotated.x, y: center.y + rotated.y };
}

export function getNodeCorners(node: DiagramNode, clearance = 0): Point[] {
  const { left, top, right, bottom } = expandBounds(getUnrotatedBounds(node), clearance);
  const center = getNodeCenter(node);
  return [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }]
    .map((point) => rotateAround(point, center, node.rotation ?? 0));
}

export function nodeOutline(node: DiagramNode): Point[] {
  if (shapes[node.type].rectangularPerimeter) return getNodeCorners(node);
  const center = getNodeCenter(node);
  return shapes[node.type].outline.map(({ x, y }) => rotateAround({
    x: node.position.x + x * node.size.width,
    y: node.position.y + y * node.size.height,
  }, center, node.rotation ?? 0));
}

export function getNodeBounds(node: DiagramNode): Bounds {
  if (!node.rotation) return getUnrotatedBounds(node);
  const outline = nodeOutline(node);
  return {
    left: Math.min(...outline.map(({ x }) => x)),
    right: Math.max(...outline.map(({ x }) => x)),
    top: Math.min(...outline.map(({ y }) => y)),
    bottom: Math.max(...outline.map(({ y }) => y)),
  };
}

const portNormals = {
  top: { x: 0, y: -1 }, right: { x: 1, y: 0 },
  bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 },
};

type PerimeterAnchor = { point: Point; normal: Point };
const sides = Object.keys(portNormals) as PerimeterLocation["side"][];

function rectangleAnchor(node: DiagramNode, location: PerimeterLocation): PerimeterAnchor {
  const local = shapeUnitPoint(node.type, location);
  const point = { x: node.position.x + local.x * node.size.width, y: node.position.y + local.y * node.size.height };
  const rotation = node.rotation ?? 0;
  return {
    point: rotateAround(point, getNodeCenter(node), rotation),
    normal: rotateVector(portNormals[location.side], rotation),
  };
}

function projectToRectangle(node: DiagramNode, point: Point) {
  const local = rotateAround(point, getNodeCenter(node), -(node.rotation ?? 0));
  const { x, y } = node.position;
  const { min, max } = inputLimits.portOffset;
  return sides.map((side) => {
    const horizontal = side === "top" || side === "bottom";
    const ratio = horizontal ? (local.x - x) / node.size.width : (local.y - y) / node.size.height;
    const location = { side, offset: Math.max(min, Math.min(max, ratio)) };
    const anchor = rectangleAnchor(node, location);
    return { location, anchor, distance: distanceBetweenPoints(point, anchor.point) };
  }).sort((a, b) => a.distance - b.distance);
}

function outwardNormal({ start, end }: Segment): Point {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.hypot(dx, dy);
  return length ? { x: dy / length, y: -dx / length } : { x: 0, y: 0 };
}

export function outlineSegments(points: readonly Point[]): Segment[] {
  return points.map((start, index) => ({ start, end: points[(index + 1) % points.length] }));
}

export function resolvePerimeterAnchor(node: DiagramNode, location: PerimeterLocation): PerimeterAnchor {
  if (shapes[node.type].rectangularPerimeter) return rectangleAnchor(node, location);
  const outline = outlineSegments(nodeOutline(node));
  const { edge, fraction } = getShapePerimeter(node.type).locate(location);
  const point = pointAt(outline[edge], fraction);
  const normal = outwardNormal(outline[edge]);
  if (fraction > EPSILON && fraction < 1 - EPSILON) return { point, normal };
  const adjacent = outwardNormal(outline[(edge + (fraction <= EPSILON ? -1 : 1) + outline.length) % outline.length]);
  const length = Math.hypot(normal.x + adjacent.x, normal.y + adjacent.y);
  return { point, normal: length ? { x: (normal.x + adjacent.x) / length, y: (normal.y + adjacent.y) / length } : normal };
}

export function projectToPerimeter(node: DiagramNode, point: Point) {
  if (shapes[node.type].rectangularPerimeter) return projectToRectangle(node, point);
  const perimeter = getShapePerimeter(node.type);
  return outlineSegments(nodeOutline(node)).map((segment, edge) => {
    const fraction = projectToSegment(point, segment);
    const location = perimeter.location({ edge, fraction });
    const projected = pointAt(segment, fraction);
    const anchor = { point: projected, normal: outwardNormal(segment) };
    return { location, anchor, distance: distanceBetweenPoints(point, projected) };
  }).sort((a, b) => a.distance - b.distance);
}

export function resolveAnchor(node: DiagramNode, portId: string): PerimeterAnchor | undefined {
  const port = node.ports.find(({ id }) => id === portId);
  if (port) return resolvePerimeterAnchor(node, port);
}

export function getPortPosition(node: DiagramNode, portId: string): Point | undefined {
  return resolveAnchor(node, portId)?.point;
}

export function distanceBetweenPoints(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function distanceBetweenRectangles(a: Bounds, b: Bounds): number {
  return Math.hypot(
    Math.max(0, a.left - b.right, b.left - a.right),
    Math.max(0, a.top - b.bottom, b.top - a.bottom),
  );
}

export function distanceToNode(point: Point, node: DiagramNode): number {
  if (!shapes[node.type].rectangularPerimeter) {
    const outline = outlineSegments(nodeOutline(node));
    return containsPoint(point, outline) ? 0 : Math.min(...outline.map((edge) => distanceToSegment(point, edge)));
  }
  const { x, y } = rotateAround(point, getNodeCenter(node), -(node.rotation ?? 0));
  return distanceBetweenRectangles(getUnrotatedBounds(node), { left: x, right: x, top: y, bottom: y });
}

export function pointAt({ start, end }: Segment, t: number): Point {
  return { x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t };
}

const subtract = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;
const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x;
const clamp = (value: number) => Math.max(0, Math.min(1, value));

export function projectToSegment(point: Point, segment: Segment): number {
  const vector = subtract(segment.end, segment.start);
  const lengthSquared = dot(vector, vector);
  return lengthSquared <= EPSILON ** 2 ? 0 : clamp(dot(subtract(point, segment.start), vector) / lengthSquared);
}

export function distanceToSegment(point: Point, segment: Segment): number {
  return distanceBetweenPoints(point, pointAt(segment, projectToSegment(point, segment)));
}

export function containsPoint(point: Point, outline: readonly Segment[]): boolean {
  let inside = false;
  for (const { start, end } of outline) {
    if ((start.y > point.y) === (end.y > point.y)) continue;
    if (point.x < start.x + (point.y - start.y) * (end.x - start.x) / (end.y - start.y)) inside = !inside;
  }
  return inside;
}

export function intersectSegments(a: Segment, b: Segment): SegmentIntersection | undefined {
  const r = subtract(a.end, a.start);
  const s = subtract(b.end, b.start);
  const lengthA = Math.hypot(r.x, r.y);
  const lengthB = Math.hypot(s.x, s.y);
  if (lengthA <= EPSILON) return distanceToSegment(a.start, b) <= EPSILON ? { kind: "touch", point: a.start } : undefined;
  if (lengthB <= EPSILON) return distanceToSegment(b.start, a) <= EPSILON ? { kind: "touch", point: b.start } : undefined;

  const difference = subtract(b.start, a.start);
  const denominator = cross(r, s);
  const toleranceA = EPSILON / lengthA;
  const toleranceB = EPSILON / lengthB;
  if (Math.abs(denominator) / Math.max(lengthA, lengthB) <= EPSILON &&
      Math.abs(cross(difference, r)) / lengthA <= EPSILON &&
      Math.abs(cross(subtract(b.end, a.start), r)) / lengthA <= EPSILON) {
    const first = dot(difference, r) / (lengthA ** 2);
    const second = dot(subtract(b.end, a.start), r) / (lengthA ** 2);
    const start = Math.max(0, Math.min(first, second));
    const end = Math.min(1, Math.max(first, second));
    if (end < start - toleranceA) return;
    if (end - start <= toleranceA) return { kind: "touch", point: pointAt(a, clamp((start + end) / 2)) };
    return { kind: "overlap", segment: { start: pointAt(a, start), end: pointAt(a, end) } };
  }

  if (denominator === 0) return;
  const t = cross(difference, s) / denominator;
  const u = cross(difference, r) / denominator;
  if (t < -toleranceA || t > 1 + toleranceA || u < -toleranceB || u > 1 + toleranceB) return;
  const interior = t > toleranceA && t < 1 - toleranceA && u > toleranceB && u < 1 - toleranceB;
  return { kind: interior ? "crossing" : "touch", point: pointAt(a, clamp(t)) };
}

export function segmentInBounds(segment: Segment, bounds: Bounds): [number, number] | undefined {
  let enter = 0;
  let leave = 1;
  const { start, end } = segment;
  for (const [origin, delta, min, max] of [
    [start.x, end.x - start.x, bounds.left, bounds.right],
    [start.y, end.y - start.y, bounds.top, bounds.bottom],
  ]) {
    if (min > max) return;
    if (Math.abs(delta) <= EPSILON) {
      if (origin < min || origin > max) return;
      continue;
    }
    const a = (min - origin) / delta;
    const b = (max - origin) / delta;
    enter = Math.max(enter, Math.min(a, b));
    leave = Math.min(leave, Math.max(a, b));
    if (enter > leave) return;
  }
  return [enter, leave];
}

export function expandBounds(bounds: Bounds, distance: number): Bounds {
  return {
    left: bounds.left - distance,
    top: bounds.top - distance,
    right: bounds.right + distance,
    bottom: bounds.bottom + distance,
  };
}

export function intersectsNode(segment: Segment, bounds: Bounds, clearance = 0): boolean {
  return segmentInBounds(segment, expandBounds(bounds, Math.max(0, clearance))) !== undefined;
}
