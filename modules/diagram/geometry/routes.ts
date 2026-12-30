import { containerHeader, isContainer, isEffectivelyHidden } from "../domain/membership";
import { shapes } from "../domain/shapes";
import { attachedEndpointSchema, attachmentLocation, pointSchema, sameAnchor, type DiagramEdge, type DiagramNode, type EdgeEndpoint, type EdgeSide, type Point } from "../domain/schema";
import { distanceBetweenPoints, distanceToSegment, EPSILON, getNodeBounds, intersectSegments, pointAt, resolvePerimeterAnchor, type Segment } from "./primitives";
import { protectEndpointRoute, simplifyRoute } from "./endpoint-detours";
import { connectionSlot } from "./connection-slots";
import { hasLanes, separateRoutes } from "./route-lanes";
import { branchAnchor, branchRoute } from "./branch-routes";

export function resolveEndpoint(ref: EdgeEndpoint, nodes: ReadonlyMap<string, DiagramNode>, slot?: number): { point: Point; outward?: Point; normal?: Point } | undefined {
  if (ref.kind === "free") return { point: ref.point };
  const node = nodes.get(ref.nodeId);
  const location = attachmentLocation(ref, node);
  if (!node || !location) return;
  const { point, normal } = resolvePerimeterAnchor(node, slot === undefined ? location : { side: location.side, offset: slot });
  const outward = Math.abs(normal.x) >= Math.abs(normal.y)
    ? { x: Math.sign(normal.x), y: 0 }
    : { x: 0, y: Math.sign(normal.y) };
  return { point, outward, normal };
}

function orthogonalPoints(points: Point[], horizontalFirst: boolean, horizontalLast: boolean): Point[] {
  const resolved: Point[] = [];
  points.forEach((point, index) => {
    const previous = resolved.at(-1);
    if (previous && previous.x !== point.x && previous.y !== point.y) {
      const horizontal = index === 1 ? horizontalFirst : index !== points.length - 1 || !horizontalLast;
      resolved.push(horizontal ? { x: point.x, y: previous.y } : { x: previous.x, y: point.y });
    }
    resolved.push(point);
  });
  return resolved;
}

export function reverseEdge(edge: DiagramEdge): DiagramEdge {
  const { source, target, route, routingReversed, ...rest } = edge;
  return {
    ...rest,
    source: target,
    target: source,
    route: route.mode === "manual" && route.kind !== "curved"
      ? { ...route, waypoints: [...route.waypoints].reverse() }
      : route,
    ...(!routingReversed && { routingReversed: true }),
  };
}

export function getCurveControl(edge: DiagramEdge, from: Point, to: Point): Point {
  if (edge.route.kind === "curved" && edge.route.mode === "manual") return edge.route.control;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  const bow = length ? Math.min(0.5, 140 / length) * (edge.routingReversed ? -1 : 1) : 0;
  return { x: (from.x + to.x) / 2 - dy * bow, y: (from.y + to.y) / 2 + dx * bow };
}

export function curveMidpoint(start: Point, end: Point, control: Point): Point {
  return { x: (start.x + 2 * control.x + end.x) / 4, y: (start.y + 2 * control.y + end.y) / 4 };
}

function curvePoints(start: Point, end: Point, control: Point): Point[] {
  const points = [start];
  function sample(start: Point, end: Point, control: Point, depth: number) {
    if (depth === 10 || distanceToSegment(control, { start, end }) <= 0.25) {
      points.push(end);
      return;
    }
    const left = pointAt({ start, end: control }, 0.5);
    const right = pointAt({ start: control, end }, 0.5);
    const middle = pointAt({ start: left, end: right }, 0.5);
    sample(start, middle, left, depth + 1);
    sample(middle, end, right, depth + 1);
  }
  sample(start, end, control, 0);
  return points;
}

