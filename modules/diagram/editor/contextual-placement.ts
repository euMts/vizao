import type { Point, Size } from "../domain/schema";
import { distanceBetweenPoints, pointAt, type Bounds, type Segment } from "../geometry/primitives";

export const toolbarInset = 6;

export function pathMidpoint(segments: readonly Segment[]): Point | undefined {
  const lengths = segments.map(({ start, end }) => distanceBetweenPoints(start, end));
  let remaining = lengths.reduce((total, length) => total + length, 0) / 2;
  for (const [index, length] of lengths.entries()) {
    if (length > 0 && remaining <= length) return pointAt(segments[index], remaining / length);
    remaining -= length;
  }
}

export function placeToolbar(
  anchor: Bounds, canvas: Size, toolbar: Size, obstacles: readonly Bounds[],
): Point {
  const { width, height } = toolbar;
  const centerX = (anchor.left + anchor.right - width) / 2;
  const centerY = (anchor.top + anchor.bottom - height) / 2;
  const candidates = [
    { x: centerX, y: anchor.top - height },
    { x: centerX, y: anchor.bottom },
    { x: anchor.right, y: centerY },
    { x: anchor.left - width, y: centerY },
  ];
  let placement = { x: toolbarInset, y: toolbarInset };
  let best = Infinity;
  for (const candidate of candidates) {
    const x = Math.max(toolbarInset, Math.min(candidate.x, canvas.width - width - toolbarInset));
    const y = Math.max(toolbarInset, Math.min(candidate.y, canvas.height - height - toolbarInset));
    const overlap = [anchor, ...obstacles].reduce((area, box) => area +
      Math.max(0, Math.min(x + width, box.right) - Math.max(x, box.left)) *
      Math.max(0, Math.min(y + height, box.bottom) - Math.max(y, box.top)), 0);
    if (overlap < best) {
      placement = { x, y };
      best = overlap;
    }
    if (overlap === 0) break;
  }
  return placement;
}
