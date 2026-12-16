import { DEFAULT_EDGE_STROKE, DEFAULT_EDGE_STROKE_WIDTH, type DiagramEdge } from "../domain/schema";
import { distanceBetweenPoints, type Segment } from "./primitives";

type ConnectionPaintInput = Pick<DiagramEdge, "style" | "routingReversed"> & {
  segments: readonly Segment[];
  strokeLinejoin?: "round";
  preview?: boolean;
};

export function connectionPaint({ segments, style, routingReversed, strokeLinejoin, preview }: ConnectionPaintInput) {
  const start = segments[0]?.start;
  if (!start) return null;
  const d = `M ${start.x} ${start.y} ${segments.map(({ end }) => `L ${end.x} ${end.y}`).join(" ")}`;
  const stroke = preview ? "var(--canvas-preview)" : style.stroke ?? DEFAULT_EDGE_STROKE;
  const strokeWidth = style.strokeWidth ?? DEFAULT_EDGE_STROKE_WIDTH;
  const dash = strokeWidth * 5;
  const gap = strokeWidth * 3;
  const strokeDasharray = style.lineStyle === "dashed" ? `${dash} ${gap}` : undefined;
  // Reflect the dash pattern around the original path so only the arrow moves.
  const strokeDashoffset = strokeDasharray && routingReversed
    ? (dash - segments.reduce((length, { start, end }) => length + distanceBetweenPoints(start, end), 0)) % (dash + gap)
    : undefined;
  return { d, stroke, strokeWidth, strokeDasharray, strokeDashoffset, strokeLinejoin, arrow: style.arrowEnd !== false };
}
