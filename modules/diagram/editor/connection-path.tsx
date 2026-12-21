import { useId, useLayoutEffect, useRef, useState } from "react";
import { BaseEdge, useViewportStore, ViewportPortal } from "@xyflow/react";
import type { DiagramEdge, DiagramNode } from "../domain/schema";
import type { Bounds, Segment } from "../geometry/primitives";
import { connectionPaint } from "../geometry/connection-paint";
import { ConnectionArrow } from "./connection-arrow";
import { getEdgeSegments } from "../geometry/routes";
import { distanceBetweenPoints, expandBounds, getNodeBounds, pointAt } from "../geometry/primitives";
import { shapes } from "../domain/shapes";
import { inputLimits } from "../../../lib/input-limits";

// Canvas units. An answer label sits just past the question card; other labels sit at mid-length.
// When that spot would cover a card, the label slides along the path to the nearest clear spot.
const labelFontSize = 12;
const sourceLabelDistance = 28;
const labelSlideStep = 6;
const labelCardGap = 3;

export type LabelArea = { text: string; obstacles: readonly Bounds[] };

/** Conservative box of a label drawn centered on a point, halo included. */
function labelBox({ x, y }: { x: number; y: number }, text: string): Bounds {
  const width = [...text].length * labelFontSize * 0.62 + 6;
  const height = labelFontSize * 1.2 + 4;
  return { left: x - width / 2, right: x + width / 2, top: y - height / 2, bottom: y + height / 2 };
}

function overlaps(a: Bounds, b: Bounds) {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

export function labelPoint(segments: readonly Segment[], atSource: boolean, area?: LabelArea) {
  const lengths = segments.map(({ start, end }) => distanceBetweenPoints(start, end));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  if (!total) return;
  const at = (distance: number) => {
    let remaining = distance;
    for (const [index, segment] of segments.entries()) {
      if (remaining <= lengths[index] || index === segments.length - 1) {
        return pointAt(segment, lengths[index] ? Math.min(1, remaining / lengths[index]) : 0);
      }
      remaining -= lengths[index];
    }
    return segments[0].start;
  };
  const preferred = atSource ? Math.min(sourceLabelDistance, total * 0.4) : total / 2;
  const first = at(preferred);
  if (!area?.obstacles.length) return first;
  const clear = (point: { x: number; y: number }) => {
    const box = labelBox(point, area.text);
    return !area.obstacles.some((obstacle) => overlaps(box, obstacle));
  };
  if (clear(first)) return first;
  // Answer labels stay near their question card, so they only slide forward.
  for (let offset = labelSlideStep; offset <= total; offset += labelSlideStep) {
    for (const distance of atSource ? [preferred + offset] : [preferred + offset, preferred - offset]) {
      if (distance < 0 || distance > total) continue;
      const point = at(distance);
      if (clear(point)) return point;
    }
  }
  return first;
}

/** Visible, non-container cards a label must not cover. Container bodies are traversable. */
function labelObstacles(nodes: ReadonlyMap<string, DiagramNode>, segments: readonly Segment[]): Bounds[] {
  if (!segments.length) return [];
  const xs = segments.flatMap(({ start, end }) => [start.x, end.x]);
  const ys = segments.flatMap(({ start, end }) => [start.y, end.y]);
  const reach = expandBounds({ left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) }, 200);
  const obstacles: Bounds[] = [];
  for (const node of nodes.values()) {
    if (node.hidden || shapes[node.type].capabilities.container) continue;
    const bounds = getNodeBounds(node);
    if (overlaps(bounds, reach)) obstacles.push(expandBounds(bounds, labelCardGap));
  }
  return obstacles;
}

type ConnectionGeometry = Pick<DiagramEdge, "style" | "routingReversed"> & {
  segments: Segment[];
  label?: { text: string; atSource: boolean; obstacles: readonly Bounds[] };
  strokeLinejoin?: "round";
  preview?: boolean;
};

export function edgeGeometry(edge: DiagramEdge, nodes: ReadonlyMap<string, DiagramNode>, segments = getEdgeSegments(edge, nodes)): ConnectionGeometry {
  const text = edge.data?.label?.trim();
  const source = edge.source.kind === "attached" ? nodes.get(edge.source.nodeId) : undefined;
  return {
    segments,
    ...(text && { label: {
      text, atSource: Boolean(source && shapes[source.type].branchLabels), obstacles: labelObstacles(nodes, segments),
    } }),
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

// Plate behind a connection label, in canvas units: it hides the line under the text on
// screen and in PNG exports alike, which a stroke halo does not do reliably.
const labelPlatePadding = { x: 4, y: 1.5 };
const labelPlateFill = "#ffffff";

function ConnectionLabel({ geometry, color }: { geometry: ConnectionGeometry; color: string }) {
  const { label, segments } = geometry;
  const point = label && labelPoint(segments, label.atSource, label);
  const text = useRef<SVGTextElement>(null);
  const [plate, setPlate] = useState<{ x: number; y: number; width: number; height: number }>();
  useLayoutEffect(() => {
    const box = text.current?.getBBox();
    setPlate(box && box.width ? {
      x: box.x - labelPlatePadding.x, y: box.y - labelPlatePadding.y,
      width: box.width + 2 * labelPlatePadding.x, height: box.height + 2 * labelPlatePadding.y,
    } : undefined);
  }, [label?.text, point?.x, point?.y]);
  if (!label || !point) return null;
  return (
    <g aria-hidden="true">
      {plate && <rect {...plate} rx={3} fill={labelPlateFill} />}
      <text ref={text} className="diagram-edge-label" x={point.x} y={point.y} fill={color} fontSize={labelFontSize}
        textAnchor="middle" dy="0.35em">{label.text}</text>
    </g>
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
  const atSource = geometry.label?.atSource ?? Boolean(source && shapes[source.type].branchLabels);
  const point = labelPoint(segments, atSource, {
    text: edge.data?.label ?? "", obstacles: geometry.label?.obstacles ?? labelObstacles(nodes, segments),
  });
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