function routePoints(edge: DiagramEdge, source: NonNullable<ReturnType<typeof resolveEndpoint>>, target: typeof source): Point[] {
  const from = source.point;
  const to = target.point;
  const { route } = edge;
  if (route.kind === "straight") return [from, to];
  if (route.kind === "curved") return curvePoints(from, to, getCurveControl(edge, from, to));
  if (route.mode === "manual" && route.kind === "polyline") return [from, ...route.waypoints, to];
  if (route.mode === "manual" && route.waypoints.length) {
    return orthogonalPoints(
      [from, ...route.waypoints, to],
      source.outward?.x !== 0,
      target.outward?.x !== 0,
    );
  }

  const stub = ({ point, outward }: typeof source) => outward
    ? { x: point.x + 20 * outward.x, y: point.y + 20 * outward.y }
    : point;
  const start = stub(source);
  const end = stub(target);
  const midpoint = (start.x + end.x) / 2;
  const waypoints = source.outward?.x && target.outward?.x
    ? [start, { x: midpoint, y: start.y }, { x: midpoint, y: end.y }, end]
    : [start, end];
  return orthogonalPoints([from, ...waypoints, to], true, true);
}

type RouteSink = { dependencies: Set<string>; conservative: boolean };

export function resolveEdgeSegments(
  edge: DiagramEdge,
  nodes: ReadonlyMap<string, DiagramNode>,
  { requireClearance = true, edges, sink, parentSegments }: {
    requireClearance?: boolean;
    edges?: ReadonlyMap<string, DiagramEdge>;
    sink?: RouteSink;
    // Final path of the parent connection, when the caller already separated the routes.
    parentSegments?: Segment[];
  } = {},
): Segment[] | undefined {
  const chain = [edge];
  const visited = new Set([edge.id]);
  let current = edge;
  while (edges && current.branch) {
    const parent = edges.get(current.branch.edgeId);
    if (!parent || visited.has(parent.id)) return;
    chain.push(parent);
    visited.add(parent.id);
    current = parent;
  }
  let reference: { parent: DiagramEdge; segments: Segment[] } | undefined;
  for (let index = chain.length - 1; index >= 0; index--) {
    const parent = chain[index];
    const segments = index === 1 && parentSegments ? parentSegments
      : resolveRoute(parent, nodes, index === 0 && requireClearance, edges, reference, index === 0 ? sink : undefined);
    if (!segments) return;
    reference = { parent, segments };
  }
  return reference?.segments;
}

