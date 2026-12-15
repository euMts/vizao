import { shapeCapabilities } from "../domain/capabilities";
import type { DiagramCommand } from "../domain/commands";
import { sameAnchor, type AttachedEndpoint, type DiagramEdge, type DiagramNode, type EdgeSide, type Point } from "../domain/schema";
import { distanceBetweenPoints, distanceToNode, EPSILON, projectToPerimeter, resolvePerimeterAnchor, type Segment } from "../geometry/primitives";
import { reanchorEdge } from "../geometry/routes";

export type ConnectionDraftState = {
  kind: "create" | "reconnect";
  edge: DiagramEdge;
  side: EdgeSide;
  snapped?: AttachedEndpoint;
  segments?: Segment[];
};

function perimeterCandidates(
  nodes: Iterable<DiagramNode>,
  pointer: Point,
  captureRadius: number,
  magnetRadius: number,
  fixed?: DiagramEdge["source"],
  allowInterior = false,
) {
  const nearby: { distance: number; candidates: AttachedEndpoint[] }[] = [];
  for (const node of nodes) {
    if (!shapeCapabilities[node.type].connect || distanceToNode(pointer, node) > captureRadius) continue;
    const projections = projectToPerimeter(node, pointer);
    const distance = projections[0].distance;
    const captureInterior = allowInterior && !(fixed?.kind === "attached" && fixed.nodeId === node.id);
    if (distance > captureRadius && !captureInterior) continue;

    const candidates: AttachedEndpoint[] = [];
    for (const { location, distance: gap } of projections) {
      if (gap > distance + EPSILON) break;
      const magnets = node.ports.filter(({ side }) => side === location.side).map((port) => ({
        endpoint: { kind: "attached", nodeId: node.id, portId: port.id } as const,
        distance: distanceBetweenPoints(pointer, resolvePerimeterAnchor(node, port).point),
      })).filter((port) => port.distance <= magnetRadius).sort((a, b) => a.distance - b.distance);
      candidates.push(...magnets.map(({ endpoint }) => endpoint));
      candidates.push({ kind: "attached", nodeId: node.id, ...location });
    }
    nearby.push({ distance, candidates: candidates.filter((endpoint) => !fixed || !sameAnchor(fixed, endpoint, node)) });
  }
  return nearby.sort((a, b) => a.distance - b.distance).flatMap(({ candidates }) => candidates);
}

export function resolveConnectionStart(nodes: Iterable<DiagramNode>, pointer: Point, captureRadius: number, magnetRadius: number) {
  return perimeterCandidates(nodes, pointer, captureRadius, magnetRadius)[0];
}

export function resolveConnectionDrag(
  { kind, edge, side }: ConnectionDraftState,
  nodes: ReadonlyMap<string, DiagramNode>,
  pointer: Point,
  captureRadius: number,
  magnetRadius: number,
  edges?: ReadonlyMap<string, DiagramEdge>,
): ConnectionDraftState {
  const fixed = edge[side === "source" ? "target" : "source"];
  const candidates = perimeterCandidates(nodes.values(), pointer, captureRadius, magnetRadius, fixed, kind === "create");
  for (const endpoint of candidates) {
    const resolved = reanchorEdge(edge, side, endpoint, nodes, edges);
    if (resolved) return { kind, side, ...resolved, snapped: endpoint };
  }
  const free = { kind: "free" as const, point: pointer };
  const resolved = reanchorEdge(edge, side, free, nodes, edges);
  if (resolved) return { kind, side, ...resolved };
  return { kind, side, edge: { ...edge, [side]: free, avoidObstacles: true }, ...(edge.branch && { segments: [] }) };
}

export function connectionDropCommand(original: DiagramEdge, draft: ConnectionDraftState): DiagramCommand | undefined {
  if (draft.kind === "create" && draft.edge.branch) {
    const start = draft.segments?.[0]?.start;
    if (start) return { type: "connectPorts", edge: { ...draft.edge, source: { kind: "free", point: start } } };
    return;
  }
  if (!draft.snapped) return;
  if (draft.kind === "create") return { type: "connectPorts", edge: draft.edge };
  if (draft.edge === original) return;
  return { type: "reconnectEdge", id: original.id, side: draft.side, endpoint: draft.snapped };
}
