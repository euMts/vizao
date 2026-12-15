import type { DiagramNode, Point } from "../domain/schema";
import { shapes } from "../domain/shapes";
import {
  containsPoint, distanceBetweenPoints, distanceToSegment, EPSILON, expandBounds, getNodeBounds, getNodeCenter,
  getUnrotatedBounds, intersectSegments, nodeOutline, outlineSegments, pointAt,
  projectToSegment, rotateAround, segmentInBounds, type Segment,
} from "./primitives";

type Interval = [number, number];

function merge(intervals: Interval[], tolerance: number): Interval[] {
  const merged: Interval[] = [];
  for (const [start, end] of intervals.sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && start <= last[1] + tolerance) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

function circleInterval(segment: Segment, center: Point, radius: number): Interval | undefined {
  const dx = segment.end.x - segment.start.x;
  const dy = segment.end.y - segment.start.y;
  const length = Math.hypot(dx, dy);
  if (!length) return distanceBetweenPoints(segment.start, center) <= radius ? [0, 1] : undefined;
  const x = center.x - segment.start.x;
  const y = center.y - segment.start.y;
  const perpendicular = Math.abs(x * dy - y * dx) / length;
  if (perpendicular > radius) return;
  const middle = (x * dx + y * dy) / length ** 2;
  const half = Math.sqrt((radius - perpendicular) * (radius + perpendicular)) / length;
  const start = Math.max(0, middle - half);
  const end = Math.min(1, middle + half);
  return start <= end ? [start, end] : undefined;
}

function edgeStripInterval(segment: Segment, edge: Segment, radius: number): Interval | undefined {
  const dx = edge.end.x - edge.start.x;
  const dy = edge.end.y - edge.start.y;
  const length = Math.hypot(dx, dy);
  if (!length) return;
  const local = ({ x, y }: Point) => ({
    x: ((x - edge.start.x) * dx + (y - edge.start.y) * dy) / length,
    y: ((y - edge.start.y) * dx - (x - edge.start.x) * dy) / length,
  });
  return segmentInBounds({ start: local(segment.start), end: local(segment.end) }, {
    left: 0, right: length, top: -radius, bottom: radius,
  });
}

export function nodeCollision(node: DiagramNode, clearance: number) {
  if (shapes[node.type].rectangularPerimeter) {
    const bounds = getUnrotatedBounds(node);
    const center = getNodeCenter(node);
    const interior = expandBounds(bounds, -EPSILON);
    const buffered = expandBounds(bounds, clearance);
    function clip(segment: Segment, box: typeof bounds): Interval[] {
      const local = node.rotation ? {
        start: rotateAround(segment.start, center, -node.rotation),
        end: rotateAround(segment.end, center, -node.rotation),
      } : segment;
      const interval = segmentInBounds(local, box);
      return interval ? [interval] : [];
    }
    return { interior: (segment: Segment) => clip(segment, interior), nearby: (segment: Segment) => clip(segment, buffered) };
  }
  const outline = outlineSegments(nodeOutline(node));
  const bounds = getNodeBounds(node);
  const buffer = expandBounds(bounds, clearance);
  function strictlyInside(point: Point) {
    return containsPoint(point, outline) && outline.every((edge) => distanceToSegment(point, edge) > EPSILON);
  }

  function interior(segment: Segment): Interval[] {
    if (!segmentInBounds(segment, bounds)) return [];
    if (distanceBetweenPoints(segment.start, segment.end) <= EPSILON) {
      return strictlyInside(segment.start) ? [[0, 1]] : [];
    }
    const breaks = [0, 1];
    for (const edge of outline) {
      const hit = intersectSegments(segment, edge);
      if (!hit) continue;
      if (hit.kind === "overlap") {
        breaks.push(projectToSegment(hit.segment.start, segment), projectToSegment(hit.segment.end, segment));
      } else {
        breaks.push(projectToSegment(hit.point, segment));
      }
    }
    breaks.sort((a, b) => a - b);
    const intervals: Interval[] = [];
    for (let index = 1; index < breaks.length; index++) {
      const start = breaks[index - 1];
      const end = breaks[index];
      if (end > start && strictlyInside(pointAt(segment, (start + end) / 2))) intervals.push([start, end]);
    }
    return intervals;
  }

  function nearby(segment: Segment): Interval[] {
    if (!segmentInBounds(segment, buffer)) return [];
    // An expanded outline is the interior plus a strip and a round cap for each edge.
    const intervals = interior(segment);
    for (const edge of outline) {
      const strip = edgeStripInterval(segment, edge, clearance);
      const cap = circleInterval(segment, edge.start, clearance);
      if (strip) intervals.push(strip);
      if (cap) intervals.push(cap);
    }
    return merge(intervals, EPSILON / Math.max(1, distanceBetweenPoints(segment.start, segment.end)));
  }

  return { interior, nearby };
}

export function terminalContacts(
  segments: Segment[], nearby: (segment: Segment) => Interval[], reversed: boolean,
): Set<Segment> {
  const contacts = new Set<Segment>();
  for (const segment of reversed ? [...segments].reverse() : segments) {
    const intervals = nearby(segment);
    if (intervals.length !== 1) break;
    const [[enter, leave]] = intervals;
    if (reversed ? leave < 1 : enter > 0) break;
    contacts.add(segment);
    if (reversed ? enter > 0 : leave < 1) break;
  }
  return contacts;
}