function resolveRoute(
  edge: DiagramEdge,
  nodes: ReadonlyMap<string, DiagramNode>,
  requireClearance: boolean,
  edges?: ReadonlyMap<string, DiagramEdge>,
  reference?: { parent: DiagramEdge; segments: Segment[] },
  sink?: RouteSink,
): Segment[] | undefined {
  // Elbow selection and detour tie-breaking depend on traversal order. Resolve
  // in the original routing direction, then return segments in domain order.
  if (edge.routingReversed) {
    return resolveRoute(reverseEdge(edge), nodes, requireClearance, edges, reference, sink)?.reverse()
      .map(({ start, end }) => ({ start: end, end: start }));
  }
  if (sink) {
    if (edge.source.kind === "attached") sink.dependencies.add(edge.source.nodeId);
    if (edge.target.kind === "attached") sink.dependencies.add(edge.target.nodeId);
  }
  let source = resolveEndpoint(edge.source, nodes, edges && connectionSlot(edge, "source", nodes, edges));
  let target = resolveEndpoint(edge.target, nodes, edges && connectionSlot(edge, "target", nodes, edges));
  if (!source || !target) return;
  const layout = edge.branch && reference && branchRoute(reference.parent, reference.segments, edge.branch.offset, target.point);
  if (edge.branch && reference) {
    if (layout) {
      source = { point: layout.points[0], outward: layout.normal, normal: layout.normal };
    } else {
      if (requireClearance) return;
      // A parent reroute can leave the destination collinear with its span or
      // remove its orthogonal spans. Keep the saved branch on the live path.
      const anchor = branchAnchor(reference.parent, reference.segments, edge.branch.offset);
      if (anchor) source = { ...anchor, outward: anchor.normal };
    }
  }
  const cards = new Set<DiagramNode>();
  const endpoints = [edge.source, edge.target];
  for (const endpoint of endpoints) {
    const node = endpoint.kind === "attached" ? nodes.get(endpoint.nodeId) : undefined;
    // A container frame does not force the route to stay outside it, so interior and exterior connections can cross its perimeter.
    if (node && !isContainer(node)) cards.add(node);
  }
  // A port on a container is approached from inside when the other end already lies in that container.
  // Clearance around every other card stays in force.
  const sourceNode = edge.source.kind === "attached" ? nodes.get(edge.source.nodeId) : undefined;
  const targetNode = edge.target.kind === "attached" ? nodes.get(edge.target.nodeId) : undefined;
  if (!layout && sourceNode && pointInsideContainer(sourceNode, target.point)) source = faceContainerInterior(source);
  if (targetNode && pointInsideContainer(targetNode, source.point)) target = faceContainerInterior(target);
  const waypoints = edge.route.mode === "manual" && edge.route.kind !== "curved" ? edge.route.waypoints : [];
  const automaticBranch = edge.route.mode === "auto" && edge.route.kind === "orthogonal" && layout;
  const points = automaticBranch ? automaticBranch.points : routePoints(edge, source, target);
  const route = edge.route.kind === "curved"
    ? points.filter((point, index) => index === 0 || distanceBetweenPoints(points[index - 1], point) > EPSILON)
    : simplifyRoute(points);
  const orthogonal = edge.route.kind === "orthogonal";
  const avoidObstacles = Boolean(edge.branch || edge.avoidObstacles) || endpoints.some((endpoint) => endpoint.kind === "attached" && "offset" in endpoint);
  const nodeList = [...nodes.values()];
  // Hidden cards stay in the diagram without blocking routes. A container body stays traversable,
  // but its title band is an obstacle unless the connection attaches to that container.
  const attachedIds = new Set(endpoints.flatMap((endpoint) => endpoint.kind === "attached" ? [endpoint.nodeId] : []));
  const obstacles = avoidObstacles ? nodeList.flatMap((node) => {
    if (cards.has(node) || isEffectivelyHidden(nodeList, node.id)) return [];
    if (!isContainer(node)) return [node];
    return attachedIds.has(node.id) ? [] : [containerHeader(node)];
  }) : [];
  const consumed: DiagramNode[] = [];
  const protect = (points: Point[]) => protectEndpointRoute(points, source, target, [...cards], orthogonal, waypoints,
    obstacles, avoidObstacles && orthogonal && !waypoints.length && !automaticBranch, sink ? consumed : undefined);
  let detour = protect(route);
  if (edge.route.kind === "curved" && edge.route.mode === "auto" && detour !== route) {
    // The preferred bow can hit a card even when the opposite bow is clear.
    const control = getCurveControl(edge, source.point, target.point);
    const other = curvePoints(source.point, target.point, {
      x: source.point.x + target.point.x - control.x,
      y: source.point.y + target.point.y - control.y,
    });
    if (protect(other) === other) detour = other;
  }
  if (sink) {
    for (const node of consumed) sink.dependencies.add(node.id);
    // A failed search can start succeeding when any obstacle moves, including one the fallback path does not touch.
    if (!detour && obstacles.length) sink.conservative = true;
  }
  if (!detour && requireClearance) return;
  // An unrelated obstacle can cover an existing endpoint. Keep the path out
  // of its own attached shapes whenever an endpoint-only route is possible.
  const endpointDetour = !detour && obstacles.length && cards.size
    ? protectEndpointRoute(route, source, target, [...cards], orthogonal, waypoints)
    : undefined;
  const resolved = detour ?? endpointDetour ?? route;
  const segments = resolved.slice(1).flatMap((end, index) => {
    const start = resolved[index];
    return distanceBetweenPoints(start, end) > EPSILON ? [{ start, end }] : [];
  });
  if (requireClearance && reference?.segments.some((parentSegment) =>
    segments.some((segment) => intersectSegments(parentSegment, segment)?.kind === "overlap"))) return;
  return segments;
}

