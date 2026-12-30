import { isEffectivelyHidden } from "../domain/membership";
import { attachmentLocation, type DiagramEdge, type DiagramNode, type EdgeSide, type PerimeterLocation } from "../domain/schema";
import { getNodeCenter, resolvePerimeterAnchor } from "./primitives";

// Connections attached to a port share that side of the card in equal parts, in the
// order of the cards at their other ends. The offsets are derived for every route
// and stay outside the document. An endpoint the user placed on the perimeter keeps
// its saved offset and occupies the nearest part.

type NodeMap = ReadonlyMap<string, DiagramNode>;
type EdgeMap = ReadonlyMap<string, DiagramEdge>;
type Member = { edge: DiagramEdge; side: EdgeSide };

const edgeSides = ["source", "target"] as const;
const incidentEdges = new WeakMap<EdgeMap, Map<string, Member[]>>();
const nodeLists = new WeakMap<NodeMap, DiagramNode[]>();

function membersByNode(edges: EdgeMap) {
  const known = incidentEdges.get(edges);
  if (known) return known;
  const index = new Map<string, Member[]>();
  for (const edge of edges.values()) {
    for (const side of edgeSides) {
      const endpoint = edge[side];
      if (endpoint.kind !== "attached") continue;
      const members = index.get(endpoint.nodeId);
      if (members) members.push({ edge, side });
      else index.set(endpoint.nodeId, [{ edge, side }]);
    }
  }
  incidentEdges.set(edges, index);
  return index;
}

export function nodeList(nodes: NodeMap) {
  let list = nodeLists.get(nodes);
  if (!list) nodeLists.set(nodes, list = [...nodes.values()]);
  return list;
}

export function touchesHiddenCard(edge: DiagramEdge, nodes: NodeMap) {
  return edgeSides.some((side) => {
    const endpoint = edge[side];
    return endpoint.kind === "attached" && isEffectivelyHidden(nodeList(nodes), endpoint.nodeId);
  });
}

/** Position of the opposite end along the shared side, in the direction of increasing offsets. */
function oppositePosition({ edge, side }: Member, node: DiagramNode, location: PerimeterLocation, nodes: NodeMap) {
  const start = resolvePerimeterAnchor(node, { side: location.side, offset: 0 }).point;
  const end = resolvePerimeterAnchor(node, { side: location.side, offset: 1 }).point;
  const other = edge[side === "source" ? "target" : "source"];
  let point = start;
  if (other.kind === "free") point = other.point;
  else {
    const card = nodes.get(other.nodeId);
    if (card) point = "portId" in other ? getNodeCenter(card) : resolvePerimeterAnchor(card, other).point;
  }
  return (point.x - start.x) * (end.x - start.x) + (point.y - start.y) * (end.y - start.y);
}

/** Effective offset of an endpoint attached to a port, or undefined when its saved location applies. */
export function connectionSlot(edge: DiagramEdge, side: EdgeSide, nodes: NodeMap, edges: EdgeMap): number | undefined {
  const endpoint = edge[side];
  if (endpoint.kind !== "attached" || !("portId" in endpoint)) return;
  const node = nodes.get(endpoint.nodeId);
  const location = attachmentLocation(endpoint, node);
  if (!node || !location) return;

  // A draft or an edited copy replaces the saved connection with the same id.
  const others = (membersByNode(edges).get(node.id) ?? []).filter((member) => member.edge.id !== edge.id);
  const own = edgeSides.flatMap((end) => {
    const own = edge[end];
    return own.kind === "attached" && own.nodeId === node.id ? [{ edge, side: end }] : [];
  });
  const automatic: Member[] = [];
  const placed: number[] = [];
  for (const member of [...others, ...own]) {
    const ref = member.edge[member.side];
    if (ref.kind !== "attached" || attachmentLocation(ref, node)?.side !== location.side) continue;
    if (member.edge !== edge && touchesHiddenCard(member.edge, nodes)) continue;
    if ("portId" in ref) automatic.push(member);
    else placed.push(ref.offset);
  }
  const count = automatic.length + placed.length;
  if (count < 2) return;

  const free = Array.from({ length: count }, (_, index) => (index + 1) / (count + 1));
  for (const offset of placed.sort((a, b) => a - b)) {
    let nearest = 0;
    free.forEach((slot, index) => {
      if (Math.abs(slot - offset) < Math.abs(free[nearest] - offset)) nearest = index;
    });
    free.splice(nearest, 1);
  }
  const ordered = automatic.map((member) => ({ ...member, position: oppositePosition(member, node, location, nodes) }))
    .sort((a, b) => a.position - b.position || (a.edge.id < b.edge.id ? -1 : a.edge.id > b.edge.id ? 1 : a.side < b.side ? -1 : 1));
  return free[ordered.findIndex((member) => member.edge.id === edge.id && member.side === side)];
}
