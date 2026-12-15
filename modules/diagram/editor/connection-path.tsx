import { useId } from "react";
import { BaseEdge, useViewportStore, ViewportPortal } from "@xyflow/react";
import { DEFAULT_EDGE_STROKE, DEFAULT_EDGE_STROKE_WIDTH, type DiagramEdge, type DiagramNode } from "../domain/schema";
import { distanceBetweenPoints, type Segment } from "../geometry/primitives";
import { getEdgeSegments } from "../geometry/routes";

type ConnectionGeometry = Pick<DiagramEdge, "style" | "routingReversed"> & {
  segments: Segment[];
  strokeLinejoin?: "round";
  preview?: boolean;
};

export function edgeGeometry(edge: DiagramEdge, nodes: ReadonlyMap<string, DiagramNode>, segments = getEdgeSegments(edge, nodes)): ConnectionGeometry {
  return {
    segments,
    style: edge.style,
    routingReversed: edge.routingReversed,
    strokeLinejoin: edge.branch ? "round" : undefined,
  };
}

export function ConnectionPath({ id, geometry, selected = false, interactive = false }: {
  id: string;
  geometry: ConnectionGeometry;
  selected?: boolean;
  interactive?: boolean;
}) {
  const zoom = useViewportStore((state) => state.transform[2]);
  const markerId = useId();
  const { segments, style, routingReversed, preview } = geometry;
  const start = segments[0]?.start;
  if (!start) return null;
  const path = `M ${start.x} ${start.y} ${segments.map(({ end }) => `L ${end.x} ${end.y}`).join(" ")}`;
  const stroke = preview ? "var(--canvas-preview)" : style.stroke ?? DEFAULT_EDGE_STROKE;
  const strokeWidth = style.strokeWidth ?? DEFAULT_EDGE_STROKE_WIDTH;
  const dash = strokeWidth * 5;
  const gap = strokeWidth * 3;
  const strokeDasharray = style.lineStyle === "dashed" ? `${dash} ${gap}` : undefined;
  // Reflect the dash pattern around the original path so only the arrow moves.
  const strokeDashoffset = strokeDasharray && routingReversed
    ? (dash - segments.reduce((length, { start, end }) => length + distanceBetweenPoints(start, end), 0)) % (dash + gap)
    : undefined;
  const arrow = style.arrowEnd !== false && segments.length > 0;

  return (
    <>
      {arrow && <defs>
        <marker id={markerId} markerWidth={12.5} markerHeight={12.5} viewBox="-10 -10 20 20"
          markerUnits="strokeWidth" orient="auto" refX="0" refY="0">
          <polyline points="-5,-4 0,0 -5,4 -5,-4" fill={stroke} stroke={stroke}
            strokeWidth={1} strokeLinecap="round" strokeLinejoin="round" />
        </marker>
      </defs>}
      {selected && <path className="diagram-edge-highlight" d={path}
        strokeDasharray={strokeDasharray} strokeDashoffset={strokeDashoffset} strokeWidth={strokeWidth + 1.5 / zoom} />}
      <BaseEdge id={id} path={path} style={{ stroke, strokeWidth, strokeDasharray, strokeDashoffset, strokeLinejoin: geometry.strokeLinejoin }}
        markerEnd={arrow ? `url(#${markerId})` : undefined}
        interactionWidth={interactive ? Math.max(strokeWidth, 20 / zoom) : 0} />
    </>
  );
}

export function ConnectionDraft({ edge, nodes, segments }: {
  edge: DiagramEdge;
  nodes: ReadonlyMap<string, DiagramNode>;
  segments?: Segment[];
}) {
  return (
    <ViewportPortal>
      <svg className="diagram-connection-draft" aria-hidden="true">
      <ConnectionPath id={edge.id} geometry={{ ...edgeGeometry(edge, nodes, segments), preview: true }} />
      </svg>
    </ViewportPortal>
  );
}