export function reanchorEdge(
  edge: DiagramEdge,
  side: EdgeSide,
  endpoint: EdgeEndpoint,
  nodes: ReadonlyMap<string, DiagramNode>,
  edges?: ReadonlyMap<string, DiagramEdge>,
): { edge: DiagramEdge; segments: Segment[] } | undefined {
  const previous = edge[side];
  const { route } = edge;
  if (endpoint.kind === "attached" && !attachedEndpointSchema.safeParse(endpoint).success) return;
  const node = endpoint.kind === "attached" ? nodes.get(endpoint.nodeId) : undefined;
  if (sameAnchor(previous, endpoint, node) || (previous.kind === "free" && endpoint.kind === "free" &&
      previous.point.x === endpoint.point.x && previous.point.y === endpoint.point.y)) {
    if (!edge.branch) return { edge, segments: getEdgeSegments(edge, nodes) };
    const segments = resolveEdgeSegments(edge, nodes, { edges });
    return segments?.length ? { edge, segments } : undefined;
  }
  if (endpoint.kind === "attached") {
    if (!node || !shapes[node.type].capabilities.connect || sameAnchor(edge[side === "source" ? "target" : "source"], endpoint, node)) return;
  } else if (!pointSchema.safeParse(endpoint.point).success) return;

  let next: DiagramEdge = { ...edge, [side]: endpoint, avoidObstacles: true };
  if (side === (edge.routingReversed ? "target" : "source")) delete next.branch;
  if (route.mode !== "manual" || route.kind === "curved" || !route.waypoints.length) {
    const segments = resolveEdgeSegments(next, nodes, { edges });
    return segments?.length ? { edge: next, segments } : undefined;
  }

  const oldAnchor = resolveEndpoint(previous, nodes)?.point;
  let waypoints = route.waypoints.filter((point) => !oldAnchor || distanceBetweenPoints(point, oldAnchor) > EPSILON);
  // Persist only waypoints the repaired route still visits in order. Removing a pin can change the elbows.
  for (;;) {
    next = { ...next, route: { ...route, waypoints } };
    const segments = resolveEdgeSegments(next, nodes, { edges });
    if (!segments?.length) return;
    let index = 0;
    let progress = 0;
    const retained = waypoints.filter((point) => {
      for (let i = index; i < segments.length; i++) {
        const segment = segments[i];
        if (distanceToSegment(point, segment) > EPSILON) continue;
        const offset = distanceBetweenPoints(point, segment.start);
        if (i === index && offset <= progress + EPSILON) return false;
        if (i === segments.length - 1 && distanceBetweenPoints(point, segment.end) <= EPSILON) return false;
        index = i;
        progress = offset;
        return true;
      }
      return false;
    });
    if (retained.length === waypoints.length) return { edge: next, segments };
    waypoints = retained;
  }
}

function pointInsideContainer(node: DiagramNode, point: Point) {
  if (!isContainer(node)) return false;
  const bounds = getNodeBounds(node);
  return point.x > bounds.left + EPSILON && point.x < bounds.right - EPSILON &&
    point.y > bounds.top + EPSILON && point.y < bounds.bottom - EPSILON;
}

function faceContainerInterior(terminal: NonNullable<ReturnType<typeof resolveEndpoint>>) {
  return {
    ...terminal,
    ...(terminal.normal && { normal: { x: -terminal.normal.x, y: -terminal.normal.y } }),
    ...(terminal.outward && { outward: { x: -terminal.outward.x, y: -terminal.outward.y } }),
  };
}

