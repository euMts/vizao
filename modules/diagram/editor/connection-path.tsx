import { useId, useRef } from "react";
import { BaseEdge, useViewportStore, ViewportPortal } from "@xyflow/react";
import type { DiagramEdge, DiagramNode } from "../domain/schema";
import type { Segment } from "../geometry/primitives";
import { connectionPaint } from "../geometry/connection-paint";
import { ConnectionArrow } from "./connection-arrow";
import { getEdgeSegments } from "../geometry/routes";
import { distanceBetweenPoints, pointAt } from "../geometry/primitives";
import { shapes } from "../domain/shapes";
import { inputLimits } from "../../../lib/input-limits";

// Canvas units. An answer label sits just past the question card; other labels sit at mid-length.
const labelFontSize = 12;
const sourceLabelDistance = 28;

export function labelPoint(segments: readonly Segment[], atSource: boolean) {
  const lengths = segments.map(({ start, end }) => distanceBetweenPoints(start, end));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  if (!total) return;
  let remaining = atSource ? Math.min(sourceLabelDistance, total * 0.4) : total / 2;
  for (const [index, segment] of segments.entries()) {
    if (remaining <= lengths[index] || index === segments.length - 1) {
      return pointAt(segment, lengths[index] ? Math.min(1, remaining / lengths[index]) : 0);
    }
    remaining -= lengths[index];
  }
}

type ConnectionGeometry = Pick<DiagramEdge, "style" | "routingReversed"> & {
  segments: Segment[];
  label?: { text: string; atSource: boolean };
  strokeLinejoin?: "round";
  preview?: boolean;
};

export function edgeGeometry(edge: DiagramEdge, nodes: ReadonlyMap<string, DiagramNode>, segments = getEdgeSegments(edge, nodes)): ConnectionGeometry {
  const text = edge.data?.label?.trim();
  const source = edge.source.kind === "attached" ? nodes.get(edge.source.nodeId) : undefined;
  return {
    segments,
    ...(text && { label: { text, atSource: Boolean(source && shapes[source.type].branchLabels) } }),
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
      {geometry.label && <ConnectionLabel geometry={geometry} color={stroke} />}
    </>
  );
}

function ConnectionLabel({ geometry, color }: { geometry: ConnectionGeometry; color: string }) {
  const { label, segments } = geometry;
  const point = label && labelPoint(segments, label.atSource);
  if (!label || !point) return null;
  return (
    <text className="diagram-edge-label" x={point.x} y={point.y} fill={color} fontSize={labelFontSize}
      textAnchor="middle" dominantBaseline="central" aria-hidden="true">{label.text}</text>
  );
}

/** Inline editor for a connection label, placed where the label is drawn. */
export function ConnectionLabelEditor({ edge, nodes, segments, onCommit, onCancel }: {
  edge: DiagramEdge;
  nodes: ReadonlyMap<string, DiagramNode>;
  segments: Segment[];
  onCommit: (label: string) => void;
  onCancel: () => void;
}) {
  const cancelled = useRef(false);
  const geometry = edgeGeometry(edge, nodes, segments);
  const source = edge.source.kind === "attached" ? nodes.get(edge.source.nodeId) : undefined;
  const point = labelPoint(segments, geometry.label?.atSource ?? Boolean(source && shapes[source.type].branchLabels));
  if (!point) return null;
  return (
    <ViewportPortal>
      <input className="diagram-edge-label-input nodrag nopan" aria-label="Connection label" autoFocus
        defaultValue={edge.data?.label ?? ""} maxLength={inputLimits.connectionLabel.maxLength}
        style={{ left: point.x, top: point.y, fontSize: labelFontSize }}
        onFocus={({ currentTarget }) => currentTarget.select()}
        onBlur={({ currentTarget }) => { if (!cancelled.current) onCommit(currentTarget.value); }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") {
            cancelled.current = true;
            onCancel();
          }
        }} />
    </ViewportPortal>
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
