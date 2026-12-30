import { containerHeader, isContainer } from "../domain/membership";
import { shapes } from "../domain/shapes";
import type { DiagramEdge, DiagramNode, EdgeEndpoint } from "../domain/schema";
import { ENDPOINT_CLEARANCE } from "./endpoint-detours";
import { expandBounds, getNodeBounds, getNodeCorners, segmentInBounds, type Bounds, type Segment } from "./primitives";
import { connectionSlot } from "./connection-slots";
import { finishRoutes, traceEdgeSegments } from "./routes";

// Derived cache for the editor session. It is not part of the diagram document.
// A cached route is reused when the edge definition and the nodes that participated
// in the last search are unchanged, and no other changed obstacle intersects the path.
// Obstacles that blocked an intermediate corridor stay dependencies even if the final
// path bends away from them, so opening a shorter corridor still recalculates the edge.
// Anything the check cannot prove is recalculated with the full router.
// Entries hold base routes. The lanes between connections depend on every route, so
// they are derived again from the cached entries for each pair of node and edge maps.

type Entry = {
  structure: string;
  dependencies: Map<string, string>;
  segments: Segment[];
  parentSignature: string;
  conservative: boolean;
  deferred?: boolean;
};

export type RouteIndex = {
  bind(diagramId: string): void;
  // Nodes whose geometry is a drag, resize, or rotation preview. Incident routes
  // stay attached. Other routes that the preview could change keep their last
  // committed segments until the preview ends, and are marked provisional.
  setPreview(ids: ReadonlySet<string>): void;
  read(edge: DiagramEdge, nodes: ReadonlyMap<string, DiagramNode>, edges: ReadonlyMap<string, DiagramEdge>): Segment[];
  isProvisional(edgeId: string): boolean;
  clear(): void;
  takeCalculations(): number;
};

function endpointSignature(endpoint: EdgeEndpoint) {
  if (endpoint.kind === "free") return `f:${endpoint.point.x},${endpoint.point.y}`;
  return "portId" in endpoint ? `p:${endpoint.nodeId}:${endpoint.portId}` : `o:${endpoint.nodeId}:${endpoint.side}:${endpoint.offset}`;
}

function edgeStructure(edge: DiagramEdge, nodes: ReadonlyMap<string, DiagramNode>, edges: ReadonlyMap<string, DiagramEdge>) {
  const { route } = edge;
  const points = route.mode === "manual" && route.kind !== "curved"
    ? route.waypoints.map((point) => `${point.x},${point.y}`).join(";")
    : route.mode === "manual" && route.kind === "curved" ? `${route.control.x},${route.control.y}` : "";
  return [
    endpointSignature(edge.source), endpointSignature(edge.target), route.mode, route.kind, points,
    edge.routingReversed ? 1 : 0, edge.avoidObstacles ? 1 : 0,
    connectionSlot(edge, "source", nodes, edges) ?? "", connectionSlot(edge, "target", nodes, edges) ?? "",
    edge.branch ? `${edge.branch.edgeId}:${edge.branch.offset}` : "",
  ].join("|");
}

function nodeStamp(node: DiagramNode, hidden: boolean) {
  const ports = node.ports.map((port) => `${port.id}:${port.side}:${port.offset}`).join(";");
  return [
    node.type, node.position.x, node.position.y, node.size.width, node.size.height, node.rotation ?? 0, node.compactTitle ?? false, node.compactTitle ? node.style.fontSize ?? 13 : "",
    hidden ? 1 : 0, node.parentId ?? "", ports,
  ].join("|");
}

function effectiveHidden(nodes: ReadonlyMap<string, DiagramNode>) {
  const groupHidden = new Set<string>();
  for (const node of nodes.values()) if (node.hidden && node.groupId) groupHidden.add(node.groupId);
  const flags = new Map<string, boolean>();
  for (const node of nodes.values()) {
    let hidden = Boolean(node.hidden) || Boolean(node.groupId && groupHidden.has(node.groupId));
    const seen = new Set<string>();
    let parentId = node.parentId;
    while (!hidden && parentId && !seen.has(parentId)) {
      seen.add(parentId);
      const parent = nodes.get(parentId);
      if (!parent) break;
      hidden = Boolean(parent.hidden);
      parentId = parent.parentId;
    }
    flags.set(node.id, hidden);
  }
  return flags;
}

