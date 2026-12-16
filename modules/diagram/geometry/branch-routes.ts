import { inputLimits } from "../../../lib/input-limits";
import type { DiagramEdge, Point } from "../domain/schema";
import { distanceBetweenPoints, distanceToSegment, EPSILON, pointAt, type Segment } from "./primitives";

function directedSpans(edge: DiagramEdge, segments: readonly Segment[]) {
  const directed = edge.routingReversed
    ? [...segments].reverse().map(({ start, end }) => ({ start: end, end: start }))
    : segments;
  let total = 0;
  const spans = directed.map((segment) => {
    const length = distanceBetweenPoints(segment.start, segment.end);
    const span = { segment, length, offset: total };
    total += length;
    return span;
  });
  return { total, spans };
}

function orthogonalSpan({ segment: { start, end }, length }: { segment: Segment; length: number }) {
  return length > EPSILON && (start.x === end.x || start.y === end.y);
}

export function branchAnchor(parent: DiagramEdge, segments: readonly Segment[], offset: number) {
  const { total, spans } = directedSpans(parent, segments);
  const marker = offset * total;
  const span = spans.find(({ offset, length }) => marker <= offset + length) ?? spans.at(-1);
  if (!span) return;
  const { segment, length } = span;
  if (length <= EPSILON) return { point: segment.start };
  const point = pointAt(segment, (marker - span.offset) / length);
  if (!orthogonalSpan(span)) return { point };
  return { point, normal: { x: (segment.start.y - segment.end.y) / length, y: (segment.end.x - segment.start.x) / length } };
}

export function pickBranchReference(edge: DiagramEdge, segments: readonly Segment[], pointer: Point, radius: number): DiagramEdge["branch"] {
  const { total, spans } = directedSpans(edge, segments);
  let reference: DiagramEdge["branch"];
  let nearest = radius;
  for (const { segment, length, offset } of spans.filter(orthogonalSpan)) {
    const distance = distanceToSegment(pointer, segment);
    if (distance > nearest || (reference && distance === nearest)) continue;
    nearest = distance;
    const { min, max } = inputLimits.branchOffset;
    reference = { edgeId: edge.id, offset: Math.max(min, Math.min(max, (offset + length / 2) / total)) };
  }
  return reference;
}

export function branchRoute(parent: DiagramEdge, segments: readonly Segment[], offset: number, to: Point) {
  const { total, spans } = directedSpans(parent, segments);
  const marker = offset * total;
  const gap = (span: (typeof spans)[number]) => Math.max(span.offset - marker, marker - span.offset - span.length, 0);
  const span = spans.filter(orthogonalSpan).reduce<(typeof spans)[number] | undefined>((nearest, candidate) =>
    !nearest || gap(candidate) < gap(nearest) ? candidate : nearest, undefined);
  if (!span) return;

  const { segment, length } = span;
  const tangent = { x: (segment.end.x - segment.start.x) / length, y: (segment.end.y - segment.start.y) / length };
  const normal = { x: -tangent.y, y: tangent.x };
  const delta = { x: to.x - segment.start.x, y: to.y - segment.start.y };
  const along = delta.x * tangent.x + delta.y * tangent.y;
  const across = delta.x * normal.x + delta.y * normal.y;
  if (Math.abs(across) <= EPSILON) return;

  const half = length / 2;
  const lead = Math.min(20, length / 4);
  const departure = Math.max(0, Math.min(along, half) - lead);
  const from = pointAt(segment, departure / length);
  // The last leg grows from zero at the midpoint, so the elbow does not jump.
  const lastLeg = Math.min(Math.abs(across) / 2, Math.max(0, along - half));
  const secondTurn = { x: to.x - normal.x * Math.sign(across) * lastLeg, y: to.y - normal.y * Math.sign(across) * lastLeg };
  const firstTurn = {
    x: from.x * Math.abs(tangent.x) + secondTurn.x * Math.abs(normal.x),
    y: from.y * Math.abs(tangent.y) + secondTurn.y * Math.abs(normal.y),
  };
  return { points: [from, firstTurn, secondTurn, to], normal: { x: normal.x * Math.sign(across), y: normal.y * Math.sign(across) } };
}
