import type { DiagramEdge, DiagramNode, EdgeSide } from "../domain/schema";
import { edgeGeometry } from "./connection-path";
import type { FlowEdge, FreeAnchorNode } from "./flow-elements";

const freeAnchorSize = { width: 1, height: 1 };

export function adaptEdges(
  edges: DiagramEdge[],
  nodes: ReadonlyMap<string, DiagramNode>,
  selection: ReadonlySet<string>,
  ghosts: ReadonlySet<string>,
) {
  const anchors: FreeAnchorNode[] = [];
  const flowEdges = edges.map((edge): FlowEdge => {
    function endpoint(side: EdgeSide) {
      const ref = edge[side];
      if (ref.kind === "attached") return { node: ref.nodeId, handle: ref.portId };
      // React Flow requires two node IDs. These adapter nodes never enter the domain model.
      // Keep the same mounted handle when the domain direction changes.
      const anchorSide = !edge.routingReversed ? side : side === "source" ? "target" : "source";
      const id = `anchor:${edge.id}:${anchorSide}`;
      anchors.push({
        id, type: "freeAnchor", position: ref.point, data: {}, ...freeAnchorSize, measured: freeAnchorSize,
        selectable: false, draggable: false, connectable: false, focusable: false, deletable: false,
        className: "diagram-free-anchor", domAttributes: { "aria-hidden": true },
      });
      return { node: id, handle: "free" };
    }

    const source = endpoint("source");
    const target = endpoint("target");
    return {
      id: edge.id, type: "diagram", source: source.node, sourceHandle: source.handle,
      target: target.node, targetHandle: target.handle,
      selected: selection.has(edge.id),
      ...(ghosts.has(edge.id) && { className: "diagram-copy-preview", selectable: false, focusable: false }),
      ariaLabel: edge.data?.label || "Connection",
      data: edgeGeometry(edge, nodes),
    };
  });
  return { edges: flowEdges, anchors };
}
