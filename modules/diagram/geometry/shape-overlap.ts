import type { DiagramNode, Point } from "../domain/schema";
import { shapes } from "../domain/shapes";
import { measureRectangles } from "./rectangles";
import { containsPoint, distanceToSegment, EPSILON, intersectSegments, nodeOutline, outlineSegments } from "./primitives";
import { nodeCollision } from "./node-collision";

export function measureShapes(a: DiagramNode, b: DiagramNode): { overlap: boolean; distance: number } {
  if (shapes[a.type].rectangularPerimeter && shapes[b.type].rectangularPerimeter) return measureRectangles(a, b);
  const first = outlineSegments(nodeOutline(a));
  const second = outlineSegments(nodeOutline(b));
  const inside = (point: Point, outline: typeof first) =>
    containsPoint(point, outline) && outline.every((edge) => distanceToSegment(point, edge) > EPSILON);
  if (first.some(({ start }) => inside(start, second)) || second.some(({ start }) => inside(start, first))) {
    return { overlap: true, distance: 0 };
  }
  let distance = Infinity;
  for (const edgeA of first) {
    for (const edgeB of second) {
      const hit = intersectSegments(edgeA, edgeB);
      // Clockwise outlines share interior along a common segment only when their edges run the same way.
      if (hit?.kind === "crossing" || (hit?.kind === "overlap" &&
        (edgeA.end.x - edgeA.start.x) * (edgeB.end.x - edgeB.start.x) +
        (edgeA.end.y - edgeA.start.y) * (edgeB.end.y - edgeB.start.y) > 0)) {
        return { overlap: true, distance: 0 };
      }
      if (hit) distance = 0;
      else if (distance > 0) distance = Math.min(distance,
        distanceToSegment(edgeA.start, edgeB), distanceToSegment(edgeA.end, edgeB),
        distanceToSegment(edgeB.start, edgeA), distanceToSegment(edgeB.end, edgeA));
    }
  }
  if (distance === 0) {
    const interiorA = nodeCollision(a, 0).interior;
    const interiorB = nodeCollision(b, 0).interior;
    if (first.some((edge) => interiorB(edge).length) || second.some((edge) => interiorA(edge).length)) {
      return { overlap: true, distance: 0 };
    }
  }
  return { overlap: false, distance };
}
