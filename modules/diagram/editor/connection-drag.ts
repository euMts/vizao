import { isEffectivelyHidden, isEffectivelyLocked } from "../domain/membership";
import { shapes } from "../domain/shapes";
import type { DiagramCommand } from "../domain/commands";
import { attachmentLocation, sameAnchor, type AttachedEndpoint, type DiagramEdge, type DiagramNode, type EdgeSide, type Point } from "../domain/schema";
import { connectionSlot } from "../geometry/connection-slots";
import { distanceBetweenPoints, distanceToNode, EPSILON, projectToPerimeter, resolvePerimeterAnchor, type Segment } from "../geometry/primitives";
import { getEdgeSegments, reanchorEdge } from "../geometry/routes";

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
  fixed: DiagramEdge["source"],
  allowInterior: boolean,
  ranks?: ReadonlyMap<string, number>,
) {
  const nearby: { distance: number; inside: boolean; rank: number; candidates: AttachedEndpoint[] }[] = [];
  for (const node of nodes) {
    if (!shapes[node.type].capabilities.connect) continue;
    const gapToNode = distanceToNode(pointer, node);
    if (gapToNode > captureRadius) continue;
    const projections = projectToPerimeter(node, pointer);
    const distance = projections[0].distance;
    const captureInterior = allowInterior && !(fixed.kind === "attached" && fixed.nodeId === node.id);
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
    nearby.push({ distance, inside: gapToNode <= EPSILON, rank: ranks?.get(node.id) ?? 0,
      candidates: candidates.filter((endpoint) => !sameAnchor(fixed, endpoint, node)) });
  }
  return nearby.sort((a, b) => {
    if (ranks) {
      if (a.inside !== b.inside) return Number(b.inside) - Number(a.inside);
      if (a.inside && a.rank !== b.rank) return b.rank - a.rank;
    }
    return a.distance - b.distance || b.rank - a.rank;
  }).flatMap(({ candidates }) => candidates);
}

export function resolveConnectionDrag(
  { kind, edge, side }: ConnectionDraftState,
  nodes: ReadonlyMap<string, DiagramNode>,
  pointer: Point,
  captureRadius: number,
  magnetRadius: number,
  edges?: ReadonlyMap<string, DiagramEdge>,
  ranks?: ReadonlyMap<string, number>,
): ConnectionDraftState {
  const fixed = edge[side === "source" ? "target" : "source"];
  const list = [...nodes.values()];
  const eligible = list.filter((node) => !isEffectivelyHidden(list, node.id) && !isEffectivelyLocked(list, node.id));
  const candidates = perimeterCandidates(eligible, pointer, captureRadius, magnetRadius, fixed, kind === "create", ranks);
  // Show the path that will be saved, including its distance to the other connections.
  const settle = (resolved: NonNullable<ReturnType<typeof reanchorEdge>>) =>
    edges ? { ...resolved, segments: getEdgeSegments(resolved.edge, nodes, edges) } : resolved;
  for (const endpoint of candidates) {
    const resolved = reanchorEdge(edge, side, endpoint, nodes, edges);
    if (resolved) return { kind, side, ...settle(resolved), snapped: endpoint };
  }
  const free = { kind: "free" as const, point: pointer };
  const resolved = reanchorEdge(edge, side, free, nodes, edges);
  if (resolved) return { kind, side, ...settle(resolved) };
  return { kind, side, edge: { ...edge, [side]: free, avoidObstacles: true }, ...(edge.branch && { segments: [] }) };
}

/** Where the snapped end will sit once the side is shared with the other connections. */
export function snappedLocation(
  { edge, side, snapped }: ConnectionDraftState, nodes: ReadonlyMap<string, DiagramNode>, edges: ReadonlyMap<string, DiagramEdge>,
): AttachedEndpoint | undefined {
  const offset = snapped && connectionSlot(edge, side, nodes, edges);
  const location = snapped && attachmentLocation(snapped, nodes.get(snapped.nodeId));
  return offset === undefined || !location ? snapped : { kind: "attached", nodeId: snapped.nodeId, side: location.side, offset };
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
