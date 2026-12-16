import type { DiagramEdge, DiagramNode, EdgeSide } from "../domain/schema";
import type { RouteIndex } from "../geometry/route-index";
import { getEdgeSegments, resolveEndpoint } from "../geometry/routes";
import { edgeGeometry } from "./connection-path";
import type { FlowEdge, EndpointAnchorNode } from "./flow-elements";

const endpointAnchorSize = { width: 1, height: 1 };

export function adaptEdges(
  edges: ReadonlyMap<string, DiagramEdge>,
  nodes: ReadonlyMap<string, DiagramNode>,
  selection: ReadonlySet<string>,
  ghosts: ReadonlySet<string>,
  routes?: RouteIndex,
) {
  const anchors: EndpointAnchorNode[] = [];
  const flowEdges = [...edges.values()].flatMap((edge): FlowEdge[] => {
    const segments = routes ? routes.read(edge, nodes, edges) : getEdgeSegments(edge, nodes, edges);
    function endpoint(side: EdgeSide) {
      const ref = edge[side];
      if (ref.kind === "attached" && "portId" in ref) return { node: ref.nodeId, handle: ref.portId };
      const point = (side === "source" ? segments[0]?.start : segments.at(-1)?.end) ?? resolveEndpoint(ref, nodes)?.point;
      if (!point) return;
      // React Flow requires two node IDs. These adapter nodes never enter the domain model.
      // Keep the same mounted handle when the domain direction changes.
      const anchorSide = !edge.routingReversed ? side : side === "source" ? "target" : "source";
      const id = `anchor:${edge.id}:${anchorSide}`;
      anchors.push({
        id, type: "endpointAnchor", position: point, data: {}, ...endpointAnchorSize, measured: endpointAnchorSize,
        selectable: false, draggable: false, connectable: false, focusable: false, deletable: false,
        className: "diagram-endpoint-anchor", domAttributes: { "aria-hidden": true },
      });
      return { node: id, handle: "anchor" };
    }

    const source = endpoint("source");
    const target = endpoint("target");
    if (!source || !target) return [];
    const geometry = edgeGeometry(edge, nodes, segments);
    if (routes?.isProvisional(edge.id)) geometry.preview = true;
    return [{
      id: edge.id, type: "diagram", source: source.node, sourceHandle: source.handle,
      target: target.node, targetHandle: target.handle,
      selected: selection.has(edge.id),
      ...(ghosts.has(edge.id) && { className: "diagram-copy-preview", selectable: false, focusable: false }),
      ariaLabel: edge.data?.label || "Connection",
      data: geometry,
    }];
  });
  return { edges: flowEdges, anchors };
}