function avoidsObstacles(edge: DiagramEdge) {
  return Boolean(edge.branch || edge.avoidObstacles)
    || (edge.source.kind === "attached" && !("portId" in edge.source))
    || (edge.target.kind === "attached" && !("portId" in edge.target));
}

function influenceBounds(node: DiagramNode): Bounds {
  if (!shapes[node.type].rectangularPerimeter) return expandBounds(getNodeBounds(node), ENDPOINT_CLEARANCE);
  const corners = getNodeCorners(node, ENDPOINT_CLEARANCE);
  return {
    left: Math.min(...corners.map(({ x }) => x)),
    right: Math.max(...corners.map(({ x }) => x)),
    top: Math.min(...corners.map(({ y }) => y)),
    bottom: Math.max(...corners.map(({ y }) => y)),
  };
}

function intersectsRoute(segments: readonly Segment[], node: DiagramNode) {
  const bounds = influenceBounds(node);
  return segments.some((segment) => segmentInBounds(segment, bounds) !== undefined);
}

function incident(edge: DiagramEdge, ids: ReadonlySet<string>) {
  return (edge.source.kind === "attached" && ids.has(edge.source.nodeId))
    || (edge.target.kind === "attached" && ids.has(edge.target.nodeId));
}

function segmentSignature(segments: readonly Segment[]) {
  return segments.map(({ start, end }) => `${start.x},${start.y},${end.x},${end.y}`).join(";");
}

export type RouteCacheDecision = {
  edgeId: string;
  action: "hit" | "miss" | "invalidated" | "deferred";
  changedNodes: string[];
  reason?: string;
  segments: Segment[];
};

