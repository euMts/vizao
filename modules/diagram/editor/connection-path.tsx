import { useId } from "react";
import { BaseEdge, useViewportStore, ViewportPortal } from "@xyflow/react";
import type { DiagramEdge, DiagramNode } from "../domain/schema";
import type { Segment } from "../geometry/primitives";
import { connectionPaint } from "../geometry/connection-paint";
import { ConnectionArrow } from "./connection-arrow";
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
  const paint = connectionPaint(geometry);
  if (!paint) return null;
  const { d, arrow, ...style } = paint;
  const { stroke, strokeWidth, strokeDasharray, strokeDashoffset } = style;

  return (
    <>
      {arrow && <ConnectionArrow id={markerId} stroke={stroke} />}
      {selected && <path className="diagram-edge-highlight" d={d}
        strokeDasharray={strokeDasharray} strokeDashoffset={strokeDashoffset} strokeWidth={strokeWidth + 1.5 / zoom} />}
      <BaseEdge id={id} path={d} style={style}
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
