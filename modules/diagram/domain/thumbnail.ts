import { cardPaintCapabilities } from "../geometry/text-layout";
import { connectionPaint } from "../geometry/connection-paint";
import { expandBounds, getNodeBounds } from "../geometry/primitives";
import { getEdgeSegments } from "../geometry/routes";
import { edgeVisuallyHidden, isEffectivelyHidden, nodesById } from "./membership";
import { getNodeOrder } from "./node-order";
import type { Diagram, DiagramNode } from "./schema";
import { shapes } from "./shapes";

type DiagramPreviewNode = Pick<DiagramNode, "id" | "type" | "position" | "size" | "rotation" | "style"> & {
  label: string;
};

type DiagramPreviewEdge = NonNullable<ReturnType<typeof connectionPaint>>;

export type DiagramPreview = {
  bounds: { x: number; y: number; width: number; height: number };
  empty: boolean;
  nodes: DiagramPreviewNode[];
  edges: DiagramPreviewEdge[];
};

export function diagramThumbnail(diagram: Pick<Diagram, "nodes" | "edges" | "nodeOrder">): DiagramPreview {
  const byId = nodesById(diagram.nodes);
  const visibleEdges = new Map(diagram.edges
    .filter((edge) => !edgeVisuallyHidden(edge, diagram.nodes, diagram.edges))
    .map((edge) => [edge.id, edge]));
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;

  function include(minX: number, minY: number, maxX: number, maxY: number) {
    left = Math.min(left, minX);
    top = Math.min(top, minY);
    right = Math.max(right, maxX);
    bottom = Math.max(bottom, maxY);
  }

  const nodes = getNodeOrder(diagram).flatMap((id): DiagramPreviewNode[] => {
    const node = byId.get(id);
    if (!node || isEffectivelyHidden(diagram.nodes, id)) return [];
    const shape = shapes[node.type];
    const borderWidth = cardPaintCapabilities(node.type, node.data.label).border ? (node.style.borderWidth ?? shape.style.borderWidth) : 0;
    const bounds = expandBounds(getNodeBounds(node), borderWidth / 2);
    include(bounds.left, bounds.top, bounds.right, bounds.bottom);
    const { type, position, size, rotation, style, data } = node;
    return [{ id, type, position, size, rotation, style, label: data.label }];
  });

  const edges = Array.from(visibleEdges.values()).flatMap((edge): DiagramPreviewEdge[] => {
    const segments = getEdgeSegments(edge, byId, visibleEdges);
    const paint = connectionPaint({ ...edge, segments, strokeLinejoin: edge.branch ? "round" : undefined });
    if (!paint) return [];
    const outset = paint.strokeWidth * (paint.arrow ? 4 : 0.5);
    for (const { start, end } of segments) {
      include(
        Math.min(start.x, end.x) - outset, Math.min(start.y, end.y) - outset,
        Math.max(start.x, end.x) + outset, Math.max(start.y, end.y) + outset,
      );
    }
    return [paint];
  });

  if (!nodes.length && !edges.length) {
    return { bounds: { x: 0, y: 0, width: 160, height: 96 }, empty: true, nodes, edges };
  }
  const pad = 8;
  return {
    bounds: { x: left - pad, y: top - pad, width: right - left + 2 * pad, height: bottom - top + 2 * pad },
    empty: false,
    nodes,
    edges,
  };
}