export function createRouteIndex(observe?: (decision: RouteCacheDecision) => void): RouteIndex {
  let diagramId: string | undefined;
  let stamps = new Map<string, string>();
  let hidden = new Map<string, boolean>();
  let changed = new Set<string>();
  let entries = new Map<string, Entry>();
  let prepared: ReadonlyMap<string, DiagramNode> | undefined;
  let calculations = 0;
  let previewIds: ReadonlySet<string> = new Set();
  let provisional = new Set<string>();
  let finished = new WeakMap<ReadonlyMap<string, DiagramEdge>, ReadonlyMap<string, Segment[]>>();

  function reset() {
    stamps = new Map();
    hidden = new Map();
    changed = new Set();
    entries = new Map();
    prepared = undefined;
    provisional = new Set();
    previewIds = new Set();
    finished = new WeakMap();
  }

  function prepare(nodes: ReadonlyMap<string, DiagramNode>, edges: ReadonlyMap<string, DiagramEdge>) {
    if (prepared === nodes) return;
    provisional = new Set();
    finished = new WeakMap();
    const flags = effectiveHidden(nodes);
    const next = new Map<string, string>();
    for (const node of nodes.values()) next.set(node.id, nodeStamp(node, flags.get(node.id) ?? false));
    const nextChanged = new Set<string>();
    if (stamps.size > 0 || entries.size > 0) {
      for (const [id, stamp] of next) if (stamps.get(id) !== stamp) nextChanged.add(id);
      for (const id of stamps.keys()) if (!next.has(id)) nextChanged.add(id);
    }
    stamps = next;
    hidden = flags;
    changed = nextChanged;
    prepared = nodes;
    if (entries.size > edges.size + 64) {
      for (const id of entries.keys()) if (!edges.has(id)) entries.delete(id);
    }
  }

  function reusable(entry: Entry, structure: string, edge: DiagramEdge, nodes: ReadonlyMap<string, DiagramNode>) {
    if (entry.deferred) return false;
    if (entry.structure !== structure) return false;
    for (const [id, stamp] of entry.dependencies) if (stamps.get(id) !== stamp) return false;
    if (!entry.conservative && !avoidsObstacles(edge)) return true;
    for (const id of changed) {
      if (entry.dependencies.has(id)) continue;
      const node = nodes.get(id);
      if (!node || hidden.get(id)) continue;
      if (entry.conservative || intersectsRoute(entry.segments, isContainer(node) ? containerHeader(node) : node)) return false;
    }
    return true;
  }

  // A preview may move an obstacle across routes that are not attached to it.
  // Those routes keep the last committed geometry until the gesture ends.
  function deferrable(entry: Entry, structure: string, edge: DiagramEdge) {
    if (previewIds.size === 0 || incident(edge, previewIds) || entry.structure !== structure) return false;
    for (const [id, stamp] of entry.dependencies) {
      if (stamps.get(id) !== stamp && !previewIds.has(id)) return false;
    }
    if (!entry.conservative && !avoidsObstacles(edge)) return true;
    for (const id of changed) {
      if (entry.dependencies.has(id) || previewIds.has(id)) continue;
      const node = prepared?.get(id);
      if (!node || hidden.get(id)) continue;
      if (entry.conservative || intersectsRoute(entry.segments, isContainer(node) ? containerHeader(node) : node)) return false;
    }
    return true;
  }

  function readBase(edge: DiagramEdge, nodes: ReadonlyMap<string, DiagramNode>, edges: ReadonlyMap<string, DiagramEdge>, parentSegments?: Segment[]): Segment[] {
    const parentSignature = segmentSignature(parentSegments ?? []);
    const structure = edgeStructure(edge, nodes, edges);
    const entry = entries.get(edge.id);
    const sameParent = entry?.parentSignature === parentSignature;
    if (entry && sameParent && reusable(entry, structure, edge, nodes)) {
      observe?.({ edgeId: edge.id, action: "hit", changedNodes: [...changed], segments: entry.segments });
      return entry.segments;
    }
    if (entry && sameParent && deferrable(entry, structure, edge)) {
      entry.deferred = true;
      provisional.add(edge.id);
      observe?.({ edgeId: edge.id, action: "deferred", changedNodes: [...changed], segments: entry.segments });
      return entry.segments;
    }
    const trace = traceEdgeSegments(edge, nodes, edges, parentSegments);
    observe?.({ edgeId: edge.id, action: entry ? "invalidated" : "miss", changedNodes: [...changed], segments: trace.segments,
      reason: !entry ? "new-route" : !sameParent ? "parent-route" : entry.deferred ? "preview" :
        entry.structure !== structure ? "edge-definition" :
          [...entry.dependencies].some(([id, stamp]) => stamps.get(id) !== stamp) ? "dependency" : "obstacle" });
    const dependencies = new Map<string, string>();
    for (const id of trace.dependencies) dependencies.set(id, stamps.get(id) ?? "");
    entries.set(edge.id, { structure, dependencies, segments: trace.segments, parentSignature, conservative: trace.conservative });
    calculations += 1;
    return trace.segments;
  }

  function read(edge: DiagramEdge, nodes: ReadonlyMap<string, DiagramNode>, edges: ReadonlyMap<string, DiagramEdge>): Segment[] {
    prepare(nodes, edges);
    const current = edges.get(edge.id) === edge ? edges : new Map(edges).set(edge.id, edge);
    let routes = finished.get(current);
    if (!routes) {
      routes = finishRoutes(nodes, current, (item, parentSegments) => readBase(item, nodes, current, parentSegments));
      finished.set(current, routes);
    }
    return routes.get(edge.id) ?? [];
  }

  return {
    bind(id) {
      if (diagramId === id) return;
      diagramId = id;
      reset();
    },
    setPreview(ids) {
      previewIds = ids;
      provisional = new Set();
      finished = new WeakMap();
    },
    read,
    isProvisional(edgeId) {
      return provisional.has(edgeId);
    },
    clear() {
      diagramId = undefined;
      reset();
    },
    takeCalculations() {
      const count = calculations;
      calculations = 0;
      return count;
    },
  };
}