/** Adds the lanes between connections to a set of base routes, then resolves the branches on the final paths. */
export function finishRoutes(
  nodes: ReadonlyMap<string, DiagramNode>,
  edges: ReadonlyMap<string, DiagramEdge>,
  readBase: (edge: DiagramEdge, parentSegments?: Segment[]) => Segment[],
): ReadonlyMap<string, Segment[]> {
  const base = new Map<string, Segment[]>();
  for (const edge of edges.values()) if (!edge.branch) base.set(edge.id, readBase(edge));
  const routes = separateRoutes(base, edges, nodes);
  const visiting = new Set<string>();
  const read = (edge: DiagramEdge): Segment[] => {
    const known = routes.get(edge.id);
    if (known) return known;
    if (visiting.has(edge.id)) return [];
    visiting.add(edge.id);
    const parent = edge.branch && edges.get(edge.branch.edgeId);
    const segments = readBase(edge, parent ? read(parent) : undefined);
    routes.set(edge.id, segments);
    return segments;
  };
  for (const edge of edges.values()) read(edge);
  return routes;
}

const baseRoutes = new WeakMap<DiagramEdge, { nodes: ReadonlyMap<string, DiagramNode>; slots: string; segments: Segment[] }>();
const finishedRoutes = new WeakMap<ReadonlyMap<string, DiagramEdge>, { nodes: ReadonlyMap<string, DiagramNode>; routes: ReadonlyMap<string, Segment[]> }>();

function diagramRoutes(nodes: ReadonlyMap<string, DiagramNode>, edges: ReadonlyMap<string, DiagramEdge>) {
  const known = finishedRoutes.get(edges);
  if (known?.nodes === nodes) return known.routes;
  const routes = finishRoutes(nodes, edges, (edge, parentSegments) => {
    const resolve = () => resolveEdgeSegments(edge, nodes, { requireClearance: false, edges, parentSegments }) ?? [];
    if (edge.branch) return resolve();
    // A connection drag tries many drafts on the same cards. Only a slot change can reroute the other connections.
    const slots = `${connectionSlot(edge, "source", nodes, edges)}|${connectionSlot(edge, "target", nodes, edges)}`;
    const cached = baseRoutes.get(edge);
    if (cached?.nodes === nodes && cached.slots === slots) return cached.segments;
    const segments = resolve();
    baseRoutes.set(edge, { nodes, slots, segments });
    return segments;
  });
  finishedRoutes.set(edges, { nodes, routes });
  return routes;
}

export function getEdgeSegments(edge: DiagramEdge, nodes: ReadonlyMap<string, DiagramNode>, edges?: ReadonlyMap<string, DiagramEdge>): Segment[] {
  if (edges && (hasLanes(edge) || edge.branch)) {
    const current = edges.get(edge.id) === edge ? edges : new Map(edges).set(edge.id, edge);
    return diagramRoutes(nodes, current).get(edge.id) ?? [];
  }
  return resolveEdgeSegments(edge, nodes, { requireClearance: false, edges }) ?? [];
}

/** Base route of one connection, before the lanes between connections. */
export function traceEdgeSegments(edge: DiagramEdge, nodes: ReadonlyMap<string, DiagramNode>, edges?: ReadonlyMap<string, DiagramEdge>, parentSegments?: Segment[]): {
  segments: Segment[];
  dependencies: readonly string[];
  conservative: boolean;
} {
  const sink: RouteSink = { dependencies: new Set(), conservative: false };
  const segments = resolveEdgeSegments(edge, nodes, { requireClearance: false, edges, sink, parentSegments }) ?? [];
  return { segments, dependencies: [...sink.dependencies], conservative: sink.conservative };
}

export function getEdgeLength(edge: DiagramEdge, nodes: ReadonlyMap<string, DiagramNode>, edges?: ReadonlyMap<string, DiagramEdge>): number {
  return getEdgeSegments(edge, nodes, edges).reduce((length, { start, end }) => length + distanceBetweenPoints(start, end), 0);
}
